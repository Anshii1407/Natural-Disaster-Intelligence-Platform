#!/usr/bin/env python3
"""
Automated tests for NDIP Assam 48-hour early-warning flood model & FastAPI endpoints.

Covers:
  - Model & preprocessor loading and schema parity against real held-out 2023 test records
  - Configurable alert threshold (default 0.2734, runtime override without retraining)
  - Feature validation (422 for non-monotonic, negative, NaN, future dates, extra fields)
  - Missing data & stale river telemetry guards (UNAVAILABLE_INSUFFICIENT_DATA, never fabricated)
  - Unsupported district handling (UNAVAILABLE_UNSUPPORTED_DISTRICT)
  - Automated observation assessment (/assess) on real 2023 CWC + rainfall vs live missing telemetry
  - Model-info endpoint & 503 failure isolation without path/traceback leakage
"""

import datetime as dt
import os
import sys
import tempfile
import unittest

import pandas as pd
from fastapi.testclient import TestClient

AI_SERVICE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
MODELING_DIR = os.path.join(AI_SERVICE_DIR, "src", "modeling")
SRC_DIR = os.path.join(AI_SERVICE_DIR, "src")
for _p in (AI_SERVICE_DIR, MODELING_DIR, SRC_DIR):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from app.main import create_app  # noqa: E402
from assam_48h_inference import (  # noqa: E402
    DEFAULT_ALERT_THRESHOLD,
    Assam48hObservationResolver,
    Assam48hPredictor,
    latest_complete_cutoff_date_ist,
)
from rainfall.adapters import OpenMeteoRainfallAdapter  # noqa: E402
from rainfall.district_registry import DistrictSpatialRegistry  # noqa: E402
from river.cwc_ffs_service import CwcFfsRiverService  # noqa: E402

DATASET_48H_CSV = os.path.join(
    AI_SERVICE_DIR, "data", "processed", "assam_binary_flood_dataset_48h.csv"
)


def valid_assam_48h_payload():
    return {
        "district_lgd_code": "286",
        "state_code": "18",
        "prediction_date": "2023-06-15",
        "rainfall_prev_1d_mm": 42.5,
        "rainfall_prev_3d_mm": 98.0,
        "rainfall_prev_5d_mm": 130.4,
        "rainfall_prev_7d_mm": 165.0,
        "district_thresholded_station_count": 2,
        "stations_reporting_at_cutoff": 2,
        "latest_riverlevel_lag_days": 0,
        "latest_riverlevel_max_m": 105.62,
        "latest_riverlevel_mean_m": 105.41,
        "min_margin_to_warning_m": 0.08,
        "min_margin_to_danger_m": 1.15,
        "max_stage_prev_3d_margin_to_warning_m": 0.08,
        "riverlevel_change_1d_m": 0.45,
        "riverlevel_change_3d_m": 0.92,
    }


class StubRainfallService:
    """Deterministic local stub avoiding external network calls in unit tests."""

    def get_rainfall_window_through_cutoff(
        self,
        district_lgd_code: str,
        cutoff_date: dt.date,
        state_code=None,
        source=None,
    ):
        return {
            "windows": {
                "rainfall_prev_1d_mm": 25.4,
                "rainfall_prev_3d_mm": 64.0,
                "rainfall_prev_5d_mm": 91.2,
                "rainfall_prev_7d_mm": 122.0,
            },
            "data_source": {
                "source_id": "test_stub_rain",
                "source_name": "Deterministic Test Rainfall Source",
                "observation_basis": "historical_reanalysis",
                "is_direct_gauge_observation": False,
            },
            "data_freshness": "historical",
            "warnings": [],
            "retrieved_at_utc": "2026-12-02T10:00:00+00:00",
        }


class MockHttpResponse:
    def __init__(self, status_code: int, json_body):
        self.status_code = status_code
        self._json_body = json_body

    def json(self):
        return self._json_body


