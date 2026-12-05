"""Flood risk prediction FastAPI routes."""

import logging
import os
import sys
from fastapi import APIRouter, HTTPException, Request, status

from app.schemas.flood_schema import (
    FloodModelInfoResponse,
    FloodPredictionRequest,
    FloodPredictionResponse,
)
from app.services.flood_service import FloodModelUnavailableError, FloodPredictionService

MODELING_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "..", "src", "modeling")
)
if MODELING_DIR not in sys.path:
    sys.path.insert(0, MODELING_DIR)

from flood_inference import FloodInputValidationError  # noqa: E402

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/flood", tags=["Flood Prediction"])


@router.post(
    "/predict",
    response_model=FloodPredictionResponse,
    status_code=status.HTTP_200_OK,
    summary="Predict district-day flood classification from pre-event rainfall",
)
def predict_flood(payload: FloodPredictionRequest, request: Request) -> FloodPredictionResponse:
    """
    Runs inference using the startup-loaded baseline LogisticRegression model.
    Returns raw model score (not a calibrated probability) and binary classification.
    """
    service: FloodPredictionService | None = getattr(request.app.state, "flood_service", None)
    if service is None or not service.is_ready:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Flood prediction model is currently unavailable.",
        )

    try:
        return service.predict(payload)
    except FloodModelUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
    except FloodInputValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        logger.exception("Unexpected error during flood prediction: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Internal error while running flood prediction.",
        ) from exc


@router.get(
    "/model-info",
    response_model=FloodModelInfoResponse,
    status_code=status.HTTP_200_OK,
    summary="Inspect loaded flood model metadata, metrics, feature importance, and limitations",
)
def get_flood_model_info(request: Request) -> FloodModelInfoResponse:
    """Returns truthful model-derived explainability and evaluation provenance."""
    service: FloodPredictionService | None = getattr(request.app.state, "flood_service", None)
    if service is None or not service.is_ready:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Flood prediction model is currently unavailable.",
        )
    try:
        return FloodModelInfoResponse(**service.get_model_info())
    except FloodModelUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        ) from exc
