"""
Pluggable rainfall data source adapters for NDIP Phase 5.

Supports:
  1. `OpenMeteoRainfallAdapter`: Operational automatic near-real-time / historical
     gridded NWP daily precipitation via HTTP JSON (no API key required).
  2. `IMDRestApiAdapter`: Official IMD District Rainfall API (`api.imd.gov.in`)
     via `IMD_API_KEY` env var (fails transparently when key is absent).
  3. `IMDNetCDFAdapter`: Historical official IMD 0.25-degree NetCDF reader reusing
     `IMDNetCDFReader` from `aggregate_daily_rainfall.py` (2014–2023).
"""

import datetime
import glob
import math
import os
import sys
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple

import httpx

DATA_PROC_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "data_processing")
)
if DATA_PROC_DIR not in sys.path:
    sys.path.insert(0, DATA_PROC_DIR)

from aggregate_daily_rainfall import IMDNetCDFReader  # noqa: E402
from .district_registry import DistrictSpatialProfile, INDIA_GRID_LATITUDES, INDIA_GRID_LONGITUDES


class RainfallSourceError(RuntimeError):
    """Base error for rainfall source retrieval and validation failures."""


class RainfallSourceUnavailableError(RainfallSourceError):
    """Raised when a rainfall source is offline, unconfigured, restricted, or fails."""


@dataclass
class SourceObservationBatch:
    source_id: str
    source_name: str
    operational_status: str
    freshness_status: str
    is_official_imd: bool
    is_realtime_gauge: bool
    observation_timestamps: List[str]
    # date_str -> {grid_index -> Optional[float]}  (None preserves missing/invalid; never zero-filled)
    daily_cell_values: Dict[str, Dict[int, Optional[float]]]
    observation_basis: str = "unspecified"
    warnings: List[str] = field(default_factory=list)
    latest_observation_timestamp: Optional[str] = None
    retrieved_at_utc: str = field(
        default_factory=lambda: datetime.datetime.now(datetime.timezone.utc).isoformat()
    )


def _sanitize_precip_value(raw: Any) -> Optional[float]:
    """Converts finite non-negative precipitation values to float; returns None for null/NaN/negative."""
    if raw is None or isinstance(raw, bool):
        return None
    try:
        val = float(raw)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(val) or val < 0.0:
        return None
    return val


class RainfallSourceAdapter(ABC):
    """Abstract adapter interface so additional rainfall sources plug in cleanly."""

    source_id: str = "base"
    source_name: str = "Base Adapter"

    @abstractmethod
    def describe_status(self) -> Dict[str, Any]:
        """Returns non-secret adapter configuration and availability metadata."""

    @abstractmethod
    def fetch_observations(
        self,
        profile: DistrictSpatialProfile,
        start_date: datetime.date,
        end_date: datetime.date,
    ) -> SourceObservationBatch:
        """Retrieves daily precipitation observations covering [start_date, end_date]."""


