#!/usr/bin/env python3
"""
NDIP Phase 4.4 — Reusable Flood Risk Prediction Inference Pipeline
===================================================================
Loads the retained Phase 4.1 baseline model and preprocessing pipeline from
`ai-service/models/baseline_flood_v1/` and generates validated district-day
flood risk predictions.

Important Notice:
  `model_score` is an uncalibrated raw decision score from a LogisticRegression
  model trained on a 3:1 proxy-negative sampled dataset with
  `class_weight="balanced"`. It is NOT a calibrated real-world flood probability.

Usage (module):
    from flood_inference import FloodRiskPredictor
    predictor = FloodRiskPredictor()
    result = predictor.predict_one({
        "pre_event_rainfall_prev_1d_mm": 62.4,
        "pre_event_rainfall_prev_3d_mm": 115.0,
        "pre_event_rainfall_prev_5d_mm": 140.2,
        "pre_event_rainfall_prev_7d_mm": 158.0,
        "pre_event_rainfall_prev_10d_mm": 180.5,
        "event_month": 7,
        "state_code": "18",
        "district_lgd_code": "286",
    })
"""

import argparse
import json
import math
import os
import sys
from typing import Any, Dict, List, Mapping, Optional, Sequence, Union

import joblib
import numpy as np
import pandas as pd


NUMERIC_FEATURES: List[str] = [
    "pre_event_rainfall_prev_1d_mm",
    "pre_event_rainfall_prev_3d_mm",
    "pre_event_rainfall_prev_5d_mm",
    "pre_event_rainfall_prev_7d_mm",
    "pre_event_rainfall_prev_10d_mm",
]

CATEGORICAL_FEATURES: List[str] = [
    "event_month",
    "state_code",
    "district_lgd_code",
]

EXPECTED_INPUT_COLUMNS: List[str] = NUMERIC_FEATURES + CATEGORICAL_FEATURES

SCORE_INTERPRETATION_DISCLAIMER = (
    "Uncalibrated raw model score trained on a 3:1 proxy-negative sampled dataset "
    "(class_weight='balanced'); NOT a calibrated real-world flood probability."
)

# Small rounding tolerance (mm) for CSV-rounded cumulative window monotonicity checks
CUMULATIVE_MONOTONICITY_TOLERANCE_MM = 0.02


class FloodModelArtifactError(RuntimeError):
    """Raised when saved model artifacts are missing, unreadable, or schema-incompatible."""


class FloodInputValidationError(ValueError):
    """Raised when district-day inference inputs fail schema, missingness, or domain validation."""

    def __init__(self, message: str, errors: Optional[List[str]] = None):
        super().__init__(message)
        self.errors = errors or [message]


def _is_missing_value(val: Any) -> bool:
    if val is None:
        return True
    if isinstance(val, str) and val.strip() == "":
        return True
    if isinstance(val, float) and math.isnan(val):
        return True
    try:
        if pd.isna(val):
            return True
    except (TypeError, ValueError):
        pass
    return False


def _parse_rainfall_value(val: Any, col_name: str) -> float:
    """Strictly validates a non-missing, finite, non-negative rainfall value."""
    if _is_missing_value(val):
        raise FloodInputValidationError(
            f"Missing rainfall value for '{col_name}'. Missing rainfall is never replaced with zero."
        )
    if isinstance(val, bool):
        raise FloodInputValidationError(f"Invalid boolean value for '{col_name}': {val!r}")
    try:
        num = float(val)
    except (TypeError, ValueError) as exc:
        raise FloodInputValidationError(f"Non-numeric rainfall value for '{col_name}': {val!r}") from exc
    if not math.isfinite(num):
        raise FloodInputValidationError(f"Non-finite rainfall value for '{col_name}': {val!r}")
    if num < 0.0:
        raise FloodInputValidationError(f"Negative rainfall value for '{col_name}': {num}")
    return num


def _parse_positive_int_code(val: Any, col_name: str, min_val: int = 1, max_val: Optional[int] = None) -> str:
    """Validates and normalizes integer identifier codes (e.g. '07' -> '7') without accepting blanks/zeros."""
    if _is_missing_value(val):
        raise FloodInputValidationError(f"Missing identifier '{col_name}'.")
    if isinstance(val, bool):
        raise FloodInputValidationError(f"Invalid boolean identifier '{col_name}': {val!r}")

    if isinstance(val, (int, np.integer)):
        iv = int(val)
    elif isinstance(val, float):
        if not math.isfinite(val) or not val.is_integer():
            raise FloodInputValidationError(f"Identifier '{col_name}' must be an integer, got {val!r}")
        iv = int(val)
    elif isinstance(val, str):
        s = val.strip()
        if not s.isdigit():
            raise FloodInputValidationError(f"Identifier '{col_name}' must be a positive integer string, got {val!r}")
        iv = int(s)
    else:
        raise FloodInputValidationError(f"Unsupported type for '{col_name}': {type(val).__name__}")

    if iv < min_val or (max_val is not None and iv > max_val):
        bounds = f"[{min_val}, {max_val}]" if max_val is not None else f">= {min_val}"
        raise FloodInputValidationError(f"Value {iv} for '{col_name}' is out of valid range {bounds}.")
    return str(iv)


