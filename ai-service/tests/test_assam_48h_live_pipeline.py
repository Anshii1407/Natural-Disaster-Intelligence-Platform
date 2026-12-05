#!/usr/bin/env python3
"""
Live-Data Integration Tests for NDIP Phase 7 — Assam 48-Hour Flood Early Warning
================================================================================
Kept strictly separate from historical / mocked unit tests.
Executes real network calls against:
  1. Official CWC Flood Forecasting System (`https://ffs.india-water.gov.in`)
  2. Open-Meteo Near-Real-Time Hourly Precipitation (`https://api.open-meteo.com`)

Verifies:
  - Exact daily parity between CWC FFS live HHS API and local `riverlevel_daily.csv` (May 2024)
  - Live CWC FFS coverage across all 19 supported Assam districts
  - Complete end-to-end `POST /api/v1/flood/assam-48h/assess` using real live observations
  - Honest handling of incomplete today_ist before 08:30 IST vs latest complete cutoff
"""

import csv
import datetime as dt
import os
import sys
import unittest

from fastapi.testclient import TestClient

AI_SERVICE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
MODELING_DIR = os.path.join(AI_SERVICE_DIR, "src", "modeling")
SRC_DIR = os.path.join(AI_SERVICE_DIR, "src")
DATA_PROC_DIR = os.path.join(SRC_DIR, "data_processing")
for _p in (AI_SERVICE_DIR, MODELING_DIR, SRC_DIR, DATA_PROC_DIR):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from app.main import create_app  # noqa: E402
from assam_48h_inference import ASSAM_19_BY_LGD, latest_complete_cutoff_date_ist  # noqa: E402
from build_assam_binary_flood_dataset import ASSAM_19_DISTRICTS  # noqa: E402
from river.cwc_ffs_service import CwcFfsRiverService  # noqa: E402


class TestAssam48hLivePipeline(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.app = create_app(enable_background_refresh=False)
        cls.client_cm = TestClient(cls.app)
        cls.client = cls.client_cm.__enter__()

    @classmethod
    def tearDownClass(cls):
        cls.client_cm.__exit__(None, None, None)

    def test_live_cwc_ffs_matches_may_2024_csv_parity(self):
        """Proves CWC FFS HHS API daily aggregation matches `riverlevel_daily.csv` exactly."""
        csv_path = os.path.join(
            AI_SERVICE_DIR, "data", "raw", "assam", "cwc_ffs", "riverlevel_daily.csv"
        )
        csv_2024 = {}
        with open(csv_path, "r", encoding="utf-8") as fh:
            for row in csv.DictReader(fh):
                if row.get("stationCode") == "010-UBDDIB" and "2024-05-25" <= (row.get("Date") or "") <= "2024-05-30":
                    csv_2024[row["Date"]] = (
                        float(row["riverlevel_mean"]),
                        float(row["riverlevel_min"]),
                        float(row["riverlevel_max"]),
                    )
        self.assertEqual(len(csv_2024), 6)

        river_svc = CwcFfsRiverService()
        bundle = river_svc.get_station_daily_for_cutoff("DIBRUGARH", dt.date(2024, 5, 30))
        self.assertEqual(bundle["source_meta"]["source_id"], "cwc_ffs_live_api")
        smap = bundle["station_daily"].get("010-UBDDIB", {})
        for d_str, (exp_mean, exp_min, exp_max) in csv_2024.items():
            obs = smap.get(dt.date.fromisoformat(d_str))
            self.assertIsNotNone(obs, f"Missing live CWC FFS HHS for {d_str}")
            self.assertAlmostEqual(obs["mean"], exp_mean, places=3)
            self.assertAlmostEqual(obs["min"], exp_min, places=3)
            self.assertAlmostEqual(obs["max"], exp_max, places=3)

    def test_live_cwc_ffs_refresh_covers_all_19_assam_districts(self):
        """Refreshes live CWC FFS cache and verifies telemetry across all 19 Assam districts."""
        status = self.app.state.assam_48h_service.refresh_live_sources(force=True)
        self.assertEqual(status["supported_districts_count"], 19)
        self.assertEqual(status["districts_with_live_telemetry"], 19)
        self.assertGreaterEqual(status["active_live_stations_count"], 28)
        self.assertIsNotNone(status["latest_observation_timestamp_ist"])

        # Confirm latest observation is within 3 days of today IST
        latest_date = dt.date.fromisoformat(status["latest_observation_timestamp_ist"][:10])
        today_ist = dt.datetime.now(dt.timezone(dt.timedelta(hours=5, minutes=30))).date()
        self.assertLessEqual((today_ist - latest_date).days, 3)

    def test_live_end_to_end_assess_all_19_districts_latest_cutoff(self):
        """Runs full live `/assess` across all 19 supported Assam districts on latest complete cutoff."""
        expected_cutoff = latest_complete_cutoff_date_ist().isoformat()
        for lgd, meta in sorted(ASSAM_19_BY_LGD.items(), key=lambda x: x[1]["district_name"]):
            resp = self.client.post(
                "/api/v1/flood/assam-48h/assess",
                json={"district_lgd_code": lgd, "state_code": "18"},
            )
            self.assertEqual(resp.status_code, 200, resp.text)
            body = resp.json()
            self.assertEqual(body["prediction_date"], expected_cutoff)
            self.assertEqual(
                body["prediction_status"],
                "VALID",
                msg=f"{meta['district_name']} (LGD {lgd}) warnings: {body['missing_data_warnings']}",
            )
            self.assertIsNotNone(body["flood_risk_score"])
            self.assertIn(body["alert_category"], ("FLOOD_WARNING", "LOW_RISK"))
            self.assertEqual(body["input_data_sources"]["river_source"]["source_id"], "cwc_ffs_live_api")
            self.assertEqual(body["input_data_sources"]["rainfall_source"]["source_id"], "open_meteo")
            self.assertLessEqual(body["data_freshness"]["river_observation_lag_days"], 3)
            self.assertIsNotNone(body["data_freshness"]["river_latest_observation"])
            self.assertIsNotNone(body["data_freshness"]["rainfall_latest_observation"])

    def test_live_sources_status_endpoint(self):
        resp = self.client.get("/api/v1/flood/assam-48h/sources-status")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["river_source"]["supported_districts_count"], 19)
        self.assertEqual(body["refresh_interval_seconds"], 3600)
        self.assertTrue(len(body["rainfall_sources"]) >= 3)


if __name__ == "__main__":
    unittest.main()