class IMDRestApiAdapter(RainfallSourceAdapter):
    """
    Official IMD District Rainfall REST adapter (`https://api.imd.gov.in/api/v1/districtrainfall`).
    Requires `IMD_API_KEY` from environment variables (never hardcoded).
    """

    source_id = "imd_api"
    source_name = "Official IMD District Rainfall API (api.imd.gov.in)"

    def __init__(
        self,
        api_url: Optional[str] = None,
        api_key: Optional[str] = None,
        timeout_seconds: float = 10.0,
        http_get: Optional[Callable[..., Any]] = None,
    ):
        self.api_url = (api_url or os.getenv("IMD_RAINFALL_API_URL") or "https://api.imd.gov.in/api/v1/districtrainfall").strip()
        self.api_key = (api_key if api_key is not None else os.getenv("IMD_API_KEY", "")).strip()
        self.timeout_seconds = timeout_seconds
        self._http_get = http_get or httpx.get

    def describe_status(self) -> Dict[str, Any]:
        configured = bool(self.api_key)
        return {
            "source_id": self.source_id,
            "source_name": self.source_name,
            "configured": configured,
            "operational_status": "configured_pending_live_check" if configured else "restricted_api_key_required",
            "note": (
                "Official IMD REST API key configured."
                if configured
                else "Official IMD REST endpoint returned HTTP 401 ('API key missing') during probing; set IMD_API_KEY to enable."
            ),
        }

    def fetch_observations(
        self,
        profile: DistrictSpatialProfile,
        start_date: datetime.date,
        end_date: datetime.date,
    ) -> SourceObservationBatch:
        if not self.api_key:
            raise RainfallSourceUnavailableError(
                "Official IMD District Rainfall API is unavailable: IMD_API_KEY is not configured "
                "(endpoint requires registered API credentials)."
            )

        try:
            resp = self._http_get(
                self.api_url,
                params={"id": profile.district_lgd_code},
                headers={"x-api-key": self.api_key, "Accept": "application/json"},
                timeout=self.timeout_seconds,
            )
        except Exception as exc:
            raise RainfallSourceUnavailableError(
                f"Failed to contact official IMD API: {exc}"
            ) from exc

        if resp.status_code in (401, 403):
            raise RainfallSourceUnavailableError(
                f"Official IMD API rejected authentication credentials (HTTP {resp.status_code})."
            )
        if resp.status_code != 200:
            raise RainfallSourceUnavailableError(
                f"Official IMD API returned unexpected status HTTP {resp.status_code}."
            )

        try:
            payload = resp.json()
        except Exception as exc:
            raise RainfallSourceUnavailableError(
                f"Official IMD API returned invalid JSON: {exc}"
            ) from exc

        # Parse standard IMD JSON array/dict entries carrying date and actual rainfall if available
        records = payload if isinstance(payload, list) else payload.get("data", [])
        daily_cell_values: Dict[str, Dict[int, Optional[float]]] = {}
        timestamps: List[str] = []
        for item in records:
            if not isinstance(item, dict):
                continue
            dt_raw = str(item.get("date") or item.get("Date") or "").strip()[:10]
            if not dt_raw:
                continue
            try:
                dt_obj = datetime.date.fromisoformat(dt_raw)
            except ValueError:
                continue
            if start_date <= dt_obj <= end_date:
                val = _sanitize_precip_value(
                    item.get("actual_rainfall_mm")
                    if "actual_rainfall_mm" in item
                    else item.get("Actual")
                )
                # Map district scalar across its weighted cells consistently
                daily_cell_values[dt_raw] = {c.grid_index: val for c in profile.cells}
                timestamps.append(dt_raw)

        if not timestamps:
            raise RainfallSourceUnavailableError(
                "Official IMD API response did not include daily rainfall series for the requested date window."
            )

        return SourceObservationBatch(
            source_id=self.source_id,
            source_name=self.source_name,
            operational_status="operational",
            freshness_status="near_real_time",
            is_official_imd=True,
            is_realtime_gauge=True,
            observation_timestamps=sorted(set(timestamps)),
            daily_cell_values=daily_cell_values,
            observation_basis="station_gauge_api",
            warnings=[],
        )