class TestAssam48hFastAPIService(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = create_app(enable_background_refresh=False)
        cls.client_cm = TestClient(cls.app)
        cls.client = cls.client_cm.__enter__()
        cls.predictor = Assam48hPredictor()

    @classmethod
    def tearDownClass(cls):
        cls.client_cm.__exit__(None, None, None)

    def test_model_info_and_configurable_threshold(self):
        resp = self.client.get("/api/v1/flood/assam-48h/model-info")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["model_version"], "assam_binary_48h_v1")
        self.assertAlmostEqual(body["alert_threshold"], DEFAULT_ALERT_THRESHOLD, places=4)
        self.assertEqual(len(body["supported_districts"]), 19)
        self.assertIn("next-two-calendar-day", body["resolution_disclaimer"].lower())

        # Override configurable threshold without retraining
        app_custom = create_app(assam_48h_threshold=0.55, enable_background_refresh=False)
        with TestClient(app_custom) as c_custom:
            info = c_custom.get("/api/v1/flood/assam-48h/model-info").json()
            self.assertAlmostEqual(info["alert_threshold"], 0.55, places=4)

    def test_valid_prediction_output_fields_and_forecast_window(self):
        resp = self.client.post("/api/v1/flood/assam-48h/predict", json=valid_assam_48h_payload())
        self.assertEqual(resp.status_code, 200)
        body = resp.json()

        self.assertEqual(body["district_lgd_code"], "286")
        self.assertEqual(body["district_name"], "Dibrugarh")
        self.assertEqual(body["prediction_status"], "VALID")
        self.assertIsInstance(body["flood_risk_score"], float)
        self.assertGreaterEqual(body["flood_risk_score"], 0.0)
        self.assertLessEqual(body["flood_risk_score"], 1.0)
        self.assertAlmostEqual(body["alert_threshold"], 0.2734, places=4)
        self.assertIn(body["alert_category"], ("FLOOD_WARNING", "LOW_RISK"))
        self.assertEqual(body["prediction_timestamp"], "2023-06-15T23:59:59+05:30")
        self.assertEqual(body["forecast_window"]["start_date"], "2023-06-16")
        self.assertEqual(body["forecast_window"]["end_date"], "2023-06-17")
        self.assertEqual(body["forecast_window"]["horizon_type"], "next_two_calendar_days")
        self.assertEqual(body["model_version"], "assam_binary_48h_v1")
        self.assertIn("not an exact hour-level", body["resolution_disclaimer"].lower())

    def test_parity_with_direct_predictor_on_real_2023_test_records(self):
        df = pd.read_csv(DATASET_48H_CSV)
        df_test = df[df["split"] == "test"]
        sample_df = pd.concat(
            [
                df_test[df_test["target_flood_48h"] == 1].head(5),
                df_test[df_test["target_flood_48h"] == 0].head(5),
            ],
            ignore_index=True,
        )

        cols = [
            "district_lgd_code",
            "state_code",
            "prediction_date",
            "rainfall_prev_1d_mm",
            "rainfall_prev_3d_mm",
            "rainfall_prev_5d_mm",
            "rainfall_prev_7d_mm",
            "district_thresholded_station_count",
            "stations_reporting_at_cutoff",
            "latest_riverlevel_lag_days",
            "latest_riverlevel_max_m",
            "latest_riverlevel_mean_m",
            "min_margin_to_warning_m",
            "min_margin_to_danger_m",
            "max_stage_prev_3d_margin_to_warning_m",
            "riverlevel_change_1d_m",
            "riverlevel_change_3d_m",
        ]
        for _, row in sample_df.iterrows():
            rec = {}
            for k in cols:
                v = row[k]
                rec[k] = None if pd.isna(v) else (v.item() if hasattr(v, "item") else v)
            direct = self.predictor.assess_one(rec)
            api_resp = self.client.post("/api/v1/flood/assam-48h/predict", json=rec)
            self.assertEqual(api_resp.status_code, 200)
            api_body = api_resp.json()
            self.assertEqual(api_body["flood_risk_score"], direct["flood_risk_score"])
            self.assertEqual(api_body["alert_category"], direct["alert_category"])
            self.assertEqual(api_body["prediction_status"], direct["prediction_status"])

    def test_feature_validation_rejects_invalid_inputs_422(self):
        # Negative rainfall
        p_neg = valid_assam_48h_payload()
        p_neg["rainfall_prev_1d_mm"] = -2.0
        self.assertEqual(self.client.post("/api/v1/flood/assam-48h/predict", json=p_neg).status_code, 422)

        # Non-monotonic rainfall
        p_mono = valid_assam_48h_payload()
        p_mono["rainfall_prev_1d_mm"] = 100.0
        p_mono["rainfall_prev_3d_mm"] = 20.0
        self.assertEqual(self.client.post("/api/v1/flood/assam-48h/predict", json=p_mono).status_code, 422)

        # Future prediction_date
        p_fut = valid_assam_48h_payload()
        p_fut["prediction_date"] = "2099-01-01"
        self.assertEqual(self.client.post("/api/v1/flood/assam-48h/predict", json=p_fut).status_code, 422)

        # Unexpected extra field
        p_extra = valid_assam_48h_payload()
        p_extra["unexpected_field"] = 123
        self.assertEqual(self.client.post("/api/v1/flood/assam-48h/predict", json=p_extra).status_code, 422)

    def test_missing_or_stale_observations_return_honest_unavailable(self):
        # Missing rainfall -> never zero-filled, returns UNAVAILABLE
        p_miss_rain = valid_assam_48h_payload()
        p_miss_rain["rainfall_prev_7d_mm"] = None
        r1 = self.client.post("/api/v1/flood/assam-48h/predict", json=p_miss_rain)
        self.assertEqual(r1.status_code, 200)
        b1 = r1.json()
        self.assertEqual(b1["prediction_status"], "UNAVAILABLE_INSUFFICIENT_DATA")
        self.assertIsNone(b1["flood_risk_score"])
        self.assertEqual(b1["alert_category"], "UNAVAILABLE")

        # Stale river observation (lag > 3) -> UNAVAILABLE
        p_stale = valid_assam_48h_payload()
        p_stale["latest_riverlevel_lag_days"] = 5
        r2 = self.client.post("/api/v1/flood/assam-48h/predict", json=p_stale)
        self.assertEqual(r2.status_code, 200)
        b2 = r2.json()
        self.assertEqual(b2["prediction_status"], "UNAVAILABLE_INSUFFICIENT_DATA")
        self.assertIsNone(b2["flood_risk_score"])
        self.assertEqual(b2["alert_category"], "UNAVAILABLE")

        # Missing core river stage -> UNAVAILABLE
        p_miss_riv = valid_assam_48h_payload()
        p_miss_riv["min_margin_to_warning_m"] = None
        r3 = self.client.post("/api/v1/flood/assam-48h/predict", json=p_miss_riv)
        self.assertEqual(r3.status_code, 200)
        self.assertEqual(r3.json()["prediction_status"], "UNAVAILABLE_INSUFFICIENT_DATA")

        # Optional river delta missing -> still predicts using trained pipeline imputer + logs warning
        p_opt = valid_assam_48h_payload()
        p_opt["riverlevel_change_1d_m"] = None
        r4 = self.client.post("/api/v1/flood/assam-48h/predict", json=p_opt)
        self.assertEqual(r4.status_code, 200)
        b4 = r4.json()
        self.assertEqual(b4["prediction_status"], "VALID")
        self.assertTrue(any("riverlevel_change_1d_m" in w for w in b4["missing_data_warnings"]))

    def test_unsupported_district_handled_honestly(self):
        p_other = valid_assam_48h_payload()
        p_other["district_lgd_code"] = "999"
        p_other["state_code"] = "10"
        resp = self.client.post("/api/v1/flood/assam-48h/predict", json=p_other)
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["prediction_status"], "UNAVAILABLE_UNSUPPORTED_DISTRICT")
        self.assertIsNone(body["flood_risk_score"])
        self.assertEqual(body["alert_category"], "UNAVAILABLE")

    def test_automated_assess_real_cwc_archive_and_live_unavailable_river(self):
        # Offline deterministic river mock simulating unreachable CWC live API
        def failing_cwc_get(url, params=None, timeout=15.0):
            return MockHttpResponse(503, {"error": "CWC offline"})

        offline_river = CwcFfsRiverService(http_get=failing_cwc_get)
        app_stub = create_app(enable_background_refresh=False)
        with TestClient(app_stub) as client_stub:
            app_stub.state.assam_48h_service._resolver = Assam48hObservationResolver(
                rainfall_service=StubRainfallService(),
                river_service=offline_river,
                rainfall_cache_ttl_seconds=0,
            )
            # Covered 2023 monsoon date -> real CWC archive river levels + stub rainfall -> VALID score
            r_ok = client_stub.post(
                "/api/v1/flood/assam-48h/assess",
                json={"district_lgd_code": "286", "state_code": "18", "prediction_date": "2023-06-15"},
            )
            self.assertEqual(r_ok.status_code, 200)
            b_ok = r_ok.json()
            self.assertEqual(b_ok["prediction_status"], "VALID")
            self.assertIsNotNone(b_ok["flood_risk_score"])
            self.assertEqual(b_ok["input_data_sources"]["river_source"]["source_id"], "cwc_ffs_daily_archive")

            # Live date when CWC FFS API is unreachable -> honest unavailable, never falls back to archive
            r_live = client_stub.post(
                "/api/v1/flood/assam-48h/assess",
                json={"district_lgd_code": "286", "state_code": "18", "prediction_date": "2026-12-04"},
            )
            self.assertEqual(r_live.status_code, 200)
            b_live = r_live.json()
            self.assertEqual(b_live["prediction_status"], "UNAVAILABLE_INSUFFICIENT_DATA")
            self.assertIsNone(b_live["flood_risk_score"])
            self.assertEqual(b_live["alert_category"], "UNAVAILABLE")
            self.assertTrue(
                any("Historical archive is never substituted" in w for w in b_live["missing_data_warnings"])
            )

    def test_live_cwc_ffs_mock_aggregation_and_sources_status(self):
        # Deterministic CWC FFS HHS mock payload for Dibrugarh stations (2026-12-01..2026-12-04)
        sample_rows = [
            {"id": {"dataTime": "2026-12-01T08:00:00", "datatypeCode": "HHS", "stationCode": "010-UBDDIB"}, "dataValue": 102.70, "stationCode": "010-UBDDIB"},
            {"id": {"dataTime": "2026-12-03T08:00:00", "datatypeCode": "HHS", "stationCode": "010-UBDDIB"}, "dataValue": 102.64, "stationCode": "010-UBDDIB"},
            {"id": {"dataTime": "2026-12-04T08:00:00", "datatypeCode": "HHS", "stationCode": "010-UBDDIB"}, "dataValue": 102.60, "stationCode": "010-UBDDIB"},
            {"id": {"dataTime": "2026-12-04T13:00:00", "datatypeCode": "HHS", "stationCode": "010-UBDDIB"}, "dataValue": 102.62, "stationCode": "010-UBDDIB"},
            {"id": {"dataTime": "2026-12-04T13:00:00", "datatypeCode": "HHS", "stationCode": "012-ubddib"}, "dataValue": "NaN", "stationCode": "012-ubddib"},
        ]

        def mock_cwc_get(url, params=None, timeout=15.0):
            return MockHttpResponse(200, sample_rows)

        ist_tz = dt.timezone(dt.timedelta(hours=5, minutes=30))
        fixed_now = dt.datetime(2026, 12, 5, 1, 30, 0, tzinfo=ist_tz)
        river_svc = CwcFfsRiverService(http_get=mock_cwc_get, now_provider=lambda: fixed_now)

        app_live_mock = create_app(enable_background_refresh=False)
        with TestClient(app_live_mock) as c:
            app_live_mock.state.assam_48h_service._resolver = Assam48hObservationResolver(
                rainfall_service=StubRainfallService(),
                river_service=river_svc,
                rainfall_cache_ttl_seconds=0,
            )
            resp = c.post(
                "/api/v1/flood/assam-48h/assess",
                json={"district_lgd_code": "286", "state_code": "18", "prediction_date": "2026-12-04"},
            )
            self.assertEqual(resp.status_code, 200)
            body = resp.json()
            self.assertEqual(body["prediction_status"], "VALID")
            self.assertEqual(body["input_data_sources"]["river_source"]["source_id"], "cwc_ffs_live_api")
            self.assertEqual(body["data_freshness"]["river_observation_lag_days"], 0)
            self.assertEqual(body["data_freshness"]["river_latest_observation"], "2026-12-04T13:00:00+05:30")
            self.assertAlmostEqual(body["inputs_used"]["latest_riverlevel_max_m"], 102.62, places=4)
            self.assertAlmostEqual(body["inputs_used"]["latest_riverlevel_mean_m"], 102.61, places=4)
            self.assertEqual(body["inputs_used"]["stations_reporting_at_cutoff"], 1)
            self.assertEqual(body["inputs_used"]["district_thresholded_station_count"], 4)

            status_resp = c.get("/api/v1/flood/assam-48h/sources-status")
            self.assertEqual(status_resp.status_code, 200)
            self.assertEqual(status_resp.json()["river_source"]["supported_districts_count"], 19)

    def test_open_meteo_0830_ist_cutoff_and_incomplete_day_guard(self):
        ist_tz = dt.timezone(dt.timedelta(hours=5, minutes=30))
        # At 01:50 IST on Dec 5, Dec 5 08:30 IST has NOT happened yet -> latest complete is Dec 4
        early_now = dt.datetime(2026, 12, 5, 1, 50, 0, tzinfo=ist_tz)
        self.assertEqual(latest_complete_cutoff_date_ist(early_now), dt.date(2026, 12, 4))
        after_now = dt.datetime(2026, 12, 5, 9, 0, 0, tzinfo=ist_tz)
        self.assertEqual(latest_complete_cutoff_date_ist(after_now), dt.date(2026, 12, 5))

        # Build hourly series for 2026-12-03T00:00 .. 2026-12-05T23:00
        times = []
        vals = []
        cur = dt.datetime(2026, 12, 3, 0, 0)
        while cur <= dt.datetime(2026, 12, 5, 23, 0):
            times.append(cur.strftime("%Y-%m-%dT%H:%M"))
            # Put 1.0 mm/h on Dec 3 09:00..Dec 4 08:00 (24.0 mm for Dec 4) and 99.0 mm/h after Dec 5 02:00 (future!)
            if dt.datetime(2026, 12, 3, 9, 0) <= cur <= dt.datetime(2026, 12, 4, 8, 0):
                vals.append(1.0)
            elif cur >= dt.datetime(2026, 12, 5, 2, 0):
                vals.append(99.0)
            else:
                vals.append(0.0)
            cur += dt.timedelta(hours=1)

        def mock_om_get(url, params=None, timeout=12.0):
            lats = params["latitude"].split(",")
            return MockHttpResponse(
                200,
                [{"hourly_units": {"precipitation": "mm"}, "hourly": {"time": times, "precipitation": vals}} for _ in lats],
            )

        reg = DistrictSpatialRegistry()
        prof = reg.get_spatial_profile("286", state_code="18")
        adapter = OpenMeteoRainfallAdapter(http_get=mock_om_get, now_provider=lambda: early_now)
        batch = adapter.fetch_observations_imd_0830_ist(
            prof, dt.date(2026, 12, 4), dt.date(2026, 12, 5)
        )
        self.assertEqual(batch.observation_timestamps, ["2026-12-04"])
        self.assertNotIn("2026-12-05", batch.daily_cell_values)
        first_cell = prof.cells[0].grid_index
        self.assertAlmostEqual(batch.daily_cell_values["2026-12-04"][first_cell], 24.0, places=4)
        self.assertTrue(any("have not completed" in w for w in batch.warnings))

    def test_model_loading_failure_returns_503_safely(self):
        with tempfile.TemporaryDirectory() as empty_dir:
            broken_app = create_app(assam_48h_artifacts_dir=empty_dir, enable_background_refresh=False)
            with TestClient(broken_app) as broken_client:
                resp = broken_client.post(
                    "/api/v1/flood/assam-48h/predict",
                    json=valid_assam_48h_payload(),
                )
                self.assertEqual(resp.status_code, 503)
                self.assertNotIn(empty_dir, resp.text)
                self.assertNotIn("Traceback", resp.text)

                info_resp = broken_client.get("/api/v1/flood/assam-48h/model-info")
                self.assertEqual(info_resp.status_code, 503)


if __name__ == "__main__":
    unittest.main()
