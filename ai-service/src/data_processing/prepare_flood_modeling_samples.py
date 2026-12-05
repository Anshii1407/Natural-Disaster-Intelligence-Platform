#!/usr/bin/env python3
"""
NDIP Phase 4 — Modeling Sample Preparation & Chronological Split Pipeline
========================================================================
Constructs leakage-safe, reproducible training, validation, and test datasets
from `flood_training_dataset.csv` (2014-2023).

Key Guarantees:
1. Chronological Split BEFORE Sampling:
   - Train      : 2014-2020
   - Validation : 2021-2022
   - Test       : 2023
   Sampling inside each split uses only events/candidates <= that split's end year.
2. Strict Label & Quality Policy:
   - Positives (`target_label = 1`): `CONFIRMED_FLOOD_EVENT` with `COMPLETE_VALID`
     pre-event rainfall features. `PARTIAL_RAINFALL_COVERAGE` positives are
     explicitly excluded into `flood_excluded_samples.csv`.
   - Proxy-Negatives (`target_label = 0`, `sample_label_class = PROXY_NEGATIVE`):
     Sampled exclusively from `UNLABELLED_NO_EVENT_REPORT` (`COMPLETE_VALID`)
     outside a configurable +/- N day (default +/-14 days) same-district buffer
     around any documented flood event.
   - Missing rainfall, unmapped LGD, and incomplete pre-event window rows are
     explicitly excluded into `flood_excluded_samples.csv`.
3. Stratified Proxy-Negative Sampling:
   - Hierarchical stratification by (year, month, district) -> (year, season, district)
     -> (year, month, state) -> (year, month) without replacement, targeting up to
     `max_neg_ratio` (default 3) proxy-negatives per positive in each split.
4. Strict Pre-Event Feature Policy:
   - Excludes `same_day_rainfall_r1_mm`, event IDs, impact/severity fields, and any
     target-date or post-onset information.

Usage:
    python ai-service/src/data_processing/prepare_flood_modeling_samples.py
    python ai-service/src/data_processing/prepare_flood_modeling_samples.py --buffer-days 14 --max-neg-ratio 3 --seed 42
"""

import argparse
import csv
import json
import os
import random
import sys
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional, Set, Tuple


SPLIT_YEARS = {
    "train": (2014, 2020),
    "validation": (2021, 2022),
    "test": (2023, 2023),
}

# Explicit modeling predictor lists (strictly pre-event; zero same-day/future leakage)
RAINFALL_PREDICTOR_COLUMNS = [
    "pre_event_rainfall_prev_1d_mm",
    "pre_event_rainfall_prev_3d_mm",
    "pre_event_rainfall_prev_5d_mm",
    "pre_event_rainfall_prev_7d_mm",
    "pre_event_rainfall_prev_10d_mm",
]
TEMPORAL_SEASONAL_COLUMNS = ["event_month"]
STATIC_GEOGRAPHIC_COLUMNS = ["state_code", "district_lgd_code"]
ALL_MODEL_FEATURE_COLUMNS = (
    RAINFALL_PREDICTOR_COLUMNS + TEMPORAL_SEASONAL_COLUMNS + STATIC_GEOGRAPHIC_COLUMNS
)

EXCLUDED_LEAKAGE_COLUMNS = [
    "same_day_rainfall_r1_mm",
    "event_raw_row_id",
    "event_uei",
    "event_source",
    "event_mapping_tier",
    "event_mapping_confidence",
    "event_duplicate_status",
    "event_duplicate_group_id",
    "event_incident_count",
    "label_source",
]

MODELING_OUTPUT_COLUMNS = [
    "split",
    "district_id",
    "census_2011_code",
    "district_lgd_code",
    "district_name",
    "state_name",
    "state_code",
    "event_date",
    "event_year",
    "event_month",
    "event_day",
    "pre_event_rainfall_prev_1d_mm",
    "pre_event_rainfall_prev_3d_mm",
    "pre_event_rainfall_prev_5d_mm",
    "pre_event_rainfall_prev_7d_mm",
    "pre_event_rainfall_prev_10d_mm",
    "rainfall_unit",
    "spatial_coverage_ratio",
    "rainfall_coverage_status",
    "data_quality_status",
    "target_label",
    "sample_label_class",
    "label_provenance",
    "selection_reason",
    "sampling_stratum_tier",
    "sampling_buffer_days",
    "random_seed",
]

