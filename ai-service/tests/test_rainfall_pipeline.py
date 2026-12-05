#!/usr/bin/env python3
"""
Tests for NDIP Phase 5 — Near-Real-Time Rainfall Data Pipeline.

Mock HTTP responses are used strictly in unit/API tests and are explicitly marked
as mocks (`MockHttpResponse`). Live source retrieval is verified separately.
"""

import datetime
import math
import os
import sys
import unittest

from fastapi.testclient import TestClient

AI_SERVICE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SRC_DIR = os.path.join(AI_SERVICE_DIR, "src")
for p in (AI_SERVICE_DIR, SRC_DIR):
    if p not in sys.path:
        sys.path.insert(0, p)

from app.main import create_app  # noqa: E402
from rainfall import (  # noqa: E402
    DistrictNotFoundError,
    DistrictSpatialRegistry,
    IMDRestApiAdapter,
    OpenMeteoRainfallAdapter,
    RainfallPipelineService,
    RainfallSourceUnavailableError,
)


class MockHttpResponse:
    def __init__(self, status_code: int, json_body):
        self.status_code = status_code
        self._json_body = json_body

    def json(self):
        return self._json_body


class TestRainfallPipeline(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.registry = DistrictSpatialRegistry()

    def test_district_selection_and_post_2011_boundary_handling(self):
        # Valid pre-2011 LGD district: Dibrugarh (286), Assam (18)
        profile = self.registry.get_spatial_profile("286", state_code="18")
        self.assertEqual(profile.district_name, "Dibrugarh")
        self.assertEqual(profile.state_name, "Assam")
        self.assertGreater(len(profile.cells), 0)

        # Zero-padded Census 2011 code ('003' -> 3 in GeoJSON): Leh Ladakh (9), Ladakh (37)
        leh_profile = self.registry.get_spatial_profile("9", state_code="37")
        self.assertEqual(leh_profile.district_name, "Leh Ladakh")
        self.assertEqual(leh_profile.state_name, "Ladakh")
        self.assertEqual(leh_profile.census_2011_code, "003")
        self.assertGreater(len(leh_profile.cells), 0)

        # Mismatched state_code rejected
        with self.assertRaises(DistrictNotFoundError):
            self.registry.get_spatial_profile("286", state_code="9")

        # Unknown LGD code rejected
        with self.assertRaises(DistrictNotFoundError):
            self.registry.get_spatial_profile("999999")

        # Post-2011 district without Census 2011 polygon returns honest boundary status (no fabrication)
        service = RainfallPipelineService(registry=self.registry)
        # Find a real post-2011 district (census_2011_code == '000') from master CSV
        service.registry._ensure_loaded()
        post_2011_code = next(
            code
            for code, meta in service.registry._lgd_by_code.items()
            if meta["census_2011_code"] == "000"
        )
        res = service.get_district_rainfall_features(
            post_2011_code, assessment_date_str="2026-11-25"
        )
        self.assertEqual(res["coverage_status"], "UNMAPPED_BOUNDARY")
        self.assertFalse(res["suitable_for_model"])
        self.assertIsNone(res["calculated_features"]["pre_event_rainfall_prev_1d_mm"])

    def test_feature_calculation_and_strict_pre_event_cutoff(self):
        # Mock Open-Meteo HTTP response for [2026-11-20 .. 2026-11-30] where target t = 2026-11-30
        dates = [(datetime.date(2026, 11, 20) + datetime.timedelta(days=i)).isoformat() for i in range(11)]
        # Days t-10..t-1 get known rainfall: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] and day t (Nov 30) gets 999.0 (must be excluded!)
        precip = [1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0, 999.0]

        def mock_get(url, params=None, timeout=10.0):
            lats = params["latitude"].split(",")
            return MockHttpResponse(
                200,
                [{"daily": {"time": dates, "precipitation_sum": precip}} for _ in lats],
            )

        adapter = OpenMeteoRainfallAdapter(http_get=mock_get)
        service = RainfallPipelineService(
            registry=self.registry,
            adapters={"open_meteo": adapter},
            default_source_mode="open_meteo",
        )
        out = service.get_district_rainfall_features(
            "286", assessment_date_str="2026-11-30", state_code="18"
        )

        self.assertTrue(out["suitable_for_model"])
        self.assertEqual(out["coverage_status"], "VALID")
        self.assertEqual(out["observation_window"]["start_date"], "2026-11-20")
        self.assertEqual(out["observation_window"]["end_date"], "2026-11-29")
        feats = out["calculated_features"]
        # Verify strictly pre-event sums excluding target day t (999.0)
        self.assertAlmostEqual(feats["pre_event_rainfall_prev_1d_mm"], 10.0, places=2)
        self.assertAlmostEqual(feats["pre_event_rainfall_prev_3d_mm"], 27.0, places=2)   # 8+9+10
        self.assertAlmostEqual(feats["pre_event_rainfall_prev_5d_mm"], 40.0, places=2)   # 6+7+8+9+10
        self.assertAlmostEqual(feats["pre_event_rainfall_prev_7d_mm"], 49.0, places=2)   # 4..10
        self.assertAlmostEqual(feats["pre_event_rainfall_prev_10d_mm"], 55.0, places=2)  # 1..10
        self.assertEqual(feats["event_month"], 11)

    def test_missing_and_invalid_values_never_default_to_zero(self):
        # Day t-4 has None and Day t-8 has invalid negative (-5.0) & NaN -> prev_5d, prev_7d, prev_10d MUST be None!
        dates = [(datetime.date(2026, 11, 20) + datetime.timedelta(days=i)).isoformat() for i in range(10)]
        precip = [5.0, 5.0, -5.0, 5.0, 5.0, 5.0, None, 10.0, 10.0, 10.0]

        def mock_get(url, params=None, timeout=10.0):
            lats = params["latitude"].split(",")
            return MockHttpResponse(
                200,
                [{"daily": {"time": dates, "precipitation_sum": precip}} for _ in lats],
            )

        adapter = OpenMeteoRainfallAdapter(http_get=mock_get)
        service = RainfallPipelineService(
            registry=self.registry,
            adapters={"open_meteo": adapter},
            default_source_mode="open_meteo",
        )
        out = service.get_district_rainfall_features("286", assessment_date_str="2026-11-30")

        self.assertFalse(out["suitable_for_model"])
        self.assertEqual(out["coverage_status"], "INCOMPLETE")
        feats = out["calculated_features"]
        # t-1, t-2, t-3 are valid (10+10+10), so 1d and 3d windows are valid
        self.assertAlmostEqual(feats["pre_event_rainfall_prev_1d_mm"], 10.0, places=2)
        self.assertAlmostEqual(feats["pre_event_rainfall_prev_3d_mm"], 30.0, places=2)
        # t-4 is missing (None), so 5d, 7d, 10d MUST remain None (never zero-filled)
        self.assertIsNone(feats["pre_event_rainfall_prev_5d_mm"])
        self.assertIsNone(feats["pre_event_rainfall_prev_7d_mm"])
        self.assertIsNone(feats["pre_event_rainfall_prev_10d_mm"])
        self.assertTrue(any("Missing rainfall observations" in w for w in out["missing_data_warnings"]))

    def test_data_source_failure_and_imd_unconfigured_handling(self):
        imd_adapter = IMDRestApiAdapter(api_key="")
        self.assertEqual(imd_adapter.describe_status()["operational_status"], "restricted_api_key_required")

        profile = self.registry.get_spatial_profile("286")
        with self.assertRaises(RainfallSourceUnavailableError):
            imd_adapter.fetch_observations(
                profile, datetime.date(2026, 11, 20), datetime.date(2026, 11, 29)
            )

        def failing_get(url, params=None, timeout=10.0):
            return MockHttpResponse(503, {"error": "upstream down"})

        om_failing = OpenMeteoRainfallAdapter(http_get=failing_get)
        service = RainfallPipelineService(
            registry=self.registry,
            adapters={"open_meteo": om_failing},
            default_source_mode="open_meteo",
        )
        with self.assertRaises(RainfallSourceUnavailableError):
            service.get_district_rainfall_features("286", assessment_date_str="2026-11-30")

    def test_fastapi_rainfall_endpoints_and_error_responses(self):
        dates = [(datetime.date(2026, 11, 20) + datetime.timedelta(days=i)).isoformat() for i in range(10)]
        precip = [4.0] * 10

        def mock_get(url, params=None, timeout=10.0):
            lats = params["latitude"].split(",")
            return MockHttpResponse(
                200,
                [{"daily": {"time": dates, "precipitation_sum": precip}} for _ in lats],
            )

        app = create_app()
        with TestClient(app) as client:
            app.state.rainfall_service = RainfallPipelineService(
                registry=self.registry,
                adapters={"open_meteo": OpenMeteoRainfallAdapter(http_get=mock_get)},
                default_source_mode="open_meteo",
            )

            sources_resp = client.get("/api/v1/rainfall/sources")
            self.assertEqual(sources_resp.status_code, 200)
            self.assertEqual(sources_resp.json()["default_mode"], "open_meteo")

            valid_resp = client.get(
                "/api/v1/rainfall/district",
                params={"district_lgd_code": "286", "assessment_date": "2026-11-30", "state_code": "18"},
            )
            self.assertEqual(valid_resp.status_code, 200)
            body = valid_resp.json()
            self.assertEqual(body["district_name"], "Dibrugarh")
            self.assertEqual(body["state_name"], "Assam")
            self.assertTrue(body["suitable_for_model"])
            self.assertAlmostEqual(body["calculated_features"]["pre_event_rainfall_prev_10d_mm"], 40.0, places=2)
            self.assertEqual(body["data_freshness"], "near_real_time")
            self.assertIn("retrieved_at_utc", body)
            self.assertIn(body["data_source"]["observation_basis"], ("nwp_model_analysis", "historical_reanalysis"))
            self.assertFalse(body["data_source"]["is_direct_gauge_observation"])

            # Unknown district -> 404
            missing_dist = client.get("/api/v1/rainfall/district", params={"district_lgd_code": "999999"})
            self.assertEqual(missing_dist.status_code, 404)

            # Future assessment_date -> 422
            future_date = (datetime.date.today() + datetime.timedelta(days=5)).isoformat()
            future_resp = client.get(
                "/api/v1/rainfall/district",
                params={"district_lgd_code": "286", "assessment_date": future_date},
            )
            self.assertEqual(future_resp.status_code, 422)

            # Upstream failure -> 503 without traceback
            app.state.rainfall_service = RainfallPipelineService(
                registry=self.registry,
                adapters={"imd_api": IMDRestApiAdapter(api_key="")},
                default_source_mode="imd_api",
            )
            down_resp = client.get(
                "/api/v1/rainfall/district",
                params={"district_lgd_code": "286", "assessment_date": "2026-11-30"},
            )
            self.assertEqual(down_resp.status_code, 503)
            self.assertNotIn("Traceback", down_resp.text)

    def test_zero_rainfall_distinguished_from_missing_and_unit_validated(self):
        dates = [(datetime.date(2026, 11, 20) + datetime.timedelta(days=i)).isoformat() for i in range(10)]

        # Case 1: Actual 0.0 mm across all 10 days -> VALID & suitable_for_model=True
        def mock_zero_get(url, params=None, timeout=10.0):
            lats = params["latitude"].split(",")
            return MockHttpResponse(
                200,
                [
                    {
                        "daily_units": {"precipitation_sum": "mm"},
                        "daily": {"time": dates, "precipitation_sum": [0.0] * 10},
                    }
                    for _ in lats
                ],
            )

        svc_zero = RainfallPipelineService(
            registry=self.registry,
            adapters={"open_meteo": OpenMeteoRainfallAdapter(http_get=mock_zero_get)},
            default_source_mode="open_meteo",
        )
        out_zero = svc_zero.get_district_rainfall_features("286", assessment_date_str="2026-11-30")
        self.assertTrue(out_zero["suitable_for_model"])
        self.assertEqual(out_zero["coverage_status"], "VALID")
        self.assertEqual(out_zero["calculated_features"]["pre_event_rainfall_prev_10d_mm"], 0.0)
        self.assertTrue(any("Dry conditions (0.0 mm)" in w for w in out_zero["missing_data_warnings"]))

        # Case 2: Non-mm precipitation unit rejected cleanly
        def mock_bad_unit_get(url, params=None, timeout=10.0):
            lats = params["latitude"].split(",")
            return MockHttpResponse(
                200,
                [
                    {
                        "daily_units": {"precipitation_sum": "inch"},
                        "daily": {"time": dates, "precipitation_sum": [0.5] * 10},
                    }
                    for _ in lats
                ],
            )

        svc_bad_unit = RainfallPipelineService(
            registry=self.registry,
            adapters={"open_meteo": OpenMeteoRainfallAdapter(http_get=mock_bad_unit_get)},
            default_source_mode="open_meteo",
        )
        with self.assertRaises(RainfallSourceUnavailableError):
            svc_bad_unit.get_district_rainfall_features("286", assessment_date_str="2026-11-30")

    def test_automated_rainfall_to_flood_model_integration(self):
        dates = [(datetime.date(2026, 7, 1) + datetime.timedelta(days=i)).isoformat() for i in range(10)]
        precip = [12.0, 15.0, 18.0, 22.0, 25.0, 30.0, 35.0, 40.0, 52.0, 64.0]

        def mock_get(url, params=None, timeout=10.0):
            lats = params["latitude"].split(",")
            return MockHttpResponse(
                200,
                [
                    {
                        "daily_units": {"precipitation_sum": "mm"},
                        "daily": {"time": dates, "precipitation_sum": precip},
                    }
                    for _ in lats
                ],
            )

        app = create_app()
        with TestClient(app) as client:
            app.state.rainfall_service = RainfallPipelineService(
                registry=self.registry,
                adapters={"open_meteo": OpenMeteoRainfallAdapter(http_get=mock_get)},
                default_source_mode="open_meteo",
            )

            rf_resp = client.get(
                "/api/v1/rainfall/district",
                params={"district_lgd_code": "286", "state_code": "18", "assessment_date": "2026-07-11"},
            )
            self.assertEqual(rf_resp.status_code, 200)
            rf_data = rf_resp.json()
            self.assertTrue(rf_data["suitable_for_model"])
            feats = rf_data["calculated_features"]

            pred_payload = {
                "pre_event_rainfall_prev_1d_mm": feats["pre_event_rainfall_prev_1d_mm"],
                "pre_event_rainfall_prev_3d_mm": feats["pre_event_rainfall_prev_3d_mm"],
                "pre_event_rainfall_prev_5d_mm": feats["pre_event_rainfall_prev_5d_mm"],
                "pre_event_rainfall_prev_7d_mm": feats["pre_event_rainfall_prev_7d_mm"],
                "pre_event_rainfall_prev_10d_mm": feats["pre_event_rainfall_prev_10d_mm"],
                "event_month": feats["event_month"],
                "state_code": rf_data["state_code"],
                "district_lgd_code": rf_data["district_lgd_code"],
            }
            pred_resp = client.post("/api/v1/flood/predict", json=pred_payload)
            self.assertEqual(pred_resp.status_code, 200)
            pred_body = pred_resp.json()
            self.assertIn(pred_body["prediction"], (0, 1))
            self.assertTrue(0.0 <= pred_body["model_score"] <= 1.0)
            self.assertIn("indofloods", pred_body["model_identifier"].lower())

            # Incomplete rainfall window (None in 5d window) must be blocked by validation (422)
            bad_payload = dict(pred_payload)
            bad_payload["pre_event_rainfall_prev_5d_mm"] = None
            bad_pred = client.post("/api/v1/flood/predict", json=bad_payload)
            self.assertEqual(bad_pred.status_code, 422)


if __name__ == "__main__":
    unittest.main()