class FloodRiskPredictor:
    """
    Reusable inference wrapper around the retained Phase 4.1 baseline flood model.
    Loads saved artifacts read-only and enforces strict input validation.
    """

    def __init__(
        self,
        artifacts_dir: Optional[str] = None,
        threshold: float = 0.5,
    ):
        if not (0.0 < threshold < 1.0):
            raise ValueError(f"Prediction threshold must be in (0, 1), got {threshold}")

        if artifacts_dir is None:
            base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
            artifacts_dir = os.path.join(base_dir, "models", "baseline_flood_v1")

        self.artifacts_dir = os.path.abspath(artifacts_dir)
        self.threshold = float(threshold)

        self.model_path = os.path.join(self.artifacts_dir, "flood_baseline_model.joblib")
        self.preprocessor_path = os.path.join(self.artifacts_dir, "flood_preprocessor.joblib")
        self.metadata_path = os.path.join(self.artifacts_dir, "training_metadata.json")
        self.eval_path = os.path.join(self.artifacts_dir, "evaluation_results.json")

        self._load_and_verify_artifacts()

    def _load_and_verify_artifacts(self) -> None:
        for path, desc in [
            (self.model_path, "Trained baseline model"),
            (self.preprocessor_path, "Saved preprocessing pipeline"),
            (self.metadata_path, "Training metadata JSON"),
        ]:
            if not os.path.exists(path):
                raise FloodModelArtifactError(f"{desc} not found at: {path}")

        try:
            self.model = joblib.load(self.model_path)
            self.preprocessor = joblib.load(self.preprocessor_path)
            with open(self.metadata_path, "r", encoding="utf-8") as f:
                self.training_metadata = json.load(f)
        except Exception as exc:
            raise FloodModelArtifactError(f"Failed to load saved model artifacts: {exc}") from exc

        meta_features = self.training_metadata.get("features", {}).get("input_feature_columns")
        if meta_features != EXPECTED_INPUT_COLUMNS:
            raise FloodModelArtifactError(
                f"Metadata feature schema {meta_features} does not match expected {EXPECTED_INPUT_COLUMNS}"
            )

        if not hasattr(self.model, "feature_names_in_") or list(self.model.feature_names_in_) != EXPECTED_INPUT_COLUMNS:
            raise FloodModelArtifactError(
                f"Model expected features {getattr(self.model, 'feature_names_in_', None)} != {EXPECTED_INPUT_COLUMNS}"
            )

        if not hasattr(self.preprocessor, "feature_names_in_") or list(self.preprocessor.feature_names_in_) != EXPECTED_INPUT_COLUMNS:
            raise FloodModelArtifactError(
                f"Preprocessor expected features {getattr(self.preprocessor, 'feature_names_in_', None)} != {EXPECTED_INPUT_COLUMNS}"
            )

        model_desc = self.training_metadata.get("pipeline_name", "baseline_flood_v1")
        if os.path.exists(self.eval_path):
            try:
                with open(self.eval_path, "r", encoding="utf-8") as f:
                    eval_json = json.load(f)
                selected_name = eval_json.get("selected_model", {}).get("model_name")
                if selected_name:
                    model_desc = f"baseline_flood_v1:{selected_name}"
            except Exception:
                pass
        self.model_identifier = model_desc

    def validate_record(self, record: Mapping[str, Any]) -> Dict[str, Any]:
        """Validates and normalizes a single district-day feature record."""
        if not isinstance(record, Mapping):
            raise FloodInputValidationError(f"Expected mapping record, got {type(record).__name__}")

        missing_keys = [col for col in EXPECTED_INPUT_COLUMNS if col not in record]
        if missing_keys:
            raise FloodInputValidationError(f"Missing required input column(s): {missing_keys}")

        errors: List[str] = []
        cleaned: Dict[str, Any] = {}

        for col in NUMERIC_FEATURES:
            try:
                cleaned[col] = _parse_rainfall_value(record[col], col)
            except FloodInputValidationError as exc:
                errors.extend(exc.errors)

        if not errors:
            for prev_col, next_col in zip(NUMERIC_FEATURES[:-1], NUMERIC_FEATURES[1:]):
                if cleaned[next_col] + CUMULATIVE_MONOTONICITY_TOLERANCE_MM < cleaned[prev_col]:
                    errors.append(
                        f"Inconsistent cumulative rainfall windows: '{next_col}' ({cleaned[next_col]}) "
                        f"< '{prev_col}' ({cleaned[prev_col]})."
                    )

        try:
            cleaned["event_month"] = _parse_positive_int_code(record["event_month"], "event_month", min_val=1, max_val=12)
        except FloodInputValidationError as exc:
            errors.extend(exc.errors)

        try:
            cleaned["state_code"] = _parse_positive_int_code(record["state_code"], "state_code", min_val=1)
        except FloodInputValidationError as exc:
            errors.extend(exc.errors)

        try:
            cleaned["district_lgd_code"] = _parse_positive_int_code(record["district_lgd_code"], "district_lgd_code", min_val=1)
        except FloodInputValidationError as exc:
            errors.extend(exc.errors)

        if errors:
            raise FloodInputValidationError("; ".join(errors), errors=errors)

        return cleaned

    def validate_batch(
        self,
        inputs: Union[pd.DataFrame, Sequence[Mapping[str, Any]]],
    ) -> pd.DataFrame:
        """Validates a DataFrame or sequence of district-day records into a schema-aligned DataFrame."""
        if isinstance(inputs, pd.DataFrame):
            if inputs.empty:
                raise FloodInputValidationError("Input DataFrame is empty.")
            missing_cols = [col for col in EXPECTED_INPUT_COLUMNS if col not in inputs.columns]
            if missing_cols:
                raise FloodInputValidationError(f"Input DataFrame missing required column(s): {missing_cols}")
            records = inputs[EXPECTED_INPUT_COLUMNS].to_dict(orient="records")
        elif isinstance(inputs, Sequence) and not isinstance(inputs, (str, bytes)):
            if len(inputs) == 0:
                raise FloodInputValidationError("Input record sequence is empty.")
            records = list(inputs)
        else:
            raise FloodInputValidationError(f"Unsupported batch input type: {type(inputs).__name__}")

        validated_rows: List[Dict[str, Any]] = []
        row_errors: List[str] = []
        for idx, rec in enumerate(records):
            try:
                validated_rows.append(self.validate_record(rec))
            except FloodInputValidationError as exc:
                row_errors.append(f"Row {idx}: {exc}")

        if row_errors:
            preview = "; ".join(row_errors[:5])
            suffix = f" (+{len(row_errors) - 5} more rows)" if len(row_errors) > 5 else ""
            raise FloodInputValidationError(f"{preview}{suffix}", errors=row_errors)

        df = pd.DataFrame(validated_rows, columns=EXPECTED_INPUT_COLUMNS)
        for col in NUMERIC_FEATURES:
            df[col] = df[col].astype(float)
        for col in CATEGORICAL_FEATURES:
            df[col] = df[col].astype(str)
        return df

    def predict_batch(
        self,
        inputs: Union[pd.DataFrame, Sequence[Mapping[str, Any]]],
    ) -> List[Dict[str, Any]]:
        """Generates validated predictions and raw model scores for one or more district-day records."""
        df_valid = self.validate_batch(inputs)

        # Transform via standalone preprocessor and score via saved model for strict consistency
        X_encoded = self.preprocessor.transform(df_valid)
        scores = self.model.named_steps["classifier"].predict_proba(X_encoded)[:, 1]
        preds = (scores >= self.threshold).astype(int)

        results: List[Dict[str, Any]] = []
        for pred, score in zip(preds, scores):
            results.append({
                "prediction": int(pred),
                "model_score": round(float(score), 6),
                "score_interpretation": SCORE_INTERPRETATION_DISCLAIMER,
                "prediction_threshold": self.threshold,
                "model_identifier": self.model_identifier,
                "validation_status": "VALID",
            })
        return results

    def predict_one(self, record: Mapping[str, Any]) -> Dict[str, Any]:
        """Generates a validated prediction and raw model score for a single district-day record."""
        return self.predict_batch([record])[0]


def main() -> None:
    parser = argparse.ArgumentParser(description="Run NDIP flood risk baseline inference on JSON input.")
    parser.add_argument("--input-json", type=str, required=True, help="JSON string or path to JSON file of record(s)")
    parser.add_argument("--artifacts-dir", type=str, default=None, help="Optional baseline artifacts directory")
    args = parser.parse_args()

    try:
        predictor = FloodRiskPredictor(artifacts_dir=args.artifacts_dir)
        if os.path.exists(args.input_json):
            with open(args.input_json, "r", encoding="utf-8") as f:
                payload = json.load(f)
        else:
            payload = json.loads(args.input_json)

        if isinstance(payload, dict):
            output = predictor.predict_one(payload)
        elif isinstance(payload, list):
            output = predictor.predict_batch(payload)
        else:
            raise FloodInputValidationError("JSON payload must be an object or array of objects.")

        print(json.dumps(output, indent=2))
    except (FloodInputValidationError, FloodModelArtifactError, json.JSONDecodeError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