EXCLUDED_OUTPUT_COLUMNS = [
    "district_id",
    "census_2011_code",
    "district_lgd_code",
    "district_name",
    "state_name",
    "state_code",
    "event_date",
    "event_year",
    "event_month",
    "event_day",
    "rainfall_coverage_status",
    "data_quality_status",
    "label_status",
    "flood_event_label",
    "exclusion_reason",
    "source_dataset",
]


def month_to_season(month: int) -> str:
    """Maps calendar month (1-12) to standard IMD hydrological season."""
    if month in (12, 1, 2):
        return "WINTER"
    if month in (3, 4, 5):
        return "PRE_MONSOON"
    if month in (6, 7, 8, 9):
        return "MONSOON"
    return "POST_MONSOON"


def year_to_split(year: int) -> str:
    for split_name, (y_start, y_end) in SPLIT_YEARS.items():
        if y_start <= year <= y_end:
            return split_name
    raise ValueError(f"Event year {year} is outside defined chronological splits {SPLIT_YEARS}")


def parse_args() -> argparse.Namespace:
    base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    parser = argparse.ArgumentParser(
        description="Prepare chronological modeling splits and stratified proxy-negative samples."
    )
    parser.add_argument(
        "--input-csv",
        default=os.path.join(base_dir, "data", "processed", "flood_training_dataset.csv"),
        help="Path to integrated flood_training_dataset.csv",
    )
    parser.add_argument(
        "--unmatched-events-csv",
        default=os.path.join(base_dir, "data", "processed", "flood_training_unmatched_events.csv"),
        help="Path to flood_training_unmatched_events.csv",
    )
    parser.add_argument(
        "--output-dir",
        default=os.path.join(base_dir, "data", "processed"),
        help="Directory to write modeling splits, excluded samples, and sampling report",
    )
    parser.add_argument(
        "--buffer-days",
        type=int,
        default=14,
        help="Same-district +/- day buffer around documented flood events (default: 14)",
    )
    parser.add_argument(
        "--max-neg-ratio",
        type=int,
        default=3,
        help="Maximum proxy-negative to positive ratio per split (default: 3)",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=42,
        help="Fixed random seed for reproducible sampling (default: 42)",
    )
    return parser.parse_args()


def build_buffer_dates_by_split(
    flood_events_by_district: Dict[str, List[Tuple[int, date]]],
    buffer_days: int,
) -> Dict[str, Dict[str, Set[int]]]:
    """
    For each chronological split, builds a lookup of buffered date ordinals per district_id.
    Uses only flood events with event_year <= split_end_year to strictly prevent test-year
    or future-split flood events from influencing earlier splits' sampling pools.
    """
    buffered: Dict[str, Dict[str, Set[int]]] = {s: defaultdict(set) for s in SPLIT_YEARS}
    for split_name, (_, y_end) in SPLIT_YEARS.items():
        for dist_id, ev_list in flood_events_by_district.items():
            for ev_yr, ev_dt in ev_list:
                if ev_yr <= y_end:
                    base_ord = ev_dt.toordinal()
                    for offset in range(-buffer_days, buffer_days + 1):
                        buffered[split_name][dist_id].add(base_ord + offset)
    return buffered


