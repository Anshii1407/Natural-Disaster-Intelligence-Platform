#!/usr/bin/env python3
"""
NDIP District-Day Flood Event Dataset Builder (Phase 4)
=======================================================
Transforms the standardized, cleaned single-district flood event dataset
(`flood_events_cleaned.csv`) into structured district-day flood-event records
(`flood_district_day_events.csv`) with strict schema, temporal, spatial, and
duplicate-traceability validation.

This script performs deterministic data transformation only:
- No synthetic records, labels, rainfall, or imputation
- No negative sample generation or model training
- No modification to raw or cleaned input files
- Preserves all cleaned records with explicit primary vs. duplicate-incident flags

Usage:
    python ai-service/src/data_processing/build_flood_district_day_events.py
    python ai-service/src/data_processing/build_flood_district_day_events.py --help
"""

import argparse
import csv
import json
import os
import sys
from collections import Counter, defaultdict
from datetime import datetime
from typing import Dict, List, Optional, Tuple


OUTPUT_COLUMNS = [
    "district_lgd_code",
    "census_2011_code",
    "std_district_name",
    "std_state_name",
    "std_state_code",
    "event_date",
    "event_year",
    "event_month",
    "event_day",
    "raw_row_id",
    "uei",
    "duplicate_group_id",
    "duplicate_status",
    "is_primary_onset_event",
    "mapping_status",
    "mapping_tier",
    "mapping_confidence",
    "mapping_notes",
    "raw_district",
    "raw_state",
    "raw_start_date",
    "raw_end_date",
    "end_date_iso",
    "event_duration_days",
    "raw_main_cause",
    "raw_event_source",
    "raw_human_fatality",
    "raw_human_injured",
    "raw_human_displaced",
    "raw_animal_fatality",
    "raw_damage_extent",
    "raw_casualties_description",
]

REQUIRED_INPUT_COLUMNS = {
    "raw_row_id",
    "uei",
    "raw_district",
    "raw_state",
    "std_state_name",
    "std_state_code",
    "std_district_name",
    "district_lgd_code",
    "census_2011_code",
    "mapping_status",
    "mapping_tier",
    "mapping_confidence",
    "mapping_notes",
    "raw_start_date",
    "raw_end_date",
    "start_date_iso",
    "end_date_iso",
    "event_year",
    "event_month",
    "event_day",
    "event_duration_days",
    "duplicate_status",
    "is_primary_onset_event",
    "duplicate_group_id",
    "raw_main_cause",
    "raw_event_source",
    "raw_human_fatality",
    "raw_human_injured",
    "raw_human_displaced",
    "raw_animal_fatality",
    "raw_damage_extent",
    "raw_casualties_description",
}


def parse_args() -> argparse.Namespace:
    base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    parser = argparse.ArgumentParser(
        description="Build structured district-day flood event records from flood_events_cleaned.csv."
    )
    parser.add_argument(
        "--input",
        default=os.path.join(base_dir, "data", "processed", "flood_events_cleaned.csv"),
        help="Path to cleaned flood events CSV (flood_events_cleaned.csv)",
    )
    parser.add_argument(
        "--lgd-master",
        default=os.path.join(base_dir, "data", "reference", "lgd_district_master.csv"),
        help="Path to official LGD district master CSV for reference validation",
    )
    parser.add_argument(
        "--output-dir",
        default=os.path.join(base_dir, "data", "processed"),
        help="Directory for output CSV and processing report JSON",
    )
    return parser.parse_args()


def validate_iso_date(date_str: str) -> datetime:
    """Strictly validates a YYYY-MM-DD ISO calendar date string."""
    s = date_str.strip()
    if len(s) != 10:
        raise ValueError(f"Invalid ISO date length for '{date_str}'; expected YYYY-MM-DD")
    dt = datetime.strptime(s, "%Y-%m-%d")
    if dt.strftime("%Y-%m-%d") != s:
        raise ValueError(f"Non-canonical ISO date format: '{date_str}'")
    return dt