class IMDNetCDFAdapter(RainfallSourceAdapter):
    """
    Historical official IMD 0.25-degree gridded rainfall NetCDF adapter (2014–2023).
    Reuses `IMDNetCDFReader` from `aggregate_daily_rainfall.py`.
    """

    source_id = "imd_netcdf"
    source_name = "Official IMD 0.25-degree Gridded NetCDF Archive (RF25)"

    def __init__(self, nc_dirs: Optional[Sequence[str]] = None):
        ai_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
        env_dir = os.getenv("IMD_NETCDF_DIR", "").strip()
        default_dirs: List[str] = []
        if env_dir:
            default_dirs.append(env_dir)
        default_dirs.extend([
            os.path.join(ai_dir, "data", "raw"),
            r"C:\Users\Asus\Downloads",
        ])
        self.nc_dirs = list(nc_dirs) if nc_dirs is not None else default_dirs

    def _find_files_for_years(self, years: Sequence[int]) -> Dict[int, str]:
        year_map: Dict[int, str] = {}
        for y in years:
            for d in self.nc_dirs:
                if not d or not os.path.isdir(d):
                    continue
                matches = sorted(glob.glob(os.path.join(d, f"*{y}*.nc")))
                non_empty = [m for m in matches if os.path.getsize(m) > 0]
                if non_empty:
                    year_map[y] = non_empty[0]
                    break
        return year_map

    def describe_status(self) -> Dict[str, Any]:
        found = self._find_files_for_years(list(range(2014, 2027)))
        years = sorted(found.keys())
        return {
            "source_id": self.source_id,
            "source_name": self.source_name,
            "configured": len(years) > 0,
            "operational_status": "historical_only" if years else "unavailable",
            "available_years": years,
            "note": (
                f"Historical IMD NetCDF files detected for years {years[0]}–{years[-1]} (historical only)."
                if years
                else "No local IMD NetCDF files discovered."
            ),
        }

    def fetch_observations(
        self,
        profile: DistrictSpatialProfile,
        start_date: datetime.date,
        end_date: datetime.date,
    ) -> SourceObservationBatch:
        years = sorted({start_date.year, end_date.year})
        year_files = self._find_files_for_years(years)
        missing_years = [y for y in years if y not in year_files]
        if missing_years:
            raise RainfallSourceUnavailableError(
                f"Official IMD historical NetCDF archive does not cover year(s) {missing_years} "
                "(only historical years with downloaded RF25 *.nc files are available locally)."
            )

        daily_cell_values: Dict[str, Dict[int, Optional[float]]] = {}
        timestamps: List[str] = []

        for y in years:
            reader = IMDNetCDFReader(year_files[y])
            if reader.longitudes != INDIA_GRID_LONGITUDES or reader.latitudes != INDIA_GRID_LATITUDES:
                raise RainfallSourceError(
                    f"NetCDF spatial grid in '{year_files[y]}' does not match standard 0.25-degree India grid."
                )
            dates, grids, _ = reader.read_all_daily_records()
            for dt_str, grid in zip(dates, grids):
                dt_obj = datetime.date.fromisoformat(dt_str)
                if start_date <= dt_obj <= end_date:
                    cell_map: Dict[int, Optional[float]] = {}
                    for c in profile.cells:
                        raw_val = grid[c.grid_index]
                        cell_map[c.grid_index] = (
                            float(raw_val) if reader.is_valid_rainfall(raw_val) else None
                        )
                    daily_cell_values[dt_str] = cell_map
                    timestamps.append(dt_str)

        return SourceObservationBatch(
            source_id=self.source_id,
            source_name=self.source_name,
            operational_status="historical_only",
            freshness_status="historical",
            is_official_imd=True,
            is_realtime_gauge=False,
            observation_timestamps=sorted(set(timestamps)),
            daily_cell_values=daily_cell_values,
            observation_basis="gauge_calibrated_grid",
            warnings=[
                "Retrieved from historical official IMD 0.25-degree gridded NetCDF files (not live telemetry)."
            ],
        )


