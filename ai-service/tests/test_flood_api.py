#!/usr/bin/env python3
"""
Automated FastAPI tests for NDIP Phase 4.3 flood prediction microservice.

Covers:
  - GET /health and GET /api/health
  - POST /api/v1/flood/predict valid requests
  - Invalid / missing / NaN / Infinity / negative / non-monotonic rainfall
  - Invalid event_month, state_code, district_lgd_code
  - Model loading failure handling (503, no path or traceback leakage)
  - Response schema verification
  - Exact parity with direct `FloodRiskPredictor` predictions on real test rows

Run:
    python -m unittest discover -s ai-service/tests -p "test_*.py" -v
"""

import os
import sys
import tempfile
import unittest

import pandas as pd
from fastapi.testclient import TestClient

AI_SERVICE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
MODELING_DIR = os.path.join(AI_SERVICE_DIR, "src", "modeling")
for p in (AI_SERVICE_DIR, MODELING_DIR):
    if p not in sys.path:
        sys.path.insert(0, p)

from app.main import create_app  # noqa: E402
from flood_inference import EXPECTED_INPUT_COLUMNS  # noqa: E402
from flood_severity_inference import FloodSeverityPredictor  # noqa: E402


INDOFLOODS_CSV = os.path.join(AI_SERVICE_DIR, "data", "processed", "indofloods_severity_dataset.csv")


def valid_payload():
    return {
        "pre_event_rainfall_prev_1d_mm": 62.4,
        "pre_event_rainfall_prev_3d_mm": 115.0,
        "pre_event_rainfall_prev_5d_mm": 140.2,
        "pre_event_rainfall_prev_7d_mm": 158.0,
        "pre_event_rainfall_prev_10d_mm": 180.5,
        "event_month": 7,
        "state_code": "18",
        "district_lgd_code": "286",
    }


