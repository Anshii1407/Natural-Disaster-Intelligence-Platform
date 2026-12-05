#!/usr/bin/env python3
"""
NDIP Phase 6 — Assam 48-Hour Early-Warning Binary Flood Inference Pipeline
===========================================================================
Loads the trained `assam_binary_48h_v1` RandomForest pipeline and preprocessing
artifacts from `ai-service/models/assam_binary_48h_v1/`, enforces the exact
`feature_schema.json` order and missing-value rules, validates data freshness
(no stale >3-day river data or missing rainfall), and evaluates flood-onset
risk over the next two calendar days using the configurable alert threshold
(default: 0.2734).

Never fabricates missing rainfall or river-level observations.
"""

from __future__ import annotations

import datetime as dt
import json
import math
import os
import sys
from typing import Any, Dict, List, Mapping, Optional, Tuple

import joblib
import numpy as np
import pandas as pd

MODELING_DIR = os.path.dirname(os.path.abspath(__file__))
AI_SERVICE_DIR = os.path.abspath(os.path.join(MODELING_DIR, "..", ".."))
DATA_PROC_DIR = os.path.join(AI_SERVICE_DIR, "src", "data_processing")
SRC_DIR = os.path.join(AI_SERVICE_DIR, "src")

for _p in (MODELING_DIR, DATA_PROC_DIR, SRC_DIR):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from build_assam_binary_48h_flood_dataset import compute_river_features_at_cutoff  # noqa: E402
from build_assam_binary_flood_dataset import (  # noqa: E402
    ASSAM_19_DISTRICTS,
    month_to_season,
)
from river.cwc_ffs_service import (  # noqa: E402
    CwcFfsRiverService,
    CwcFfsSourceUnavailableError,
)
from train_assam_48h_models import CyclicalMonthAndLogTransformer  # noqa: E402

DEFAULT_ASSAM_48H_MODEL_DIR = os.path.join(AI_SERVICE_DIR, "models", "assam_binary_48h_v1")
DEFAULT_ALERT_THRESHOLD = 0.2734
MAX_RIVER_STALENESS_DAYS = 3
CUMULATIVE_MONOTONICITY_TOLERANCE_MM = 0.02

ASSAM_19_BY_LGD: Dict[str, Dict[str, Any]] = {
    str(meta["district_lgd_code"]): {
        "dkey": dkey,
        "district_lgd_code": str(meta["district_lgd_code"]),
        "census_2011_code": str(meta["census_2011_code"]),
        "district_name": str(meta["district_name"]),
        "state_code": "18",
        "state_name": "Assam",
    }
    for dkey, meta in ASSAM_19_DISTRICTS.items()
}

RESOLUTION_DISCLAIMER = (
    "Daily-resolution next-two-calendar-day early-warning estimate "
    "([prediction_date + 1d, prediction_date + 2d]), not an exact hour-level 48-hour forecast."
)


class Assam48hArtifactError(RuntimeError):
    """Raised when required assam_binary_48h_v1 model artifacts are missing or invalid."""


class Assam48hInputValidationError(ValueError):
    """Raised when structural input constraints (e.g., invalid date/district/monotone violation) fail."""


def _ist_now() -> dt.datetime:
    return dt.datetime.now(dt.timezone(dt.timedelta(hours=5, minutes=30)))


def _ist_today() -> dt.date:
    return _ist_now().date()


def _ist_now_iso() -> str:
    return _ist_now().isoformat()


def latest_complete_cutoff_date_ist(now_ist: Optional[dt.datetime] = None) -> dt.date:
    """
    Returns the latest IST calendar date whose IMD 08:30 IST daily rainfall window
    has completed (`today_ist` at/after 08:30 IST, otherwise `today_ist - 1 day`).
    """
    current = (now_ist or _ist_now()).astimezone(dt.timezone(dt.timedelta(hours=5, minutes=30)))
    if current.hour > 8 or (current.hour == 8 and current.minute >= 30):
        return current.date()
    return current.date() - dt.timedelta(days=1)


