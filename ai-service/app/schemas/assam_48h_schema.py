"""Pydantic request and response schemas for Assam 48-hour early-warning endpoints."""

from typing import Any, Dict, List, Optional, Union
from pydantic import BaseModel, ConfigDict, Field, field_validator


class Assam48hPredictRequest(BaseModel):
    """
    Input payload for POST /api/v1/flood/assam-48h/predict.
    Preserves missing/null rainfall or river values as None so the inference gate
    returns an honest insufficient-data response instead of fabricating zeros.
    """

    model_config = ConfigDict(extra="forbid")

    district_lgd_code: Union[int, str] = Field(..., description="Official district LGD code.")
    state_code: Optional[Union[int, str]] = Field("18", description="Official state LGD code (Assam = 18).")
    district_name: Optional[str] = Field(None, description="Optional district label.")
    state_name: Optional[str] = Field(None, description="Optional state label.")
    prediction_date: Optional[str] = Field(
        None, description="Cutoff date YYYY-MM-DD (prediction_timestamp = {date}T23:59:59+05:30)."
    )
    prediction_month: Optional[int] = Field(None, ge=1, le=12)
    season: Optional[str] = Field(None)

    # IMD / pre-cutoff rainfall (mm >= 0; None triggers unavailable/insufficient-data gate)
    rainfall_prev_1d_mm: Optional[float] = Field(None, allow_inf_nan=False)
    rainfall_prev_3d_mm: Optional[float] = Field(None, allow_inf_nan=False)
    rainfall_prev_5d_mm: Optional[float] = Field(None, allow_inf_nan=False)
    rainfall_prev_7d_mm: Optional[float] = Field(None, allow_inf_nan=False)

    # CWC river-level observations strictly <= prediction_timestamp
    district_thresholded_station_count: Optional[int] = Field(None, ge=0)
    stations_reporting_at_cutoff: Optional[int] = Field(None, ge=0)
    latest_riverlevel_lag_days: Optional[int] = Field(None, ge=0)
    latest_riverlevel_max_m: Optional[float] = Field(None, allow_inf_nan=False)
    latest_riverlevel_mean_m: Optional[float] = Field(None, allow_inf_nan=False)
    min_margin_to_warning_m: Optional[float] = Field(None, allow_inf_nan=False)
    min_margin_to_danger_m: Optional[float] = Field(None, allow_inf_nan=False)
    max_stage_prev_3d_margin_to_warning_m: Optional[float] = Field(None, allow_inf_nan=False)
    riverlevel_change_1d_m: Optional[float] = Field(None, allow_inf_nan=False)
    riverlevel_change_3d_m: Optional[float] = Field(None, allow_inf_nan=False)

    # Optional provenance passed by orchestrators
    rainfall_source: Optional[str] = None
    river_source: Optional[str] = None
    rainfall_freshness: Optional[str] = None
    river_freshness: Optional[str] = None

    @field_validator(
        "rainfall_prev_1d_mm",
        "rainfall_prev_3d_mm",
        "rainfall_prev_5d_mm",
        "rainfall_prev_7d_mm",
    )
    @classmethod
    def check_non_negative_rainfall(cls, value: Optional[float]) -> Optional[float]:
        if value is not None and value < 0.0:
            raise ValueError(f"Rainfall cannot be negative (got {value}).")
        return value


class Assam48hAssessRequest(BaseModel):
    """Automated district-date observation assessment request."""

    model_config = ConfigDict(extra="forbid")

    district_lgd_code: Union[int, str] = Field(..., description="Official district LGD code.")
    state_code: Optional[Union[int, str]] = Field("18", description="Official state LGD code.")
    prediction_date: Optional[str] = Field(None, description="Optional cutoff date YYYY-MM-DD (defaults to IST today).")
    source: Optional[str] = Field(None, description="Optional rainfall source adapter override (auto, open_meteo, imd_api, imd_netcdf).")


class Assam48hPredictionResponse(BaseModel):
    """Structured Assam 48-hour early-warning assessment response."""

    district_lgd_code: str
    district_name: str
    state_code: str
    state_name: str
    prediction_status: str
    flood_risk_score: Optional[float] = None
    alert_threshold: float
    alert_category: str
    alert_triggered: Optional[bool] = None
    prediction_date: str
    prediction_timestamp: str
    forecast_window: Dict[str, str]
    model_version: str
    input_data_sources: Dict[str, Any]
    data_freshness: Dict[str, Any]
    missing_data_warnings: List[str]
    resolution_disclaimer: str
    risk_interpretation: str
    inputs_used: Optional[Dict[str, Any]] = None


class Assam48hModelInfoResponse(BaseModel):
    """Model metadata, configurable threshold, supported districts, and daily-resolution caveat."""

    model_version: str
    task_definition: str
    resolution_disclaimer: str
    alert_threshold: float
    threshold_configurable_via: str
    supported_districts: List[Dict[str, Any]]
    raw_input_columns: List[str]
    evaluation_2023_summary: Dict[str, Any]
    top_features_validation: List[Dict[str, Any]]
    limitations: List[str]
