#!/usr/bin/env python3
"""
Unit & consistency tests for NDIP Phase 4.4 flood inference pipeline.

Tests:
  1. Artifact loading and feature schema verification.
  2. Valid single-record and normalized categorical code inference.
  3. Invalid inputs (missing columns, negative rainfall, non-numeric values,
     inconsistent cumulative windows, invalid month/state/district identifiers).
  4. Missing rainfall handling (None, empty string, NaN, Inf never zero-filled).
  5. Exact consistency with saved baseline_flood_v1 model predictions on real
     flood_test.csv records (read-only verification, no retraining/tuning).
  6. Missing/invalid artifact directory error handling.

Run:
    python -m unittest discover -s ai-service/tests -p "test_*.py" -v
"""

import json
import os
import sys
import tempfile
import unittest

import joblib
import numpy as np
import pandas as pd

MODELING_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "src", "modeling"))
sys.path.insert(0, MODELING_DIR)

from flood_inference import (  # noqa: E402
    EXPECTED_INPUT_COLUMNS,
    FloodInputValidationError,
    FloodModelArtifactError,
    FloodRiskPredictor,
)


BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
BASELINE_DIR = os.path.join(BASE_DIR, "models", "baseline_flood_v1")
TEST_CSV = os.path.join(BASE_DIR, "data", "processed", "flood_test.csv")
FINAL_EVAL_JSON = os.path.join(BASE_DIR, "models", "final_baseline_test_eval", "test_evaluation_results.json")


def valid_sample_record():
    return {
        "pre_event_rainfall_prev_1d_mm": 45.2,
        "pre_event_rainfall_prev_3d_mm": 98.4,
        "pre_event_rainfall_prev_5d_mm": 120.0,
        "pre_event_rainfall_prev_7d_mm": 135.6,
        "pre_event_rainfall_prev_10d_mm": 160.1,
        "event_month": 7,
        "state_code": "18",
        "district_lgd_code": "286",
    }


