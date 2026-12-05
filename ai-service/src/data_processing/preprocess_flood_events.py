"""
NDIP Flood Event Preprocessing Pipeline - Step 1
==================================================
Standardizes, parses, and validates the India Flood Inventory (IFI-Impacts v3),
mapping single-district records against the authoritative LGD crosswalk,
identifying duplicate event-days, and segregating unresolved/multi-district records
into a human-in-the-loop review queue.

Usage:
    python ai-service/src/data_processing/preprocess_flood_events.py
    python ai-service/src/data_processing/preprocess_flood_events.py --help
"""

import os
import sys
import csv
import json
import argparse
from datetime import datetime
from collections import defaultdict, Counter


def parse_args():
    parser = argparse.ArgumentParser(
        description="Preprocess and standardize IFI flood event inventory for NDIP Phase 4."
    )
    # Default paths relative to repository root
    base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    
    default_input = os.path.join(base_dir, "data", "raw", "India_Flood_Inventory_v3.csv")
    fallback_input = r"C:\Users\Asus\Downloads\India_Flood_Inventory_v3.csv"
    
    parser.add_argument(
        "--input",
        default=default_input if os.path.exists(default_input) else fallback_input,
        help="Path to raw India_Flood_Inventory_v3.csv"
    )
    parser.add_argument(
        "--crosswalk",
        default=os.path.join(base_dir, "data", "crosswalks", "ifi_district_lgd_crosswalk.csv"),
        help="Path to ifi_district_lgd_crosswalk.csv"
    )
    parser.add_argument(
        "--lgd-master",
        default=os.path.join(base_dir, "data", "reference", "lgd_district_master.csv"),
        help="Path to lgd_district_master.csv"
    )
    parser.add_argument(
        "--output-dir",
        default=os.path.join(base_dir, "data", "processed"),
        help="Directory to store processed datasets and report"
    )
    return parser.parse_args()


def parse_date(date_str):
    """
    Parses date string supporting multiple IFI formats.
    Returns (iso_date_str, datetime_obj) or (None, None).
    """
    if not date_str or not date_str.strip():
        return None, None
    s = date_str.strip()
    for fmt in (
        "%d-%m-%Y %H:%M",
        "%d/%m/%Y %H:%M",
        "%Y-%m-%d %H:%M",
        "%d-%m-%Y",
        "%d/%m/%Y",
        "%Y-%m-%d"
    ):
        try:
            dt = datetime.strptime(s, fmt)
            return dt.strftime("%Y-%m-%d"), dt
        except ValueError:
            pass
    return None, None


