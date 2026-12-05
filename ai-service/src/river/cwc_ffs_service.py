"""
CWC Flood Forecasting System (FFS) River-Level Telemetry Service for Assam
========================================================================
Retrieves live and recent hourly/sub-daily river water level observations
(`datatypeCode = "HHS"`, meters) from the official Central Water Commission
Flood Forecasting portal (`https://ffs.india-water.gov.in`) for the 19
supported Assam districts, using the exact same station-to-district geometry
and warning/danger thresholds used during `assam_binary_48h_v1` training.

For historical dates within the local verified archive (`<= 2023-12-31`),
reads `ai-service/data/raw/assam/cwc_ffs/riverlevel_daily.csv`.
For dates after `2023-12-31`, queries the live CWC FFS API (`ffs.india-water.gov.in`)
and never substitutes historical files as live feeds.
"""

from __future__ import annotations

import datetime as dt
import json
import logging
import math
import os
import sys
import threading
from collections import defaultdict
from typing import Any, Callable, Dict, List, Optional, Tuple

import httpx
import numpy as np

RIVER_DIR = os.path.dirname(os.path.abspath(__file__))
SRC_DIR = os.path.abspath(os.path.join(RIVER_DIR, ".."))
AI_SERVICE_DIR = os.path.abspath(os.path.join(SRC_DIR, ".."))
DATA_PROC_DIR = os.path.join(AI_SERVICE_DIR, "src", "data_processing")

for _p in (SRC_DIR, DATA_PROC_DIR):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from build_assam_binary_flood_dataset import (  # noqa: E402
    ASSAM_19_DISTRICTS,
    END_DATE as ARCHIVE_END_DATE,
    START_DATE as ARCHIVE_START_DATE,
    load_cwc_ffs_assam_data,
)

logger = logging.getLogger(__name__)

IST_TZ = dt.timezone(dt.timedelta(hours=5, minutes=30))
DEFAULT_CWC_FFS_ENTRY_URL = (
    "https://ffs.india-water.gov.in/iam/api/new-entry-data/specification/sorted-page"
)
DEFAULT_LIVE_CACHE_WINDOW_DAYS = 10
DEFAULT_REFRESH_INTERVAL_SECONDS = 3600


class CwcFfsSourceError(RuntimeError):
    """Base error for CWC FFS river telemetry retrieval."""


class CwcFfsSourceUnavailableError(CwcFfsSourceError):
    """Raised when the official CWC FFS API is unreachable or returns invalid payloads."""


def _ist_now() -> dt.datetime:
    return dt.datetime.now(IST_TZ)


def _ist_today() -> dt.date:
    return _ist_now().date()


def _parse_finite_float(val: Any) -> Optional[float]:
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, str) and val.strip() == "":
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(num):
        return None
    return num


def _remove_isolated_telemetry_spikes(
    station_daily: Dict[str, Dict[dt.date, Dict[str, float]]],
) -> int:
    """
    Removes isolated 1-day telemetry spikes (>= 4.0 m jump up and >= 4.0 m drop next day),
    matching `load_cwc_ffs_assam_data` in `build_assam_binary_flood_dataset.py`.
    """
    removed = 0
    for day_map in station_daily.values():
        spike_dates = []
        for d, v in day_map.items():
            prev_v = day_map.get(d - dt.timedelta(days=1))
            next_v = day_map.get(d + dt.timedelta(days=1))
            if prev_v is not None and next_v is not None:
                if (v["max"] - prev_v["max"]) >= 4.0 and (v["max"] - next_v["max"]) >= 4.0:
                    spike_dates.append(d)
        for sd in spike_dates:
            del day_map[sd]
            removed += 1
    return removed