class TestFloodFastAPIService(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = create_app()
        cls.client_cm = TestClient(cls.app)
        cls.client = cls.client_cm.__enter__()
        cls.predictor = FloodSeverityPredictor()

    @classmethod
    def tearDownClass(cls):
        cls.client_cm.__exit__(None, None, None)

    def test_health_endpoint(self):
        resp = self.client.get("/health")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["status"], "ok")
        self.assertEqual(body["model_status"], "ready")
        self.assertTrue(body["model_loaded"])
        self.assertIn("indofloods_severity_v1", body["model_identifier"])
        self.assertIn("timestamp", body)

        legacy_resp = self.client.get("/api/health")
        self.assertEqual(legacy_resp.status_code, 200)
        self.assertEqual(legacy_resp.json()["model_loaded"], True)

    def test_valid_prediction_and_response_schema(self):
        resp = self.client.post("/api/v1/flood/predict", json=valid_payload())
        self.assertEqual(resp.status_code, 200)
        body = resp.json()

        expected_keys = {
            "prediction",
            "model_score",
            "prediction_threshold",
            "model_identifier",
            "validation_status",
            "risk_interpretation",
        }
        self.assertEqual(set(body.keys()), expected_keys)
        self.assertIn(body["prediction"], (0, 1))
        self.assertIsInstance(body["model_score"], float)
        self.assertGreaterEqual(body["model_score"], 0.0)
        self.assertLessEqual(body["model_score"], 1.0)
        self.assertEqual(body["prediction_threshold"], 0.5)
        self.assertEqual(body["validation_status"], "VALID")
        self.assertIn("NOT a calibrated", body["risk_interpretation"])

    def test_missing_or_non_finite_rainfall_rejected(self):
        # Missing field
        p_missing = valid_payload()
        del p_missing["pre_event_rainfall_prev_3d_mm"]
        r1 = self.client.post("/api/v1/flood/predict", json=p_missing)
        self.assertEqual(r1.status_code, 422)

        # Null / empty string rainfall
        for bad in (None, ""):
            p_bad = valid_payload()
            p_bad["pre_event_rainfall_prev_1d_mm"] = bad
            r2 = self.client.post("/api/v1/flood/predict", json=p_bad)
            self.assertEqual(r2.status_code, 422)

        # Raw JSON NaN / Infinity
        raw_nan = (
            '{"pre_event_rainfall_prev_1d_mm": NaN, "pre_event_rainfall_prev_3d_mm": 10.0, '
            '"pre_event_rainfall_prev_5d_mm": 10.0, "pre_event_rainfall_prev_7d_mm": 10.0, '
            '"pre_event_rainfall_prev_10d_mm": 10.0, "event_month": 7, "state_code": "18", "district_lgd_code": "286"}'
        )
        r3 = self.client.post(
            "/api/v1/flood/predict",
            content=raw_nan,
            headers={"Content-Type": "application/json"},
        )
        self.assertEqual(r3.status_code, 422)

        # Non-monotonic cumulative rainfall
        p_mono = valid_payload()
        p_mono["pre_event_rainfall_prev_1d_mm"] = 120.0
        p_mono["pre_event_rainfall_prev_3d_mm"] = 50.0
        r4 = self.client.post("/api/v1/flood/predict", json=p_mono)
        self.assertEqual(r4.status_code, 422)

    def test_negative_rainfall_rejected(self):
        p_neg = valid_payload()
        p_neg["pre_event_rainfall_prev_5d_mm"] = -1.0
        resp = self.client.post("/api/v1/flood/predict", json=p_neg)
        self.assertEqual(resp.status_code, 422)

    def test_invalid_month_rejected(self):
        for bad_month in (0, 13, -2, "July", True, 7.5):
            p_m = valid_payload()
            p_m["event_month"] = bad_month
            resp = self.client.post("/api/v1/flood/predict", json=p_m)
            self.assertEqual(resp.status_code, 422, f"Expected 422 for event_month={bad_month!r}")

    def test_invalid_district_and_state_codes_rejected(self):
        for bad_code in ("", "0", "000", "-10", "ABC", None, True):
            p_s = valid_payload()
            p_s["state_code"] = bad_code
            resp_s = self.client.post("/api/v1/flood/predict", json=p_s)
            self.assertEqual(resp_s.status_code, 422, f"Expected 422 for state_code={bad_code!r}")

            p_d = valid_payload()
            p_d["district_lgd_code"] = bad_code
            resp_d = self.client.post("/api/v1/flood/predict", json=p_d)
            self.assertEqual(resp_d.status_code, 422, f"Expected 422 for district_lgd_code={bad_code!r}")

    def test_model_loading_failure_handled_safely(self):
        with tempfile.TemporaryDirectory() as empty_dir:
            broken_app = create_app(artifacts_dir=empty_dir)
            with TestClient(broken_app) as broken_client:
                h_resp = broken_client.get("/health")
                self.assertEqual(h_resp.status_code, 503)
                h_body = h_resp.json()
                self.assertEqual(h_body["status"], "degraded")
                self.assertEqual(h_body["model_status"], "unavailable")
                self.assertFalse(h_body["model_loaded"])
                self.assertNotIn(empty_dir, h_resp.text)

                p_resp = broken_client.post("/api/v1/flood/predict", json=valid_payload())
                self.assertEqual(p_resp.status_code, 503)
                p_body = p_resp.json()
                self.assertEqual(p_body["detail"], "Flood prediction model is currently unavailable.")
                self.assertNotIn(empty_dir, p_resp.text)
                self.assertNotIn("Traceback", p_resp.text)

    def test_model_info_endpoint(self):
        resp = self.client.get("/api/v1/flood/model-info")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertIn("indofloods_severity_v1", body["model_identifier"])
        self.assertIn("pre_event_rainfall_prev_1d_mm", body["input_features"])
        self.assertGreater(len(body["model_derived_feature_importance"]), 0)
        self.assertGreater(len(body["limitations"]), 0)

    def test_api_matches_direct_predictor_on_real_test_records(self):
        df = pd.read_csv(INDOFLOODS_CSV, dtype={"event_month": str})
        df_test = df[df["split"] == "test"]
        # Sample 10 Flood (0) and 10 Severe Flood (1) real held-out INDOFLOODS test rows
        sample_df = pd.concat(
            [
                df_test[df_test["target_severity"] == 1].head(10),
                df_test[df_test["target_severity"] == 0].head(10),
            ],
            ignore_index=True,
        ).copy()
        # Add API gateway compatibility codes expected by FloodPredictionRequest
        sample_df["state_code"] = "18"
        sample_df["district_lgd_code"] = "286"
        records = sample_df[EXPECTED_INPUT_COLUMNS].to_dict(orient="records")
        direct_results = self.predictor.predict_batch(records)

        for rec, direct_out in zip(records, direct_results):
            resp = self.client.post("/api/v1/flood/predict", json=rec)
            self.assertEqual(resp.status_code, 200)
            api_out = resp.json()
            self.assertEqual(api_out["prediction"], direct_out["prediction"])
            self.assertEqual(api_out["model_score"], direct_out["model_score"])
            self.assertEqual(api_out["prediction_threshold"], direct_out["prediction_threshold"])
            self.assertEqual(api_out["model_identifier"], direct_out["model_identifier"])
            self.assertEqual(api_out["validation_status"], direct_out["validation_status"])

    def test_explanations_reflect_actual_month_and_inputs_not_global_weights(self):
        # Moderate supported monsoon rainfall uses active month & input contributions
        monsoon_mod = {
            "pre_event_rainfall_prev_1d_mm": 15.0,
            "pre_event_rainfall_prev_3d_mm": 35.0,
            "pre_event_rainfall_prev_5d_mm": 50.0,
            "pre_event_rainfall_prev_7d_mm": 70.0,
            "pre_event_rainfall_prev_10d_mm": 95.0,
            "event_month": 12,
            "state_code": "18",
            "district_lgd_code": "286",
        }
        resp = self.client.post("/api/v1/flood/predict", json=monsoon_mod)
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["validation_status"], "VALID")
        self.assertIn(body["prediction"], (0, 1))
        interp = body["risk_interpretation"]
        self.assertIn("Active input contributions:", interp)
        self.assertIn("cat__event_month_12", interp)
        self.assertNotIn("cat__event_month_10", interp)
        self.assertNotIn("Top global model weights:", interp)
        self.assertIn("=95.0mm", interp)

    def test_ood_safety_gate_blocks_dry_zero_low_profiles_and_allows_supported_profiles(self):
        # 1. All-zero rainfall -> OUT_OF_DISTRIBUTION (never classified Flood / Severe Flood)
        for month in (7, 12):
            zero_resp = self.client.post(
                "/api/v1/flood/predict",
                json={
                    "pre_event_rainfall_prev_1d_mm": 0.0,
                    "pre_event_rainfall_prev_3d_mm": 0.0,
                    "pre_event_rainfall_prev_5d_mm": 0.0,
                    "pre_event_rainfall_prev_7d_mm": 0.0,
                    "pre_event_rainfall_prev_10d_mm": 0.0,
                    "event_month": month,
                    "state_code": "18",
                    "district_lgd_code": "286",
                },
            )
            self.assertEqual(zero_resp.status_code, 200)
            z_body = zero_resp.json()
            self.assertEqual(z_body["validation_status"], "OUT_OF_DISTRIBUTION")
            self.assertIsNone(z_body["prediction"])
            self.assertIsNone(z_body["model_score"])
            self.assertEqual(z_body["prediction_threshold"], 0.5)
            self.assertIn("outside model training range", z_body["risk_interpretation"].lower())

        # 2. Low rainfall (10d < q05 = 21.80mm) -> OUT_OF_DISTRIBUTION
        low_resp = self.client.post(
            "/api/v1/flood/predict",
            json={
                "pre_event_rainfall_prev_1d_mm": 0.0,
                "pre_event_rainfall_prev_3d_mm": 0.0,
                "pre_event_rainfall_prev_5d_mm": 0.0,
                "pre_event_rainfall_prev_7d_mm": 0.0,
                "pre_event_rainfall_prev_10d_mm": 15.75,
                "event_month": 12,
                "state_code": "18",
                "district_lgd_code": "286",
            },
        )
        self.assertEqual(low_resp.status_code, 200)
        l_body = low_resp.json()
        self.assertEqual(l_body["validation_status"], "OUT_OF_DISTRIBUTION")
        self.assertIsNone(l_body["prediction"])
        self.assertIsNone(l_body["model_score"])

        # 3. Moderate & Heavy supported rainfall -> VALID (existing model & 0.5 threshold)
        for vals in ([15.0, 35.0, 50.0, 70.0, 95.0], [80.0, 90.0, 95.0, 100.0, 110.0]):
            sup_resp = self.client.post(
                "/api/v1/flood/predict",
                json={
                    "pre_event_rainfall_prev_1d_mm": vals[0],
                    "pre_event_rainfall_prev_3d_mm": vals[1],
                    "pre_event_rainfall_prev_5d_mm": vals[2],
                    "pre_event_rainfall_prev_7d_mm": vals[3],
                    "pre_event_rainfall_prev_10d_mm": vals[4],
                    "event_month": 7,
                    "state_code": "18",
                    "district_lgd_code": "286",
                },
            )
            self.assertEqual(sup_resp.status_code, 200)
            s_body = sup_resp.json()
            self.assertEqual(s_body["validation_status"], "VALID")
            self.assertIn(s_body["prediction"], (0, 1))
            self.assertIsNotNone(s_body["model_score"])


if __name__ == "__main__":
    unittest.main()