def main():
    args = parse_args()
    print("=" * 70)
    print("NDIP Flood Event Preprocessing Pipeline (Phase 4 - Step 1)")
    print("=" * 70)
    print(f"Input inventory : {args.input}")
    print(f"Crosswalk table : {args.crosswalk}")
    print(f"LGD master table: {args.lgd_master}")
    print(f"Output directory: {args.output_dir}")
    print("-" * 70)

    # Validate inputs exist
    for p, desc in [(args.input, "Input inventory"), (args.crosswalk, "Crosswalk"), (args.lgd_master, "LGD master")]:
        if not os.path.exists(p):
            print(f"ERROR: {desc} file not found at: {p}", file=sys.stderr)
            sys.exit(1)

    os.makedirs(args.output_dir, exist_ok=True)

    # 1. Load Crosswalk Table
    crosswalk = {}
    with open(args.crosswalk, "r", encoding="utf-8") as f:
        cw_reader = csv.DictReader(f)
        for row in cw_reader:
            pair = (row["raw_district"].strip(), row["raw_state"].strip())
            crosswalk[pair] = row

    print(f"Loaded {len(crosswalk)} distinct crosswalk entries.")

    # 2. Load Raw IFI Inventory
    with open(args.input, "r", encoding="utf-8", errors="replace") as f:
        raw_rows = list(csv.DictReader(f))

    total_input = len(raw_rows)
    print(f"Loaded {total_input} total raw inventory records.")

    # 3. Categorize and Process Records
    cleaned_records = []
    review_records = []

    # Counters for diagnostics
    stats = {
        "total_input": total_input,
        "empty_district": 0,
        "multi_district": 0,
        "single_district_total": 0,
        "narrative_excluded": 0,
        "approved_with_valid_date": 0,
        "approved_missing_date": 0,
        "tier_3_pending_review": 0,
        "mapping_tiers": Counter(),
        "years_count": Counter()
    }

    # Group candidate approved records for duplicate detection:
    # key: (lgd_code, start_date_iso) -> list of record dicts
    approved_by_district_day = defaultdict(list)

    for idx, r in enumerate(raw_rows):
        # Extract row identifiers
        row_id = r.get("\ufeffUnnamed: 0", r.get("Unnamed: 0", str(idx))).strip()
        uei = r.get("UEI", "").strip()
        raw_d = r.get("Districts", "").strip()
        raw_s = r.get("State", "").strip()
        raw_start = r.get("Start Date", "").strip()
        raw_end = r.get("End Date", "").strip()
        
        # Parse Dates
        s_date_iso, s_dt = parse_date(raw_start)
        e_date_iso, e_dt = parse_date(raw_end)
        
        duration_days = None
        if s_dt and e_dt and e_dt >= s_dt:
            duration_days = (e_dt - s_dt).days + 1
        elif r.get("Duration(Days)", "").strip():
            dur_str = r.get("Duration(Days)", "").strip()
            try:
                duration_days = int(float(dur_str))
            except ValueError:
                pass

        # Case 1: Empty District
        if not raw_d:
            stats["empty_district"] += 1
            review_records.append({
                "raw_row_id": row_id,
                "uei": uei,
                "raw_district": raw_d,
                "raw_state": raw_s,
                "review_category": "EMPTY_DISTRICT",
                "review_notes": "Districts field is completely empty in raw inventory",
                "suggested_district_name": "",
                "suggested_state_name": "",
                "suggested_district_lgd_code": "",
                "raw_start_date": raw_start,
                "raw_end_date": raw_end,
                "start_date_iso": s_date_iso or "",
                "event_year": s_dt.year if s_dt else "",
                "raw_main_cause": r.get("Main Cause", ""),
                "raw_human_fatality": r.get("Human fatality", ""),
                "raw_human_injured": r.get("Human injured", ""),
                "raw_human_displaced": r.get("Human Displaced", ""),
                "raw_event_source": r.get("Event Source", ""),
                "raw_location": r.get("Location", ""),
                "raw_district_lgd_codes": r.get("District_LGD_Codes", ""),
                "raw_state_codes": r.get("State_Codes", "")
            })
            continue

        # Split tokens (strip whitespace and trailing commas)
        tokens = [t.strip().rstrip(",") for t in raw_d.split(",") if t.strip().rstrip(",")]

        # Case 2: Multi-district aggregates (>1 comma-separated district)
        if len(tokens) > 1:
            stats["multi_district"] += 1
            review_records.append({
                "raw_row_id": row_id,
                "uei": uei,
                "raw_district": raw_d,
                "raw_state": raw_s,
                "review_category": "MULTI_DISTRICT_AGGREGATE",
                "review_notes": f"Multi-district record with {len(tokens)} districts; requires spatial decomposition",
                "suggested_district_name": "",
                "suggested_state_name": "",
                "suggested_district_lgd_code": "",
                "raw_start_date": raw_start,
                "raw_end_date": raw_end,
                "start_date_iso": s_date_iso or "",
                "event_year": s_dt.year if s_dt else "",
                "raw_main_cause": r.get("Main Cause", ""),
                "raw_human_fatality": r.get("Human fatality", ""),
                "raw_human_injured": r.get("Human injured", ""),
                "raw_human_displaced": r.get("Human Displaced", ""),
                "raw_event_source": r.get("Event Source", ""),
                "raw_location": r.get("Location", ""),
                "raw_district_lgd_codes": r.get("District_LGD_Codes", ""),
                "raw_state_codes": r.get("State_Codes", "")
            })
            continue

        # Single token district entity
        token = tokens[0] if tokens else ""
        stats["single_district_total"] += 1
        pair = (token, raw_s)

        # Case 3: Check Crosswalk Match
        cw_entry = crosswalk.get(pair)

        if not cw_entry:
            # Narrative / aggregate phrase excluded during crosswalk compilation
            stats["narrative_excluded"] += 1
            review_records.append({
                "raw_row_id": row_id,
                "uei": uei,
                "raw_district": raw_d,
                "raw_state": raw_s,
                "review_category": "NARRATIVE_EXCLUDED",
                "review_notes": f"Narrative or non-district descriptive phrase: '{token}'",
                "suggested_district_name": "",
                "suggested_state_name": "",
                "suggested_district_lgd_code": "",
                "raw_start_date": raw_start,
                "raw_end_date": raw_end,
                "start_date_iso": s_date_iso or "",
                "event_year": s_dt.year if s_dt else "",
                "raw_main_cause": r.get("Main Cause", ""),
                "raw_human_fatality": r.get("Human fatality", ""),
                "raw_human_injured": r.get("Human injured", ""),
                "raw_human_displaced": r.get("Human Displaced", ""),
                "raw_event_source": r.get("Event Source", ""),
                "raw_location": r.get("Location", ""),
                "raw_district_lgd_codes": r.get("District_LGD_Codes", ""),
                "raw_state_codes": r.get("State_Codes", "")
            })
            continue

        mapping_status = cw_entry["match_status"]
        mapping_tier = cw_entry["match_tier"]
        conf_score = cw_entry["confidence_score"]
        mapping_notes = cw_entry["mapping_notes"]

        # Case 4: Tier 3 Pending Review (Unresolved / Ambiguous / Clerical Inversion)
        if mapping_status == "PENDING_REVIEW":
            stats["tier_3_pending_review"] += 1
            review_records.append({
                "raw_row_id": row_id,
                "uei": uei,
                "raw_district": raw_d,
                "raw_state": raw_s,
                "review_category": "TIER_3_MAPPING_REVIEW",
                "review_notes": f"Crosswalk Tier 3: {mapping_notes}",
                "suggested_district_name": cw_entry.get("resolved_district_name", ""),
                "suggested_state_name": cw_entry.get("resolved_state_name", ""),
                "suggested_district_lgd_code": cw_entry.get("resolved_district_lgd_code", ""),
                "raw_start_date": raw_start,
                "raw_end_date": raw_end,
                "start_date_iso": s_date_iso or "",
                "event_year": s_dt.year if s_dt else "",
                "raw_main_cause": r.get("Main Cause", ""),
                "raw_human_fatality": r.get("Human fatality", ""),
                "raw_human_injured": r.get("Human injured", ""),
                "raw_human_displaced": r.get("Human Displaced", ""),
                "raw_event_source": r.get("Event Source", ""),
                "raw_location": r.get("Location", ""),
                "raw_district_lgd_codes": r.get("District_LGD_Codes", ""),
                "raw_state_codes": r.get("State_Codes", "")
            })
            continue

        # Case 5: Approved mapping, but missing Start Date
        if not s_date_iso:
            stats["approved_missing_date"] += 1
            review_records.append({
                "raw_row_id": row_id,
                "uei": uei,
                "raw_district": raw_d,
                "raw_state": raw_s,
                "review_category": "MISSING_START_DATE",
                "review_notes": "District is approved, but Start Date is missing or unparseable",
                "suggested_district_name": cw_entry["resolved_district_name"],
                "suggested_state_name": cw_entry["resolved_state_name"],
                "suggested_district_lgd_code": cw_entry["resolved_district_lgd_code"],
                "raw_start_date": raw_start,
                "raw_end_date": raw_end,
                "start_date_iso": "",
                "event_year": "",
                "raw_main_cause": r.get("Main Cause", ""),
                "raw_human_fatality": r.get("Human fatality", ""),
                "raw_human_injured": r.get("Human injured", ""),
                "raw_human_displaced": r.get("Human Displaced", ""),
                "raw_event_source": r.get("Event Source", ""),
                "raw_location": r.get("Location", ""),
                "raw_district_lgd_codes": r.get("District_LGD_Codes", ""),
                "raw_state_codes": r.get("State_Codes", "")
            })
            continue

        # Case 6: Fully Approved Record Meeting All Minimum Data Requirements
        stats["approved_with_valid_date"] += 1
        stats["mapping_tiers"][mapping_tier] += 1
        stats["years_count"][s_dt.year] += 1

        record_obj = {
            "raw_row_id": row_id,
            "uei": uei,
            "raw_district": raw_d,
            "raw_state": raw_s,
            "std_state_name": cw_entry["resolved_state_name"],
            "std_state_code": cw_entry["resolved_state_code"],
            "std_district_name": cw_entry["resolved_district_name"],
            "district_lgd_code": cw_entry["resolved_district_lgd_code"],
            "census_2011_code": cw_entry["census_2011_code"],
            "mapping_status": "APPROVED",
            "mapping_tier": mapping_tier,
            "mapping_confidence": conf_score,
            "raw_start_date": raw_start,
            "raw_end_date": raw_end,
            "start_date_iso": s_date_iso,
            "end_date_iso": e_date_iso or "",
            "event_year": s_dt.year,
            "event_month": s_dt.month,
            "event_day": s_dt.day,
            "event_duration_days": duration_days if duration_days is not None else "",
            # Duplicate tracking fields (to be populated in step 4)
            "duplicate_status": "UNIQUE",
            "is_primary_onset_event": "True",
            "duplicate_group_id": "",
            # Preserved impact variables
            "raw_main_cause": r.get("Main Cause", "").strip(),
            "raw_severity": r.get("Severity", "").strip(),
            "raw_area_affected": r.get("Area Affected", "").strip(),
            "raw_human_fatality": r.get("Human fatality", "").strip(),
            "raw_human_injured": r.get("Human injured", "").strip(),
            "raw_human_displaced": r.get("Human Displaced", "").strip(),
            "raw_animal_fatality": r.get("Animal Fatality", "").strip(),
            "raw_damage_extent": r.get("Extent of damage ", "").strip(),
            "raw_event_source": r.get("Event Source", "").strip(),
            "raw_event_source_id": r.get("Event Souce ID", "").strip(),
            "raw_location": r.get("Location", "").strip(),
            "raw_casualties_description": r.get("Description of Casualties/injured", "").strip(),
            "mapping_notes": mapping_notes
        }

        # Add to duplicate tracking bucket
        d_day_key = (cw_entry["resolved_district_lgd_code"], s_date_iso)
        approved_by_district_day[d_day_key].append(record_obj)

    # 4. Duplicate Event-Day Analysis
    duplicate_groups_count = 0
    secondary_duplicates_count = 0

    for d_day_key, group in approved_by_district_day.items():
        if len(group) == 1:
            group[0]["duplicate_status"] = "UNIQUE"
            group[0]["is_primary_onset_event"] = "True"
            group[0]["duplicate_group_id"] = ""
            cleaned_records.append(group[0])
        else:
            duplicate_groups_count += 1
            dup_id = f"DUP_LGD{d_day_key[0]}_{d_day_key[1].replace('-', '')}"
            
            # Sort group conservatively by impact severity / casualties, then raw_row_id
            def sort_key(rec):
                try:
                    fatalities = float(rec["raw_human_fatality"]) if rec["raw_human_fatality"] else 0.0
                except ValueError:
                    fatalities = 0.0
                try:
                    displaced = float(rec["raw_human_displaced"]) if rec["raw_human_displaced"] else 0.0
                except ValueError:
                    displaced = 0.0
                return (fatalities, displaced, -int(rec["raw_row_id"]) if rec["raw_row_id"].isdigit() else 0)

            sorted_group = sorted(group, key=sort_key, reverse=True)

            for rank, rec in enumerate(sorted_group):
                rec["duplicate_group_id"] = dup_id
                if rank == 0:
                    rec["duplicate_status"] = "PRIMARY"
                    rec["is_primary_onset_event"] = "True"
                else:
                    secondary_duplicates_count += 1
                    rec["duplicate_status"] = "DUPLICATE_INCIDENT"
                    rec["is_primary_onset_event"] = "False"
                cleaned_records.append(rec)

    # Sort cleaned records chronologically, then by district
    cleaned_records.sort(key=lambda x: (x["start_date_iso"], x["district_lgd_code"], x["uei"]))

    # Sort review records by category, then district
    review_records.sort(key=lambda x: (x["review_category"], x["raw_state"], x["raw_district"]))

    # 5. Write Cleaned Dataset CSV
    cleaned_out_path = os.path.join(args.output_dir, "flood_events_cleaned.csv")
    cleaned_fieldnames = list(cleaned_records[0].keys()) if cleaned_records else []
    with open(cleaned_out_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=cleaned_fieldnames)
        writer.writeheader()
        writer.writerows(cleaned_records)

    print(f"Successfully written cleaned dataset: {cleaned_out_path}")
    print(f"  Rows written: {len(cleaned_records)}")

    # 6. Write Review Dataset CSV
    review_out_path = os.path.join(args.output_dir, "flood_events_mapping_review.csv")
    review_fieldnames = list(review_records[0].keys()) if review_records else []
    with open(review_out_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=review_fieldnames)
        writer.writeheader()
        writer.writerows(review_records)

    print(f"Successfully written review dataset: {review_out_path}")
    print(f"  Rows written: {len(review_records)}")

    # 7. Exact Reconciliation Check
    total_reconciled = len(cleaned_records) + len(review_records)
    assert total_reconciled == total_input, (
        f"RECONCILIATION ERROR: Cleaned ({len(cleaned_records)}) + Review ({len(review_records)}) "
        f"= {total_reconciled} != Input ({total_input})"
    )
    print(f"Reconciliation verified: {len(cleaned_records)} cleaned + {len(review_records)} review = {total_reconciled} total input (100.0%)")

    # 8. Write Processing Report JSON
    report = {
        "pipeline_metadata": {
            "pipeline_name": "ndip_flood_event_preprocessing",
            "version": "1.0.0",
            "execution_timestamp": datetime.now().isoformat(),
            "input_file": os.path.abspath(args.input),
            "crosswalk_file": os.path.abspath(args.crosswalk),
            "lgd_master_file": os.path.abspath(args.lgd_master),
            "output_directory": os.path.abspath(args.output_dir)
        },
        "reconciliation": {
            "total_input_records": total_input,
            "total_cleaned_records": len(cleaned_records),
            "total_review_records": len(review_records),
            "records_lost_or_dropped": 0,
            "reconciliation_status": "PASSED"
        },
        "cleaned_dataset_statistics": {
            "total_cleaned_records": len(cleaned_records),
            "unique_district_day_onsets": len(approved_by_district_day),
            "single_incident_onsets": len(approved_by_district_day) - duplicate_groups_count,
            "multi_incident_groups": duplicate_groups_count,
            "primary_events": len(approved_by_district_day),
            "secondary_duplicate_incidents": secondary_duplicates_count,
            "mapping_tier_distribution": dict(stats["mapping_tiers"]),
            "temporal_coverage": {
                "min_start_date": min(r["start_date_iso"] for r in cleaned_records) if cleaned_records else None,
                "max_start_date": max(r["start_date_iso"] for r in cleaned_records) if cleaned_records else None,
                "unique_years_count": len(stats["years_count"]),
                "peak_decades": {
                    "1968-1979": sum(v for k, v in stats["years_count"].items() if 1968 <= k <= 1979),
                    "1980-1989": sum(v for k, v in stats["years_count"].items() if 1980 <= k <= 1989),
                    "1990-1999": sum(v for k, v in stats["years_count"].items() if 1990 <= k <= 1999),
                    "2000-2009": sum(v for k, v in stats["years_count"].items() if 2000 <= k <= 2009),
                    "2010-2019": sum(v for k, v in stats["years_count"].items() if 2010 <= k <= 2019),
                    "2020-2023": sum(v for k, v in stats["years_count"].items() if 2020 <= k <= 2023),
                }
            }
        },
        "review_dataset_statistics": {
            "total_review_records": len(review_records),
            "by_category": {
                "MULTI_DISTRICT_AGGREGATE": stats["multi_district"],
                "TIER_3_MAPPING_REVIEW": stats["tier_3_pending_review"],
                "NARRATIVE_EXCLUDED": stats["narrative_excluded"],
                "EMPTY_DISTRICT": stats["empty_district"],
                "MISSING_START_DATE": stats["approved_missing_date"]
            }
        },
        "inclusion_criteria": (
            "A record is included in flood_events_cleaned.csv if and only if: (1) It represents a single-district entity "
            "with an approved, validated mapping to an official LGD code (Tiers 1, 2A, 2B); and (2) It contains a valid, "
            "parseable flood start date. Records in this file have an explicit duplicate_status and is_primary_onset_event "
            "flag to enable unambiguous positive onset labeling without synthetic data."
        ),
        "known_limitations": [
            "Cleaned records reflect reported disaster incidents and may carry reporting bias toward severe/damaging events.",
            "Multi-district events (2,378 rows) are preserved in the review queue and not allocated to districts in Step 1.",
            "End dates and calculated durations are missing in records where only the onset date was documented."
        ]
    }

    report_out_path = os.path.join(args.output_dir, "flood_events_processing_report.json")
    with open(report_out_path, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print(f"Successfully generated processing report: {report_out_path}")
    print("=" * 70)


if __name__ == "__main__":
    main()