class TestFloodInferencePipeline(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.predictor = FloodRiskPredictor(artifacts_dir=BASELINE_DIR)

    def test_artifact_loading_and_schema(self):
        self.assertEqual(self.predictor.threshold, 0.5)
        self.assertIn("LogisticRegression", self.predictor.model_identifier)
        self.assertEqual(list(self.predictor.model.feature_names_in_), EXPECTED_INPUT_COLUMNS)
        self.assertEqual(list(self.predictor.preprocessor.feature_names_in_), EXPECTED_INPUT_COLUMNS)

    def test_missing_artifact_directory_raises_error(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            with self.assertRaises(FloodModelArtifactError):
                FloodRiskPredictor(artifacts_dir=tmpdir)

    def test_valid_single_record_prediction(self):
        rec = valid_sample_record()
        out = self.predictor.predict_one(rec)
        self.assertIn(out["prediction"], (0, 1))
        self.assertGreaterEqual(out["model_score"], 0.0)
        self.assertLessEqual(out["model_score"], 1.0)
        self.assertEqual(out["prediction_threshold"], 0.5)
        self.assertEqual(out["validation_status"], "VALID")
        self.assertEqual(out["model_identifier"], self.predictor.model_identifier)
        self.assertIn("NOT a calibrated", out["score_interpretation"])

        # Leading-zero string normalization parity ('07' == 7)
        rec_str = {**rec, "event_month": "07", "state_code": 18, "district_lgd_code": 286}
        out_str = self.predictor.predict_one(rec_str)
        self.assertEqual(out["model_score"], out_str["model_score"])
        self.assertEqual(out["prediction"], out_str["prediction"])

    def test_missing_rainfall_is_rejected_not_zero_filled(self):
        for bad_val in (None, "", "   ", float("nan"), float("inf"), float("-inf")):
            for col in (
                "pre_event_rainfall_prev_1d_mm",
                "pre_event_rainfall_prev_3d_mm",
                "pre_event_rainfall_prev_5d_mm",
                "pre_event_rainfall_prev_7d_mm",
                "pre_event_rainfall_prev_10d_mm",
            ):
                rec = valid_sample_record()
                rec[col] = bad_val
                with self.assertRaises(FloodInputValidationError, msg=f"Failed to reject {col}={bad_val!r}"):
                    self.predictor.predict_one(rec)

    def test_invalid_inputs_rejected(self):
        # Missing column
        rec_missing_col = valid_sample_record()
        del rec_missing_col["event_month"]
        with self.assertRaises(FloodInputValidationError):
            self.predictor.predict_one(rec_missing_col)

        # Negative rainfall
        rec_neg = valid_sample_record()
        rec_neg["pre_event_rainfall_prev_1d_mm"] = -0.1
        with self.assertRaises(FloodInputValidationError):
            self.predictor.predict_one(rec_neg)

        # Non-numeric rainfall
        rec_str_rf = valid_sample_record()
        rec_str_rf["pre_event_rainfall_prev_5d_mm"] = "heavy"
        with self.assertRaises(FloodInputValidationError):
            self.predictor.predict_one(rec_str_rf)

        # Non-monotonic cumulative rainfall windows (prev_1d > prev_3d)
        rec_non_mono = valid_sample_record()
        rec_non_mono["pre_event_rainfall_prev_1d_mm"] = 110.0
        rec_non_mono["pre_event_rainfall_prev_3d_mm"] = 50.0
        with self.assertRaises(FloodInputValidationError):
            self.predictor.predict_one(rec_non_mono)

        # Invalid event_month values
        for bad_month in (0, 13, -1, "July", True, 7.5, ""):
            rec_m = valid_sample_record()
            rec_m["event_month"] = bad_month
            with self.assertRaises(FloodInputValidationError):
                self.predictor.predict_one(rec_m)

        # Invalid state_code / district_lgd_code
        for bad_id in ("", "0", "000", "-5", "ABC", None, True):
            rec_s = valid_sample_record()
            rec_s["state_code"] = bad_id
            with self.assertRaises(FloodInputValidationError):
                self.predictor.predict_one(rec_s)

            rec_d = valid_sample_record()
            rec_d["district_lgd_code"] = bad_id
            with self.assertRaises(FloodInputValidationError):
                self.predictor.predict_one(rec_d)

        # Empty batch
        with self.assertRaises(FloodInputValidationError):
            self.predictor.predict_batch([])

    def test_consistency_with_saved_model_on_actual_test_records(self):
        df_test = pd.read_csv(
            TEST_CSV,
            dtype={"event_month": str, "state_code": str, "district_lgd_code": str},
        )
        raw_model = joblib.load(os.path.join(BASELINE_DIR, "flood_baseline_model.joblib"))

        # Predict using inference module across all 2,180 test records
        outputs = self.predictor.predict_batch(df_test[EXPECTED_INPUT_COLUMNS])
        self.assertEqual(len(outputs), len(df_test))

        inf_scores = np.array([o["model_score"] for o in outputs])
        inf_preds = np.array([o["prediction"] for o in outputs])

        direct_scores = np.round(raw_model.predict_proba(df_test[EXPECTED_INPUT_COLUMNS])[:, 1], 6)
        direct_preds = (raw_model.predict_proba(df_test[EXPECTED_INPUT_COLUMNS])[:, 1] >= 0.5).astype(int)

        np.testing.assert_allclose(inf_scores, direct_scores, atol=1e-6)
        np.testing.assert_array_equal(inf_preds, direct_preds)

        # Cross-check against Phase 4.3 final test evaluation confusion matrix totals
        with open(FINAL_EVAL_JSON, "r", encoding="utf-8") as f:
            final_eval = json.load(f)
        cm = final_eval["test_metrics"]["confusion_matrix"]
        self.assertEqual(int((inf_preds == 1).sum()), cm["tp"] + cm["fp"])
        self.assertEqual(int((inf_preds == 0).sum()), cm["tn"] + cm["fn"])


if __name__ == "__main__":
    unittest.main()