def resolve_alert_threshold(explicit_threshold: Optional[float] = None) -> float:
    """
    Resolves configurable alert threshold in strict order:
      1. explicit_threshold argument (if provided)
      2. ASSAM_48H_ALERT_THRESHOLD environment variable (if set & non-empty)
      3. Recommended validation-frozen default (0.2734)
    """
    if explicit_threshold is not None:
        val = float(explicit_threshold)
    else:
        raw_env = os.getenv("ASSAM_48H_ALERT_THRESHOLD")
        if raw_env is not None and raw_env.strip() != "":
            val = float(raw_env.strip())
        else:
            val = DEFAULT_ALERT_THRESHOLD

    if not math.isfinite(val) or not (0.0 < val < 1.0):
        raise ValueError(f"Assam 48h alert threshold must be in (0, 1), got {val!r}")
    return val


def _register_pickle_classes() -> None:
    """
    Ensures custom transformers pickled under `__main__` during CLI training
    unpickle safely regardless of entrypoint (`uvicorn`, `unittest`, etc.).
    """
    import __main__  # noqa: WPS433

    if not hasattr(__main__, "CyclicalMonthAndLogTransformer"):
        setattr(__main__, "CyclicalMonthAndLogTransformer", CyclicalMonthAndLogTransformer)


def _is_finite_number(val: Any) -> Optional[float]:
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


def _build_forecast_window(prediction_date: dt.date) -> Dict[str, str]:
    d1 = prediction_date + dt.timedelta(days=1)
    d2 = prediction_date + dt.timedelta(days=2)
    return {
        "start_date": d1.isoformat(),
        "end_date": d2.isoformat(),
        "start_timestamp": f"{d1.isoformat()}T00:00:00+05:30",
        "end_timestamp": f"{d2.isoformat()}T23:59:59+05:30",
        "horizon_type": "next_two_calendar_days",
        "label": f"{d1.isoformat()} to {d2.isoformat()} (next two calendar days)",
    }


