"""FastAPI routes for near-real-time district rainfall retrieval and processing."""

import logging
import os
import sys
from typing import Optional

from fastapi import APIRouter, HTTPException, Query, Request, status

from app.schemas.rainfall_schema import DistrictRainfallResponse, RainfallSourcesResponse

SRC_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src"))
if SRC_DIR not in sys.path:
    sys.path.insert(0, SRC_DIR)

from rainfall import (  # noqa: E402
    DistrictNotFoundError,
    RainfallPipelineService,
    RainfallSourceError,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/rainfall", tags=["Rainfall Pipeline"])


def _get_service(request: Request) -> RainfallPipelineService:
    service: Optional[RainfallPipelineService] = getattr(
        request.app.state, "rainfall_service", None
    )
    if service is None:
        service = RainfallPipelineService()
        request.app.state.rainfall_service = service
    return service


@router.get(
    "/sources",
    response_model=RainfallSourcesResponse,
    status_code=status.HTTP_200_OK,
    summary="List configured rainfall data source adapters and operational status",
)
def get_rainfall_sources(request: Request) -> RainfallSourcesResponse:
    service = _get_service(request)
    return RainfallSourcesResponse(
        default_mode=service.default_source_mode,
        sources=service.list_sources_status(),
    )


@router.get(
    "/district",
    response_model=DistrictRainfallResponse,
    status_code=status.HTTP_200_OK,
    summary="Retrieve district rainfall observations and strictly pre-event flood model features",
)
def get_district_rainfall(
    request: Request,
    district_lgd_code: str = Query(
        ...,
        min_length=1,
        pattern=r"^\d+$",
        description="Official positive integer LGD district code.",
    ),
    assessment_date: Optional[str] = Query(
        default=None,
        pattern=r"^\d{4}-\d{2}-\d{2}$",
        description="Target assessment date in YYYY-MM-DD (defaults to today in IST).",
    ),
    state_code: Optional[str] = Query(
        default=None,
        pattern=r"^\d+$",
        description="Optional positive integer LGD/Census state code cross-check.",
    ),
    source: Optional[str] = Query(
        default=None,
        description="Optional rainfall source adapter override: auto, open_meteo, imd_api, imd_netcdf.",
    ),
) -> DistrictRainfallResponse:
    service = _get_service(request)
    try:
        payload = service.get_district_rainfall_features(
            district_lgd_code=district_lgd_code,
            assessment_date_str=assessment_date,
            state_code=state_code,
            source=source,
        )
        return DistrictRainfallResponse(**payload)
    except DistrictNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except RainfallSourceError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Rainfall observation source unavailable: {exc}",
        ) from exc
    except Exception as exc:
        logger.exception("Unexpected error in rainfall pipeline endpoint: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal error while retrieving district rainfall data.",
        ) from exc
