"""Pydantic response schemas for Phase 5 near-real-time district rainfall endpoints."""

from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class ObservationWindowInfo(BaseModel):
    start_date: str
    end_date: str
    cutoff_policy: str


class DailyDistrictObservation(BaseModel):
    date: str
    rainfall_mm: Optional[float] = None
    valid_grid_cells: int
    total_grid_cells: int
    spatial_coverage_ratio: float
    coverage_status: str


class CalculatedRainfallFeatures(BaseModel):
    pre_event_rainfall_prev_1d_mm: Optional[float] = None
    pre_event_rainfall_prev_3d_mm: Optional[float] = None
    pre_event_rainfall_prev_5d_mm: Optional[float] = None
    pre_event_rainfall_prev_7d_mm: Optional[float] = None
    pre_event_rainfall_prev_10d_mm: Optional[float] = None
    event_month: int = Field(..., ge=1, le=12)


class DataSourceSummary(BaseModel):
    source_id: str
    source_name: str
    operational_status: str
    observation_basis: str
    is_direct_gauge_observation: bool
    spatial_aggregation_method: str


class DistrictRainfallResponse(BaseModel):
    district_name: str
    state_name: str
    district_lgd_code: str
    state_code: str
    assessment_date: str
    retrieved_at_utc: str
    observation_window: ObservationWindowInfo
    observation_timestamps: List[str]
    daily_observations: List[DailyDistrictObservation]
    calculated_features: CalculatedRainfallFeatures
    data_source: DataSourceSummary
    data_freshness: str
    coverage_status: str
    missing_data_warnings: List[str]
    suitable_for_model: bool
    model_compatibility_note: str


class RainfallSourcesResponse(BaseModel):
    default_mode: str
    sources: List[Dict[str, Any]]