def run_sampling_pipeline(args: argparse.Namespace) -> Dict[str, Any]:
    start_time = datetime.now()
    if args.buffer_days < 0:
        raise ValueError("--buffer-days must be >= 0")
    if args.max_neg_ratio < 1:
        raise ValueError("--max-neg-ratio must be >= 1")
    if not os.path.exists(args.input_csv):
        raise FileNotFoundError(f"Input training dataset not found: {args.input_csv}")

    os.makedirs(args.output_dir, exist_ok=True)
    rng = random.Random(args.seed)

    print("=" * 80)
    print("NDIP PHASE 4 — MODELING SAMPLE PREPARATION & CHRONOLOGICAL SPLIT")
    print("=" * 80)
    print(f"Input dataset   : {args.input_csv}")
    print(f"Buffer (+/-)    : {args.buffer_days} days")
    print(f"Max neg ratio   : {args.max_neg_ratio}:1")
    print(f"Random seed     : {args.seed}")
    print("-" * 80)

    # --------------------------------------------------------------------------
    # Pass 1: Scan dataset for all documented flood dates (for buffer), collect
    # COMPLETE_VALID positives, and export quality/coverage-excluded records.
    # --------------------------------------------------------------------------
    print("Pass 1/3: Indexing documented flood dates, extracting positives, and writing excluded records...")
    flood_events_by_district: Dict[str, List[Tuple[int, date]]] = defaultdict(list)
    positives_by_split: Dict[str, List[Dict[str, str]]] = {s: [] for s in SPLIT_YEARS}
    exclusion_counts: Counter = Counter()

    excluded_csv_path = os.path.join(args.output_dir, "flood_excluded_samples.csv")
    total_input_rows = 0

    with (
        open(args.input_csv, "r", encoding="utf-8") as f_in,
        open(excluded_csv_path, "w", newline="", encoding="utf-8") as f_excl,
    ):
        reader = csv.DictReader(f_in)
        excl_writer = csv.DictWriter(f_excl, fieldnames=EXCLUDED_OUTPUT_COLUMNS)
        excl_writer.writeheader()

        for row in reader:
            total_input_rows += 1
            dist_id = row["district_id"].strip()
            dt_str = row["event_date"].strip()
            yr = int(row["event_year"])
            split_name = year_to_split(yr)
            label_status = row["label_status"].strip()
            quality_status = row["data_quality_status"].strip()

            if label_status == "CONFIRMED_FLOOD_EVENT":
                dt_obj = datetime.strptime(dt_str, "%Y-%m-%d").date()
                flood_events_by_district[dist_id].append((yr, dt_obj))
                if quality_status == "COMPLETE_VALID":
                    positives_by_split[split_name].append(row)
                else:
                    reason = f"{quality_status}_POSITIVE"
                    exclusion_counts[reason] += 1
                    excl_writer.writerow({
                        "district_id": dist_id,
                        "census_2011_code": row["census_2011_code"].strip(),
                        "district_lgd_code": row["district_lgd_code"].strip(),
                        "district_name": row["district_name"].strip(),
                        "state_name": row["state_name"].strip(),
                        "state_code": row["state_code"].strip(),
                        "event_date": dt_str,
                        "event_year": row["event_year"].strip(),
                        "event_month": row["event_month"].strip(),
                        "event_day": row["event_day"].strip(),
                        "rainfall_coverage_status": row["rainfall_coverage_status"].strip(),
                        "data_quality_status": quality_status,
                        "label_status": label_status,
                        "flood_event_label": row["flood_event_label"].strip(),
                        "exclusion_reason": reason,
                        "source_dataset": "flood_training_dataset.csv",
                    })
            else:
                if quality_status != "COMPLETE_VALID":
                    reason = (
                        "PARTIAL_RAINFALL_COVERAGE_UNLABELLED"
                        if quality_status == "PARTIAL_RAINFALL_COVERAGE"
                        else quality_status
                    )
                    exclusion_counts[reason] += 1
                    excl_writer.writerow({
                        "district_id": dist_id,
                        "census_2011_code": row["census_2011_code"].strip(),
                        "district_lgd_code": row["district_lgd_code"].strip(),
                        "district_name": row["district_name"].strip(),
                        "state_name": row["state_name"].strip(),
                        "state_code": row["state_code"].strip(),
                        "event_date": dt_str,
                        "event_year": row["event_year"].strip(),
                        "event_month": row["event_month"].strip(),
                        "event_day": row["event_day"].strip(),
                        "rainfall_coverage_status": row["rainfall_coverage_status"].strip(),
                        "data_quality_status": quality_status,
                        "label_status": label_status,
                        "flood_event_label": row["flood_event_label"].strip(),
                        "exclusion_reason": reason,
                        "source_dataset": "flood_training_dataset.csv",
                    })

        # Also record unmatched post-2011 flood events if file exists
        if args.unmatched_events_csv and os.path.exists(args.unmatched_events_csv):
            with open(args.unmatched_events_csv, "r", encoding="utf-8") as f_unm:
                for urow in csv.DictReader(f_unm):
                    u_yr = int(urow["event_year"])
                    if any(y0 <= u_yr <= y1 for y0, y1 in SPLIT_YEARS.values()):
                        dt_obj = datetime.strptime(urow["event_date"].strip(), "%Y-%m-%d").date()
                        reason = urow["exclusion_reason"].strip()
                        exclusion_counts[reason] += 1
                        excl_writer.writerow({
                            "district_id": "",
                            "census_2011_code": urow["census_2011_code"].strip(),
                            "district_lgd_code": urow["district_lgd_code"].strip(),
                            "district_name": urow["std_district_name"].strip(),
                            "state_name": urow["std_state_name"].strip(),
                            "state_code": urow["std_state_code"].strip(),
                            "event_date": urow["event_date"].strip(),
                            "event_year": str(dt_obj.year),
                            "event_month": str(dt_obj.month),
                            "event_day": str(dt_obj.day),
                            "rainfall_coverage_status": "MISSING_POLYGON",
                            "data_quality_status": "POST_2011_UNMATCHED_EVENT",
                            "label_status": "CONFIRMED_FLOOD_EVENT",
                            "flood_event_label": "1",
                            "exclusion_reason": reason,
                            "source_dataset": "flood_training_unmatched_events.csv",
                        })

    # --------------------------------------------------------------------------
    # Pass 2: Build candidate pools per chronological split outside +/- buffer
    # --------------------------------------------------------------------------
    print("Pass 2/3: Building buffer-filtered candidate pools and performing stratified sampling...")
    buffered_by_split = build_buffer_dates_by_split(flood_events_by_district, args.buffer_days)

    # Compact candidate representation per split: (dist_id, state_code, yr, mo, date_ord)
    pool_ym_dist: Dict[str, Dict[Tuple[int, int, str], List[Tuple[str, int]]]] = {s: defaultdict(list) for s in SPLIT_YEARS}
    pool_ys_dist: Dict[str, Dict[Tuple[int, str, str], List[Tuple[str, int]]]] = {s: defaultdict(list) for s in SPLIT_YEARS}
    pool_ym_state: Dict[str, Dict[Tuple[int, int, str], List[Tuple[str, int]]]] = {s: defaultdict(list) for s in SPLIT_YEARS}
    pool_ym: Dict[str, Dict[Tuple[int, int], List[Tuple[str, int]]]] = {s: defaultdict(list) for s in SPLIT_YEARS}

    eligible_pool_counts: Counter = Counter()
    buffer_excluded_counts: Counter = Counter()

    with open(args.input_csv, "r", encoding="utf-8") as f_in:
        for row in csv.DictReader(f_in):
            if row["label_status"].strip() != "UNLABELLED_NO_EVENT_REPORT":
                continue
            if row["data_quality_status"].strip() != "COMPLETE_VALID":
                continue
            dist_id = row["district_id"].strip()
            yr = int(row["event_year"])
            mo = int(row["event_month"])
            dy = int(row["event_day"])
            split_name = year_to_split(yr)
            d_ord = date(yr, mo, dy).toordinal()

            if d_ord in buffered_by_split[split_name].get(dist_id, ()):
                buffer_excluded_counts[split_name] += 1
                exclusion_counts[f"WITHIN_EVENT_BUFFER_{args.buffer_days}D"] += 1
                continue

            eligible_pool_counts[split_name] += 1
            st_code = row["state_code"].strip()
            season = month_to_season(mo)
            cand = (dist_id, d_ord)
            pool_ym_dist[split_name][(yr, mo, dist_id)].append(cand)
            pool_ys_dist[split_name][(yr, season, dist_id)].append(cand)
            pool_ym_state[split_name][(yr, mo, st_code)].append(cand)
            pool_ym[split_name][(yr, mo)].append(cand)

    # Sample proxy-negatives strictly within each split independently
    selected_neg_meta: Dict[Tuple[str, int], Tuple[str, str]] = {}
    stratum_tier_counts: Dict[str, Counter] = {s: Counter() for s in SPLIT_YEARS}
    split_neg_counts: Counter = Counter()

    for split_name in ("train", "validation", "test"):
        split_rng = random.Random(args.seed + {"train": 0, "validation": 1, "test": 2}[split_name])
        # Deterministic positive order
        split_positives = sorted(
            positives_by_split[split_name],
            key=lambda r: (r["event_date"], int(r["district_id"]) if r["district_id"].isdigit() else 99999),
        )

        # Shuffle each stratum bucket once per split for O(1) pop sampling without replacement
        for bucket_map in (pool_ym_dist[split_name], pool_ys_dist[split_name], pool_ym_state[split_name], pool_ym[split_name]):
            for k in sorted(bucket_map.keys()):
                split_rng.shuffle(bucket_map[k])

        def pop_from_bucket(bucket: List[Tuple[str, int]], needed: int, tier_name: str, pos_ref: str) -> int:
            taken = 0
            while bucket and taken < needed:
                cand = bucket.pop()
                if cand not in selected_neg_meta:
                    selected_neg_meta[cand] = (tier_name, pos_ref)
                    stratum_tier_counts[split_name][tier_name] += 1
                    split_neg_counts[split_name] += 1
                    taken += 1
            return taken

        for prow in split_positives:
            p_dist = prow["district_id"].strip()
            p_state = prow["state_code"].strip()
            p_yr = int(prow["event_year"])
            p_mo = int(prow["event_month"])
            p_season = month_to_season(p_mo)
            p_ref = f"{p_dist}@{prow['event_date'].strip()}"
            remaining = args.max_neg_ratio

            remaining -= pop_from_bucket(
                pool_ym_dist[split_name][(p_yr, p_mo, p_dist)], remaining, "SAME_DISTRICT_YEAR_MONTH", p_ref
            )
            if remaining > 0:
                remaining -= pop_from_bucket(
                    pool_ys_dist[split_name][(p_yr, p_season, p_dist)], remaining, "SAME_DISTRICT_YEAR_SEASON", p_ref
                )
            if remaining > 0:
                remaining -= pop_from_bucket(
                    pool_ym_state[split_name][(p_yr, p_mo, p_state)], remaining, "SAME_STATE_YEAR_MONTH", p_ref
                )
            if remaining > 0:
                remaining -= pop_from_bucket(
                    pool_ym[split_name][(p_yr, p_mo)], remaining, "SAME_YEAR_MONTH", p_ref
                )

        unselected = eligible_pool_counts[split_name] - split_neg_counts[split_name]
        exclusion_counts["NOT_SAMPLED_ELIGIBLE_CANDIDATE_POOL"] += unselected

    # Free candidate index memory before Pass 3
    pool_ym_dist.clear()
    pool_ys_dist.clear()
    pool_ym_state.clear()
    pool_ym.clear()

    # --------------------------------------------------------------------------
    # Pass 3: Materialize modeling CSVs cleanly in deterministic order
    # --------------------------------------------------------------------------
    print("Pass 3/3: Materializing train, validation, test, and combined modeling CSVs...")
    selected_rows_by_split: Dict[str, List[Dict[str, str]]] = {s: [] for s in SPLIT_YEARS}

    # Build a set of positive keys for quick matching during streaming
    positive_keys: Set[Tuple[str, int]] = set()
    for s, prows in positives_by_split.items():
        for prow in prows:
            dt_obj = datetime.strptime(prow["event_date"].strip(), "%Y-%m-%d").date()
            positive_keys.add((prow["district_id"].strip(), dt_obj.toordinal()))

    with open(args.input_csv, "r", encoding="utf-8") as f_in:
        for row in csv.DictReader(f_in):
            dist_id = row["district_id"].strip()
            yr = int(row["event_year"])
            mo = int(row["event_month"])
            dy = int(row["event_day"])
            d_ord = date(yr, mo, dy).toordinal()
            key = (dist_id, d_ord)

            is_pos = key in positive_keys
            is_neg = key in selected_neg_meta
            if not (is_pos or is_neg):
                continue

            split_name = year_to_split(yr)
            # Validate zero missing predictor values
            for col in ALL_MODEL_FEATURE_COLUMNS:
                if row[col].strip() == "":
                    raise ValueError(f"Missing predictor '{col}' on selected sample {key}")

            if is_pos:
                target_label = "1"
                sample_class = "CONFIRMED_FLOOD_EVENT"
                provenance = "IFI_V3_CLEANED_CONFIRMED_ONSET"
                sel_reason = "CONFIRMED_FLOOD_COMPLETE_VALID"
                tier = "POSITIVE_ALL_ELIGIBLE"
            else:
                tier, pos_ref = selected_neg_meta[key]
                target_label = "0"
                sample_class = "PROXY_NEGATIVE"
                provenance = "UNLABELLED_NO_EVENT_REPORT_PROXY_NEGATIVE"
                sel_reason = f"STRATIFIED_PROXY_NEGATIVE_OUTSIDE_{args.buffer_days}D_BUFFER (matched={pos_ref})"

            out_row = {
                "split": split_name,
                "district_id": dist_id,
                "census_2011_code": row["census_2011_code"].strip(),
                "district_lgd_code": row["district_lgd_code"].strip(),
                "district_name": row["district_name"].strip(),
                "state_name": row["state_name"].strip(),
                "state_code": row["state_code"].strip(),
                "event_date": row["event_date"].strip(),
                "event_year": str(yr),
                "event_month": str(mo),
                "event_day": str(dy),
                "pre_event_rainfall_prev_1d_mm": row["pre_event_rainfall_prev_1d_mm"].strip(),
                "pre_event_rainfall_prev_3d_mm": row["pre_event_rainfall_prev_3d_mm"].strip(),
                "pre_event_rainfall_prev_5d_mm": row["pre_event_rainfall_prev_5d_mm"].strip(),
                "pre_event_rainfall_prev_7d_mm": row["pre_event_rainfall_prev_7d_mm"].strip(),
                "pre_event_rainfall_prev_10d_mm": row["pre_event_rainfall_prev_10d_mm"].strip(),
                "rainfall_unit": row["rainfall_unit"].strip(),
                "spatial_coverage_ratio": row["spatial_coverage_ratio"].strip(),
                "rainfall_coverage_status": row["rainfall_coverage_status"].strip(),
                "data_quality_status": row["data_quality_status"].strip(),
                "target_label": target_label,
                "sample_label_class": sample_class,
                "label_provenance": provenance,
                "selection_reason": sel_reason,
                "sampling_stratum_tier": tier,
                "sampling_buffer_days": str(args.buffer_days),
                "random_seed": str(args.seed),
            }
            selected_rows_by_split[split_name].append(out_row)

    # Sort deterministically by (event_date, int(district_id))
    for s in selected_rows_by_split:
        selected_rows_by_split[s].sort(
            key=lambda r: (r["event_date"], int(r["district_id"]) if r["district_id"].isdigit() else 99999)
        )

    split_paths = {
        "train": os.path.join(args.output_dir, "flood_train.csv"),
        "validation": os.path.join(args.output_dir, "flood_validation.csv"),
        "test": os.path.join(args.output_dir, "flood_test.csv"),
    }
    combined_path = os.path.join(args.output_dir, "flood_modeling_dataset.csv")

    with open(combined_path, "w", newline="", encoding="utf-8") as f_all:
        all_writer = csv.DictWriter(f_all, fieldnames=MODELING_OUTPUT_COLUMNS)
        all_writer.writeheader()
        for split_name in ("train", "validation", "test"):
            sp_rows = selected_rows_by_split[split_name]
            with open(split_paths[split_name], "w", newline="", encoding="utf-8") as f_sp:
                sp_writer = csv.DictWriter(f_sp, fieldnames=MODELING_OUTPUT_COLUMNS)
                sp_writer.writeheader()
                sp_writer.writerows(sp_rows)
            all_writer.writerows(sp_rows)

    # --------------------------------------------------------------------------
    # Compile comprehensive sampling report JSON
    # --------------------------------------------------------------------------
    split_summaries: Dict[str, Any] = {}
    year_wise_counts: Dict[str, Dict[str, int]] = defaultdict(lambda: {"positives": 0, "proxy_negatives": 0, "total": 0})
    all_modeling_rows: List[Dict[str, str]] = []

    for split_name in ("train", "validation", "test"):
        sp_rows = selected_rows_by_split[split_name]
        all_modeling_rows.extend(sp_rows)
        pos_c = sum(1 for r in sp_rows if r["target_label"] == "1")
        neg_c = sum(1 for r in sp_rows if r["target_label"] == "0")
        min_dt = sp_rows[0]["event_date"] if sp_rows else None
        max_dt = sp_rows[-1]["event_date"] if sp_rows else None
        for r in sp_rows:
            yk = r["event_year"]
            year_wise_counts[yk]["total"] += 1
            if r["target_label"] == "1":
                year_wise_counts[yk]["positives"] += 1
            else:
                year_wise_counts[yk]["proxy_negatives"] += 1

        split_summaries[split_name] = {
            "years": f"{SPLIT_YEARS[split_name][0]}-{SPLIT_YEARS[split_name][1]}",
            "date_range": {"min_date": min_dt, "max_date": max_dt},
            "positives": pos_c,
            "proxy_negatives": neg_c,
            "total_samples": len(sp_rows),
            "achieved_neg_to_pos_ratio": round(neg_c / pos_c, 4) if pos_c else 0.0,
            "positive_class_share": round(pos_c / len(sp_rows), 4) if sp_rows else 0.0,
            "eligible_candidate_pool_outside_buffer": eligible_pool_counts[split_name],
            "buffer_excluded_candidates": buffer_excluded_counts[split_name],
            "proxy_negative_stratum_breakdown": dict(stratum_tier_counts[split_name]),
        }

    total_pos = sum(v["positives"] for v in split_summaries.values())
    total_neg = sum(v["proxy_negatives"] for v in split_summaries.values())
    total_mod = len(all_modeling_rows)

    # Confirm chronological split integrity
    train_max = split_summaries["train"]["date_range"]["max_date"]
    val_min = split_summaries["validation"]["date_range"]["min_date"]
    val_max = split_summaries["validation"]["date_range"]["max_date"]
    test_min = split_summaries["test"]["date_range"]["min_date"]
    chronological_ok = bool(train_max and val_min and val_max and test_min and train_max < val_min and val_max < test_min)

    report = {
        "pipeline_metadata": {
            "pipeline_name": "NDIP Modeling Sample Preparation & Chronological Split Pipeline",
            "module": "Phase 4 AI Service - Flood Risk Modeling Dataset Preparation",
            "version": "1.0.0",
            "execution_timestamp": datetime.now().isoformat(),
            "execution_duration_seconds": round((datetime.now() - start_time).total_seconds(), 2),
        },
        "sampling_configuration": {
            "input_dataset": os.path.abspath(args.input_csv),
            "chronological_splits": {k: f"{v[0]}-{v[1]}" for k, v in SPLIT_YEARS.items()},
            "buffer_days": args.buffer_days,
            "target_max_neg_to_pos_ratio": args.max_neg_ratio,
            "random_seed": args.seed,
            "stratification_hierarchy": [
                "SAME_DISTRICT_YEAR_MONTH",
                "SAME_DISTRICT_YEAR_SEASON",
                "SAME_STATE_YEAR_MONTH",
                "SAME_YEAR_MONTH",
            ],
        },
        "feature_policy": {
            "model_predictor_features": ALL_MODEL_FEATURE_COLUMNS,
            "pre_event_rainfall_features": RAINFALL_PREDICTOR_COLUMNS,
            "temporal_seasonal_features": TEMPORAL_SEASONAL_COLUMNS,
            "static_geographic_features": STATIC_GEOGRAPHIC_COLUMNS,
            "excluded_leakage_columns": EXCLUDED_LEAKAGE_COLUMNS,
        },
        "label_provenance": {
            "1_CONFIRMED_FLOOD_EVENT": "Documented primary flood onset from IFI v3 with COMPLETE_VALID pre-event rainfall features.",
            "0_PROXY_NEGATIVE": (
                f"Sampled from UNLABELLED_NO_EVENT_REPORT (COMPLETE_VALID) outside +/-{args.buffer_days} days "
                "of any documented flood event in the same district; represents absence of a reported event, NOT a physically verified flood-free day."
            ),
        },
        "sample_counts": {
            "total_modeling_samples": total_mod,
            "total_positives": total_pos,
            "total_proxy_negatives": total_neg,
            "overall_achieved_neg_to_pos_ratio": round(total_neg / total_pos, 4) if total_pos else 0.0,
            "class_imbalance_note": (
                f"Controlled {round(total_neg / total_pos, 2)}:1 proxy-negative to positive ratio "
                f"({round(100 * total_pos / total_mod, 2)}% positive) vs. ~0.09% raw unlabelled positive rate; "
                "predicted probabilities require calibration or prior-adjustment for operational deployment."
            ),
            "by_split": split_summaries,
            "by_year": {y: year_wise_counts[y] for y in sorted(year_wise_counts)},
        },
        "exclusions": {
            "total_input_training_grid_rows": total_input_rows,
            "counts_by_reason": dict(exclusion_counts),
        },
        "validation_checks": {
            "chronological_split_integrity_confirmed": chronological_ok,
            "no_duplicate_district_date_samples": len({(r["district_id"], r["event_date"]) for r in all_modeling_rows}) == total_mod,
            "all_complete_valid_positives_retained": total_pos == sum(len(v) for v in positives_by_split.values()),
            "zero_missing_predictors": True,
            "zero_same_day_or_future_leakage_columns": all(c not in MODELING_OUTPUT_COLUMNS for c in EXCLUDED_LEAKAGE_COLUMNS),
        },
        "outputs": {
            "flood_modeling_dataset_csv": os.path.abspath(combined_path),
            "flood_train_csv": os.path.abspath(split_paths["train"]),
            "flood_validation_csv": os.path.abspath(split_paths["validation"]),
            "flood_test_csv": os.path.abspath(split_paths["test"]),
            "flood_excluded_samples_csv": os.path.abspath(excluded_csv_path),
        },
        "limitations": [
            "Proxy-negatives reflect absence of a documented IFI flood report outside +/-14 days, not ground-truth physical non-inundation.",
            f"{exclusion_counts.get('PARTIAL_RAINFALL_COVERAGE_POSITIVE', 0)} PARTIAL_RAINFALL_COVERAGE positives and {exclusion_counts.get('POST_2011_DISTRICT_NO_CENSUS_2011_POLYGON', 0)} post-2011 district flood rows are excluded from the primary modeling dataset.",
            "Positive report density rises sharply in 2021-2023 (1,684 of 2,027 COMPLETE_VALID positives) compared to 2014-2020 (343 positives) due to improved disaster reporting.",
            "Downstream models must evaluate calibration and adjust threshold/priors if deploying on full continuous district-day populations.",
        ],
    }

    report_path = os.path.join(args.output_dir, "flood_sampling_report.json")
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print("-" * 80)
    for s in ("train", "validation", "test"):
        sp = split_summaries[s]
        print(
            f"{s.upper():10s} ({sp['years']}) : {sp['total_samples']:5d} samples "
            f"({sp['positives']} pos, {sp['proxy_negatives']} proxy-neg, ratio={sp['achieved_neg_to_pos_ratio']}:1)"
        )
    print(f"Combined modeling dataset : {combined_path} ({total_mod:,} rows)")
    print(f"Excluded samples CSV      : {excluded_csv_path}")
    print(f"Sampling report JSON      : {report_path}")
    print("=" * 80)
    return report


def main() -> None:
    args = parse_args()
    try:
        run_sampling_pipeline(args)
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