class CwcFfsRiverService:
    """
    Unified historical-archive + live-API CWC FFS river-level service for the
    19 thresholded Assam districts.
    """

    SOURCE_ID_ARCHIVE = "cwc_ffs_daily_archive"
    SOURCE_ID_LIVE = "cwc_ffs_live_api"

    def __init__(
        self,
        ffs_dir: Optional[str] = None,
        api_url: Optional[str] = None,
        timeout_seconds: float = 15.0,
        refresh_interval_seconds: Optional[int] = None,
        http_get: Optional[Callable[..., Any]] = None,
        now_provider: Optional[Callable[[], dt.datetime]] = None,
    ) -> None:
        self.ffs_dir = ffs_dir or os.path.join(AI_SERVICE_DIR, "data", "raw", "assam", "cwc_ffs")
        self.api_url = (
            api_url
            or os.getenv("CWC_FFS_API_URL")
            or DEFAULT_CWC_FFS_ENTRY_URL
        ).strip()
        self.timeout_seconds = timeout_seconds

        raw_interval = os.getenv("ASSAM_48H_REFRESH_INTERVAL_SECONDS")
        if refresh_interval_seconds is not None:
            self.refresh_interval_seconds = max(60, int(refresh_interval_seconds))
        elif raw_interval and raw_interval.strip().isdigit():
            self.refresh_interval_seconds = max(60, int(raw_interval.strip()))
        else:
            self.refresh_interval_seconds = DEFAULT_REFRESH_INTERVAL_SECONDS

        self._http_get = http_get or httpx.get
        self._now_provider = now_provider or _ist_now

        self._meta_lock = threading.Lock()
        self._cache_lock = threading.Lock()
        self._loaded = False

        self._dist_stations: Dict[str, List[Dict[str, Any]]] = {}
        self._archive_station_daily: Dict[str, Dict[dt.date, Dict[str, float]]] = {}
        self._archive_audit: Dict[str, Any] = {}
        self._all_station_codes: List[str] = []

        # Live rolling cache across all 33 thresholded Assam stations
        self._live_station_daily: Dict[str, Dict[dt.date, Dict[str, float]]] = {}
        self._live_latest_ts_by_station: Dict[str, str] = {}
        self._live_window_start: Optional[dt.date] = None
        self._live_window_end: Optional[dt.date] = None
        self._live_last_refresh_utc: Optional[dt.datetime] = None
        self._live_last_error: Optional[str] = None

    def _ensure_loaded(self) -> None:
        with self._meta_lock:
            if self._loaded:
                return
            if not os.path.isdir(self.ffs_dir):
                self._loaded = True
                return
            dist_stations, station_daily, audit = load_cwc_ffs_assam_data(self.ffs_dir)
            self._dist_stations = dist_stations
            self._archive_station_daily = station_daily
            self._archive_audit = audit
            self._all_station_codes = sorted(
                {st["station_code"] for sts in dist_stations.values() for st in sts}
            )
            self._loaded = True

    def get_district_stations(self, dkey: str) -> List[Dict[str, Any]]:
        self._ensure_loaded()
        return list(self._dist_stations.get(dkey, []))

    def _fetch_ffs_hhs_window(
        self,
        station_codes: List[str],
        start_date: dt.date,
        end_date: dt.date,
        now_ist: dt.datetime,
    ) -> Tuple[Dict[str, Dict[dt.date, Dict[str, float]]], Dict[str, str], int]:
        """
        Queries `ffs.india-water.gov.in` `new-entry-data` for `datatypeCode = "HHS"`
        across `station_codes` in `[start_date, end_date]` strictly `<= now_ist`.
        """
        if not station_codes:
            return {}, {}, 0

        spec = {
            "where": {
                "where": {
                    "expression": {
                        "fieldName": "id.stationCode",
                        "operator": "in",
                        "value": ",".join(station_codes),
                        "valueIsRelationField": False,
                    }
                },
                "and": {
                    "expression": {
                        "fieldName": "id.datatypeCode",
                        "operator": "eq",
                        "value": "HHS",
                        "valueIsRelationField": False,
                    }
                },
            },
            "and": {
                "expression": {
                    "fieldName": "id.dataTime",
                    "operator": "btn",
                    "value": f"{start_date.isoformat()}T00:00:00,{end_date.isoformat()}T23:59:59",
                    "valueIsRelationField": False,
                }
            },
        }
        sort_criteria = {"sortOrderDtos": [{"sortDirection": "ASC", "field": "id.dataTime"}]}

        all_rows: List[Dict[str, Any]] = []
        page = 0
        page_size = 1000
        max_pages = 20

        while page < max_pages:
            try:
                resp = self._http_get(
                    self.api_url,
                    params={
                        "specification": json.dumps(spec),
                        "page-number": page,
                        "page-size": page_size,
                        "sort-criteria": json.dumps(sort_criteria),
                    },
                    timeout=self.timeout_seconds,
                )
            except Exception as exc:
                raise CwcFfsSourceUnavailableError(
                    f"Failed to contact official CWC FFS API: {exc}"
                ) from exc

            if resp.status_code != 200:
                raise CwcFfsSourceUnavailableError(
                    f"Official CWC FFS API returned HTTP {resp.status_code}."
                )

            try:
                batch = resp.json()
            except Exception as exc:
                raise CwcFfsSourceUnavailableError(
                    f"Official CWC FFS API returned malformed JSON: {exc}"
                ) from exc

            if not isinstance(batch, list):
                raise CwcFfsSourceUnavailableError(
                    "Official CWC FFS API returned unexpected non-list payload."
                )

            all_rows.extend(batch)
            if len(batch) < page_size:
                break
            page += 1

        raw_vals: Dict[str, Dict[dt.date, List[float]]] = defaultdict(lambda: defaultdict(list))
        latest_ts_by_station: Dict[str, dt.datetime] = {}

        # Compare against naive IST clock because CWC FFS `id.dataTime` is naive IST (`YYYY-MM-DDTHH:MM:SS`)
        now_ist_naive = now_ist.astimezone(IST_TZ).replace(tzinfo=None)
        allowed_codes = set(station_codes)

        for row in all_rows:
            if not isinstance(row, dict):
                continue
            row_id = row.get("id") or {}
            sc = str(row.get("stationCode") or row_id.get("stationCode") or "").strip()
            if sc not in allowed_codes:
                continue
            dt_raw = str(row_id.get("dataTime") or "").strip()
            if not dt_raw:
                continue
            try:
                obs_dt = dt.datetime.fromisoformat(dt_raw[:19])
            except ValueError:
                continue

            obs_date = obs_dt.date()
            if obs_date < start_date or obs_date > end_date or obs_dt > now_ist_naive:
                continue

            fval = _parse_finite_float(row.get("dataValue"))
            if fval is None:
                continue

            raw_vals[sc][obs_date].append(fval)
            prev_ts = latest_ts_by_station.get(sc)
            if prev_ts is None or obs_dt > prev_ts:
                latest_ts_by_station[sc] = obs_dt

        station_daily: Dict[str, Dict[dt.date, Dict[str, float]]] = {}
        for sc, day_map in raw_vals.items():
            station_daily[sc] = {
                d: {
                    "mean": float(np.mean(vals)),
                    "min": float(min(vals)),
                    "max": float(max(vals)),
                }
                for d, vals in day_map.items()
                if vals
            }

        spikes_removed = _remove_isolated_telemetry_spikes(station_daily)
        latest_iso_by_station = {
            sc: ts.replace(tzinfo=IST_TZ).isoformat()
            for sc, ts in latest_ts_by_station.items()
        }
        return station_daily, latest_iso_by_station, spikes_removed

    def refresh_live_cache(self, force: bool = False) -> Dict[str, Any]:
        """
        Refreshes the rolling live CWC FFS telemetry cache across all 33 thresholded
        stations in the 19 supported Assam districts.
        """
        self._ensure_loaded()
        now_ist = self._now_provider().astimezone(IST_TZ)
        now_utc = dt.datetime.now(dt.timezone.utc)

        with self._cache_lock:
            if (
                not force
                and self._live_last_refresh_utc is not None
                and (now_utc - self._live_last_refresh_utc).total_seconds()
                < self.refresh_interval_seconds
                and self._live_window_end == now_ist.date()
            ):
                return self.describe_status()

        window_end = now_ist.date()
        window_start = window_end - dt.timedelta(days=DEFAULT_LIVE_CACHE_WINDOW_DAYS)

        try:
            station_daily, latest_iso, spikes_removed = self._fetch_ffs_hhs_window(
                self._all_station_codes,
                window_start,
                window_end,
                now_ist,
            )
        except CwcFfsSourceUnavailableError as exc:
            with self._cache_lock:
                self._live_last_error = str(exc)
            raise

        with self._cache_lock:
            self._live_station_daily = station_daily
            self._live_latest_ts_by_station = latest_iso
            self._live_window_start = window_start
            self._live_window_end = window_end
            self._live_last_refresh_utc = now_utc
            self._live_last_error = None
            logger.info(
                "Refreshed CWC FFS live telemetry cache: %d active Assam stations, spikes_removed=%d",
                len(latest_iso),
                spikes_removed,
            )

        return self.describe_status()

    def get_station_daily_for_cutoff(
        self,
        dkey: str,
        prediction_date: dt.date,
        max_staleness_days: int = 3,
    ) -> Dict[str, Any]:
        """
        Returns `{stations, station_daily, source_meta, freshness_meta, warnings}`
        strictly `<= prediction_date` (and `<= now_ist`).
        """
        self._ensure_loaded()
        stations = self.get_district_stations(dkey)
        station_codes = [s["station_code"] for s in stations]

        if prediction_date <= ARCHIVE_END_DATE:
            return {
                "stations": stations,
                "station_daily": self._archive_station_daily,
                "source_meta": {
                    "source_id": self.SOURCE_ID_ARCHIVE,
                    "source_name": (
                        f"CWC Flood Forecasting Stations Daily Archive "
                        f"({ARCHIVE_START_DATE.isoformat()} to {ARCHIVE_END_DATE.isoformat()})"
                    ),
                    "is_live_feed": False,
                    "thresholded_stations_in_district": len(stations),
                },
                "river_freshness": "historical_archive_cutoff_day",
                "latest_observation_timestamp": None,
                "cache_refreshed_at_utc": None,
                "warnings": [],
            }

        now_ist = self._now_provider().astimezone(IST_TZ)
        now_utc = dt.datetime.now(dt.timezone.utc)
        req_start = prediction_date - dt.timedelta(days=max_staleness_days + 4)
        req_end = prediction_date

        # Use rolling cache when the requested window fits cleanly inside it
        use_cache = False
        with self._cache_lock:
            cache_valid = (
                self._live_last_refresh_utc is not None
                and (now_utc - self._live_last_refresh_utc).total_seconds()
                < self.refresh_interval_seconds
                and self._live_window_start is not None
                and self._live_window_end is not None
                and req_start >= self._live_window_start
                and req_end <= self._live_window_end
            )
            if cache_valid:
                use_cache = True
                station_daily = self._live_station_daily
                latest_ts_map = dict(self._live_latest_ts_by_station)
                refreshed_at = self._live_last_refresh_utc.isoformat()

        if not use_cache:
            # If querying current/recent window, refresh the shared 33-station cache in 1 call
            if req_start >= (now_ist.date() - dt.timedelta(days=DEFAULT_LIVE_CACHE_WINDOW_DAYS)) and req_end <= now_ist.date():
                self.refresh_live_cache(force=True)
                with self._cache_lock:
                    station_daily = self._live_station_daily
                    latest_ts_map = dict(self._live_latest_ts_by_station)
                    refreshed_at = (
                        self._live_last_refresh_utc.isoformat()
                        if self._live_last_refresh_utc
                        else now_utc.isoformat()
                    )
            else:
                # Historical post-2023 date outside recent 10-day window: query exact cutoff range
                station_daily, latest_ts_map, _ = self._fetch_ffs_hhs_window(
                    station_codes,
                    req_start,
                    req_end,
                    now_ist,
                )
                refreshed_at = now_utc.isoformat()

        dist_latest_ts = [
            latest_ts_map[sc]
            for sc in station_codes
            if sc in latest_ts_map
            and dt.date.fromisoformat(latest_ts_map[sc][:10]) <= prediction_date
        ]
        # If cache contained newer timestamps after an earlier requested cutoff_date, derive <= prediction_date date
        latest_obs_ts = max(dist_latest_ts) if dist_latest_ts else None
        if latest_obs_ts is None:
            cand_dates = [
                d
                for sc in station_codes
                for d in station_daily.get(sc, {}).keys()
                if req_start <= d <= prediction_date
            ]
            if cand_dates:
                latest_obs_ts = max(cand_dates).isoformat()

        is_recent = (now_ist.date() - prediction_date).days <= DEFAULT_LIVE_CACHE_WINDOW_DAYS
        return {
            "stations": stations,
            "station_daily": station_daily,
            "source_meta": {
                "source_id": self.SOURCE_ID_LIVE,
                "source_name": "Official CWC Flood Forecasting System Live API (ffs.india-water.gov.in)",
                "datatype_code": "HHS",
                "is_live_feed": True,
                "thresholded_stations_in_district": len(stations),
                "active_stations_with_live_data": len(
                    [sc for sc in station_codes if sc in station_daily and station_daily[sc]]
                ),
            },
            "river_freshness": "live_telemetry" if is_recent else "historical_cwc_ffs_api",
            "latest_observation_timestamp": latest_obs_ts,
            "cache_refreshed_at_utc": refreshed_at,
            "warnings": [],
        }

    def describe_status(self) -> Dict[str, Any]:
        self._ensure_loaded()
        with self._cache_lock:
            latest_ts = (
                max(self._live_latest_ts_by_station.values())
                if self._live_latest_ts_by_station
                else None
            )
            districts_with_live = 0
            for dkey in ASSAM_19_DISTRICTS:
                codes = [s["station_code"] for s in self._dist_stations.get(dkey, [])]
                if any(sc in self._live_latest_ts_by_station for sc in codes):
                    districts_with_live += 1

            return {
                "source_id": self.SOURCE_ID_LIVE,
                "source_name": "Official CWC Flood Forecasting System Live API (ffs.india-water.gov.in)",
                "api_url": self.api_url,
                "datatype_code": "HHS",
                "supported_districts_count": len(ASSAM_19_DISTRICTS),
                "districts_with_live_telemetry": districts_with_live,
                "thresholded_stations_total": len(self._all_station_codes),
                "active_live_stations_count": len(self._live_latest_ts_by_station),
                "latest_observation_timestamp_ist": latest_ts,
                "cache_window_start": self._live_window_start.isoformat() if self._live_window_start else None,
                "cache_window_end": self._live_window_end.isoformat() if self._live_window_end else None,
                "cache_last_refreshed_utc": (
                    self._live_last_refresh_utc.isoformat()
                    if self._live_last_refresh_utc
                    else None
                ),
                "refresh_interval_seconds": self.refresh_interval_seconds,
                "last_error": self._live_last_error,
                "historical_archive_coverage": f"{ARCHIVE_START_DATE.isoformat()} to {ARCHIVE_END_DATE.isoformat()}",
            }
