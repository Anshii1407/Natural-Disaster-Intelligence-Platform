"""Pydantic request and response schemas for flood prediction endpoints."""

import os
import sys
from typing import Any, Optional, Union
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

MODELING_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "src", "modeling")
)
if MODELING_DIR not in sys.path:
    sys.path.insert(0, MODELING_DIR)

from flood_inference import (  # noqa: E402
    CUMULATIVE_MONOTONICITY_TOLERANCE_MM,
    FloodInputValidationError,
    NUMERIC_FEATURES,
    _parse_positive_int_code,
    _parse_rainfall_value,
)


class FloodPredictionRequest(BaseModel):
    """
    Strictly pre-event district-day input payload matching the 8 raw columns
    expected by `FloodRiskPredictor` (baseline_flood_v1).
    """

    model_config = ConfigDict(extra="forbid")

    pre_event_rainfall_prev_1d_mm: float = Field(
        ..., allow_inf_nan=False, description="Pre-event rainfall on [t-1] in mm (>= 0)."
    )
    pre_event_rainfall_prev_3d_mm: float = Field(
        ..., allow_inf_nan=False, description="Pre-event cumulative rainfall over [t-3..t-1] in mm (>= 0)."
    )
    pre_event_rainfall_prev_5d_mm: float = Field(
        ..., allow_inf_nan=False, description="Pre-event cumulative rainfall over [t-5..t-1] in mm (>= 0)."
    )
    pre_event_rainfall_prev_7d_mm: float = Field(
        ..., allow_inf_nan=False, description="Pre-event cumulative rainfall over [t-7..t-1] in mm (>= 0)."
    )
    pre_event_rainfall_prev_10d_mm: float = Field(
        ..., allow_inf_nan=False, description="Pre-event cumulative rainfall over [t-10..t-1] in mm (>= 0)."
    )
    event_month: Union[int, str] = Field(
        ..., description="Target calendar month (1..12)."
    )
    state_code: Union[int, str] = Field(
        ..., description="Official LGD/Census positive integer state code."
    )
    district_lgd_code: Union[int, str] = Field(
        ..., description="Official Local Government Directory (LGD) positive integer district code."
    )

    @field_validator(*NUMERIC_FEATURES, mode="before")
    @classmethod
    def validate_rainfall_field(cls, value: Any, info) -> float:
        try:
            return _parse_rainfall_value(value, info.field_name)
        except FloodInputValidationError as exc:
            raise ValueError(str(exc)) from exc

    @field_validator("event_month", mode="before")
    @classmethod
    def validate_event_month(cls, value: Any) -> str:
        try:
            return _parse_positive_int_code(value, "event_month", min_val=1, max_val=12)
        except FloodInputValidationError as exc:
            raise ValueError(str(exc)) from exc

    @field_validator("state_code", mode="before")
    @classmethod
    def validate_state_code(cls, value: Any) -> str:
        try:
            return _parse_positive_int_code(value, "state_code", min_val=1)
        except FloodInputValidationError as exc:
            raise ValueError(str(exc)) from exc

    @field_validator("district_lgd_code", mode="before")
    @classmethod
    def validate_district_code(cls, value: Any) -> str:
        try:
            return _parse_positive_int_code(value, "district_lgd_code", min_val=1)
        except FloodInputValidationError as exc:
            raise ValueError(str(exc)) from exc

    @model_validator(mode="after")
    def validate_cumulative_monotonicity(self) -> "FloodPredictionRequest":
        values = [getattr(self, col) for col in NUMERIC_FEATURES]
        for (prev_col, prev_val), (next_col, next_val) in zip(
            zip(NUMERIC_FEATURES[:-1], values[:-1]),
            zip(NUMERIC_FEATURES[1:], values[1:]),
        ):
            if next_val + CUMULATIVE_MONOTONICITY_TOLERANCE_MM < prev_val:
                raise ValueError(
                    f"Inconsistent cumulative rainfall windows: '{next_col}' ({next_val}) "
                    f"< '{prev_col}' ({prev_val})."
                )
        return self


class FloodPredictionResponse(BaseModel):
    """Structured flood classification response (or OOD unavailability notice) from the severity model."""

    prediction: Optional[int] = Field(
        None,
        description="Binary model classification (0 or 1), or null when OUT_OF_DISTRIBUTION.",
    )
    model_score: Optional[float] = Field(
        None,
        description="Uncalibrated raw model score in [0, 1], or null when OUT_OF_DISTRIBUTION; NOT a calibrated probability.",
    )
    prediction_threshold: float = Field(..., description="Classification decision threshold.")
    model_identifier: str = Field(..., description="Loaded model artifact identifier.")
    validation_status: str = Field(..., description="Input validation / OOD status (VALID or OUT_OF_DISTRIBUTION).")
    risk_interpretation: str = Field(
        ...,
        description="Plain-language explanation of the classification or OOD unavailability.",
    )


class HealthResponse(BaseModel):
    """Service health and model readiness status."""

    status: str
    service: str
    model_status: str
    model_loaded: bool
    model_identifier: Optional[str] = None
    timestamp: str


class FloodModelInfoResponse(BaseModel):
    """Truthful model metadata, feature importance, and scope limitations."""

    model_identifier: str
    task_definition: str
    input_features: list[str]
    gateway_compatibility_note: str
    heldout_test_metrics: dict[str, Any]
    model_derived_feature_importance: list[dict[str, Any]]
    limitations: list[str]
