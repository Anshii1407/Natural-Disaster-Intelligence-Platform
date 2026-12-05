"""
NDIP Phase 5 — District-Level Near-Real-Time Rainfall Processing & Feature Service
===================================================================================
Retrieves actual daily rainfall observations via pluggable source adapters,
aggregates across verified district boundaries using exact Sutherland-Hodgman +
Shoelace area weights, and computes the exact strictly pre-event cumulative
rainfall features expected by the Flood Severity Classification model:

  - pre_event_rainfall_prev_1d_mm   : [t-1]
  - pre_event_rainfall_prev_3d_mm   : sum([t-3 .. t-1])
  - pre_event_rainfall_prev_5d_mm   : sum([t-5 .. t-1])
  - pre_event_rainfall_prev_7d_mm   : sum([t-7 .. t-1])
  - pre_event_rainfall_prev_10d_mm  : sum([t-10 .. t-1])
  - event_month                     : assessment_date.month (1..12)

Missing calendar days or missing/invalid rainfall values are NEVER defaulted to 0.
"""

import datetime
import math
import os
import sys
from typing import Any, Dict, List, Optional, Tuple

DATA_PROC_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "data_processing")
)
if DATA_PROC_DIR not in sys.path:
    sys.path.insert(0, DATA_PROC_DIR)

from aggregate_daily_rainfall import compute_strictly_pre_event_window  # noqa: E402
from .adapters import (
    IMDNetCDFAdapter,
    IMDRestApiAdapter,
    OpenMeteoRainfallAdapter,
    RainfallSourceAdapter,
    RainfallSourceError,
    RainfallSourceUnavailableError,
    SourceObservationBatch,
)
from .district_registry import (
    DistrictBoundaryError,
    DistrictSpatialProfile,
    DistrictSpatialRegistry,
)


def _ist_today() -> datetime.date:
    return datetime.datetime.now(
        datetime.timezone(datetime.timedelta(hours=5, minutes=30))
    ).date()


