#!/usr/bin/env python3
"""
Tests for NDIP Phase 4 INDOFLOODS Conditional Flood Severity Model & Inference.

Covers:
  1. Raw INDOFLOODS loading, EventID 1:1 join, zero post-event leakage columns,
     and strict GaugeID separation between train and test splits.
  2. Saved model & preprocessor loading from `trained_models/indofloods_severity_v1/`.
  3. Input validation (missing rainfall never zero-filled, non-monotonic windows, invalid month).
  4. Exact inference parity against the saved joblib pipeline on all 909 held-out test records.
  5. Model-derived feature importance presence & non-empty evaluation metrics.
"""

import json
import os
import sys
import tempfile
import unittest

import joblib
import numpy as np
import pandas as pd

AI_SERVICE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
MODELING_DIR = os.path.join(AI_SERVICE_DIR, "src", "modeling")
if MODELING_DIR not in sys.path:
    sys.path.insert(0, MODELING_DIR)

from flood_inference import FloodInputValidationError, FloodModelArtifactError  # noqa: E402
from flood_severity_inference import (  # noqa: E402
    SEVERITY_INPUT_COLUMNS,
    FloodSeverityPredictor,
)
from train_indofloods_severity import (  # noqa: E402
    FEATURE_COLUMNS,
    FORBIDDEN_LEAKAGE_COLUMNS,
    load_and_prepare_dataset,
)


ARTIFACTS_DIR = os.path.join(AI_SERVICE_DIR, "trained_models", "indofloods_severity_v1")
PROCESSED_CSV = os.path.join(AI_SERVICE_DIR, "data", "processed", "indofloods_severity_dataset.csv")
EVENTS_CSV = os.path.join(AI_SERVICE_DIR, "data", "raw", "floodevents_indofloods.csv")
PRECIP_CSV = os.path.join(AI_SERVICE_DIR, "data", "raw", "precipitation_variables_indofloods.csv")


def sample_severity_record():
    return {
        "pre_event_rainfall_prev_1d_mm": 55.0,
        "pre_event_rainfall_prev_3d_mm": 95.0,
        "pre_event_rainfall_prev_5d_mm": 120.0,
        "pre_event_rainfall_prev_7d_mm": 135.0,
        "pre_event_rainfall_prev_10d_mm": 150.0,
        "event_month": 10,
    }


class TestIndofloodsSeverityPipeline(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.predictor = FloodSeverityPredictor(artifacts_dir=ARTIFACTS_DIR)

    def test_dataset_merge_and_zero_leakage_or_gauge_overlap(self):
        merged, summary = load_and_prepare_dataset(EVENTS_CSV, PRECIP_CSV)
        self.assertEqual(summary["matched_event_rows"], 4548)
        self.assertEqual(summary["unique_gauges"], 155)
        self.assertEqual(set(FEATURE_COLUMNS).intersection(FORBIDDEN_LEAKAGE_COLUMNS), set())

        df_split = pd.read_csv(PROCESSED_CSV, dtype={"event_month": str})
        train_gauges = set(df_split.loc[df_split["split"] == "train", "GaugeID"])
        test_gauges = set(df_split.loc[df_split["split"] == "test", "GaugeID"])
        self.assertTrue(train_gauges.isdisjoint(test_gauges))
        self.assertGreater(len(test_gauges), 0)

    def test_saved_artifacts_and_feature_importance(self):
        self.assertEqual(list(self.predictor.model.feature_names_in_), SEVERITY_INPUT_COLUMNS)
        self.assertEqual(list(self.predictor.preprocessor.feature_names_in_), SEVERITY_INPUT_COLUMNS)
        self.assertIn("indofloods_severity_v1", self.predictor.model_identifier)

        top_drivers = self.predictor.get_top_feature_drivers(top_n=3)
        self.assertEqual(len(top_drivers), 3)

        explain = self.predictor.get_model_explainability()
        self.assertIn("confusion_matrix", explain["heldout_test_metrics"])
        self.assertGreater(len(explain["limitations"]), 0)

    def test_missing_artifacts_raises_error(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            with self.assertRaises(FloodModelArtifactError):
                FloodSeverityPredictor(artifacts_dir=tmpdir)

    def test_input_validation_enforced(self):
        rec_missing = sample_severity_record()
        rec_missing["pre_event_rainfall_prev_1d_mm"] = None
        with self.assertRaises(FloodInputValidationError):
            self.predictor.predict_one(rec_missing)

        rec_non_mono = sample_severity_record()
        rec_non_mono["pre_event_rainfall_prev_1d_mm"] = 110.0
        rec_non_mono["pre_event_rainfall_prev_3d_mm"] = 40.0
        with self.assertRaises(FloodInputValidationError):
            self.predictor.predict_one(rec_non_mono)

        rec_bad_month = sample_severity_record()
        rec_bad_month["event_month"] = 13
        with self.assertRaises(FloodInputValidationError):
            self.predictor.predict_one(rec_bad_month)

    def test_inference_parity_across_all_heldout_test_records(self):
        df_split = pd.read_csv(PROCESSED_CSV, dtype={"event_month": str})
        df_test = df_split[df_split["split"] == "test"].copy()
        self.assertEqual(len(df_test), 909)

        raw_model = joblib.load(os.path.join(ARTIFACTS_DIR, "flood_severity_model.joblib"))
        outputs = self.predictor.predict_batch(df_test[SEVERITY_INPUT_COLUMNS])
        self.assertEqual(len(outputs), len(df_test))

        inf_scores = np.array([o["model_score"] for o in outputs])
        inf_preds = np.array([o["prediction"] for o in outputs])

        raw_probs = raw_model.predict_proba(df_test[SEVERITY_INPUT_COLUMNS])[:, 1]
        np.testing.assert_allclose(inf_scores, np.round(raw_probs, 6), atol=1e-6)
        np.testing.assert_array_equal(inf_preds, (raw_probs >= 0.5).astype(int))

        with open(os.path.join(ARTIFACTS_DIR, "evaluation_results.json"), "r", encoding="utf-8") as f:
            eval_json = json.load(f)
        cm = eval_json["heldout_test_metrics"]["confusion_matrix"]
        self.assertEqual(int((inf_preds == 1).sum()), cm["tp"] + cm["fp"])
        self.assertEqual(int((inf_preds == 0).sum()), cm["tn"] + cm["fn"])


if __name__ == "__main__":
    unittest.main()
