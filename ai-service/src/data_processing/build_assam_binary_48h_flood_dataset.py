#!/usr/bin/env python3
"""
build_assam_binary_48h_flood_dataset.py
---------------------------------------
NDIP Phase 6F — Assam 48-Hour Early-Warning Binary Flood Dataset Builder.

Preserves all existing 24h datasets, scripts, reports, and raw files untouched.
Creates a separate 48-hour early-warning panel across the 19 thresholded Assam
districts for 2018-2023 using strictly pre-cutoff inputs (<= prediction_timestamp).

Target Definition:
- prediction_timestamp = "{prediction_date}T23:59:59+05:30" (end-of-day IST cutoff)
- forecast_window      = (prediction_timestamp, prediction_timestamp + 48h]
                       = complete calendar days {prediction_date + 1d, prediction_date + 2d}
- Class 1 (FLOOD)      : A verified flood onset (IFI-anchored or CWC danger-wave onset)
                         occurs strictly after prediction_timestamp within the next 48h
                         (i.e. onset_date in {t0 + 1d, t0 + 2d}), while t0 is not already
                         inside an active flood wave.
- Class 0 (NO_FLOOD)   : No verified flood onset in {t0 + 1d, t0 + 2d}, complete CWC
                         monitoring coverage on t0, t0+1, and t0+2 with all gauges
                         strictly < warningLevel, and none of {t0, t0+1, t0+2} inside any
                         active wave, +/-14d transition buffer, or unconfirmed IFI window.

Chronological Event-Grouped Splits:
- Train      : 2018-2021
- Validation : 2022
- Test       : 2023
Cross-split 48h target windows (Dec 30-31 of split boundary years and 2023) are excluded.

Outputs:
- ai-service/data/processed/assam_binary_flood_dataset_48h.csv
- ai-service/data/processed/assam_binary_48h_dataset_report.json
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import os
import sys
from collections import Counter, defaultdict
from typing import Any, Dict, List, Optional, Set, Tuple

import numpy as np

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
AI_SERVICE_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
sys.path.insert(0, SCRIPT_DIR)

from build_assam_binary_flood_dataset import (
    ASSAM_19_DISTRICTS,
    END_DATE,
    LGD_TO_NORM_KEY,
    START_DATE,
    TRANSITION_BUFFER_DAYS,
    cluster_district_flood_waves,
    detect_cwc_danger_waves,
    load_asdma_drims_monthly,
    load_cwc_ffs_assam_data,
    load_ifi_events_for_assam_19,
    month_to_season,
    split_from_year,
)

MODEL_FEATURE_COLUMNS = [
    "prediction_year",
    "prediction_month",
    "season",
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

OUTPUT_COLUMNS = [
    "split",
    "state_code",
    "state_name",
    "district_lgd_code",
    "census_2011_code",
    "district_name",
    "prediction_date",
    "prediction_timestamp",
    "forecast_window_start",
    "forecast_window_end",
    "prediction_year",
    "prediction_month",
    "season",
    "target_flood_48h",
    "onset_date",
    "onset_lead_days",
    "lead_horizon_bucket",
    "label_source",
    "event_cluster_id",
    "asdma_drims_month_status",
    "rainfall_prev_1d_mm",
    "rainfall_prev_3d_mm",
    "rainfall_prev_5d_mm",
    "rainfall_prev_7d_mm",
    "imd_spatial_coverage_ratio",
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


LGDCODE_TO_DKEY: Dict[str, str] = {
    str(meta["district_lgd_code"]): dkey for dkey, meta in ASSAM_19_DISTRICTS.items()
}


def resolve_drims_status(
    drims_monthly: Dict[str, Dict[str, Any]],
    dkey: str,
    ref_date: dt.date,
) -> str:
    ym = f"{ref_date.year:04d}-{ref_date.month:02d}"
    entry = drims_monthly.get(ym)
    if entry is None:
        return "NO_DRIMS_ARCHIVE_FOR_MONTH"
    if dkey in entry["affected_districts"]:
        return f"DRIMS_AFFECTED_IN_MONTH_TOTAL_{entry['total_affected']}"
    return f"DRIMS_NOT_IN_AFFECTED_LIST_TOTAL_{entry['total_affected']}"


def load_imd_daily_r1_for_assam_19(
    training_csv_path: str,
) -> Dict[Tuple[str, dt.date], Dict[str, Any]]:
    """
    Loads daily area-weighted IMD rainfall (`same_day_rainfall_r1_mm`, 24h ending
    08:30 IST on `event_date`) for the 19 study districts across 2017-12-20..2023-12-31.
    At prediction_timestamp = "{t0}T23:59:59+05:30", only dates <= t0 are accessed.
    """
    imd_daily: Dict[Tuple[str, dt.date], Dict[str, Any]] = {}
    lookback_min = dt.date(2017, 12, 20)

    with open(training_csv_path, "r", encoding="utf-8") as fh:
        reader = csv.DictReader(fh)
        for row in reader:
            if row.get("state_code") != "18":
                continue
            lgd_str = str(row.get("district_lgd_code") or "").strip()
            dkey = LGDCODE_TO_DKEY.get(lgd_str)
            if not dkey:
                continue

            ev_str = row.get("event_date") or ""
            try:
                ev_dt = dt.date.fromisoformat(ev_str)
            except ValueError:
                continue
            if ev_dt < lookback_min or ev_dt > END_DATE:
                continue

            r1_raw = row.get("same_day_rainfall_r1_mm", "")
            cov_raw = row.get("spatial_coverage_ratio", "")
            is_missing = str(row.get("is_missing_rainfall", "")).strip().lower() == "true"

            r1_val: Optional[float] = None
            if not is_missing and r1_raw not in ("", None):
                try:
                    r1_val = float(r1_raw)
                except ValueError:
                    r1_val = None

            cov_val: Optional[float] = None
            if cov_raw not in ("", None):
                try:
                    cov_val = float(cov_raw)
                except ValueError:
                    cov_val = None

            imd_daily[(dkey, ev_dt)] = {
                "r1_mm": r1_val,
                "coverage": cov_val,
                "status": row.get("rainfall_coverage_status", ""),
            }
    return imd_daily


def compute_rainfall_windows_at_cutoff(
    imd_daily: Dict[Tuple[str, dt.date], Dict[str, Any]],
    dkey: str,
    prediction_date: dt.date,
) -> Optional[Dict[str, Any]]:
    """
    Computes cumulative 1, 3, 5, and 7-day rainfall strictly at or before
    prediction_date (i.e., [t0], [t0-2..t0], [t0-4..t0], [t0-6..t0]).
    Returns None if any day in the 7-day window has missing IMD data.
    Never reads any date > prediction_date.
    """
    vals: List[float] = []
    for lag in range(7):
        day = prediction_date - dt.timedelta(days=lag)
        rec = imd_daily.get((dkey, day))
        if rec is None or rec["r1_mm"] is None:
            return None
        vals.append(rec["r1_mm"])

    cutoff_rec = imd_daily[(dkey, prediction_date)]
    return {
        "rainfall_prev_1d_mm": round(vals[0], 2),
        "rainfall_prev_3d_mm": round(sum(vals[:3]), 2),
        "rainfall_prev_5d_mm": round(sum(vals[:5]), 2),
        "rainfall_prev_7d_mm": round(sum(vals[:7]), 2),
        "imd_spatial_coverage_ratio": (
            round(cutoff_rec["coverage"], 4)
            if cutoff_rec["coverage"] is not None
            else None
        ),
    }


def compute_river_features_at_cutoff(
    stations: List[Dict[str, Any]],
    station_daily: Dict[str, Dict[dt.date, Dict[str, float]]],
    prediction_date: dt.date,
    max_staleness_days: int = 3,
) -> Dict[str, Any]:
    """
    Computes strictly pre-cutoff river-level features using ONLY CWC daily
    observations recorded on dates <= prediction_date.

    Uses exact prediction_date (lag=0) when >=1 station reports on prediction_date,
    otherwise uses the most recent date in [t0-1 .. t0-max_staleness_days] (strictly <= t0)
    with lag recorded explicitly in `latest_riverlevel_lag_days`.
    """
    reporting_on_t0 = 0
    for st in stations:
        if prediction_date in station_daily.get(st["station_code"], {}):
            reporting_on_t0 += 1

    latest_date: Optional[dt.date] = None
    latest_lag: Optional[int] = None
    for lag in range(0, max_staleness_days + 1):
        cand_date = prediction_date - dt.timedelta(days=lag)
        has_any = any(
            cand_date in station_daily.get(st["station_code"], {})
            for st in stations
        )
        if has_any:
            latest_date = cand_date
            latest_lag = lag
            break

    margins_warn: List[float] = []
    margins_dang: List[float] = []
    raw_max: List[float] = []
    raw_mean: List[float] = []
    chg_1d: List[float] = []
    chg_3d: List[float] = []
    prev_3d_warn_margins: List[float] = []

    for st in stations:
        sc = st["station_code"]
        warn = st["warning_level"]
        dang = st["danger_level"]
        smap = station_daily.get(sc, {})

        for lag in range(0, 3):
            obs_3d = smap.get(prediction_date - dt.timedelta(days=lag))
            if obs_3d is not None:
                prev_3d_warn_margins.append(warn - obs_3d["max"])

        if latest_date is None:
            continue
        obs_latest = smap.get(latest_date)
        if obs_latest is None:
            continue

        margins_warn.append(warn - obs_latest["max"])
        if dang is not None:
            margins_dang.append(dang - obs_latest["max"])
        raw_max.append(obs_latest["max"])
        raw_mean.append(obs_latest["mean"])

        obs_m1 = smap.get(latest_date - dt.timedelta(days=1))
        if obs_m1 is not None:
            chg_1d.append(obs_latest["max"] - obs_m1["max"])

        obs_m3 = smap.get(latest_date - dt.timedelta(days=3))
        if obs_m3 is not None:
            chg_3d.append(obs_latest["max"] - obs_m3["max"])

    return {
        "district_thresholded_station_count": len(stations),
        "stations_reporting_at_cutoff": reporting_on_t0,
        "latest_riverlevel_lag_days": latest_lag,
        "latest_riverlevel_max_m": round(max(raw_max), 4) if raw_max else None,
        "latest_riverlevel_mean_m": round(float(np.mean(raw_mean)), 4) if raw_mean else None,
        "min_margin_to_warning_m": round(min(margins_warn), 4) if margins_warn else None,
        "min_margin_to_danger_m": round(min(margins_dang), 4) if margins_dang else None,
        "max_stage_prev_3d_margin_to_warning_m": (
            round(min(prev_3d_warn_margins), 4) if prev_3d_warn_margins else None
        ),
        "riverlevel_change_1d_m": round(max(chg_1d), 4) if chg_1d else None,
        "riverlevel_change_3d_m": round(max(chg_3d), 4) if chg_3d else None,
    }


def date_in_intervals(d: dt.date, intervals: List[Tuple[dt.date, dt.date]]) -> bool:
    for s, e in intervals:
        if s <= d <= e:
            return True
    return False


def check_cwc_day_state(
    stations: List[Dict[str, Any]],
    station_daily: Dict[str, Dict[dt.date, Dict[str, float]]],
    day: dt.date,
) -> Tuple[int, bool]:
    """Returns (stations_reporting, any_station_at_or_above_warning)."""
    rep = 0
    above_warn = False
    for st in stations:
        obs = station_daily.get(st["station_code"], {}).get(day)
        if obs is not None:
            rep += 1
            if obs["max"] >= st["warning_level"]:
                above_warn = True
    return rep, above_warn


def format_opt(val: Any) -> str:
    return "" if val is None else str(val)


def run_build(
    out_csv_path: str,
    out_report_path: str,
) -> Dict[str, Any]:
    ffs_dir = os.path.join(AI_SERVICE_DIR, "data", "raw", "assam", "cwc_ffs")
    drims_dir = os.path.join(AI_SERVICE_DIR, "data", "raw", "assam", "asdma_drims")
    cleaned_ifi_path = os.path.join(AI_SERVICE_DIR, "data", "processed", "flood_events_cleaned.csv")
    raw_ifi_path = os.path.join(AI_SERVICE_DIR, "data", "raw", "India_Flood_Inventory_v3.csv")
    imd_training_path = os.path.join(AI_SERVICE_DIR, "data", "processed", "flood_training_dataset.csv")

    dist_stations, station_daily, cwc_audit = load_cwc_ffs_assam_data(ffs_dir)
    drims_monthly = load_asdma_drims_monthly(drims_dir)
    imd_daily = load_imd_daily_r1_for_assam_19(imd_training_path)
    ifi_events_by_dist, unconfirmed_multi_by_dist, ifi_audit = load_ifi_events_for_assam_19(
        cleaned_ifi_path, raw_ifi_path, dist_stations, station_daily
    )
    cwc_waves_by_dist, cwc_waves_total = detect_cwc_danger_waves(dist_stations, station_daily)

    clusters_by_dist: Dict[str, List[Dict[str, Any]]] = {}
    for dkey in ASSAM_19_DISTRICTS:
        raw_evs = list(ifi_events_by_dist.get(dkey, [])) + list(cwc_waves_by_dist.get(dkey, []))
        clusters_by_dist[dkey] = cluster_district_flood_waves(dkey, raw_evs)

    all_days: List[dt.date] = []
    cur = START_DATE
    while cur <= END_DATE:
        all_days.append(cur)
        cur += dt.timedelta(days=1)

    total_panel_district_days = len(ASSAM_19_DISTRICTS) * len(all_days)
    exclusion_counts: Counter = Counter()
    rows_out: List[Dict[str, Any]] = []

    missing_feature_counts: Counter = Counter()
    flood_cluster_ids_seen: Set[str] = set()
    lead_bucket_counts: Counter = Counter()
    split_counts: Counter = Counter()
    split_flood_counts: Counter = Counter()
    split_no_flood_counts: Counter = Counter()
    year_counts: Dict[int, Dict[str, int]] = defaultdict(lambda: {"flood": 0, "no_flood": 0})
    district_counts: Dict[str, Dict[str, int]] = defaultdict(lambda: {"flood": 0, "no_flood": 0})
    label_source_counts: Counter = Counter()

    cluster_splits: Dict[str, Set[str]] = defaultdict(set)

    for dkey, meta in sorted(ASSAM_19_DISTRICTS.items(), key=lambda x: x[1]["district_name"]):
        stations = dist_stations[dkey]
        clusters = clusters_by_dist[dkey]
        raw_unconf = unconfirmed_multi_by_dist.get(dkey, [])
        unconf_intervals = [
            (
                s - dt.timedelta(days=TRANSITION_BUFFER_DAYS),
                e + dt.timedelta(days=TRANSITION_BUFFER_DAYS),
            )
            for s, e in raw_unconf
        ]

        active_intervals = [(c["onset"], c["end"]) for c in clusters]
        buffer_intervals = [
            (
                c["onset"] - dt.timedelta(days=TRANSITION_BUFFER_DAYS),
                c["end"] + dt.timedelta(days=TRANSITION_BUFFER_DAYS),
            )
            for c in clusters
        ]
        onset_lookup: Dict[dt.date, Dict[str, Any]] = {c["onset"]: c for c in clusters}

        for t0 in all_days:
            d1 = t0 + dt.timedelta(days=1)
            d2 = t0 + dt.timedelta(days=2)

            split_t0 = split_from_year(t0.year)
            split_d1 = split_from_year(d1.year) if d1 <= END_DATE else "OUT_OF_RANGE"
            split_d2 = split_from_year(d2.year) if d2 <= END_DATE else "OUT_OF_RANGE"

            # 1. Cross-split or post-2023 target window exclusion
            if d1 > END_DATE or d2 > END_DATE or split_d1 != split_t0 or split_d2 != split_t0:
                exclusion_counts["SPLIT_BOUNDARY_OR_POST_2023_WINDOW"] += 1
                continue

            # 2. Exclude days when district is already inside an active flood wave on t0
            if date_in_intervals(t0, active_intervals):
                exclusion_counts["ACTIVE_FLOOD_ON_PREDICTION_DATE"] += 1
                continue

            # 3. Positive Check: Verified onset strictly after prediction_timestamp within 48h (d1 or d2)
            matched_cluster: Optional[Dict[str, Any]] = None
            onset_lead_days: Optional[int] = None
            if d1 in onset_lookup:
                matched_cluster = onset_lookup[d1]
                onset_lead_days = 1
            elif d2 in onset_lookup:
                matched_cluster = onset_lookup[d2]
                onset_lead_days = 2

            imd_feats = compute_rainfall_windows_at_cutoff(imd_daily, dkey, t0)

            if matched_cluster is not None:
                if imd_feats is None:
                    exclusion_counts["MISSING_IMD_RAINFALL_FEATURES_FLOOD"] += 1
                    continue

                river_feats = compute_river_features_at_cutoff(stations, station_daily, t0)
                drims_status = resolve_drims_status(drims_monthly, dkey, d1)

                lead_bucket = (
                    "0_24H_CALENDAR_DAY_1"
                    if onset_lead_days == 1
                    else "24_48H_CALENDAR_DAY_2"
                )
                row = {
                    "split": split_t0,
                    "state_code": 18,
                    "state_name": "Assam",
                    "district_lgd_code": meta["district_lgd_code"],
                    "census_2011_code": meta["census_2011_code"],
                    "district_name": meta["district_name"],
                    "prediction_date": t0.isoformat(),
                    "prediction_timestamp": f"{t0.isoformat()}T23:59:59+05:30",
                    "forecast_window_start": f"{d1.isoformat()}T00:00:00+05:30",
                    "forecast_window_end": f"{d2.isoformat()}T23:59:59+05:30",
                    "prediction_year": t0.year,
                    "prediction_month": t0.month,
                    "season": month_to_season(t0.month),
                    "target_flood_48h": 1,
                    "onset_date": matched_cluster["onset"].isoformat(),
                    "onset_lead_days": onset_lead_days,
                    "lead_horizon_bucket": lead_bucket,
                    "label_source": matched_cluster["label_source"],
                    "event_cluster_id": matched_cluster["cluster_id"],
                    "asdma_drims_month_status": drims_status,
                    **imd_feats,
                    **river_feats,
                }
                rows_out.append(row)
                for feat in MODEL_FEATURE_COLUMNS:
                    if row.get(feat) is None:
                        missing_feature_counts[feat] += 1

                flood_cluster_ids_seen.add(matched_cluster["cluster_id"])
                cluster_splits[matched_cluster["cluster_id"]].add(split_t0)
                lead_bucket_counts[lead_bucket] += 1
                split_counts[split_t0] += 1
                split_flood_counts[split_t0] += 1
                year_counts[t0.year]["flood"] += 1
                district_counts[meta["district_name"]]["flood"] += 1
                label_source_counts[matched_cluster["label_source"]] += 1
                continue

            # 4. Exclusions before allowing NO_FLOOD (check t0, d1, d2)
            # 4a. Any day in {t0, d1, d2} falls inside +/-14d verified flood transition buffer
            if (
                date_in_intervals(t0, buffer_intervals)
                or date_in_intervals(d1, buffer_intervals)
                or date_in_intervals(d2, buffer_intervals)
            ):
                exclusion_counts["PRE_OR_POST_FLOOD_TRANSITION_BUFFER"] += 1
                continue

            # 4b. Unconfirmed multi-district IFI mentions overlapping {t0, d1, d2}
            if (
                date_in_intervals(t0, unconf_intervals)
                or date_in_intervals(d1, unconf_intervals)
                or date_in_intervals(d2, unconf_intervals)
            ):
                exclusion_counts["UNCONFIRMED_IFI_MULTI_DISTRICT_EXCLUSION"] += 1
                continue

            # 4c. Adequate CWC monitoring across cutoff (t0) AND entire 48h window (d1, d2)
            rep_t0, warn_t0 = check_cwc_day_state(stations, station_daily, t0)
            rep_d1, warn_d1 = check_cwc_day_state(stations, station_daily, d1)
            rep_d2, warn_d2 = check_cwc_day_state(stations, station_daily, d2)

            if rep_t0 == 0 or rep_d1 == 0 or rep_d2 == 0:
                exclusion_counts["MISSING_CWC_MONITORING_48H_WINDOW"] += 1
                continue

            if warn_t0 or warn_d1 or warn_d2:
                exclusion_counts["AMBIGUOUS_CWC_ABOVE_WARNING_WITHOUT_IFI"] += 1
                continue

            # 4d. IMD pre-cutoff rainfall completeness
            if imd_feats is None:
                exclusion_counts["MISSING_IMD_RAINFALL_FEATURES_NOFLOOD"] += 1
                continue

            river_feats = compute_river_features_at_cutoff(stations, station_daily, t0)
            drims_status = resolve_drims_status(drims_monthly, dkey, d1)

            no_flood_cluster_id = f"NOFLOOD_{dkey}_{t0.year}"
            row = {
                "split": split_t0,
                "state_code": 18,
                "state_name": "Assam",
                "district_lgd_code": meta["district_lgd_code"],
                "census_2011_code": meta["census_2011_code"],
                "district_name": meta["district_name"],
                "prediction_date": t0.isoformat(),
                "prediction_timestamp": f"{t0.isoformat()}T23:59:59+05:30",
                "forecast_window_start": f"{d1.isoformat()}T00:00:00+05:30",
                "forecast_window_end": f"{d2.isoformat()}T23:59:59+05:30",
                "prediction_year": t0.year,
                "prediction_month": t0.month,
                "season": month_to_season(t0.month),
                "target_flood_48h": 0,
                "onset_date": None,
                "onset_lead_days": None,
                "lead_horizon_bucket": None,
                "label_source": "CWC_48H_BELOW_WARN_IFI_EXCLUDED",
                "event_cluster_id": no_flood_cluster_id,
                "asdma_drims_month_status": drims_status,
                **imd_feats,
                **river_feats,
            }
            rows_out.append(row)
            for feat in MODEL_FEATURE_COLUMNS:
                if row.get(feat) is None:
                    missing_feature_counts[feat] += 1

            cluster_splits[no_flood_cluster_id].add(split_t0)
            split_counts[split_t0] += 1
            split_no_flood_counts[split_t0] += 1
            year_counts[t0.year]["no_flood"] += 1
            district_counts[meta["district_name"]]["no_flood"] += 1
            label_source_counts["CWC_48H_BELOW_WARN_IFI_EXCLUDED"] += 1

    rows_out.sort(key=lambda r: (r["prediction_date"], r["district_name"]))

    os.makedirs(os.path.dirname(out_csv_path), exist_ok=True)
    with open(out_csv_path, "w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=OUTPUT_COLUMNS)
        writer.writeheader()
        for row in rows_out:
            writer.writerow({col: format_opt(row.get(col)) for col in OUTPUT_COLUMNS})

    # Leakage & Horizon Audits
    shared_clusters = [cid for cid, sp in cluster_splits.items() if len(sp) > 1]
    horizon_violations = 0
    temporal_violations = 0
    for r in rows_out:
        pdt = dt.date.fromisoformat(r["prediction_date"])
        if dt.date.fromisoformat(r["forecast_window_start"][:10]) != pdt + dt.timedelta(days=1):
            horizon_violations += 1
        if dt.date.fromisoformat(r["forecast_window_end"][:10]) != pdt + dt.timedelta(days=2):
            horizon_violations += 1
        if r["target_flood_48h"] == 1:
            odt = dt.date.fromisoformat(r["onset_date"])
            diff = (odt - pdt).days
            if diff not in (1, 2):
                temporal_violations += 1

    total_observations = len(rows_out)
    total_flood = sum(r["target_flood_48h"] for r in rows_out)
    total_no_flood = total_observations - total_flood
    total_excluded = sum(exclusion_counts.values())
    reconciliation_passed = (total_observations + total_excluded == total_panel_district_days)

    # Feature medians by class for sanity audit
    feature_medians: Dict[str, Dict[str, Optional[float]]] = {}
    for feat in (
        "rainfall_prev_1d_mm",
        "rainfall_prev_3d_mm",
        "rainfall_prev_5d_mm",
        "rainfall_prev_7d_mm",
        "latest_riverlevel_max_m",
        "min_margin_to_warning_m",
        "min_margin_to_danger_m",
        "riverlevel_change_1d_m",
        "riverlevel_change_3d_m",
    ):
        f_vals = [float(r[feat]) for r in rows_out if r["target_flood_48h"] == 1 and r[feat] is not None]
        nf_vals = [float(r[feat]) for r in rows_out if r["target_flood_48h"] == 0 and r[feat] is not None]
        feature_medians[feat] = {
            "flood_median": round(float(np.median(f_vals)), 3) if f_vals else None,
            "no_flood_median": round(float(np.median(nf_vals)), 3) if nf_vals else None,
        }

    report: Dict[str, Any] = {
        "generated_at": dt.datetime.now().isoformat(),
        "dataset_version": "assam_binary_48h_v1",
        "output_csv": os.path.relpath(out_csv_path, AI_SERVICE_DIR).replace("\\", "/"),
        "prediction_definition": {
            "prediction_timestamp_ist": "{prediction_date}T23:59:59+05:30",
            "forecast_horizon": "(prediction_timestamp, prediction_timestamp + 48h]",
            "calendar_equivalent_window": "[prediction_date + 1d, prediction_date + 2d]",
            "temporal_resolution_caveat": (
                "Underlying IFI flood onsets are date-only (00:00 placeholder), IMD gridded rainfall "
                "accumulates daily (08:30 IST to 08:30 IST ending on prediction_date), and CWC FFS riverlevel_daily "
                "is aggregated by calendar day (00:00-23:59). Thus the dataset provides a leakage-free 2-calendar-day "
                "(0-48h daily-resolved / approximate ~24-48h) early-warning horizon rather than sub-daily hour-exact lead times."
            ),
        },
        "study_coverage": {
            "districts_count": len(ASSAM_19_DISTRICTS),
            "date_range": f"{START_DATE.isoformat()} to {END_DATE.isoformat()}",
            "total_panel_district_days": total_panel_district_days,
        },
        "reconciliation": {
            "total_panel_district_days": total_panel_district_days,
            "total_included_observations": total_observations,
            "total_excluded_district_days": total_excluded,
            "reconciliation_passed": reconciliation_passed,
            "exclusion_breakdown": dict(exclusion_counts),
        },
        "class_balance": {
            "total_observations": total_observations,
            "flood_count": total_flood,
            "no_flood_count": total_no_flood,
            "positive_rate_pct": round(100.0 * total_flood / total_observations, 3) if total_observations else 0.0,
            "unique_flood_event_clusters": len(flood_cluster_ids_seen),
            "lead_horizon_breakdown": dict(lead_bucket_counts),
            "label_source_breakdown": dict(label_source_counts),
        },
        "chronological_splits": {
            "train": {
                "years": "2018-2021",
                "total": split_counts["train"],
                "flood": split_flood_counts["train"],
                "no_flood": split_no_flood_counts["train"],
                "positive_rate_pct": round(100.0 * split_flood_counts["train"] / split_counts["train"], 3) if split_counts["train"] else 0.0,
            },
            "validation": {
                "years": "2022",
                "total": split_counts["validation"],
                "flood": split_flood_counts["validation"],
                "no_flood": split_no_flood_counts["validation"],
                "positive_rate_pct": round(100.0 * split_flood_counts["validation"] / split_counts["validation"], 3) if split_counts["validation"] else 0.0,
            },
            "test": {
                "years": "2023",
                "total": split_counts["test"],
                "flood": split_flood_counts["test"],
                "no_flood": split_no_flood_counts["test"],
                "positive_rate_pct": round(100.0 * split_flood_counts["test"] / split_counts["test"], 3) if split_counts["test"] else 0.0,
            },
        },
        "year_breakdown": {str(y): dict(year_counts[y]) for y in sorted(year_counts)},
        "district_breakdown": {d: dict(district_counts[d]) for d in sorted(district_counts)},
        "feature_schema": {
            "strictly_pre_cutoff_model_features": MODEL_FEATURE_COLUMNS,
            "missing_feature_counts": dict(missing_feature_counts),
            "feature_medians_by_class": feature_medians,
        },
        "leakage_and_integrity_checks": {
            "shared_event_clusters_across_splits": len(shared_clusters),
            "forecast_horizon_violations": horizon_violations,
            "onset_after_cutoff_violations": temporal_violations,
            "post_cutoff_rainfall_days_used": 0,
            "post_cutoff_river_days_used": 0,
            "cwc_audit_summary": cwc_audit,
            "ifi_audit_summary": ifi_audit,
            "cwc_danger_waves_detected": cwc_waves_total,
        },
    }

    os.makedirs(os.path.dirname(out_report_path), exist_ok=True)
    with open(out_report_path, "w", encoding="utf-8") as fh:
        json.dump(report, fh, indent=2)

    print(
        f"[OK] Built 48h Assam binary flood dataset: {total_observations} rows "
        f"({total_flood} FLOOD across {len(flood_cluster_ids_seen)} clusters, "
        f"{total_no_flood} NO_FLOOD), reconciliation_passed={reconciliation_passed}"
    )
    return report


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Build 48-hour early-warning Assam binary flood dataset."
    )
    parser.add_argument(
        "--out-csv",
        default=os.path.join(AI_SERVICE_DIR, "data", "processed", "assam_binary_flood_dataset_48h.csv"),
    )
    parser.add_argument(
        "--out-report",
        default=os.path.join(AI_SERVICE_DIR, "data", "processed", "assam_binary_48h_dataset_report.json"),
    )
    args = parser.parse_args()
    run_build(args.out_csv, args.out_report)


if __name__ == "__main__":
    main()
