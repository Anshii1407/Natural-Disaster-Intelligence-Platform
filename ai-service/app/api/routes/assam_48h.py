"""FastAPI routes for Assam 48-hour early-warning flood predictions."""

import logging
import os
import sys
from fastapi import APIRouter, HTTPException, Request, status

from app.schemas.assam_48h_schema import (
    Assam48hAssessRequest,
    Assam48hModelInfoResponse,
    Assam48hPredictRequest,
    Assam48hPredictionResponse,
)
from app.services.assam_48h_service import (
    Assam48hModelUnavailableError,
    Assam48hPredictionService,
)

MODELING_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "modeling")
)
SRC_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "..", "src"))
for _p in (MODELING_DIR, SRC_DIR):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from assam_48h_inference import Assam48hInputValidationError  # noqa: E402
from rainfall.adapters import RainfallSourceError, RainfallSourceUnavailableError  # noqa: E402

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/flood/assam-48h", tags=["Assam 48h Early Warning"])


@router.post(
    "/predict",
    response_model=Assam48hPredictionResponse,
    status_code=status.HTTP_200_OK,
    summary="Predict Assam 48-hour flood onset risk from pre-cutoff rainfall and river features",
)
def predict_assam_48h(
    payload: Assam48hPredictRequest,
    request: Request,
) -> Assam48hPredictionResponse:
    service: Assam48hPredictionService | None = getattr(request.app.state, "assam_48h_service", None)
    if service is None or not service.is_ready:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Assam 48-hour flood early-warning model is currently unavailable.",
        )

    try:
        return service.predict(payload)
    except Assam48hModelUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    except Assam48hInputValidationError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Unexpected error during Assam 48h prediction: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal error while running Assam 48-hour flood prediction.",
        ) from exc


@router.post(
    "/assess",
    response_model=Assam48hPredictionResponse,
    status_code=status.HTTP_200_OK,
    summary="Retrieve real rainfall & CWC river observations for an Assam district/date and predict next-two-day flood onset risk",
)
def assess_assam_48h(
    payload: Assam48hAssessRequest,
    request: Request,
) -> Assam48hPredictionResponse:
    service: Assam48hPredictionService | None = getattr(request.app.state, "assam_48h_service", None)
    if service is None or not service.is_ready:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Assam 48-hour flood early-warning model is currently unavailable.",
        )

    try:
        return service.assess_district_date(payload)
    except Assam48hModelUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    except (Assam48hInputValidationError, ValueError) as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)) from exc
    except RainfallSourceUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=f"Upstream rainfall source unavailable: {exc}",
        ) from exc
    except RainfallSourceError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Unexpected error during Assam 48h automated assessment: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal error while assessing Assam 48-hour flood risk.",
        ) from exc


@router.get(
    "/model-info",
    response_model=Assam48hModelInfoResponse,
    status_code=status.HTTP_200_OK,
    summary="Inspect assam_binary_48h_v1 metadata, configurable threshold, supported districts, and daily-resolution caveat",
)
def get_assam_48h_model_info(request: Request) -> Assam48hModelInfoResponse:
    service: Assam48hPredictionService | None = getattr(request.app.state, "assam_48h_service", None)
    if service is None or not service.is_ready:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Assam 48-hour flood early-warning model is currently unavailable.",
        )
    try:
        return Assam48hModelInfoResponse(**service.get_model_info())
    except Assam48hModelUnavailableError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


@router.get(
    "/sources-status",
    status_code=status.HTTP_200_OK,
    summary="Inspect live CWC FFS river and rainfall data source status, latest timestamps, and refresh cadence",
)
def get_assam_48h_sources_status(request: Request):
    service: Assam48hPredictionService | None = getattr(request.app.state, "assam_48h_service", None)
    if service is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Assam 48-hour flood early-warning service is currently unavailable.",
        )
    return service.get_sources_status()
