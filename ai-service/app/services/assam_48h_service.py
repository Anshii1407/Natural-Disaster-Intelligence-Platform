"""Service layer managing lifecycle and inference for assam_binary_48h_v1."""

import logging
import os
import sys
from typing import Any, Dict, Optional

from app.schemas.assam_48h_schema import (
    Assam48hAssessRequest,
    Assam48hPredictRequest,
    Assam48hPredictionResponse,
)

MODELING_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "src", "modeling")
)
if MODELING_DIR not in sys.path:
    sys.path.insert(0, MODELING_DIR)

from assam_48h_inference import (  # noqa: E402
    Assam48hArtifactError,
    Assam48hInputValidationError,
    Assam48hObservationResolver,
    Assam48hPredictor,
    latest_complete_cutoff_date_ist,
)

logger = logging.getLogger(__name__)


class Assam48hModelUnavailableError(RuntimeError):
    """Raised when assam_binary_48h_v1 artifacts could not be loaded."""


class Assam48hPredictionService:
    """Startup-managed service wrapper around Assam48hPredictor & Assam48hObservationResolver."""

    def __init__(
        self,
        artifacts_dir: Optional[str] = None,
        threshold: Optional[float] = None,
        resolver: Optional[Assam48hObservationResolver] = None,
    ) -> None:
        self._artifacts_dir = artifacts_dir
        self._threshold = threshold
        self._predictor: Optional[Assam48hPredictor] = None
        self._resolver = resolver or Assam48hObservationResolver()
        self._load_error_sanitized: Optional[str] = None

    def load_model(self) -> None:
        try:
            self._predictor = Assam48hPredictor(
                artifacts_dir=self._artifacts_dir,
                threshold=self._threshold,
            )
            self._load_error_sanitized = None
            logger.info(
                "Loaded Assam 48h flood model: %s (threshold=%.4f)",
                self._predictor.model_version,
                self._predictor.get_active_threshold(),
            )
        except (Assam48hArtifactError, ValueError, OSError) as exc:
            self._predictor = None
            self._load_error_sanitized = "Assam 48-hour flood early-warning model is currently unavailable."
            logger.error("Failed to load Assam 48h model artifacts: %s", exc)

    @property
    def is_ready(self) -> bool:
        return self._predictor is not None

    @property
    def model_version(self) -> Optional[str]:
        return self._predictor.model_version if self._predictor is not None else None

    def predict(self, payload: Assam48hPredictRequest) -> Assam48hPredictionResponse:
        if self._predictor is None:
            raise Assam48hModelUnavailableError(
                self._load_error_sanitized or "Assam 48-hour flood model is currently unavailable."
            )
        result = self._predictor.assess_one(payload.model_dump())
        return Assam48hPredictionResponse(**result)

    def assess_district_date(self, req: Assam48hAssessRequest) -> Assam48hPredictionResponse:
        if self._predictor is None:
            raise Assam48hModelUnavailableError(
                self._load_error_sanitized or "Assam 48-hour flood model is currently unavailable."
            )

        if req.prediction_date is None or str(req.prediction_date).strip() == "":
            pred_date = latest_complete_cutoff_date_ist()
        else:
            pred_date = self._predictor._parse_prediction_date(req.prediction_date)
        gathered = self._resolver.gather_inputs_for_district_date(
            district_lgd_code=str(req.district_lgd_code),
            prediction_date=pred_date,
            state_code=str(req.state_code) if req.state_code is not None else None,
            source=req.source,
        )
        result = self._predictor.assess_one(
            gathered["payload"],
            input_data_sources=gathered.get("input_data_sources"),
            data_freshness=gathered.get("data_freshness"),
            extra_warnings=gathered.get("warnings"),
        )
        return Assam48hPredictionResponse(**result)

    def refresh_live_sources(self, force: bool = False) -> Dict[str, Any]:
        """Refreshes the CWC FFS live telemetry cache (and clears expired rainfall cache)."""
        river_status = self._resolver.river_service.refresh_live_cache(force=force)
        if force:
            self._resolver.clear_caches()
        return river_status

    def get_sources_status(self) -> Dict[str, Any]:
        """Returns operational status, timestamps, and refresh cadence for Assam 48h feeds."""
        rf_service = self._resolver._get_rainfall_service()
        rf_status = (
            rf_service.list_sources_status()
            if hasattr(rf_service, "list_sources_status")
            else []
        )
        return {
            "scope": "19 thresholded Assam districts (not nationwide)",
            "latest_complete_cutoff_date_ist": latest_complete_cutoff_date_ist().isoformat(),
            "river_source": self._resolver.river_service.describe_status(),
            "rainfall_sources": rf_status,
            "refresh_interval_seconds": self._resolver.river_service.refresh_interval_seconds,
        }

    def get_model_info(self) -> Dict[str, Any]:
        if self._predictor is None:
            raise Assam48hModelUnavailableError(
                self._load_error_sanitized or "Assam 48-hour flood model is currently unavailable."
            )
        return self._predictor.get_model_info()