class RainfallPipelineService:
    """Orchestrates source selection, spatial aggregation, validation, and pre-event features."""

    FEATURE_WINDOWS = (1, 3, 5, 7, 10)
    COVERAGE_VALID_THRESHOLD = 0.95

    def __init__(
        self,
        registry: Optional[DistrictSpatialRegistry] = None,
        adapters: Optional[Dict[str, RainfallSourceAdapter]] = None,
        default_source_mode: Optional[str] = None,
    ):
        self.registry = registry or DistrictSpatialRegistry()
        self.adapters: Dict[str, RainfallSourceAdapter] = adapters or {
            "imd_api": IMDRestApiAdapter(),
            "imd_netcdf": IMDNetCDFAdapter(),
            "open_meteo": OpenMeteoRainfallAdapter(),
        }
        self.default_source_mode = (
            default_source_mode or os.getenv("RAINFALL_SOURCE_MODE") or "auto"
        ).strip().lower()

    def list_sources_status(self) -> List[Dict[str, Any]]:
        return [adapter.describe_status() for adapter in self.adapters.values()]

    def _select_adapter_chain(
        self,
        requested_source: Optional[str],
        assessment_date: datetime.date,
    ) -> List[RainfallSourceAdapter]:
        mode = (requested_source or self.default_source_mode or "auto").strip().lower()
        if mode != "auto":
            if mode not in self.adapters:
                raise ValueError(
                    f"Unsupported rainfall source '{mode}'. Choose from: auto, {', '.join(self.adapters.keys())}."
                )
            return [self.adapters[mode]]

        today_ist = _ist_today()
        chain: List[RainfallSourceAdapter] = []
        # 1. Always prefer official IMD API first if IMD_API_KEY is configured
        imd_api = self.adapters.get("imd_api")
        if imd_api and imd_api.describe_status().get("configured"):
            chain.append(imd_api)

        # 2. For historical dates where local official IMD NetCDF files exist, prefer official IMD archive
        imd_nc = self.adapters.get("imd_netcdf")
        if imd_nc and assessment_date <= today_ist - datetime.timedelta(days=1):
            avail_years = set(imd_nc.describe_status().get("available_years") or [])
            req_start = assessment_date - datetime.timedelta(days=10)
            req_end = assessment_date - datetime.timedelta(days=1)
            if req_start.year in avail_years and req_end.year in avail_years:
                chain.append(imd_nc)

        # 3. Near-real-time / fallback open gridded source (Open-Meteo)
        if "open_meteo" in self.adapters:
            chain.append(self.adapters["open_meteo"])

        return chain

    @classmethod
    def _aggregate_district_day(
        cls,
        profile: DistrictSpatialProfile,
        cell_values: Dict[int, Optional[float]],
    ) -> Tuple[Optional[float], int, float, str]:
        """Area-weighted district rainfall over valid cells only; matches aggregate_daily_rainfall.py."""
        valid_area = 0.0
        weighted_sum = 0.0
        valid_cells_count = 0

        for cell in profile.cells:
            rf = cell_values.get(cell.grid_index)
            if rf is not None:
                valid_cells_count += 1
                valid_area += cell.area_weight
                weighted_sum += cell.area_weight * rf

        cov_ratio = (valid_area / profile.total_polygon_area) if profile.total_polygon_area > 0 else 0.0
        if cov_ratio >= cls.COVERAGE_VALID_THRESHOLD:
            status = "VALID"
        elif cov_ratio > 0.0 and valid_area > 0.0:
            status = "PARTIAL_COVERAGE"
        else:
            status = "NO_DATA"

        r1 = None if status == "NO_DATA" else round(weighted_sum / valid_area, 4)
        return r1, valid_cells_count, round(cov_ratio, 4), status

    def get_district_rainfall_features(
        self,
        district_lgd_code: str,
        assessment_date_str: Optional[str] = None,
        state_code: Optional[str] = None,
        source: Optional[str] = None,
    ) -> Dict[str, Any]:
        today_ist = _ist_today()
        if assessment_date_str and assessment_date_str.strip():
            try:
                assessment_date = datetime.date.fromisoformat(assessment_date_str.strip())
            except ValueError as exc:
                raise ValueError(
                    f"Invalid assessment_date '{assessment_date_str}'. Expected YYYY-MM-DD."
                ) from exc
        else:
            assessment_date = today_ist

        if assessment_date > today_ist:
            raise ValueError(
                f"assessment_date '{assessment_date.isoformat()}' cannot be in the future "
                f"(current IST date: {today_ist.isoformat()})."
            )

        # Strictly pre-event observation window [t-10 .. t-1] matching model training cutoff
        window_start = assessment_date - datetime.timedelta(days=10)
        window_end = assessment_date - datetime.timedelta(days=1)

        try:
            profile = self.registry.get_spatial_profile(district_lgd_code, state_code=state_code)
        except DistrictBoundaryError as boundary_exc:
            # Preserve district identity and honestly report boundary limitation instead of fabricating
            meta = self.registry.get_district_metadata(district_lgd_code, state_code=state_code)
            return {
                "district_name": meta["district_name"],
                "state_name": meta["state_name"],
                "district_lgd_code": meta["district_lgd_code"],
                "state_code": meta["state_code"],
                "assessment_date": assessment_date.isoformat(),
                "retrieved_at_utc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
                "observation_window": {
                    "start_date": window_start.isoformat(),
                    "end_date": window_end.isoformat(),
                    "cutoff_policy": "Strictly pre-event calendar days [t-10 .. t-1]; target date t excluded.",
                },
                "observation_timestamps": [],
                "daily_observations": [],
                "calculated_features": {
                    "pre_event_rainfall_prev_1d_mm": None,
                    "pre_event_rainfall_prev_3d_mm": None,
                    "pre_event_rainfall_prev_5d_mm": None,
                    "pre_event_rainfall_prev_7d_mm": None,
                    "pre_event_rainfall_prev_10d_mm": None,
                    "event_month": assessment_date.month,
                },
                "data_source": {
                    "source_id": "none",
                    "source_name": "Unavailable due to missing polygon boundary",
                    "operational_status": "boundary_unavailable",
                    "observation_basis": "unavailable",
                    "is_direct_gauge_observation": False,
                    "spatial_aggregation_method": self.registry.SPATIAL_METHOD,
                },
                "data_freshness": "unavailable",
                "coverage_status": boundary_exc.status_code,
                "missing_data_warnings": [str(boundary_exc)],
                "suitable_for_model": False,
                "model_compatibility_note": (
                    "Existing model predicts conditional flood severity (Flood vs Severe Flood) "
                    "given an active flood event and requires all 5 complete pre-event rainfall windows."
                ),
            }

        adapter_chain = self._select_adapter_chain(source, assessment_date)
        batch: Optional[SourceObservationBatch] = None
        fallback_warnings: List[str] = []

        for adapter in adapter_chain:
            try:
                batch = adapter.fetch_observations(profile, window_start, window_end)
                break
            except RainfallSourceUnavailableError as exc:
                fallback_warnings.append(f"{adapter.source_id} unavailable: {exc}")

        if batch is None:
            raise RainfallSourceUnavailableError(
                "; ".join(fallback_warnings) if fallback_warnings else "No rainfall source could be reached."
            )

        # Build exact consecutive calendar date list [t-10 .. t-1] + placeholder t for reuse of compute_strictly_pre_event_window
        expected_dates = [window_start + datetime.timedelta(days=offset) for offset in range(10)]
        date_objs_with_t = expected_dates + [assessment_date]
        daily_series: List[Optional[float]] = []
        daily_observations: List[Dict[str, Any]] = []
        missing_dates: List[str] = []
        partial_dates: List[str] = []

        for dt_obj in expected_dates:
            dt_str = dt_obj.isoformat()
            cell_vals = batch.daily_cell_values.get(dt_str)
            if cell_vals is None:
                r1, valid_cells, cov_ratio, status = (None, 0, 0.0, "NO_DATA")
            else:
                r1, valid_cells, cov_ratio, status = self._aggregate_district_day(profile, cell_vals)

            daily_series.append(r1)
            if r1 is None:
                missing_dates.append(dt_str)
            elif status == "PARTIAL_COVERAGE":
                partial_dates.append(dt_str)

            daily_observations.append({
                "date": dt_str,
                "rainfall_mm": r1,
                "valid_grid_cells": valid_cells,
                "total_grid_cells": len(profile.cells),
                "spatial_coverage_ratio": cov_ratio,
                "coverage_status": status,
            })

        # Placeholder None at target date t (never accessed by compute_strictly_pre_event_window)
        daily_series_with_t = daily_series + [None]
        target_idx = 10

        prev_1d = compute_strictly_pre_event_window(date_objs_with_t, daily_series_with_t, target_idx, 1)
        prev_3d = compute_strictly_pre_event_window(date_objs_with_t, daily_series_with_t, target_idx, 3)
        prev_5d = compute_strictly_pre_event_window(date_objs_with_t, daily_series_with_t, target_idx, 5)
        prev_7d = compute_strictly_pre_event_window(date_objs_with_t, daily_series_with_t, target_idx, 7)
        prev_10d = compute_strictly_pre_event_window(date_objs_with_t, daily_series_with_t, target_idx, 10)

        def _round_opt(v: Optional[float]) -> Optional[float]:
            return round(v, 2) if v is not None else None

        calculated_features = {
            "pre_event_rainfall_prev_1d_mm": _round_opt(prev_1d),
            "pre_event_rainfall_prev_3d_mm": _round_opt(prev_3d),
            "pre_event_rainfall_prev_5d_mm": _round_opt(prev_5d),
            "pre_event_rainfall_prev_7d_mm": _round_opt(prev_7d),
            "pre_event_rainfall_prev_10d_mm": _round_opt(prev_10d),
            "event_month": assessment_date.month,
        }

        # Validate cumulative rainfall invariants (finite, non-negative, monotonic when complete)
        window_keys = (
            "pre_event_rainfall_prev_1d_mm",
            "pre_event_rainfall_prev_3d_mm",
            "pre_event_rainfall_prev_5d_mm",
            "pre_event_rainfall_prev_7d_mm",
            "pre_event_rainfall_prev_10d_mm",
        )
        for k in window_keys:
            val = calculated_features[k]
            if val is not None and (not math.isfinite(val) or val < 0.0):
                raise RainfallSourceError(f"Invalid calculated rainfall total for {k}: {val!r}")
        for prev_k, next_k in zip(window_keys[:-1], window_keys[1:]):
            pv = calculated_features[prev_k]
            nv = calculated_features[next_k]
            if pv is not None and nv is not None and nv + 0.02 < pv:
                raise RainfallSourceError(
                    f"Cumulative rainfall consistency check failed: {next_k} ({nv}) < {prev_k} ({pv})."
                )

        zero_days = [
            obs["date"] for obs in daily_observations if obs["rainfall_mm"] is not None and obs["rainfall_mm"] == 0.0
        ]
        warnings = list(fallback_warnings) + list(batch.warnings)
        if zero_days and not missing_dates:
            warnings.append(
                f"Dry conditions (0.0 mm) reported for {len(zero_days)} day(s); verified distinct from missing data."
            )
        if missing_dates:
            warnings.append(
                f"Missing rainfall observations for {len(missing_dates)} day(s) ({', '.join(missing_dates)}). "
                "Incomplete cumulative windows are left null and never filled with zero."
            )
        if partial_dates:
            warnings.append(
                f"Partial grid coverage (<95% polygon area) detected on {len(partial_dates)} day(s)."
            )

        all_windows_complete = all(
            calculated_features[k] is not None
            for k in (
                "pre_event_rainfall_prev_1d_mm",
                "pre_event_rainfall_prev_3d_mm",
                "pre_event_rainfall_prev_5d_mm",
                "pre_event_rainfall_prev_7d_mm",
                "pre_event_rainfall_prev_10d_mm",
            )
        )

        if len(missing_dates) == len(expected_dates):
            overall_coverage = "NO_DATA"
        elif not all_windows_complete:
            overall_coverage = "INCOMPLETE"
        elif partial_dates:
            overall_coverage = "PARTIAL_COVERAGE"
        else:
            overall_coverage = "VALID"

        return {
            "district_name": profile.district_name,
            "state_name": profile.state_name,
            "district_lgd_code": profile.district_lgd_code,
            "state_code": profile.state_code,
            "assessment_date": assessment_date.isoformat(),
            "retrieved_at_utc": batch.retrieved_at_utc,
            "observation_window": {
                "start_date": window_start.isoformat(),
                "end_date": window_end.isoformat(),
                "cutoff_policy": "Strictly pre-event calendar days [t-10 .. t-1]; target date t excluded.",
            },
            "observation_timestamps": [
                obs["date"] for obs in daily_observations if obs["rainfall_mm"] is not None
            ],
            "daily_observations": daily_observations,
            "calculated_features": calculated_features,
            "data_source": {
                "source_id": batch.source_id,
                "source_name": batch.source_name,
                "operational_status": batch.operational_status,
                "observation_basis": batch.observation_basis,
                "is_direct_gauge_observation": batch.is_realtime_gauge,
                "spatial_aggregation_method": profile.spatial_aggregation_method,
            },
            "data_freshness": batch.freshness_status,
            "coverage_status": overall_coverage,
            "missing_data_warnings": warnings,
            "suitable_for_model": all_windows_complete,
            "model_compatibility_note": (
                "Compatible with the existing INDOFLOODS flood severity model inputs "
                "(which evaluates conditional flood severity given a documented flood event, "
                "not zero-vs-flood occurrence)."
                if all_windows_complete
                else "Incomplete rainfall window: cannot be safely fed to the flood model without missing-value substitution."
            ),
        }

    def get_rainfall_window_through_cutoff(
        self,
        district_lgd_code: str,
        cutoff_date: datetime.date,
        state_code: Optional[str] = None,
        source: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Retrieves daily rainfall strictly through cutoff_date ([t0-6 .. t0]) for the
        Assam 48h early-warning model (`rainfall_prev_{1,3,5,7}d_mm`), never fabricating
        missing calendar days.
        """
        today_ist = _ist_today()
        if cutoff_date > today_ist:
            raise ValueError(
                f"cutoff_date '{cutoff_date.isoformat()}' cannot be in the future (IST today: {today_ist.isoformat()})."
            )

        window_start = cutoff_date - datetime.timedelta(days=6)
        window_end = cutoff_date

        try:
            profile = self.registry.get_spatial_profile(district_lgd_code, state_code=state_code)
        except DistrictBoundaryError as boundary_exc:
            return {
                "windows": {
                    "rainfall_prev_1d_mm": None,
                    "rainfall_prev_3d_mm": None,
                    "rainfall_prev_5d_mm": None,
                    "rainfall_prev_7d_mm": None,
                },
                "data_source": {
                    "source_id": "none",
                    "source_name": "Unavailable due to missing polygon boundary",
                },
                "data_freshness": "unavailable",
                "warnings": [str(boundary_exc)],
                "retrieved_at_utc": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            }

        adapter_chain = self._select_adapter_chain(source, cutoff_date + datetime.timedelta(days=1))
        batch: Optional[SourceObservationBatch] = None
        fallback_warnings: List[str] = []

        for adapter in adapter_chain:
            try:
                if hasattr(adapter, "fetch_observations_imd_0830_ist"):
                    batch = adapter.fetch_observations_imd_0830_ist(
                        profile, window_start, window_end
                    )
                else:
                    batch = adapter.fetch_observations(profile, window_start, window_end)
                break
            except RainfallSourceUnavailableError as exc:
                fallback_warnings.append(f"{adapter.source_id} unavailable: {exc}")

        if batch is None:
            raise RainfallSourceUnavailableError(
                "; ".join(fallback_warnings) if fallback_warnings else "No rainfall source could be reached."
            )

        expected_dates = [window_start + datetime.timedelta(days=offset) for offset in range(7)]
        daily_series: List[Optional[float]] = []
        missing_dates: List[str] = []
        for dt_obj in expected_dates:
            dt_str = dt_obj.isoformat()
            cell_vals = batch.daily_cell_values.get(dt_str)
            if cell_vals is None:
                r1 = None
            else:
                r1, _, _, _ = self._aggregate_district_day(profile, cell_vals)
            daily_series.append(r1)
            if r1 is None:
                missing_dates.append(dt_str)

        # Anchor pseudo target_date at cutoff_date + 1 so compute_strictly_pre_event_window sums through cutoff_date
        dates_with_next = expected_dates + [cutoff_date + datetime.timedelta(days=1)]
        series_with_next = daily_series + [None]
        t_idx = 7

        def _round_opt(v: Optional[float]) -> Optional[float]:
            return round(v, 2) if v is not None else None

        windows = {
            "rainfall_prev_1d_mm": _round_opt(compute_strictly_pre_event_window(dates_with_next, series_with_next, t_idx, 1)),
            "rainfall_prev_3d_mm": _round_opt(compute_strictly_pre_event_window(dates_with_next, series_with_next, t_idx, 3)),
            "rainfall_prev_5d_mm": _round_opt(compute_strictly_pre_event_window(dates_with_next, series_with_next, t_idx, 5)),
            "rainfall_prev_7d_mm": _round_opt(compute_strictly_pre_event_window(dates_with_next, series_with_next, t_idx, 7)),
        }

        warnings = list(fallback_warnings) + list(batch.warnings)
        if missing_dates:
            warnings.append(
                f"Missing rainfall observations for {len(missing_dates)} day(s) ({', '.join(missing_dates)})."
            )

        valid_obs_dates = [
            expected_dates[idx].isoformat()
            for idx, val in enumerate(daily_series)
            if val is not None
        ]
        latest_obs_ts = batch.latest_observation_timestamp
        if latest_obs_ts is None and valid_obs_dates:
            latest_obs_ts = f"{valid_obs_dates[-1]}T08:30:00+05:30"

        return {
            "windows": windows,
            "observation_timestamps": valid_obs_dates,
            "latest_observation_timestamp": latest_obs_ts,
            "data_source": {
                "source_id": batch.source_id,
                "source_name": batch.source_name,
                "observation_basis": batch.observation_basis,
                "is_official_imd": batch.is_official_imd,
                "is_direct_gauge_observation": batch.is_realtime_gauge,
            },
            "data_freshness": batch.freshness_status,
            "warnings": warnings,
            "retrieved_at_utc": batch.retrieved_at_utc,
        }
