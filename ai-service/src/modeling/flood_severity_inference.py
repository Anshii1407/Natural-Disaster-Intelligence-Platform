#!/usr/bin/env python3
"""
NDIP Phase 4 — INDOFLOODS Conditional Flood Severity Inference Pipeline
======================================================================
Loads the trained INDOFLOODS flood severity model from
`ai-service/trained_models/indofloods_severity_v1/` and predicts conditional
flood severity (`Flood` = 0 vs. `Severe Flood` = 1) given an active event
using strictly pre-event rainfall windows and target calendar month.

Important Scope & Interpretation Notice:
  - Predicts conditional flood severity GIVEN a documented flood event; it does
    NOT predict whether a flood will occur on an arbitrary non-event day.
  - Uses only the 5 pre-event cumulative rainfall windows (`1d, 3d, 5d, 7d, 10d`)
    and `event_month`. If `state_code` / `district_lgd_code` are passed via the
    gateway schema, they are validated for API compatibility only and are NOT
    used as model inputs (INDOFLOODS is river-gauge-indexed without LGD codes).
  - Returned `model_score` is an uncalibrated raw decision score, NOT a
    calibrated real-world flood probability.
"""

import json
import os
from typing import Any, Dict, List, Mapping, Optional, Sequence, Union

import joblib
import numpy as np
import pandas as pd

from flood_inference import (
    CUMULATIVE_MONOTONICITY_TOLERANCE_MM,
    FloodInputValidationError,
    FloodModelArtifactError,
    NUMERIC_FEATURES,
    _parse_positive_int_code,
    _parse_rainfall_value,
)


SEVERITY_INPUT_COLUMNS: List[str] = NUMERIC_FEATURES + ["event_month"]
SEVERITY_LABELS: Dict[int, str] = {0: "Flood", 1: "Severe Flood"}

SEVERITY_SCORE_DISCLAIMER = (
    "Conditional flood severity score (0=Flood, 1=Severe Flood given an active flood event) "
    "from the INDOFLOODS rainfall+month model; NOT a calibrated real-world probability."
)