class OpenMeteoRainfallAdapter(RainfallSourceAdapter):
    """
    Accessible, automated near-real-time and historical daily gridded precipitation adapter
    using Open-Meteo HTTP JSON endpoints (`api.open-meteo.com` / `archive-api.open-meteo.com`).

    Queries the district polygon's exact 0.25-degree grid cell coordinates in IST (`Asia/Kolkata`).
    Clearly identifies data as gridded NWP/reanalysis precipitation rather than IMD surface gauges.
    """

    source_id = "open_meteo"
    source_name = "Open-Meteo Gridded Daily Precipitation (NWP Analysis / Reanalysis)"
    MAX_COORDS_PER_REQUEST = 25

    def __init__(
        self,
        forecast_url: Optional[str] = None,
        archive_url: Optional[str] = None,
        timeout_seconds: float = 12.0,
        http_get: Optional[Callable[..., Any]] = None,
        now_provider: Optional[Callable[[], datetime.datetime]] = None,
    ):
        self.forecast_url = (forecast_url or os.getenv("OPEN_METEO_FORECAST_URL") or "https://api.open-meteo.com/v1/forecast").strip()
        self.archive_url = (archive_url or os.getenv("OPEN_METEO_ARCHIVE_URL") or "https://archive-api.open-meteo.com/v1/archive").strip()
        self.timeout_seconds = timeout_seconds
        self._http_get = http_get or httpx.get
        self._now_provider = now_provider or (
            lambda: datetime.datetime.now(
                datetime.timezone(datetime.timedelta(hours=5, minutes=30))
            )
        )

    def describe_status(self) -> Dict[str, Any]:
        return {
            "source_id": self.source_id,
            "source_name": self.source_name,
            "configured": True,
            "operational_status": "operational_nrt_model",
            "note": (
                "Automated programmatic access enabled (no API key required). "
                "Provides near-real-time NWP daily precipitation_sum for recent days and ERA5/reanalysis for older dates."
            ),
        }

    def _select_endpoint(
        self,
        start_date: datetime.date,
        today_ist: datetime.date,
    ) -> Tuple[str, str]:
        age_days = (today_ist - start_date).days
        # Open-Meteo /v1/forecast retains ~90 recent past days cleanly; older windows use /v1/archive
        if age_days <= 85:
            return self.forecast_url, "near_real_time"
        return self.archive_url, "historical"

    def fetch_observations(
        self,
        profile: DistrictSpatialProfile,
        start_date: datetime.date,
        end_date: datetime.date,
    ) -> SourceObservationBatch:
        today_ist = datetime.datetime.now(
            datetime.timezone(datetime.timedelta(hours=5, minutes=30))
        ).date()
        endpoint_url, freshness = self._select_endpoint(start_date, today_ist)

        cells = list(profile.cells)
        if not cells:
            raise RainfallSourceUnavailableError("District spatial profile contains zero grid cells.")

        daily_cell_values: Dict[str, Dict[int, Optional[float]]] = {}
        seen_timestamps = set()
        warnings: List[str] = [
            "Open-Meteo supplies gridded weather-model / reanalysis precipitation estimates, "
            "not direct IMD surface rain-gauge station telemetry."
        ]
        if freshness == "near_real_time" and (today_ist - end_date).days <= 1:
            warnings.append(
                "Most recent day(s) rely on short-range NWP daily assimilation and may be subject to minor revision."
            )

        for offset in range(0, len(cells), self.MAX_COORDS_PER_REQUEST):
            chunk = cells[offset : offset + self.MAX_COORDS_PER_REQUEST]
            lat_param = ",".join(f"{c.lat:.4f}" for c in chunk)
            lon_param = ",".join(f"{c.lon:.4f}" for c in chunk)
            params = {
                "latitude": lat_param,
                "longitude": lon_param,
                "daily": "precipitation_sum",
                "start_date": start_date.isoformat(),
                "end_date": end_date.isoformat(),
                "timezone": "Asia/Kolkata",
            }

            try:
                resp = self._http_get(endpoint_url, params=params, timeout=self.timeout_seconds)
            except Exception as exc:
                raise RainfallSourceUnavailableError(
                    f"Unable to connect to Open-Meteo precipitation endpoint: {exc}"
                ) from exc

            if resp.status_code != 200:
                raise RainfallSourceUnavailableError(
                    f"Open-Meteo endpoint returned HTTP {resp.status_code}."
                )

            try:
                raw_json = resp.json()
            except Exception as exc:
                raise RainfallSourceUnavailableError(
                    f"Open-Meteo endpoint returned malformed JSON: {exc}"
                ) from exc

            # Open-Meteo returns a dict for 1 coordinate, or a list of dicts for multiple coordinates
            entries = [raw_json] if isinstance(raw_json, dict) else raw_json
            if not isinstance(entries, list) or len(entries) != len(chunk):
                raise RainfallSourceUnavailableError(
                    "Open-Meteo response coordinate count mismatch."
                )

            for cell, loc_obj in zip(chunk, entries):
                daily_units = (loc_obj or {}).get("daily_units") or {}
                precip_unit = daily_units.get("precipitation_sum")
                if precip_unit is not None and str(precip_unit).lower() != "mm":
                    raise RainfallSourceUnavailableError(
                        f"Open-Meteo returned unexpected precipitation unit '{precip_unit}' (expected 'mm')."
                    )
                daily = (loc_obj or {}).get("daily") or {}
                times = daily.get("time") or []
                precip = daily.get("precipitation_sum") or []
                if len(times) != len(precip):
                    raise RainfallSourceUnavailableError(
                        "Open-Meteo returned mismatched time/precipitation array lengths."
                    )
                for dt_str, raw_val in zip(times, precip):
                    seen_timestamps.add(dt_str)
                    daily_cell_values.setdefault(dt_str, {})[cell.grid_index] = _sanitize_precip_value(raw_val)

        obs_basis = "nwp_model_analysis" if freshness == "near_real_time" else "historical_reanalysis"
        sorted_ts = sorted(seen_timestamps)
        latest_ts = f"{sorted_ts[-1]}T23:59:59+05:30" if sorted_ts else None
        return SourceObservationBatch(
            source_id=self.source_id,
            source_name=self.source_name,
            operational_status="operational_nrt_model",
            freshness_status=freshness,
            is_official_imd=False,
            is_realtime_gauge=False,
            observation_timestamps=sorted_ts,
            daily_cell_values=daily_cell_values,
            observation_basis=obs_basis,
            warnings=warnings,
            latest_observation_timestamp=latest_ts,
        )

    def fetch_observations_imd_0830_ist(
        self,
        profile: DistrictSpatialProfile,
        start_date: datetime.date,
        end_date: datetime.date,
    ) -> SourceObservationBatch:
        """
        Retrieves Open-Meteo hourly precipitation (`Asia/Kolkata`) and aggregates
        each IMD daily rainfall date D over `[D-1 09:00 .. D 08:00]` (representing
        the 24-hour window ending 08:30 IST on D, matching IMD training definitions).

        Strictly enforces `D 08:30 IST <= current IST time` so incomplete today
        windows or future NWP forecast hours are never treated as observed rainfall.
        """
        ist_tz = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
        now_ist = self._now_provider().astimezone(ist_tz)
        today_ist = now_ist.date()

        query_start = start_date - datetime.timedelta(days=1)
        endpoint_url, freshness = self._select_endpoint(query_start, today_ist)

        cells = list(profile.cells)
        if not cells:
            raise RainfallSourceUnavailableError("District spatial profile contains zero grid cells.")

        warnings: List[str] = [
            "Open-Meteo supplies gridded weather-model / reanalysis precipitation estimates "
            "(aligned to IMD 08:30 IST 24h daily windows via hourly sums), not direct IMD surface gauge telemetry."
        ]

        # Build target IMD dates whose 08:30 IST boundary has actually completed
        completed_dates: List[datetime.date] = []
        incomplete_dates: List[str] = []
        cur = start_date
        while cur <= end_date:
            cutoff_0830 = datetime.datetime(cur.year, cur.month, cur.day, 8, 30, 0, tzinfo=ist_tz)
            if cutoff_0830 <= now_ist:
                completed_dates.append(cur)
            else:
                incomplete_dates.append(cur.isoformat())
            cur += datetime.timedelta(days=1)

        if incomplete_dates:
            warnings.append(
                f"Daily 08:30 IST rainfall window(s) for {', '.join(incomplete_dates)} have not completed as of "
                f"{now_ist.isoformat()}; future forecast hours are never substituted for observations."
            )

        if not completed_dates:
            return SourceObservationBatch(
                source_id=self.source_id,
                source_name=self.source_name,
                operational_status="operational_nrt_model",
                freshness_status=freshness,
                is_official_imd=False,
                is_realtime_gauge=False,
                observation_timestamps=[],
                daily_cell_values={},
                observation_basis="nwp_model_analysis" if freshness == "near_real_time" else "historical_reanalysis",
                warnings=warnings,
                latest_observation_timestamp=None,
            )

        # Map each completed IMD date -> its 24 required hourly slot strings
        expected_slots_by_date: Dict[str, List[str]] = {}
        for d_obj in completed_dates:
            prev_day = d_obj - datetime.timedelta(days=1)
            slots = [f"{prev_day.isoformat()}T{h:02d}:00" for h in range(9, 24)]
            slots.extend(f"{d_obj.isoformat()}T{h:02d}:00" for h in range(0, 9))
            expected_slots_by_date[d_obj.isoformat()] = slots

        fetch_end = completed_dates[-1]
        daily_cell_values: Dict[str, Dict[int, Optional[float]]] = {
            d.isoformat(): {} for d in completed_dates
        }

        for offset in range(0, len(cells), self.MAX_COORDS_PER_REQUEST):
            chunk = cells[offset : offset + self.MAX_COORDS_PER_REQUEST]
            params = {
                "latitude": ",".join(f"{c.lat:.4f}" for c in chunk),
                "longitude": ",".join(f"{c.lon:.4f}" for c in chunk),
                "hourly": "precipitation",
                "start_date": query_start.isoformat(),
                "end_date": fetch_end.isoformat(),
                "timezone": "Asia/Kolkata",
            }
            try:
                resp = self._http_get(endpoint_url, params=params, timeout=self.timeout_seconds)
            except Exception as exc:
                raise RainfallSourceUnavailableError(
                    f"Unable to connect to Open-Meteo precipitation endpoint: {exc}"
                ) from exc

            if resp.status_code != 200:
                raise RainfallSourceUnavailableError(
                    f"Open-Meteo endpoint returned HTTP {resp.status_code}."
                )

            try:
                raw_json = resp.json()
            except Exception as exc:
                raise RainfallSourceUnavailableError(
                    f"Open-Meteo endpoint returned malformed JSON: {exc}"
                ) from exc

            entries = [raw_json] if isinstance(raw_json, dict) else raw_json
            if not isinstance(entries, list) or len(entries) != len(chunk):
                raise RainfallSourceUnavailableError(
                    "Open-Meteo response coordinate count mismatch."
                )

            for cell, loc_obj in zip(chunk, entries):
                hourly_units = (loc_obj or {}).get("hourly_units") or {}
                precip_unit = hourly_units.get("precipitation")
                if precip_unit is not None and str(precip_unit).lower() != "mm":
                    raise RainfallSourceUnavailableError(
                        f"Open-Meteo returned unexpected precipitation unit '{precip_unit}' (expected 'mm')."
                    )
                hourly = (loc_obj or {}).get("hourly") or {}
                times = hourly.get("time") or []
                precip = hourly.get("precipitation") or []
                if len(times) != len(precip):
                    raise RainfallSourceUnavailableError(
                        "Open-Meteo returned mismatched hourly time/precipitation array lengths."
                    )
                slot_map = {
                    str(t)[:16]: _sanitize_precip_value(v)
                    for t, v in zip(times, precip)
                }
                for d_str, req_slots in expected_slots_by_date.items():
                    vals = [slot_map.get(s) for s in req_slots]
                    if any(v is None for v in vals):
                        daily_cell_values[d_str][cell.grid_index] = None
                    else:
                        daily_cell_values[d_str][cell.grid_index] = round(float(sum(vals)), 4)

        sorted_ts = [d.isoformat() for d in completed_dates]
        latest_ts = f"{sorted_ts[-1]}T08:30:00+05:30" if sorted_ts else None
        obs_basis = "nwp_model_analysis" if freshness == "near_real_time" else "historical_reanalysis"
        return SourceObservationBatch(
            source_id=self.source_id,
            source_name=self.source_name,
            operational_status="operational_nrt_model",
            freshness_status=freshness,
            is_official_imd=False,
            is_realtime_gauge=False,
            observation_timestamps=sorted_ts,
            daily_cell_values=daily_cell_values,
            observation_basis=obs_basis,
            warnings=warnings,
            latest_observation_timestamp=latest_ts,
        )