class Assam48hPredictor:
    """Inference wrapper around `assam_binary_48h_v1` artifacts."""

    REQUIRED_RAINFALL_COLUMNS = (
        "rainfall_prev_1d_mm",
        "rainfall_prev_3d_mm",
        "rainfall_prev_5d_mm",
        "rainfall_prev_7d_mm",
    )
    REQUIRED_CORE_RIVER_COLUMNS = (
        "district_thresholded_station_count",
        "stations_reporting_at_cutoff",
        "latest_riverlevel_lag_days",
        "latest_riverlevel_max_m",
        "latest_riverlevel_mean_m",
        "min_margin_to_warning_m",
        "min_margin_to_danger_m",
        "max_stage_prev_3d_margin_to_warning_m",
    )
    OPTIONAL_NULLABLE_RIVER_COLUMNS = (
        "riverlevel_change_1d_m",
        "riverlevel_change_3d_m",
    )

    def __init__(
        self,
        artifacts_dir: Optional[str] = None,
        threshold: Optional[float] = None,
    ) -> None:
        self.artifacts_dir = os.path.abspath(
            artifacts_dir or os.getenv("ASSAM_48H_MODEL_DIR") or DEFAULT_ASSAM_48H_MODEL_DIR
        )
        self._explicit_threshold = threshold
        self.threshold = resolve_alert_threshold(threshold)

        self.model_path = os.path.join(self.artifacts_dir, "assam_48h_best_model.joblib")
        self.preprocessor_path = os.path.join(self.artifacts_dir, "assam_48h_preprocessor.joblib")
        self.schema_path = os.path.join(self.artifacts_dir, "feature_schema.json")
        self.eval_path = os.path.join(self.artifacts_dir, "evaluation_results.json")

        self._load_artifacts()

    def _load_artifacts(self) -> None:
        for path, desc in (
            (self.model_path, "Assam 48h trained model"),
            (self.preprocessor_path, "Assam 48h preprocessor"),
            (self.schema_path, "Assam 48h feature schema"),
        ):
            if not os.path.exists(path):
                raise Assam48hArtifactError(f"{desc} not found at: {path}")

        try:
            _register_pickle_classes()
            self.model = joblib.load(self.model_path)
            self.preprocessor = joblib.load(self.preprocessor_path)
            with open(self.schema_path, "r", encoding="utf-8") as fh:
                self.feature_schema: Dict[str, Any] = json.load(fh)
            self.evaluation_results: Dict[str, Any] = {}
            if os.path.exists(self.eval_path):
                with open(self.eval_path, "r", encoding="utf-8") as fh:
                    self.evaluation_results = json.load(fh)
        except Exception as exc:
            raise Assam48hArtifactError(
                f"Failed to load Assam 48h model artifacts: {exc}"
            ) from exc

        self.model_version = str(self.feature_schema.get("model_version") or "assam_binary_48h_v1")
        self.raw_input_columns: List[str] = list(
            self.feature_schema.get("raw_input_columns") or []
        )
        if not self.raw_input_columns:
            raise Assam48hArtifactError("feature_schema.json lacks raw_input_columns.")

        # Extract fitted classifier step cleanly so both preprocessor and model artifacts are executed
        if hasattr(self.model, "named_steps") and "classifier" in self.model.named_steps:
            self.classifier = self.model.named_steps["classifier"]
        else:
            self.classifier = self.model

    def get_active_threshold(self) -> float:
        """Reads live threshold dynamically when configured via env var, unless explicitly pinned."""
        return resolve_alert_threshold(self._explicit_threshold)

    def _resolve_district_and_date(
        self, payload: Mapping[str, Any]
    ) -> Tuple[Optional[Dict[str, Any]], dt.date]:
        lgd_raw = payload.get("district_lgd_code")
        if lgd_raw is None or str(lgd_raw).strip() == "":
            raise Assam48hInputValidationError("Missing required field 'district_lgd_code'.")
        lgd_str = str(lgd_raw).strip()
        if not lgd_str.isdigit() or int(lgd_str) <= 0:
            raise Assam48hInputValidationError(
                f"Invalid district_lgd_code '{lgd_raw}'; expected positive integer."
            )
        lgd_norm = str(int(lgd_str))

        state_raw = payload.get("state_code")
        if state_raw is not None and str(state_raw).strip() != "":
            s_str = str(state_raw).strip()
            if not s_str.isdigit() or int(s_str) != 18:
                # Non-Assam state requested -> unsupported for Assam 48h model
                return None, self._parse_prediction_date(payload.get("prediction_date"))

        dist_meta = ASSAM_19_BY_LGD.get(lgd_norm)
        p_date = self._parse_prediction_date(payload.get("prediction_date"))
        return dist_meta, p_date

    @staticmethod
    def _parse_prediction_date(raw_date: Any) -> dt.date:
        today_ist = _ist_today()
        if raw_date is None or str(raw_date).strip() == "":
            return today_ist
        try:
            parsed = dt.date.fromisoformat(str(raw_date).strip())
        except ValueError as exc:
            raise Assam48hInputValidationError(
                f"Invalid prediction_date '{raw_date}'. Expected YYYY-MM-DD."
            ) from exc
        if parsed > today_ist:
            raise Assam48hInputValidationError(
                f"prediction_date '{parsed.isoformat()}' cannot be in the future (IST today: {today_ist.isoformat()})."
            )
        return parsed

    def assess_one(
        self,
        payload: Mapping[str, Any],
        input_data_sources: Optional[Dict[str, Any]] = None,
        data_freshness: Optional[Dict[str, Any]] = None,
        extra_warnings: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        """
        Validates schema, enforces missing-value and river-staleness guards,
        transforms via saved `assam_48h_preprocessor.joblib`, and scores with
        saved `assam_48h_best_model.joblib`.
        """
        dist_meta, pred_date = self._resolve_district_and_date(payload)
        threshold = self.get_active_threshold()
        pred_ts = f"{pred_date.isoformat()}T23:59:59+05:30"
        forecast_win = _build_forecast_window(pred_date)
        warnings: List[str] = list(extra_warnings or [])

        sources_meta = input_data_sources or {
            "rainfall_source": payload.get("rainfall_source") or "caller_supplied",
            "river_source": payload.get("river_source") or "caller_supplied",
        }
        freshness_meta = data_freshness or {
            "rainfall_freshness": payload.get("rainfall_freshness") or "caller_supplied",
            "river_freshness": payload.get("river_freshness") or "caller_supplied",
            "river_observation_lag_days": _is_finite_number(payload.get("latest_riverlevel_lag_days")),
            "retrieved_at_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        }

        if dist_meta is None:
            lgd_val = str(payload.get("district_lgd_code") or "")
            dist_label = str(payload.get("district_name") or f"District {lgd_val}")
            warnings.append(
                f"District '{dist_label}' (LGD {lgd_val}) is outside the 19 thresholded Assam "
                "districts covered by assam_binary_48h_v1. Predictions are not issued outside calibrated coverage."
            )
            return {
                "district_lgd_code": lgd_val,
                "district_name": dist_label,
                "state_code": str(payload.get("state_code") or ""),
                "state_name": str(payload.get("state_name") or "Unknown"),
                "prediction_status": "UNAVAILABLE_UNSUPPORTED_DISTRICT",
                "flood_risk_score": None,
                "alert_threshold": round(threshold, 4),
                "alert_category": "UNAVAILABLE",
                "alert_triggered": None,
                "prediction_date": pred_date.isoformat(),
                "prediction_timestamp": pred_ts,
                "forecast_window": forecast_win,
                "model_version": self.model_version,
                "input_data_sources": sources_meta,
                "data_freshness": freshness_meta,
                "missing_data_warnings": warnings,
                "resolution_disclaimer": RESOLUTION_DISCLAIMER,
                "risk_interpretation": (
                    f"Prediction unavailable — district {dist_label} is not among the 19 Assam "
                    "districts with CWC flood thresholds modeled by assam_binary_48h_v1."
                ),
                "inputs_used": None,
            }

        # Check required rainfall features (missing rainfall is never replaced by 0.0)
        missing_required: List[str] = []
        parsed_rain: Dict[str, float] = {}
        for col in self.REQUIRED_RAINFALL_COLUMNS:
            val = _is_finite_number(payload.get(col))
            if val is None:
                missing_required.append(col)
            else:
                if val < 0.0:
                    raise Assam48hInputValidationError(f"Negative rainfall for '{col}': {val}.")
                parsed_rain[col] = val

        # Validate cumulative monotonicity if all 4 rainfall windows present
        if not missing_required:
            for c_prev, c_next in zip(
                self.REQUIRED_RAINFALL_COLUMNS[:-1],
                self.REQUIRED_RAINFALL_COLUMNS[1:],
            ):
                if parsed_rain[c_next] + CUMULATIVE_MONOTONICITY_TOLERANCE_MM < parsed_rain[c_prev]:
                    raise Assam48hInputValidationError(
                        f"Inconsistent cumulative rainfall windows: '{c_next}' ({parsed_rain[c_next]}) "
                        f"< '{c_prev}' ({parsed_rain[c_prev]})."
                    )

        # Check required core river features & staleness <= 3 days
        parsed_river: Dict[str, Optional[float]] = {}
        for col in self.REQUIRED_CORE_RIVER_COLUMNS:
            val = _is_finite_number(payload.get(col))
            if val is None:
                missing_required.append(col)
            else:
                parsed_river[col] = val

        if not missing_required:
            stations_rep = parsed_river["stations_reporting_at_cutoff"]
            lag_days = parsed_river["latest_riverlevel_lag_days"]
            if stations_rep is not None and stations_rep < 0:
                raise Assam48hInputValidationError("stations_reporting_at_cutoff cannot be negative.")
            if lag_days is not None and (lag_days < 0 or lag_days > MAX_RIVER_STALENESS_DAYS):
                missing_required.append(
                    f"stale_river_observation(lag_days={int(lag_days)} > max {MAX_RIVER_STALENESS_DAYS})"
                )
            elif lag_days is not None and lag_days > 0:
                warnings.append(
                    f"Latest CWC river-level observation is lagged by {int(lag_days)} day(s) "
                    f"(strictly <= {pred_date.isoformat()}, within {MAX_RIVER_STALENESS_DAYS}-day staleness limit)."
                )

        if missing_required:
            warnings.append(
                f"Insufficient or stale required inputs ({', '.join(missing_required)}). "
                "Missing rainfall or river-level observations are never fabricated."
            )
            return {
                "district_lgd_code": dist_meta["district_lgd_code"],
                "district_name": dist_meta["district_name"],
                "state_code": "18",
                "state_name": "Assam",
                "prediction_status": "UNAVAILABLE_INSUFFICIENT_DATA",
                "flood_risk_score": None,
                "alert_threshold": round(threshold, 4),
                "alert_category": "UNAVAILABLE",
                "alert_triggered": None,
                "prediction_date": pred_date.isoformat(),
                "prediction_timestamp": pred_ts,
                "forecast_window": forecast_win,
                "model_version": self.model_version,
                "input_data_sources": sources_meta,
                "data_freshness": freshness_meta,
                "missing_data_warnings": warnings,
                "resolution_disclaimer": RESOLUTION_DISCLAIMER,
                "risk_interpretation": (
                    f"48-hour flood early-warning prediction unavailable for {dist_meta['district_name']} "
                    f"on {pred_date.isoformat()} due to missing or stale observations. "
                    "No fabricated inputs were substituted."
                ),
                "inputs_used": None,
            }

        # Nullable river-change columns match training pipeline (SimpleImputer + MissingIndicator)
        for col in self.OPTIONAL_NULLABLE_RIVER_COLUMNS:
            val = _is_finite_number(payload.get(col))
            parsed_river[col] = val
            if val is None:
                warnings.append(
                    f"Optional lookback delta '{col}' unavailable; handled by trained pipeline missing-indicator imputer."
                )

        pred_month = pred_date.month
        if payload.get("prediction_month") is not None:
            m_val = _is_finite_number(payload.get("prediction_month"))
            if m_val is None or int(m_val) != pred_month:
                raise Assam48hInputValidationError(
                    f"prediction_month ({payload.get('prediction_month')}) does not match prediction_date month ({pred_month})."
                )
        season = month_to_season(pred_month)
        if payload.get("season") is not None and str(payload.get("season")).strip() != season:
            raise Assam48hInputValidationError(
                f"season '{payload.get('season')}' does not match prediction_date season '{season}'."
            )

        feature_row: Dict[str, Any] = {
            "prediction_month": pred_month,
            **parsed_rain,
            **parsed_river,
            "season": season,
        }

        # Enforce exact schema column order matching training `raw_input_columns`
        ordered_record = {
            col: (np.nan if feature_row.get(col) is None else feature_row[col])
            for col in self.raw_input_columns
        }
        df_input = pd.DataFrame([ordered_record], columns=self.raw_input_columns)

        X_tx = self.preprocessor.transform(df_input)
        score = float(self.classifier.predict_proba(X_tx)[0, 1])
        alert_triggered = bool(score >= threshold)
        alert_category = "FLOOD_WARNING" if alert_triggered else "LOW_RISK"

        margin_warn = parsed_river["min_margin_to_warning_m"]
        r1 = parsed_rain["rainfall_prev_1d_mm"]
        r7 = parsed_rain["rainfall_prev_7d_mm"]
        if alert_triggered:
            interp = (
                f"Flood warning triggered for {dist_meta['district_name']}: predicted flood-onset risk score "
                f"{score:.4f} meets/exceeds configurable threshold {threshold:.4f} for the next two calendar days "
                f"({forecast_win['start_date']} to {forecast_win['end_date']}). "
                f"Inputs at cutoff: 1d/7d rainfall={r1:.1f}/{r7:.1f} mm, closest gauge margin to warning={margin_warn:+.2f} m."
            )
        else:
            interp = (
                f"Low flood-onset risk for {dist_meta['district_name']}: predicted risk score "
                f"{score:.4f} is below configurable threshold {threshold:.4f} for {forecast_win['start_date']} to "
                f"{forecast_win['end_date']}. Inputs at cutoff: 1d/7d rainfall={r1:.1f}/{r7:.1f} mm, "
                f"closest gauge margin to warning={margin_warn:+.2f} m."
            )

        clean_inputs = {
            col: (None if feature_row[col] is None else feature_row[col])
            for col in self.raw_input_columns
        }

        return {
            "district_lgd_code": dist_meta["district_lgd_code"],
            "district_name": dist_meta["district_name"],
            "state_code": "18",
            "state_name": "Assam",
            "prediction_status": "VALID",
            "flood_risk_score": round(score, 6),
            "alert_threshold": round(threshold, 4),
            "alert_category": alert_category,
            "alert_triggered": alert_triggered,
            "prediction_date": pred_date.isoformat(),
            "prediction_timestamp": pred_ts,
            "forecast_window": forecast_win,
            "model_version": self.model_version,
            "input_data_sources": sources_meta,
            "data_freshness": freshness_meta,
            "missing_data_warnings": warnings,
            "resolution_disclaimer": RESOLUTION_DISCLAIMER,
            "risk_interpretation": interp,
            "inputs_used": clean_inputs,
        }

    def get_model_info(self) -> Dict[str, Any]:
        eval_test = (
            self.evaluation_results.get("final_test_2023_evaluation", {})
            .get("metrics_by_threshold", {})
        )
        lead_test = (
            self.evaluation_results.get("final_test_2023_evaluation", {})
            .get("lead_and_cluster_metrics_by_threshold", {})
        )
        return {
            "model_version": self.model_version,
            "task_definition": (
                "Assam binary flood-onset early warning (1=FLOOD, 0=NO_FLOOD) over the next two calendar days "
                "across 19 CWC-thresholded Assam districts."
            ),
            "resolution_disclaimer": RESOLUTION_DISCLAIMER,
            "alert_threshold": round(self.get_active_threshold(), 4),
            "threshold_configurable_via": "ASSAM_48H_ALERT_THRESHOLD",
            "supported_districts": sorted(
                ASSAM_19_BY_LGD.values(), key=lambda x: x["district_name"]
            ),
            "raw_input_columns": self.raw_input_columns,
            "evaluation_2023_summary": {
                "metrics_by_threshold": eval_test,
                "lead_and_cluster_metrics_by_threshold": lead_test,
            },
            "top_features_validation": self.evaluation_results.get("validation_top_features", [])[:10],
            "limitations": [
                RESOLUTION_DISCLAIMER,
                "Restricted strictly to the 19 Assam districts with official CWC warning/danger level coverage.",
                "Live river-level telemetry uses the official CWC Flood Forecasting System (ffs.india-water.gov.in, datatype HHS); predictions are withheld whenever river observations are unavailable or stale (>3 days).",
                "Live daily rainfall prefers the official IMD District Rainfall API when IMD_API_KEY is configured and otherwise uses Open-Meteo gridded NWP precipitation aligned to IMD 08:30 IST 24h windows (never using future forecast hours).",
            ],
        }


class Assam48hObservationResolver:
    """
    Retrieves genuine rainfall (<= prediction_date, aligned to 08:30 IST windows)
    and CWC FFS river-level observations (historical archive <= 2023-12-31, live
    official CWC FFS API > 2023-12-31) without fabricating missing telemetry.
    """

    def __init__(
        self,
        ffs_dir: Optional[str] = None,
        rainfall_service: Any = None,
        river_service: Optional[CwcFfsRiverService] = None,
        rainfall_cache_ttl_seconds: Optional[int] = None,
    ) -> None:
        self.ffs_dir = ffs_dir or os.path.join(AI_SERVICE_DIR, "data", "raw", "assam", "cwc_ffs")
        self._rainfall_service = rainfall_service
        self._river_service = river_service or CwcFfsRiverService(ffs_dir=self.ffs_dir)
        if rainfall_cache_ttl_seconds is not None:
            self._rainfall_cache_ttl = max(0, int(rainfall_cache_ttl_seconds))
        else:
            self._rainfall_cache_ttl = self._river_service.refresh_interval_seconds
        self._rainfall_cache: Dict[Tuple[str, str, str], Tuple[dt.datetime, Dict[str, Any]]] = {}

    @property
    def river_service(self) -> CwcFfsRiverService:
        return self._river_service

    def _get_rainfall_service(self):
        if self._rainfall_service is None:
            from rainfall.service import RainfallPipelineService  # noqa: E402

            self._rainfall_service = RainfallPipelineService()
        return self._rainfall_service

    def _get_cached_or_fetch_rainfall(
        self,
        district_lgd_code: str,
        prediction_date: dt.date,
        source: Optional[str],
    ) -> Dict[str, Any]:
        rf_service = self._get_rainfall_service()
        cache_key = (district_lgd_code, prediction_date.isoformat(), (source or "auto").strip().lower())
        now_utc = dt.datetime.now(dt.timezone.utc)

        if self._rainfall_cache_ttl > 0 and cache_key in self._rainfall_cache:
            cached_at, cached_val = self._rainfall_cache[cache_key]
            if (now_utc - cached_at).total_seconds() < self._rainfall_cache_ttl:
                return cached_val

        rf_result = rf_service.get_rainfall_window_through_cutoff(
            district_lgd_code=district_lgd_code,
            cutoff_date=prediction_date,
            state_code="18",
            source=source,
        )
        # Only cache complete rainfall windows so incomplete today windows re-check after 08:30 IST
        windows = rf_result.get("windows") or {}
        if self._rainfall_cache_ttl > 0 and all(windows.get(k) is not None for k in (
            "rainfall_prev_1d_mm",
            "rainfall_prev_3d_mm",
            "rainfall_prev_5d_mm",
            "rainfall_prev_7d_mm",
        )):
            self._rainfall_cache[cache_key] = (now_utc, rf_result)
        return rf_result

    def clear_caches(self) -> None:
        self._rainfall_cache.clear()

    def gather_inputs_for_district_date(
        self,
        district_lgd_code: str,
        prediction_date: dt.date,
        state_code: Optional[str] = None,
        source: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Gathers real rainfall [t0-6..t0] and real CWC river stage <= t0 (max lag 3 days).
        If CWC river data is unavailable/stale for `prediction_date`, returns an explicit
        insufficient-data structure without calling external rainfall APIs unnecessarily or fabricating river values.
        """
        lgd_norm = str(int(str(district_lgd_code).strip()))
        if state_code is not None and str(state_code).strip() != "" and int(str(state_code).strip()) != 18:
            dist_meta = None
        else:
            dist_meta = ASSAM_19_BY_LGD.get(lgd_norm)

        if dist_meta is None:
            return {
                "payload": {
                    "district_lgd_code": lgd_norm,
                    "state_code": str(state_code or ""),
                    "prediction_date": prediction_date.isoformat(),
                },
                "input_data_sources": {
                    "rainfall_source": "not_queried_unsupported_district",
                    "river_source": "not_queried_unsupported_district",
                },
                "data_freshness": {
                    "rainfall_freshness": "unavailable",
                    "river_freshness": "unavailable",
                    "river_observation_lag_days": None,
                    "retrieved_at_utc": _ist_now_iso(),
                },
                "warnings": [],
            }

        warnings: List[str] = []
        try:
            river_bundle = self._river_service.get_station_daily_for_cutoff(
                dist_meta["dkey"],
                prediction_date,
                max_staleness_days=MAX_RIVER_STALENESS_DAYS,
            )
        except CwcFfsSourceUnavailableError as exc:
            warnings.append(
                f"Live CWC FFS river telemetry unavailable for {dist_meta['district_name']} on "
                f"{prediction_date.isoformat()}: {exc}. Historical archive is never substituted for live feeds."
            )
            return {
                "payload": {
                    "district_lgd_code": dist_meta["district_lgd_code"],
                    "state_code": "18",
                    "district_name": dist_meta["district_name"],
                    "state_name": "Assam",
                    "prediction_date": prediction_date.isoformat(),
                },
                "input_data_sources": {
                    "rainfall_source": "not_run_due_to_unavailable_river_telemetry",
                    "river_source": {
                        "source_id": CwcFfsRiverService.SOURCE_ID_LIVE,
                        "source_name": "Official CWC Flood Forecasting System Live API (ffs.india-water.gov.in)",
                        "is_live_feed": True,
                    },
                },
                "data_freshness": {
                    "rainfall_freshness": "unavailable",
                    "river_freshness": "upstream_unavailable",
                    "river_observation_lag_days": None,
                    "river_latest_observation": None,
                    "retrieved_at_utc": _ist_now_iso(),
                },
                "warnings": warnings,
            }

        stations = river_bundle["stations"]
        station_daily = river_bundle["station_daily"]
        river_source_meta = dict(river_bundle["source_meta"])
        warnings.extend(river_bundle.get("warnings") or [])

        river_feats = compute_river_features_at_cutoff(
            stations, station_daily, prediction_date, max_staleness_days=MAX_RIVER_STALENESS_DAYS
        )
        river_source_meta["stations_reporting_at_cutoff"] = river_feats.get(
            "stations_reporting_at_cutoff"
        )
        if river_bundle.get("latest_observation_timestamp"):
            river_source_meta["latest_observation_timestamp"] = river_bundle[
                "latest_observation_timestamp"
            ]

        # Check river sufficiency BEFORE fetching rainfall if river stage is unavailable/stale
        if river_feats.get("latest_riverlevel_max_m") is None or river_feats.get("latest_riverlevel_lag_days") is None:
            warnings.append(
                f"No CWC river-level observations found for {dist_meta['district_name']} within "
                f"{MAX_RIVER_STALENESS_DAYS} days of {prediction_date.isoformat()}."
            )
            return {
                "payload": {
                    "district_lgd_code": dist_meta["district_lgd_code"],
                    "state_code": "18",
                    "district_name": dist_meta["district_name"],
                    "state_name": "Assam",
                    "prediction_date": prediction_date.isoformat(),
                    **river_feats,
                },
                "input_data_sources": {
                    "rainfall_source": "not_run_due_to_missing_river_telemetry",
                    "river_source": river_source_meta,
                },
                "data_freshness": {
                    "rainfall_freshness": "unavailable",
                    "river_freshness": "unavailable_or_stale",
                    "river_observation_lag_days": None,
                    "river_latest_observation": river_bundle.get("latest_observation_timestamp"),
                    "cache_refreshed_at_utc": river_bundle.get("cache_refreshed_at_utc"),
                    "refresh_interval_seconds": self._river_service.refresh_interval_seconds,
                    "retrieved_at_utc": _ist_now_iso(),
                },
                "warnings": warnings,
            }

        # River observations exist within <=3 days; retrieve rainfall [t0-6..t0]
        rf_result = self._get_cached_or_fetch_rainfall(
            district_lgd_code=dist_meta["district_lgd_code"],
            prediction_date=prediction_date,
            source=source,
        )
        rf_windows = rf_result.get("windows") or {}
        warnings.extend(rf_result.get("warnings") or [])

        rf_source_meta = dict(rf_result.get("data_source") or {})
        if rf_result.get("latest_observation_timestamp"):
            rf_source_meta["latest_observation_timestamp"] = rf_result[
                "latest_observation_timestamp"
            ]

        lag = river_feats.get("latest_riverlevel_lag_days")

        return {
            "payload": {
                "district_lgd_code": dist_meta["district_lgd_code"],
                "state_code": "18",
                "district_name": dist_meta["district_name"],
                "state_name": "Assam",
                "prediction_date": prediction_date.isoformat(),
                **rf_windows,
                **river_feats,
            },
            "input_data_sources": {
                "rainfall_source": rf_source_meta,
                "river_source": river_source_meta,
            },
            "data_freshness": {
                "rainfall_freshness": rf_result.get("data_freshness"),
                "rainfall_latest_observation": rf_result.get("latest_observation_timestamp"),
                "rainfall_observation_dates": rf_result.get("observation_timestamps"),
                "river_freshness": river_bundle.get("river_freshness"),
                "river_latest_observation": river_bundle.get("latest_observation_timestamp"),
                "river_observation_lag_days": lag,
                "cache_refreshed_at_utc": river_bundle.get("cache_refreshed_at_utc"),
                "refresh_interval_seconds": self._river_service.refresh_interval_seconds,
                "retrieved_at_utc": rf_result.get("retrieved_at_utc") or _ist_now_iso(),
            },
            "warnings": warnings,
        }
