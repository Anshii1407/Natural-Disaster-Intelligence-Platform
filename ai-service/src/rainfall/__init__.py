"""NDIP Phase 5 — Near-Real-Time Rainfall Data Pipeline package."""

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
    DistrictNotFoundError,
    DistrictSpatialProfile,
    DistrictSpatialRegistry,
)
from .service import RainfallPipelineService

__all__ = [
    "DistrictBoundaryError",
    "DistrictNotFoundError",
    "DistrictSpatialProfile",
    "DistrictSpatialRegistry",
    "IMDNetCDFAdapter",
    "IMDRestApiAdapter",
    "OpenMeteoRainfallAdapter",
    "RainfallPipelineService",
    "RainfallSourceAdapter",
    "RainfallSourceError",
    "RainfallSourceUnavailableError",
    "SourceObservationBatch",
]