def load_lgd_master(lgd_path: str) -> Dict[str, Dict[str, str]]:
    """Loads LGD master reference table keyed by district_lgd_code."""
    lgd_lookup: Dict[str, Dict[str, str]] = {}
    with open(lgd_path, "r", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            code = row["district_lgd_code"].strip()
            if code:
                lgd_lookup[code] = {
                    "district_name": row["district_name"].strip(),
                    "state_name": row["state_name"].strip(),
                    "state_code": row["state_code"].strip(),
                }
    return lgd_lookup


def transform_cleaned_records(
    rows: List[Dict[str, str]],
    lgd_lookup: Optional[Dict[str, Dict[str, str]]] = None,
) -> Tuple[List[Dict[str, str]], Dict[str, int]]:
    """
    Validates and transforms cleaned flood event records into district-day event records.
    Raises ValueError immediately if any mapping, identifier, or date invariant fails.
    """
    output_records: List[Dict[str, str]] = []
    diagnostics = {
        "end_date_before_start_date_count": 0,
        "missing_census_2011_code_records": 0,
    }

    for idx, row in enumerate(rows):
        raw_row_id = row["raw_row_id"].strip()
        uei = row["uei"].strip()
        mapping_status = row["mapping_status"].strip()
        district_lgd_code = row["district_lgd_code"].strip()
        std_district_name = row["std_district_name"].strip()
        std_state_name = row["std_state_name"].strip()
        std_state_code = row["std_state_code"].strip()
        event_date = row["start_date_iso"].strip()

        if mapping_status != "APPROVED":
            raise ValueError(
                f"Row {idx} (raw_row_id={raw_row_id}) has unapproved mapping_status='{mapping_status}'"
            )

        if not district_lgd_code or not std_district_name or not std_state_name or not std_state_code:
            raise ValueError(
                f"Row {idx} (raw_row_id={raw_row_id}) is missing standardized district/state identifiers"
            )

        if lgd_lookup is not None:
            ref = lgd_lookup.get(district_lgd_code)
            if ref is None:
                raise ValueError(
                    f"Row {idx} (raw_row_id={raw_row_id}) district_lgd_code='{district_lgd_code}' not found in LGD master"
                )
            if (
                ref["district_name"] != std_district_name
                or ref["state_name"] != std_state_name
                or ref["state_code"] != std_state_code
            ):
                raise ValueError(
                    f"Row {idx} (raw_row_id={raw_row_id}) standardized names mismatch LGD master for code '{district_lgd_code}'"
                )

        if not event_date:
            raise ValueError(f"Row {idx} (raw_row_id={raw_row_id}) has empty start_date_iso")

        start_dt = validate_iso_date(event_date)
        src_year = row["event_year"].strip()
        src_month = row["event_month"].strip()
        src_day = row["event_day"].strip()
        if (src_year, src_month, src_day) != (str(start_dt.year), str(start_dt.month), str(start_dt.day)):
            raise ValueError(
                f"Row {idx} (raw_row_id={raw_row_id}) date components "
                f"({src_year}, {src_month}, {src_day}) do not match start_date_iso='{event_date}'"
            )

        end_date_iso = row["end_date_iso"].strip()
        if end_date_iso:
            end_dt = validate_iso_date(end_date_iso)
            if end_dt < start_dt:
                diagnostics["end_date_before_start_date_count"] += 1

        census_code = row["census_2011_code"].strip()
        if census_code in ("", "0", "000"):
            diagnostics["missing_census_2011_code_records"] += 1

        record = {
            "district_lgd_code": district_lgd_code,
            "census_2011_code": census_code,
            "std_district_name": std_district_name,
            "std_state_name": std_state_name,
            "std_state_code": std_state_code,
            "event_date": event_date,
            "event_year": str(start_dt.year),
            "event_month": str(start_dt.month),
            "event_day": str(start_dt.day),
            "raw_row_id": raw_row_id,
            "uei": uei,
            "duplicate_group_id": row["duplicate_group_id"].strip(),
            "duplicate_status": row["duplicate_status"].strip(),
            "is_primary_onset_event": row["is_primary_onset_event"].strip(),
            "mapping_status": mapping_status,
            "mapping_tier": row["mapping_tier"].strip(),
            "mapping_confidence": row["mapping_confidence"].strip(),
            "mapping_notes": row["mapping_notes"].strip(),
            "raw_district": row["raw_district"].strip(),
            "raw_state": row["raw_state"].strip(),
            "raw_start_date": row["raw_start_date"].strip(),
            "raw_end_date": row["raw_end_date"].strip(),
            "end_date_iso": end_date_iso,
            "event_duration_days": row["event_duration_days"].strip(),
            "raw_main_cause": row["raw_main_cause"].strip(),
            "raw_event_source": row["raw_event_source"].strip(),
            "raw_human_fatality": row["raw_human_fatality"].strip(),
            "raw_human_injured": row["raw_human_injured"].strip(),
            "raw_human_displaced": row["raw_human_displaced"].strip(),
            "raw_animal_fatality": row["raw_animal_fatality"].strip(),
            "raw_damage_extent": row["raw_damage_extent"].strip(),
            "raw_casualties_description": row["raw_casualties_description"].strip(),
        }
        output_records.append(record)

    return output_records, diagnostics


def validate_duplicate_groups(records: List[Dict[str, str]]) -> Dict[str, int]:
    """
    Verifies duplicate-group traceability and primary-onset uniqueness per (district_lgd_code, event_date).
    """
    grouped: Dict[Tuple[str, str], List[Dict[str, str]]] = defaultdict(list)
    for rec in records:
        grouped[(rec["district_lgd_code"], rec["event_date"])].append(rec)

    single_incident_days = 0
    multi_incident_groups = 0
    primary_onset_records = 0
    duplicate_incident_records = 0

    for (lgd_code, event_date), group in grouped.items():
        if len(group) == 1:
            rec = group[0]
            if rec["duplicate_status"] != "UNIQUE" or rec["is_primary_onset_event"] != "True" or rec["duplicate_group_id"] != "":
                raise ValueError(
                    f"Singleton district-day ({lgd_code}, {event_date}) has invalid duplicate metadata: "
                    f"status={rec['duplicate_status']}, primary={rec['is_primary_onset_event']}, group_id={rec['duplicate_group_id']}"
                )
            single_incident_days += 1
            primary_onset_records += 1
        else:
            multi_incident_groups += 1
            group_ids = {r["duplicate_group_id"] for r in group}
            if len(group_ids) != 1 or "" in group_ids:
                raise ValueError(
                    f"Duplicate district-day ({lgd_code}, {event_date}) has inconsistent duplicate_group_id: {group_ids}"
                )
            primaries = [r for r in group if r["duplicate_status"] == "PRIMARY" and r["is_primary_onset_event"] == "True"]
            secondaries = [r for r in group if r["duplicate_status"] == "DUPLICATE_INCIDENT" and r["is_primary_onset_event"] == "False"]
            if len(primaries) != 1 or len(secondaries) != len(group) - 1:
                raise ValueError(
                    f"Duplicate district-day ({lgd_code}, {event_date}) failed primary/secondary invariant: "
                    f"primaries={len(primaries)}, secondaries={len(secondaries)}, total={len(group)}"
                )
            primary_onset_records += 1
            duplicate_incident_records += len(secondaries)

    return {
        "unique_district_day_combinations": len(grouped),
        "single_incident_district_days": single_incident_days,
        "multi_incident_duplicate_groups": multi_incident_groups,
        "primary_onset_records": primary_onset_records,
        "duplicate_incident_records": duplicate_incident_records,
    }


def sort_records_deterministically(records: List[Dict[str, str]]) -> List[Dict[str, str]]:
    """Sorts records chronologically and deterministically for byte-identical reproducibility."""
    def sort_key(rec: Dict[str, str]) -> Tuple[str, int, str, int, int, str]:
        lgd_str = rec["district_lgd_code"]
        lgd_num = int(lgd_str) if lgd_str.isdigit() else 0
        is_dup = 0 if rec["is_primary_onset_event"] == "True" else 1
        row_id_str = rec["raw_row_id"]
        row_id_num = int(row_id_str) if row_id_str.isdigit() else 0
        return (rec["event_date"], lgd_num, lgd_str, is_dup, row_id_num, rec["uei"])

    return sorted(records, key=sort_key)


def build_district_day_dataset(
    input_path: str,
    lgd_master_path: str,
    output_dir: str,
) -> Dict:
    for path, label in [(input_path, "Cleaned flood events CSV"), (lgd_master_path, "LGD district master CSV")]:
        if not os.path.exists(path):
            raise FileNotFoundError(f"{label} not found: {path}")

    os.makedirs(output_dir, exist_ok=True)

    with open(input_path, "r", encoding="utf-8") as f:
        reader = csv.DictReader(f)
        if reader.fieldnames is None:
            raise ValueError(f"Input CSV is empty or missing header: {input_path}")
        missing_cols = sorted(REQUIRED_INPUT_COLUMNS - set(reader.fieldnames))
        if missing_cols:
            raise ValueError(f"Input CSV missing required columns: {missing_cols}")
        input_rows = list(reader)

    lgd_lookup = load_lgd_master(lgd_master_path)
    records, diagnostics = transform_cleaned_records(input_rows, lgd_lookup=lgd_lookup)
    dup_stats = validate_duplicate_groups(records)
    sorted_records = sort_records_deterministically(records)

    output_csv_path = os.path.join(output_dir, "flood_district_day_events.csv")
    with open(output_csv_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=OUTPUT_COLUMNS)
        writer.writeheader()
        writer.writerows(sorted_records)

    tier_counts = Counter(r["mapping_tier"] for r in sorted_records)
    dup_status_counts = Counter(r["duplicate_status"] for r in sorted_records)
    unique_districts = sorted({r["district_lgd_code"] for r in sorted_records})
    unique_states = sorted({r["std_state_code"] for r in sorted_records})
    unique_years = sorted({int(r["event_year"]) for r in sorted_records})
    post_2011_lgds = sorted(
        {r["district_lgd_code"] for r in sorted_records if r["census_2011_code"] in ("", "0", "000")}
    )

    report = {
        "pipeline_metadata": {
            "pipeline_name": "ndip_flood_district_day_events",
            "version": "1.0.0",
            "execution_timestamp": datetime.now().isoformat(),
            "input_file": os.path.abspath(input_path),
            "lgd_master_file": os.path.abspath(lgd_master_path),
            "output_csv_file": os.path.abspath(output_csv_path),
        },
        "reconciliation": {
            "input_cleaned_records": len(input_rows),
            "output_district_day_records": len(sorted_records),
            "records_dropped_or_modified": len(input_rows) - len(sorted_records),
            "reconciliation_status": "PASSED" if len(input_rows) == len(sorted_records) else "FAILED",
        },
        "district_day_statistics": {
            "total_event_records": len(sorted_records),
            "unique_district_day_combinations": dup_stats["unique_district_day_combinations"],
            "primary_onset_targets": dup_stats["primary_onset_records"],
            "single_incident_district_days": dup_stats["single_incident_district_days"],
            "multi_incident_duplicate_groups": dup_stats["multi_incident_duplicate_groups"],
            "duplicate_incident_reports": dup_stats["duplicate_incident_records"],
            "duplicate_status_breakdown": dict(dup_status_counts),
        },
        "spatial_coverage": {
            "unique_approved_districts": len(unique_districts),
            "unique_states_and_uts": len(unique_states),
            "mapping_tier_distribution": dict(tier_counts),
            "post_2011_districts_without_census_2011_code": len(post_2011_lgds),
            "records_without_census_2011_code": diagnostics["missing_census_2011_code_records"],
        },
        "temporal_coverage": {
            "min_event_date": sorted_records[0]["event_date"] if sorted_records else None,
            "max_event_date": sorted_records[-1]["event_date"] if sorted_records else None,
            "unique_years_count": len(unique_years),
            "end_date_before_start_date_source_anomalies": diagnostics["end_date_before_start_date_count"],
        },
        "validation_checks": {
            "all_dates_valid_iso": True,
            "all_districts_approved_mapping": True,
            "all_districts_verified_against_lgd_master": True,
            "no_missing_district_identifiers": True,
            "duplicate_groups_traceable": True,
            "primary_onset_distinguishable_from_duplicates": (
                dup_stats["primary_onset_records"] == dup_stats["unique_district_day_combinations"]
            ),
            "record_count_preserved": len(input_rows) == len(sorted_records),
        },
        "limitations": [
            "Only single-district records with APPROVED LGD mappings and valid start dates from flood_events_cleaned.csv are included; 2,668 unresolved/multi-district records remain in flood_events_mapping_review.csv.",
            f"{diagnostics['missing_census_2011_code_records']} records across {len(post_2011_lgds)} post-2011 districts have census_2011_code='000' and require LGD-to-2011-polygon mapping when joining to Census 2011 rainfall geometries.",
            f"{diagnostics['end_date_before_start_date_count']} source records have raw end_date_iso earlier than start_date_iso (preserved verbatim without alteration).",
            "Records represent reported flood onsets only; no negative (non-flood) district-day samples are generated in this stage.",
        ],
    }

    report_path = os.path.join(output_dir, "flood_district_day_report.json")
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    return report


def main() -> None:
    args = parse_args()
    print("=" * 72)
    print("NDIP District-Day Flood Event Dataset Builder (Phase 4)")
    print("=" * 72)
    print(f"Input cleaned CSV : {args.input}")
    print(f"LGD master CSV    : {args.lgd_master}")
    print(f"Output directory  : {args.output_dir}")
    print("-" * 72)

    try:
        report = build_district_day_dataset(
            input_path=args.input,
            lgd_master_path=args.lgd_master,
            output_dir=args.output_dir,
        )
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)

    stats = report["district_day_statistics"]
    spatial = report["spatial_coverage"]
    temporal = report["temporal_coverage"]
    print(f"Output records written          : {stats['total_event_records']}")
    print(f"Unique district-day combinations: {stats['unique_district_day_combinations']}")
    print(f"  - Single-incident onsets      : {stats['single_incident_district_days']}")
    print(f"  - Multi-incident primary rows : {stats['multi_incident_duplicate_groups']}")
    print(f"  - Duplicate incident reports  : {stats['duplicate_incident_reports']}")
    print(f"Approved districts / states     : {spatial['unique_approved_districts']} / {spatial['unique_states_and_uts']}")
    print(f"Date span                       : {temporal['min_event_date']} to {temporal['max_event_date']}")
    print(f"Report written                  : {os.path.join(args.output_dir, 'flood_district_day_report.json')}")
    print("=" * 72)


if __name__ == "__main__":
    main()