class FloodSeverityPredictor:
    """Inference wrapper around the saved INDOFLOODS conditional flood severity model."""

    def __init__(self, artifacts_dir: Optional[str] = None, threshold: float = 0.5):
        if not (0.0 < threshold < 1.0):
            raise ValueError(f"Prediction threshold must be in (0, 1), got {threshold}")

        if artifacts_dir is None:
            base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
            artifacts_dir = os.path.join(base_dir, "trained_models", "indofloods_severity_v1")

        self.artifacts_dir = os.path.abspath(artifacts_dir)
        self.threshold = float(threshold)

        self.model_path = os.path.join(self.artifacts_dir, "flood_severity_model.joblib")
        self.preprocessor_path = os.path.join(self.artifacts_dir, "flood_severity_preprocessor.joblib")
        self.metadata_path = os.path.join(self.artifacts_dir, "training_metadata.json")
        self.eval_path = os.path.join(self.artifacts_dir, "evaluation_results.json")
        self.feature_imp_path = os.path.join(self.artifacts_dir, "feature_importance.json")
        self.ood_profile_path = os.path.join(self.artifacts_dir, "ood_profile.json")

        self._load_and_verify_artifacts()

    def _load_and_verify_artifacts(self) -> None:
        for path, desc in [
            (self.model_path, "Trained INDOFLOODS severity model"),
            (self.preprocessor_path, "Saved severity preprocessing pipeline"),
            (self.metadata_path, "Training metadata JSON"),
        ]:
            if not os.path.exists(path):
                raise FloodModelArtifactError(f"{desc} not found at: {path}")

        try:
            self.model = joblib.load(self.model_path)
            self.preprocessor = joblib.load(self.preprocessor_path)
            with open(self.metadata_path, "r", encoding="utf-8") as f:
                self.training_metadata = json.load(f)
            self.evaluation_results: Dict[str, Any] = {}
            if os.path.exists(self.eval_path):
                with open(self.eval_path, "r", encoding="utf-8") as f:
                    self.evaluation_results = json.load(f)
            self.feature_importance: List[Dict[str, Any]] = []
            if os.path.exists(self.feature_imp_path):
                with open(self.feature_imp_path, "r", encoding="utf-8") as f:
                    self.feature_importance = json.load(f)
            self.ood_profile: Dict[str, Any] = {}
            if os.path.exists(self.ood_profile_path):
                with open(self.ood_profile_path, "r", encoding="utf-8") as f:
                    self.ood_profile = json.load(f)
        except Exception as exc:
            raise FloodModelArtifactError(f"Failed to load saved INDOFLOODS severity artifacts: {exc}") from exc

        meta_features = self.training_metadata.get("features", {}).get("input_feature_columns")
        if meta_features != SEVERITY_INPUT_COLUMNS:
            raise FloodModelArtifactError(
                f"Metadata feature schema {meta_features} != expected {SEVERITY_INPUT_COLUMNS}"
            )

        if not hasattr(self.model, "feature_names_in_") or list(self.model.feature_names_in_) != SEVERITY_INPUT_COLUMNS:
            raise FloodModelArtifactError(
                f"Model expected features {getattr(self.model, 'feature_names_in_', None)} != {SEVERITY_INPUT_COLUMNS}"
            )

        if not hasattr(self.preprocessor, "feature_names_in_") or list(self.preprocessor.feature_names_in_) != SEVERITY_INPUT_COLUMNS:
            raise FloodModelArtifactError(
                f"Preprocessor expected features {getattr(self.preprocessor, 'feature_names_in_', None)} != {SEVERITY_INPUT_COLUMNS}"
            )

        selected_name = self.evaluation_results.get("selected_model", {}).get("model_name")
        pipeline_name = self.training_metadata.get("pipeline_name", "indofloods_severity_v1")
        self.model_identifier = f"{pipeline_name}:{selected_name}" if selected_name else pipeline_name

    def validate_record(self, record: Mapping[str, Any]) -> Dict[str, Any]:
        """Validates a record containing the 6 INDOFLOODS features (and optional gateway LGD codes)."""
        if not isinstance(record, Mapping):
            raise FloodInputValidationError(f"Expected mapping record, got {type(record).__name__}")

        missing_keys = [col for col in SEVERITY_INPUT_COLUMNS if col not in record]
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
            cleaned["event_month"] = _parse_positive_int_code(
                record["event_month"], "event_month", min_val=1, max_val=12
            )
        except FloodInputValidationError as exc:
            errors.extend(exc.errors)

        # Validate optional API gateway compatibility fields if present
        for opt_col in ("state_code", "district_lgd_code"):
            if opt_col in record:
                try:
                    _parse_positive_int_code(record[opt_col], opt_col, min_val=1)
                except FloodInputValidationError as exc:
                    errors.extend(exc.errors)

        if errors:
            raise FloodInputValidationError("; ".join(errors), errors=errors)

        return cleaned

    def validate_batch(
        self,
        inputs: Union[pd.DataFrame, Sequence[Mapping[str, Any]]],
    ) -> pd.DataFrame:
        if isinstance(inputs, pd.DataFrame):
            if inputs.empty:
                raise FloodInputValidationError("Input DataFrame is empty.")
            missing_cols = [col for col in SEVERITY_INPUT_COLUMNS if col not in inputs.columns]
            if missing_cols:
                raise FloodInputValidationError(f"Input DataFrame missing required column(s): {missing_cols}")
            records = inputs[SEVERITY_INPUT_COLUMNS].to_dict(orient="records")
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

        df = pd.DataFrame(validated_rows, columns=SEVERITY_INPUT_COLUMNS)
        for col in NUMERIC_FEATURES:
            df[col] = df[col].astype(float)
        df["event_month"] = df["event_month"].astype(str)
        return df

    def get_top_feature_drivers(self, top_n: int = 3) -> List[Dict[str, Any]]:
        """Returns top genuine model-derived feature weights (coefficients or tree importances)."""
        model_drivers = [
            row
            for row in self.feature_importance
            if row.get("importance_type") in ("standardized_log_odds_coef", "mean_decrease_impurity")
        ]
        model_drivers.sort(key=lambda r: abs(float(r.get("abs_importance", 0.0))), reverse=True)
        return model_drivers[:top_n]

    def get_model_explainability(self) -> Dict[str, Any]:
        """Returns truthful model metadata, held-out test metrics, and saved feature importances."""
        return {
            "model_identifier": self.model_identifier,
            "task_definition": self.evaluation_results.get(
                "task_definition",
                "Conditional flood severity classification given a documented flood event.",
            ),
            "input_features": SEVERITY_INPUT_COLUMNS,
            "gateway_compatibility_note": (
                "state_code and district_lgd_code are accepted by POST /api/v1/flood/predict for "
                "Node.js/frontend schema compatibility only and are NOT used by this INDOFLOODS model."
            ),
            "heldout_test_metrics": self.evaluation_results.get("heldout_test_metrics", {}),
            "model_derived_feature_importance": self.feature_importance,
            "limitations": self.training_metadata.get("limitations", []),
        }

    def _compute_instance_drivers(
        self,
        X_encoded: np.ndarray,
        df_valid: pd.DataFrame,
    ) -> List[List[Dict[str, Any]]]:
        """
        Computes per-instance active feature contributions using exact linear model log-odds
        (coef_j * encoded_x_ij) so explanations reflect actual inputs and actual event_month.
        """
        classifier = self.model.named_steps["classifier"]
        if not hasattr(classifier, "coef_") or not hasattr(self.preprocessor, "get_feature_names_out"):
            return [[] for _ in range(len(df_valid))]

        feature_names = list(self.preprocessor.get_feature_names_out())
        coefs = classifier.coef_[0]
        batch_drivers: List[List[Dict[str, Any]]] = []

        for row_idx in range(len(df_valid)):
            row_series = df_valid.iloc[row_idx]
            actual_month = str(row_series["event_month"])
            numeric_items: List[Dict[str, Any]] = []
            month_item: Optional[Dict[str, Any]] = None

            for col_idx, fname in enumerate(feature_names):
                if fname.startswith("num__"):
                    base_col = fname[5:]
                    input_val = float(row_series[base_col])
                    contrib = float(coefs[col_idx] * X_encoded[row_idx, col_idx])
                    numeric_items.append({
                        "feature": fname,
                        "base_feature": base_col,
                        "input_value": round(input_val, 2),
                        "contribution": round(contrib, 6),
                        "abs_contribution": round(abs(contrib), 6),
                    })
                elif fname == f"cat__event_month_{actual_month}":
                    contrib = float(coefs[col_idx] * X_encoded[row_idx, col_idx])
                    month_item = {
                        "feature": fname,
                        "base_feature": "event_month",
                        "input_value": int(actual_month),
                        "contribution": round(contrib, 6),
                        "abs_contribution": round(abs(contrib), 6),
                    }

            numeric_items.sort(key=lambda item: item["abs_contribution"], reverse=True)
            row_drivers = numeric_items[:3]
            if month_item is not None:
                row_drivers.append(month_item)
            batch_drivers.append(row_drivers)

        return batch_drivers

    def predict_batch(
        self,
        inputs: Union[pd.DataFrame, Sequence[Mapping[str, Any]]],
    ) -> List[Dict[str, Any]]:
        df_valid = self.validate_batch(inputs)
        X_encoded = self.preprocessor.transform(df_valid)
        scores = self.model.named_steps["classifier"].predict_proba(X_encoded)[:, 1]
        preds = (scores >= self.threshold).astype(int)
        top_drivers = self.get_top_feature_drivers(top_n=3)
        instance_drivers = self._compute_instance_drivers(X_encoded, df_valid)

        results: List[Dict[str, Any]] = []
        for pred, score, row_drivers in zip(preds, scores, instance_drivers):
            pred_int = int(pred)
            results.append({
                "prediction": pred_int,
                "severity_label": SEVERITY_LABELS[pred_int],
                "model_score": round(float(score), 6),
                "score_interpretation": SEVERITY_SCORE_DISCLAIMER,
                "prediction_threshold": self.threshold,
                "model_identifier": self.model_identifier,
                "validation_status": "VALID",
                "prediction_drivers": row_drivers,
                "top_model_drivers": top_drivers,
            })
        return results

    def check_out_of_distribution(self, record: Mapping[str, Any]) -> Dict[str, Any]:
        """
        Checks validated inputs against empirical INDOFLOODS training-split bounds
        (`ood_profile.json`, derived from `split == 'train'`, N=3,639 flood events).

        Prevents unreliable Flood / Severe Flood extrapolation when inputs fall in dry,
        sparse off-season, or extreme unobserved regimes.
        """
        thresholds = self.ood_profile.get("thresholds") or {
            "min_10d_rainfall_q05_mm": 21.8016,
            "min_7d_positive_mm": 0.0,
            "offseason_min_10d_rainfall_q10_mm": 47.2008,
            "offseason_month_fraction_cutoff": 0.01,
        }
        feature_quantiles = self.ood_profile.get("feature_quantiles_mm") or {
            "pre_event_rainfall_prev_1d_mm": {"max": 367.7129},
            "pre_event_rainfall_prev_3d_mm": {"max": 809.3213},
            "pre_event_rainfall_prev_5d_mm": {"max": 1166.7592},
            "pre_event_rainfall_prev_7d_mm": {"max": 1400.355},
            "pre_event_rainfall_prev_10d_mm": {"max": 2123.6251},
        }
        month_fractions = self.ood_profile.get("event_month_train_fraction") or {
            "1": 0.003572, "2": 0.003298, "3": 0.005496, "4": 0.004122,
            "5": 0.010717, "6": 0.084913, "7": 0.277274, "8": 0.309975,
            "9": 0.161033, "10": 0.091783, "11": 0.039022, "12": 0.008794,
        }

        r7 = float(record["pre_event_rainfall_prev_7d_mm"])
        r10 = float(record["pre_event_rainfall_prev_10d_mm"])
        month_str = str(int(str(record["event_month"])))

        reasons: List[str] = []
        min_10d_q05 = float(thresholds["min_10d_rainfall_q05_mm"])
        if r10 < min_10d_q05:
            reasons.append(
                f"10-day cumulative rainfall ({r10:.2f} mm) is below the 5th percentile of "
                f"INDOFLOODS flood-event training data ({min_10d_q05:.2f} mm)."
            )

        min_7d = float(thresholds.get("min_7d_positive_mm", 0.0))
        if r7 <= min_7d:
            reasons.append(
                "7-day cumulative rainfall is 0.0 mm (98.5% of INDOFLOODS training flood events "
                "recorded positive rainfall within the preceding 7 days)."
            )

        for col in NUMERIC_FEATURES:
            val = float(record[col])
            col_max = feature_quantiles.get(col, {}).get("max")
            if col_max is not None and val > float(col_max):
                reasons.append(
                    f"{col} ({val:.2f} mm) exceeds the historical maximum observed in "
                    f"INDOFLOODS training data ({float(col_max):.2f} mm)."
                )

        m_frac = float(month_fractions.get(month_str, 0.0))
        m_cutoff = float(thresholds.get("offseason_month_fraction_cutoff", 0.01))
        offseason_q10 = float(thresholds.get("offseason_min_10d_rainfall_q10_mm", 47.2008))
        if m_frac < m_cutoff and r10 < offseason_q10:
            reasons.append(
                f"Month {month_str} accounts for only {m_frac * 100:.2f}% of INDOFLOODS training events "
                f"and 10-day rainfall ({r10:.2f} mm) is below the 10th training percentile ({offseason_q10:.2f} mm)."
            )

        is_ood = len(reasons) > 0
        return {
            "is_ood": is_ood,
            "validation_status": "OUT_OF_DISTRIBUTION" if is_ood else "VALID",
            "reasons": reasons,
        }

    def assess_one(
        self,
        record: Mapping[str, Any],
        enforce_ood_gate: bool = True,
    ) -> Dict[str, Any]:
        """
        Validates input schema & monotonicity, applies the INDOFLOODS OOD safety gate,
        and only runs model inference when inputs fall within supported training bounds.
        """
        cleaned = self.validate_record(record)
        if enforce_ood_gate:
            ood_check = self.check_out_of_distribution(cleaned)
            if ood_check["is_ood"]:
                return {
                    "prediction": None,
                    "severity_label": None,
                    "model_score": None,
                    "score_interpretation": "Assessment unavailable — conditions outside model training range.",
                    "prediction_threshold": self.threshold,
                    "model_identifier": self.model_identifier,
                    "validation_status": "OUT_OF_DISTRIBUTION",
                    "ood_reasons": ood_check["reasons"],
                    "prediction_drivers": [],
                    "top_model_drivers": [],
                }
        return self.predict_batch([cleaned])[0]

    def predict_one(self, record: Mapping[str, Any]) -> Dict[str, Any]:
        return self.predict_batch([record])[0]
