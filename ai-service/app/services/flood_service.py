"""Service wrapper managing lifecycle and inference calls for flood models."""

import logging
import os
import sys
from typing import Any, Dict, Optional, Union

from app.schemas.flood_schema import FloodPredictionRequest, FloodPredictionResponse

MODELING_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "src", "modeling")
)
if MODELING_DIR not in sys.path:
    sys.path.insert(0, MODELING_DIR)

from flood_inference import (  # noqa: E402
    FloodInputValidationError,
    FloodModelArtifactError,
    FloodRiskPredictor,
)
from flood_severity_inference import FloodSeverityPredictor  # noqa: E402

logger = logging.getLogger(__name__)


class FloodModelUnavailableError(RuntimeError):
    """Raised when prediction is requested while model artifacts are unavailable."""


class FloodPredictionService:
    """
    Holds the startup-loaded flood prediction model.

    Defaults to the INDOFLOODS conditional severity model (`trained_models/indofloods_severity_v1`),
    with backwards-compatible fallback loading when `artifacts_dir` explicitly points to a
    `baseline_flood_v1` directory.
    """

    def __init__(self, artifacts_dir: Optional[str] = None, threshold: float = 0.5):
        self._artifacts_dir = artifacts_dir
        self._threshold = threshold
        self._predictor: Optional[Union[FloodSeverityPredictor, FloodRiskPredictor]] = None
        self._load_error_sanitized: Optional[str] = None

    def load_model(self) -> None:
        """Loads saved model and preprocessor artifacts once."""
        try:
            use_legacy_baseline = bool(
                self._artifacts_dir
                and os.path.exists(os.path.join(self._artifacts_dir, "flood_baseline_model.joblib"))
            )
            if use_legacy_baseline:
                self._predictor = FloodRiskPredictor(
                    artifacts_dir=self._artifacts_dir,
                    threshold=self._threshold,
                )
            else:
                self._predictor = FloodSeverityPredictor(
                    artifacts_dir=self._artifacts_dir,
                    threshold=self._threshold,
                )
            self._load_error_sanitized = None
            logger.info("Loaded flood prediction model: %s", self._predictor.model_identifier)
        except (FloodModelArtifactError, ValueError, OSError) as exc:
            self._predictor = None
            self._load_error_sanitized = "Flood prediction model failed to load."
            logger.error("Failed to load flood model artifacts: %s", exc)

    @property
    def is_ready(self) -> bool:
        return self._predictor is not None

    @property
    def model_identifier(self) -> Optional[str]:
        return self._predictor.model_identifier if self._predictor is not None else None

    @staticmethod
    def _build_risk_interpretation(result: Dict[str, Any]) -> str:
        if result.get("validation_status") == "OUT_OF_DISTRIBUTION":
            reasons = result.get("ood_reasons") or []
            detail = " ".join(reasons) if reasons else "Observed rainfall and seasonal inputs fall outside the INDOFLOODS active flood training range."
            return (
                "Assessment unavailable — conditions outside model training range. "
                f"{detail} The conditional severity model was trained exclusively on documented "
                "river-gauge flood events and does not produce a reliable Flood or Severe Flood "
                "classification for these conditions. NOT a calibrated probability."
            )

        prediction = int(result["prediction"])
        threshold = result["prediction_threshold"]
        severity_label = result.get("severity_label")

        if severity_label:
            instance_drivers = result.get("prediction_drivers") or []
            driver_summary = ""
            if instance_drivers:
                formatted_terms = []
                for d in instance_drivers:
                    feat = d["feature"]
                    contrib = float(d["contribution"])
                    if feat.startswith("num__") and "input_value" in d:
                        formatted_terms.append(f"{feat}={float(d['input_value']):.1f}mm ({contrib:+.3f})")
                    else:
                        formatted_terms.append(f"{feat} ({contrib:+.3f})")
                driver_summary = f" Active input contributions: {', '.join(formatted_terms)}."

            if prediction == 1:
                return (
                    f"Conditional severity prediction: Severe Flood (class 1; raw score meets/exceeds {threshold}) "
                    "given a documented flood event based on pre-event rainfall & month. "
                    "state_code/district_lgd_code are accepted for gateway compatibility only and not used by the INDOFLOODS model. "
                    f"NOT a calibrated probability.{driver_summary}"
                )
            return (
                f"Conditional severity prediction: Flood (class 0; raw score below {threshold}) "
                "given a documented flood event based on pre-event rainfall & month. "
                "state_code/district_lgd_code are accepted for gateway compatibility only and not used by the INDOFLOODS model. "
                f"NOT a calibrated probability.{driver_summary}"
            )

        if prediction == 1:
            return (
                f"Raw model score meets or exceeds threshold ({threshold}); pre-event rainfall "
                "pattern is classified as positive (1) relative to the 3:1 proxy-negative baseline. "
                "NOT a calibrated real-world flood probability."
            )
        return (
            f"Raw model score is below threshold ({threshold}); pre-event rainfall "
            "pattern is classified as negative (0) relative to the 3:1 proxy-negative baseline. "
            "NOT a calibrated real-world flood probability."
        )

    def predict(self, payload: FloodPredictionRequest) -> FloodPredictionResponse:
        if self._predictor is None:
            raise FloodModelUnavailableError(
                self._load_error_sanitized or "Flood prediction model is currently unavailable."
            )

        record = payload.model_dump()
        if hasattr(self._predictor, "assess_one"):
            result = self._predictor.assess_one(record, enforce_ood_gate=True)
        else:
            result = self._predictor.predict_one(record)
        return FloodPredictionResponse(
            prediction=result["prediction"],
            model_score=result["model_score"],
            prediction_threshold=result["prediction_threshold"],
            model_identifier=result["model_identifier"],
            validation_status=result["validation_status"],
            risk_interpretation=self._build_risk_interpretation(result),
        )

    def get_model_info(self) -> Dict[str, Any]:
        if self._predictor is None:
            raise FloodModelUnavailableError(
                self._load_error_sanitized or "Flood prediction model is currently unavailable."
            )
        if hasattr(self._predictor, "get_model_explainability"):
            return self._predictor.get_model_explainability()
        return {
            "model_identifier": self._predictor.model_identifier,
            "task_definition": "District-day binary flood classification (legacy baseline_flood_v1).",
            "input_features": list(getattr(self._predictor.model, "feature_names_in_", [])),
            "gateway_compatibility_note": "Legacy 8-field district-day model.",
            "heldout_test_metrics": {},
            "model_derived_feature_importance": [],
            "limitations": [],
        }
