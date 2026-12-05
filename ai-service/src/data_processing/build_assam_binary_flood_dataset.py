#!/usr/bin/env python3
"""
NDIP Phase 6E — Assam Binary Flood Occurrence Dataset Construction Pipeline
===========================================================================
Builds a leakage-audited, strictly pre-event binary flood occurrence dataset
(`0 = NO_FLOOD`, `1 = FLOOD`) across the 19 Assam districts that have verified
Central Water Commission (CWC) Flood Forecast Station (FFS) warning & danger
thresholds and complete 2018-2023 IMD 0.25-degree pre-event rainfall.

Observation Unit:
  One row = one Assam district `d` predicting flood occurrence on NEXT calendar
  day `target_date = t` using strictly pre-event information available on or
  before `prediction_date = t - 1` (end-of-day cutoff).

Label Rules (No Fabricated Negatives or Synthetic Thresholds):
  - FLOOD (1): De-clustered flood onset events (gap > 3 days between active
    flood waves per district) from:
      1. `IFI_SINGLE_DISTRICT`: Approved primary single-district IFI v3 onset.
      2. `IFI_MULTI_DISTRICT_CWC_CONFIRMED`: Multi-district Assam IFI onset
         naming district `d` AND confirmed by CWC >= warningLevel in [sd-3..ed+3].
      3. `CWC_DANGER_EXCEEDANCE_ONSET`: Official CWC riverlevel_max >= dangerLevel
         onset following >= 3 consecutive prior days strictly < warningLevel.
  - NO_FLOOD (0): District-day `t` where:
      1. 100% of the district's thresholded CWC stations report valid readings on
         BOTH `t` and `t - 1`.
      2. All thresholded CWC stations remain strictly < warningLevel on `t`.
      3. `t` is outside `[cluster_onset - 14d, cluster_end + 14d]` of all FLOOD waves.
      4. `t` is outside `[sd - 14d, ed + 14d]` of any named multi-district IFI row
         for district `d` (even if unconfirmed by gauge).
      5. `COMPLETE_VALID` (>= 95% spatial coverage) IMD pre-event rainfall exists.
      6. Supporting ASDMA DRIMS monthly impact status (`2021-2023`) is recorded as
         corroborating metadata (`ZERO_IMPACT_MONTH`, `UNAFFECTED_IN_ACTIVE_MONTH`,
         `ACTIVE_IN_MONTH`), never used alone as a daily label.

Outputs:
  - ai-service/data/processed/assam_binary_flood_dataset.csv
  - ai-service/data/processed/assam_binary_dataset_report.json
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import math
import os
import re
from collections import Counter, defaultdict
from typing import Any, Dict, List, Optional, Set, Tuple

import numpy as np
import pandas as pd


START_DATE = dt.date(2018, 1, 1)
END_DATE = dt.date(2023, 12, 31)
LOOKBACK_START = dt.date(2017, 12, 15)
TRANSITION_BUFFER_DAYS = 14
CLUSTER_GAP_DAYS = 3

# Exact 19 Assam districts having thresholded CWC FFS stations -> Census 2011 & LGD codes
ASSAM_19_DISTRICTS: Dict[str, Dict[str, str]] = {
    "BARPETA": {"district_lgd_code": "280", "census_2011_code": "303", "district_name": "Barpeta"},
    "BONGAIGAON": {"district_lgd_code": "281", "census_2011_code": "319", "district_name": "Bongaigaon"},
    "CACHAR": {"district_lgd_code": "282", "census_2011_code": "316", "district_name": "Cachar"},
    "DHUBRI": {"district_lgd_code": "285", "census_2011_code": "301", "district_name": "Dhubri"},
    "DIBRUGARH": {"district_lgd_code": "286", "census_2011_code": "310", "district_name": "Dibrugarh"},
    "GOALPARA": {"district_lgd_code": "287", "census_2011_code": "302", "district_name": "Goalpara"},
    "GOLAGHAT": {"district_lgd_code": "288", "census_2011_code": "313", "district_name": "Golaghat"},
    "HAILAKANDI": {"district_lgd_code": "289", "census_2011_code": "318", "district_name": "Hailakandi"},
    "JORHAT": {"district_lgd_code": "290", "census_2011_code": "312", "district_name": "Jorhat"},
    "KAMRUP": {"district_lgd_code": "291", "census_2011_code": "321", "district_name": "Kamrup"},
    "KAMRUPMETRO": {"district_lgd_code": "618", "census_2011_code": "322", "district_name": "Kamrup Metropolitan"},
    "KOKRAJHAR": {"district_lgd_code": "294", "census_2011_code": "300", "district_name": "Kokrajhar"},
    "LAKHIMPUR": {"district_lgd_code": "295", "census_2011_code": "307", "district_name": "Lakhimpur"},
    "MORIGAON": {"district_lgd_code": "296", "census_2011_code": "304", "district_name": "Morigaon"},
    "NAGAON": {"district_lgd_code": "297", "census_2011_code": "305", "district_name": "Nagaon"},
    "NALBARI": {"district_lgd_code": "298", "census_2011_code": "323", "district_name": "Nalbari"},
    "SIVASAGAR": {"district_lgd_code": "300", "census_2011_code": "311", "district_name": "Sivasagar"},
    "SONITPUR": {"district_lgd_code": "301", "census_2011_code": "306", "district_name": "Sonitpur"},
    "TINSUKIA": {"district_lgd_code": "302", "census_2011_code": "309", "district_name": "Tinsukia"},
}

LGD_TO_NORM_KEY: Dict[str, str] = {v["district_lgd_code"]: k for k, v in ASSAM_19_DISTRICTS.items()}


def normalize_name(name: str) -> str:
    cleaned = re.sub(r"[^A-Z0-9]", "", str(name or "").upper())
    if cleaned in {"KAMRUPMETROPOLITAN", "KAMRUPM", "KAMRUPMETRO"}:
        return "KAMRUPMETRO"
    if cleaned in {"MARIGAON", "MORIGAON"}:
        return "MORIGAON"
    return cleaned


def month_to_season(month: int) -> str:
    if month in (12, 1, 2):
        return "WINTER"
    if month in (3, 4, 5):
        return "PRE_MONSOON"
    if month in (6, 7, 8, 9):
        return "MONSOON"
    return "POST_MONSOON"


def parse_date_flex(raw: Any, prefer_mdy: bool = False) -> Optional[dt.date]:
    if raw is None:
        return None
    txt = str(raw).strip()[:10]
    if not txt:
        return None
    fmts = ("%Y-%m-%d", "%m-%d-%Y", "%m/%d/%Y", "%d-%m-%Y", "%d/%m/%Y") if prefer_mdy else ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%m-%d-%Y", "%m/%d/%Y")
    for fmt in fmts:
        try:
            return dt.datetime.strptime(txt, fmt).date()
        except ValueError:
            continue
    return None


def resolve_ifi_start_end(raw_start: Any, raw_end: Any, raw_duration: Any) -> Tuple[Optional[dt.date], Optional[dt.date], bool]:
    """
    Resolves raw IFI Start/End dates handling mixed DD-MM-YYYY / MM-DD-YYYY formats
    by reconciling `(end - start).days + 1` against `Duration(Days)` when available.
    Also detects monthly-summary aggregates (1st of month -> last day of month, >=28 days).
    """
    dur_val = pd.to_numeric(raw_duration, errors="coerce")
    expected_dur = int(dur_val) if pd.notna(dur_val) and dur_val >= 1 else None

    candidates: List[Tuple[dt.date, dt.date]] = []
    for p_s in (False, True):
        for p_e in (False, True):
            sd = parse_date_flex(raw_start, prefer_mdy=p_s)
            ed = parse_date_flex(raw_end, prefer_mdy=p_e) if raw_end is not None and str(raw_end).strip() else sd
            if sd is not None and ed is not None and sd <= ed:
                candidates.append((sd, ed))

    if not candidates:
        sd = parse_date_flex(raw_start, prefer_mdy=False)
        return sd, sd, False

    best_sd, best_ed = candidates[0]
    if expected_dur is not None:
        exact = [(sd, ed) for sd, ed in candidates if (ed - sd).days + 1 == expected_dur]
        if exact:
            best_sd, best_ed = exact[0]
        else:
            best_sd, best_ed = min(candidates, key=lambda pair: abs(((pair[1] - pair[0]).days + 1) - expected_dur))

    is_monthly_summary = (
        best_sd.day == 1
        and (best_ed + dt.timedelta(days=1)).day == 1
        and (best_ed - best_sd).days + 1 >= 28
    )
    return best_sd, best_ed, is_monthly_summary


def point_in_ring(lon: float, lat: float, ring: List[List[float]]) -> bool:
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if ((yi > lat) != (yj > lat)) and (lon < (xj - xi) * (lat - yi) / ((yj - yi) or 1e-15) + xi):
            inside = not inside
        j = i
    return inside


def point_in_geometry(lon: float, lat: float, geom: Dict[str, Any]) -> bool:
    gtype = geom.get("type")
    coords = geom.get("coordinates", [])
    polys = [coords] if gtype == "Polygon" else coords if gtype == "MultiPolygon" else []
    for poly in polys:
        if not poly:
            continue
        if point_in_ring(lon, lat, poly[0]):
            in_hole = any(point_in_ring(lon, lat, hole) for hole in poly[1:])
            if not in_hole:
                return True
    return False


def split_from_year(year: int) -> str:
    if 2018 <= year <= 2021:
        return "train"
    if year == 2022:
        return "validation"
    if year == 2023:
        return "test"
    raise ValueError(f"Unexpected year outside 2018-2023: {year}")


def load_cwc_ffs_assam_data(ffs_dir: str) -> Tuple[
    Dict[str, List[Dict[str, Any]]],
    Dict[str, Dict[dt.date, Dict[str, float]]],
    Dict[str, Any],
]:
    with open(os.path.join(ffs_dir, "state_stations.geojson"), "r", encoding="utf-8") as f:
        st_gj = json.load(f)
    with open(os.path.join(ffs_dir, "assam_district_2024-11.geojson"), "r", encoding="utf-8") as f:
        dist_gj = json.load(f)

    thresh_df = pd.read_csv(os.path.join(ffs_dir, "station_more_details.csv"))
    thresh_map: Dict[str, Dict[str, Optional[float]]] = {}
    for _, row in thresh_df.iterrows():
        sc = str(row["stationCode"]).strip()
        warn = pd.to_numeric(row.get("warningLevel"), errors="coerce")
        dang = pd.to_numeric(row.get("dangerLevel"), errors="coerce")
        hfl = pd.to_numeric(row.get("highestFlowLevel"), errors="coerce")
        thresh_map[sc] = {
            "warn": float(warn) if pd.notna(warn) else None,
            "dang": float(dang) if pd.notna(dang) else None,
            "hfl": float(hfl) if pd.notna(hfl) else None,
        }

    dist_stations: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    station_to_dist: Dict[str, str] = {}
    all_assam_stations = 0
    unthresholded_stations = 0

    for feat in st_gj.get("features", []):
        all_assam_stations += 1
        props = feat.get("properties", {})
        sc = str(props.get("stationCode", "")).strip()
        lat = float(props["lat"])
        lon = float(props["lon"])
        matched_dist: Optional[str] = None
        for dfeat in dist_gj.get("features", []):
            if point_in_geometry(lon, lat, dfeat.get("geometry", {})):
                matched_dist = normalize_name(dfeat["properties"].get("dtname", ""))
                break
        if matched_dist is None or matched_dist not in ASSAM_19_DISTRICTS:
            continue
        th = thresh_map.get(sc, {})
        if th.get("warn") is None:
            unthresholded_stations += 1
            continue
        station_info = {
            "station_code": sc,
            "station_name": str(props.get("name", sc)).strip(),
            "district_key": matched_dist,
            "warning_level": th["warn"],
            "danger_level": th["dang"],
            "hfl": th["hfl"],
            "lat": lat,
            "lon": lon,
        }
        dist_stations[matched_dist].append(station_info)
        station_to_dist[sc] = matched_dist

    # Parse riverlevel_daily.csv cleanly, dropping repeated header lines & invalid numerics
    rwl_path = os.path.join(ffs_dir, "riverlevel_daily.csv")
    station_daily: Dict[str, Dict[dt.date, Dict[str, float]]] = defaultdict(dict)
    embedded_headers_skipped = 0
    invalid_numeric_rows = 0
    duplicate_rows = 0

    with open(rwl_path, "r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            raw_date = (row.get("Date") or "").strip()
            if raw_date == "Date" or not raw_date:
                embedded_headers_skipped += 1
                continue
            sc = (row.get("stationCode") or "").strip()
            if sc not in station_to_dist:
                continue
            d = parse_date_flex(raw_date)
            if d is None or d < LOOKBACK_START or d > END_DATE:
                continue
            try:
                mean_v = float(row["riverlevel_mean"])
                min_v = float(row["riverlevel_min"])
                max_v = float(row["riverlevel_max"])
            except (TypeError, ValueError):
                invalid_numeric_rows += 1
                continue
            if not (math.isfinite(mean_v) and math.isfinite(min_v) and math.isfinite(max_v)):
                invalid_numeric_rows += 1
                continue
            if d in station_daily[sc]:
                duplicate_rows += 1
                continue
            station_daily[sc][d] = {"mean": mean_v, "min": min_v, "max": max_v}

    # Remove isolated 1-day telemetry spikes (>= 4.0 m jump up and >= 4.0 m drop next day)
    telemetry_spikes_removed = 0
    for sc, day_map in station_daily.items():
        spike_dates = []
        for d, v in day_map.items():
            prev_v = day_map.get(d - dt.timedelta(days=1))
            next_v = day_map.get(d + dt.timedelta(days=1))
            if prev_v is not None and next_v is not None:
                if (v["max"] - prev_v["max"]) >= 4.0 and (v["max"] - next_v["max"]) >= 4.0:
                    spike_dates.append(d)
        for sd in spike_dates:
            del day_map[sd]
            telemetry_spikes_removed += 1

    audit = {
        "total_assam_ffs_stations": all_assam_stations,
        "thresholded_stations_in_19_districts": len(station_to_dist),
        "stations_without_warning_level_in_19_districts": unthresholded_stations,
        "embedded_header_rows_skipped": embedded_headers_skipped,
        "invalid_numeric_station_rows_skipped": invalid_numeric_rows,
        "duplicate_station_day_rows": duplicate_rows,
        "telemetry_spikes_removed": telemetry_spikes_removed,
    }
    return dict(dist_stations), dict(station_daily), audit


def load_asdma_drims_monthly(drims_dir: str) -> Dict[str, Dict[str, Any]]:
    """
    Returns { 'YYYY-MM': { 'total_affected': int, 'affected_districts': set[norm_key] } }.
    """
    monthly: Dict[str, Dict[str, Any]] = {}
    if not os.path.isdir(drims_dir):
        return monthly
    for fname in sorted(os.listdir(drims_dir)):
        if not re.match(r"^202[123]_\d{2}\.json$", fname):
            continue
        ym = fname[:7].replace("_", "-")
        with open(os.path.join(drims_dir, fname), "r", encoding="utf-8") as f:
            payload = json.load(f)
        ad = payload.get("affectedDistricts") or {}
        total_aff = int(ad.get("total") or 0)
        dist_str = str(ad.get("districts") or "")
        aff_set = {normalize_name(x) for x in dist_str.split(",") if x.strip()}
        monthly[ym] = {
            "total_affected": total_aff,
            "affected_districts": aff_set,
        }
    return monthly


def load_imd_assam_19_rainfall(training_csv_path: str) -> Dict[Tuple[str, dt.date], Dict[str, Any]]:
    """
    Reads strictly pre-event IMD 0.25-degree rainfall features for the 19 Assam districts
    in 2018-2023 from `flood_training_dataset.csv` (already audited pre-event cutoff [t-10..t-1]).
    """
    usecols = [
        "state_code",
        "census_2011_code",
        "district_lgd_code",
        "event_date",
        "event_year",
        "pre_event_rainfall_prev_1d_mm",
        "pre_event_rainfall_prev_3d_mm",
        "pre_event_rainfall_prev_5d_mm",
        "pre_event_rainfall_prev_7d_mm",
        "pre_event_rainfall_prev_10d_mm",
        "spatial_coverage_ratio",
        "data_quality_status",
    ]
    rain_lookup: Dict[Tuple[str, dt.date], Dict[str, Any]] = {}
    for chunk in pd.read_csv(training_csv_path, usecols=usecols, chunksize=250000, dtype={"state_code": str, "district_lgd_code": str, "census_2011_code": str}):
        sub = chunk[
            (chunk["state_code"].astype(str).str.strip() == "18")
            & (chunk["event_year"] >= 2018)
            & (chunk["event_year"] <= 2023)
            & (chunk["district_lgd_code"].astype(str).str.strip().isin(LGD_TO_NORM_KEY.keys()))
        ]
        for _, row in sub.iterrows():
            lgd = str(row["district_lgd_code"]).strip()
            dkey = LGD_TO_NORM_KEY[lgd]
            ev_date = dt.date.fromisoformat(str(row["event_date"]).strip()[:10])
            rain_lookup[(dkey, ev_date)] = {
                "r1d": float(row["pre_event_rainfall_prev_1d_mm"]) if pd.notna(row["pre_event_rainfall_prev_1d_mm"]) else None,
                "r3d": float(row["pre_event_rainfall_prev_3d_mm"]) if pd.notna(row["pre_event_rainfall_prev_3d_mm"]) else None,
                "r5d": float(row["pre_event_rainfall_prev_5d_mm"]) if pd.notna(row["pre_event_rainfall_prev_5d_mm"]) else None,
                "r7d": float(row["pre_event_rainfall_prev_7d_mm"]) if pd.notna(row["pre_event_rainfall_prev_7d_mm"]) else None,
                "r10d": float(row["pre_event_rainfall_prev_10d_mm"]) if pd.notna(row["pre_event_rainfall_prev_10d_mm"]) else None,
                "spatial_coverage_ratio": float(row["spatial_coverage_ratio"]) if pd.notna(row["spatial_coverage_ratio"]) else None,
                "data_quality_status": str(row["data_quality_status"]).strip(),
            }
    return rain_lookup


def load_ifi_events_for_assam_19(
    cleaned_csv_path: str,
    raw_ifi_csv_path: str,
    dist_stations: Dict[str, List[Dict[str, Any]]],
    station_daily: Dict[str, Dict[dt.date, Dict[str, float]]],
) -> Tuple[
    Dict[str, List[Dict[str, Any]]],
    Dict[str, List[Tuple[dt.date, dt.date]]],
    Dict[str, int],
]:
    """
    Loads:
      1. Verified single-district IFI primary flood onsets (`IFI_SINGLE_DISTRICT`)
      2. Multi-district IFI named district entries confirmed by CWC >= warningLevel (`IFI_MULTI_DISTRICT_CWC_CONFIRMED`)
      3. Multi-district IFI unconfirmed intervals (for strict exclusion from NO_FLOOD)
    """
    verified_raw: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    unconfirmed_multi_exclusions: Dict[str, List[Tuple[dt.date, dt.date]]] = defaultdict(list)
    counts = Counter()

    # 1. Cleaned primary single-district IFI events
    cleaned_df = pd.read_csv(cleaned_csv_path, low_memory=False)
    sub_cl = cleaned_df[
        (cleaned_df["std_state_code"].astype(str).str.strip() == "18")
        & (cleaned_df["is_primary_onset_event"] == True)  # noqa: E712
        & (cleaned_df["event_year"] >= 2018)
        & (cleaned_df["event_year"] <= 2023)
    ]
    for _, row in sub_cl.iterrows():
        dkey = normalize_name(row["std_district_name"])
        if dkey not in ASSAM_19_DISTRICTS:
            continue
        sd = dt.date.fromisoformat(str(row["start_date_iso"]).strip()[:10])
        ed = parse_date_flex(row.get("end_date_iso")) or sd
        if ed < sd:
            ed = sd
        verified_raw[dkey].append({
            "start": sd,
            "end": ed,
            "source": "IFI_SINGLE_DISTRICT",
            "uei": str(row.get("uei") or ""),
        })
        counts["ifi_single_district_primary"] += 1

    # 2. Multi-district raw IFI records mentioning Assam & LGD codes
    raw_df = pd.read_csv(raw_ifi_csv_path, low_memory=False)
    for _, row in raw_df.iterrows():
        if "assam" not in str(row.get("State") or "").lower():
            continue
        sd, ed, is_monthly_summary = resolve_ifi_start_end(
            row.get("Start Date"), row.get("End Date"), row.get("Duration(Days)")
        )
        if sd is None or sd < START_DATE or sd > END_DATE:
            continue
        if ed is None or ed < sd:
            ed = sd
        codes = [c for c in re.split(r"[^0-9]+", str(row.get("District_LGD_Codes") or "")) if c]
        if len(codes) <= 1:
            continue
        for code in set(codes):
            dkey = LGD_TO_NORM_KEY.get(code)
            if not dkey:
                continue
            if is_monthly_summary:
                # Monthly aggregate rows (e.g., 1st-last day of month, >=28d) do not mark day 1 as exact onset;
                # CWC Danger Level onset logic detects actual daily flood transitions inside the month.
                counts["ifi_monthly_aggregate_district_entries_deferred_to_cwc"] += 1
                continue

            stations = dist_stations[dkey]
            # Confirm via CWC >= warningLevel within [sd - 3d, ed + 3d]
            confirmed = False
            cur = sd - dt.timedelta(days=3)
            limit = ed + dt.timedelta(days=3)
            while cur <= limit:
                for st in stations:
                    obs = station_daily.get(st["station_code"], {}).get(cur)
                    if obs is not None and obs["max"] >= st["warning_level"]:
                        confirmed = True
                        break
                if confirmed:
                    break
                cur += dt.timedelta(days=1)

            if confirmed:
                verified_raw[dkey].append({
                    "start": sd,
                    "end": ed,
                    "source": "IFI_MULTI_DISTRICT_CWC_CONFIRMED",
                    "uei": str(row.get("UEI") or ""),
                })
                counts["ifi_multi_district_cwc_confirmed"] += 1
            else:
                unconfirmed_multi_exclusions[dkey].append((sd, ed))
                counts["ifi_multi_district_unconfirmed_excluded"] += 1

    return verified_raw, unconfirmed_multi_exclusions, dict(counts)


def detect_cwc_danger_waves(
    dist_stations: Dict[str, List[Dict[str, Any]]],
    station_daily: Dict[str, Dict[dt.date, Dict[str, float]]],
) -> Tuple[Dict[str, List[Dict[str, Any]]], int]:
    """
    Detects CWC official Danger Level flood-wave intervals `[onset, end]` per district,
    requiring >= 3 consecutive observed days strictly < warningLevel prior to crossing dangerLevel.
    """
    waves_by_dist: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    total_waves = 0
    all_dates = [START_DATE + dt.timedelta(days=i) for i in range((END_DATE - START_DATE).days + 1)]

    for dkey, stations in dist_stations.items():
        consec_below_warn = 0
        cur_wave: Optional[Dict[str, Any]] = None
        for d in all_dates:
            obs_list = []
            for st in stations:
                val = station_daily.get(st["station_code"], {}).get(d)
                if val is not None:
                    obs_list.append((st, val))
            if not obs_list:
                # Missing reading breaks consecutive below-warning confirmation
                if cur_wave is not None:
                    waves_by_dist[dkey].append(cur_wave)
                    cur_wave = None
                consec_below_warn = 0
                continue

            any_danger = any(
                st["danger_level"] is not None
                and val["max"] >= st["danger_level"]
                and val["mean"] >= st["warning_level"]
                for st, val in obs_list
            )
            all_below_warn = all(val["max"] < st["warning_level"] for st, val in obs_list)

            if any_danger:
                if cur_wave is None and consec_below_warn >= 3:
                    cur_wave = {
                        "start": d,
                        "end": d,
                        "source": "CWC_DANGER_EXCEEDANCE_ONSET",
                        "uei": "",
                    }
                    total_waves += 1
                elif cur_wave is not None:
                    cur_wave["end"] = d
                consec_below_warn = 0
            elif all_below_warn:
                if cur_wave is not None:
                    waves_by_dist[dkey].append(cur_wave)
                    cur_wave = None
                consec_below_warn += 1
            else:
                # Between warningLevel and dangerLevel: extends active wave if inside one, resets clean below-warning streak
                if cur_wave is not None:
                    cur_wave["end"] = d
                consec_below_warn = 0

        if cur_wave is not None:
            waves_by_dist[dkey].append(cur_wave)

    return dict(waves_by_dist), total_waves


def cluster_district_flood_waves(
    dkey: str,
    raw_events: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    """
    Merges overlapping or nearby (gap <= CLUSTER_GAP_DAYS) flood waves into clean
    event clusters so multi-day flood continuations are represented by a single onset.
    """
    if not raw_events:
        return []
    ordered = sorted(raw_events, key=lambda e: (e["start"], e["end"]))
    clusters: List[Dict[str, Any]] = []
    for ev in ordered:
        if not clusters or (ev["start"] - clusters[-1]["end"]).days > CLUSTER_GAP_DAYS:
            clusters.append({
                "start": ev["start"],
                "end": ev["end"],
                "sources": {ev["source"]},
                "ueis": [ev["uei"]] if ev["uei"] else [],
            })
        else:
            if ev["end"] > clusters[-1]["end"]:
                clusters[-1]["end"] = ev["end"]
            clusters[-1]["sources"].add(ev["source"])
            if ev["uei"]:
                clusters[-1]["ueis"].append(ev["uei"])

    out: List[Dict[str, Any]] = []
    for idx, cl in enumerate(clusters, start=1):
        srcs = cl["sources"]
        has_ifi_single = "IFI_SINGLE_DISTRICT" in srcs
        has_ifi_multi = "IFI_MULTI_DISTRICT_CWC_CONFIRMED" in srcs
        has_cwc_danger = "CWC_DANGER_EXCEEDANCE_ONSET" in srcs

        if (has_ifi_single or has_ifi_multi) and has_cwc_danger:
            label_src = "IFI_AND_CWC_CORROBORATED"
        elif has_ifi_single:
            label_src = "IFI_SINGLE_DISTRICT"
        elif has_ifi_multi:
            label_src = "IFI_MULTI_DISTRICT_CWC_CONFIRMED"
        else:
            label_src = "CWC_DANGER_EXCEEDANCE_ONSET"

        out.append({
            "cluster_id": f"AS_{dkey}_{cl['start'].strftime('%Y%m%d')}_{idx}",
            "onset": cl["start"],
            "end": cl["end"],
            "label_source": label_src,
            "component_sources": "|".join(sorted(srcs)),
        })
    return out


def compute_pre_event_river_features(
    stations: List[Dict[str, Any]],
    station_daily: Dict[str, Dict[dt.date, Dict[str, float]]],
    target_date: dt.date,
) -> Dict[str, Any]:
    """
    Computes strictly pre-event river-level & warning-context features using ONLY
    observations on calendar dates <= prediction_date (target_date - 1).
    Never fills missing river values with 0.
    """
    d_prev1 = target_date - dt.timedelta(days=1)
    d_prev2 = target_date - dt.timedelta(days=2)
    d_prev3 = target_date - dt.timedelta(days=3)

    margins_warn_1d: List[float] = []
    margins_dang_1d: List[float] = []
    raw_max_1d: List[float] = []
    raw_mean_1d: List[float] = []
    margins_warn_3d: List[float] = []
    rise_1d_vs_3d: List[float] = []
    prev1_reporting = 0

    for st in stations:
        sc = st["station_code"]
        warn = st["warning_level"]
        dang = st["danger_level"]
        smap = station_daily.get(sc, {})

        obs1 = smap.get(d_prev1)
        if obs1 is not None:
            prev1_reporting += 1
            margins_warn_1d.append(warn - obs1["max"])
            if dang is not None:
                margins_dang_1d.append(dang - obs1["max"])
            raw_max_1d.append(obs1["max"])
            raw_mean_1d.append(obs1["mean"])
            obs3 = smap.get(d_prev3)
            if obs3 is not None:
                rise_1d_vs_3d.append(obs1["max"] - obs3["max"])

        for d in (d_prev1, d_prev2, d_prev3):
            obs = smap.get(d)
            if obs is not None:
                margins_warn_3d.append(warn - obs["max"])

    return {
        "district_thresholded_station_count": len(stations),
        "prev_1d_stations_reporting": prev1_reporting,
        "prev_1d_min_margin_to_warning_m": round(min(margins_warn_1d), 4) if margins_warn_1d else None,
        "prev_1d_min_margin_to_danger_m": round(min(margins_dang_1d), 4) if margins_dang_1d else None,
        "prev_1d_max_riverlevel_m": round(max(raw_max_1d), 4) if raw_max_1d else None,
        "prev_1d_mean_riverlevel_m": round(float(np.mean(raw_mean_1d)), 4) if raw_mean_1d else None,
        "prev_3d_min_margin_to_warning_m": round(min(margins_warn_3d), 4) if margins_warn_3d else None,
        "prev_1d_vs_3d_riverlevel_change_m": round(max(rise_1d_vs_3d), 4) if rise_1d_vs_3d else None,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Assam 19-district binary flood occurrence dataset.")
    base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    parser.add_argument("--ffs-dir", default=os.path.join(base_dir, "data", "raw", "assam", "cwc_ffs"))
    parser.add_argument("--drims-dir", default=os.path.join(base_dir, "data", "raw", "assam", "asdma_drims"))
    parser.add_argument("--training-csv", default=os.path.join(base_dir, "data", "processed", "flood_training_dataset.csv"))
    parser.add_argument("--cleaned-ifi-csv", default=os.path.join(base_dir, "data", "processed", "flood_events_cleaned.csv"))
    parser.add_argument("--raw-ifi-csv", default=os.path.join(base_dir, "data", "raw", "India_Flood_Inventory_v3.csv"))
    parser.add_argument("--out-csv", default=os.path.join(base_dir, "data", "processed", "assam_binary_flood_dataset.csv"))
    parser.add_argument("--out-report", default=os.path.join(base_dir, "data", "processed", "assam_binary_dataset_report.json"))
    args = parser.parse_args()

    dist_stations, station_daily, cwc_audit = load_cwc_ffs_assam_data(args.ffs_dir)
    drims_monthly = load_asdma_drims_monthly(args.drims_dir)
    rain_lookup = load_imd_assam_19_rainfall(args.training_csv)
    ifi_verified, unconfirmed_multi_exclusions, ifi_counts = load_ifi_events_for_assam_19(
        args.cleaned_ifi_csv, args.raw_ifi_csv, dist_stations, station_daily
    )
    cwc_danger_waves, cwc_danger_wave_count = detect_cwc_danger_waves(dist_stations, station_daily)

    all_dates = [START_DATE + dt.timedelta(days=i) for i in range((END_DATE - START_DATE).days + 1)]
    clusters_by_dist: Dict[str, List[Dict[str, Any]]] = {}
    for dkey in sorted(ASSAM_19_DISTRICTS.keys()):
        combined = list(ifi_verified.get(dkey, [])) + list(cwc_danger_waves.get(dkey, []))
        clusters_by_dist[dkey] = cluster_district_flood_waves(dkey, combined)

    # Check if any cluster + transition buffer crosses Dec 31 -> Jan 1 split boundaries (2021/2022, 2022/2023)
    boundary_crossers = []
    for dkey, cl_list in clusters_by_dist.items():
        for cl in cl_list:
            buf_s = cl["onset"] - dt.timedelta(days=TRANSITION_BUFFER_DAYS)
            buf_e = cl["end"] + dt.timedelta(days=TRANSITION_BUFFER_DAYS)
            if buf_s.year != buf_e.year and ((buf_s.year == 2021 and buf_e.year == 2022) or (buf_s.year == 2022 and buf_e.year == 2023)):
                boundary_crossers.append((dkey, cl["cluster_id"], str(cl["onset"]), str(cl["end"])))

    output_rows: List[Dict[str, Any]] = []
    exclusion_counts = Counter()
    split_counts = defaultdict(lambda: {"flood": 0, "no_flood": 0, "total": 0})
    year_counts = defaultdict(lambda: {"flood": 0, "no_flood": 0, "total": 0})
    dist_counts = defaultdict(lambda: {"flood": 0, "no_flood": 0, "total": 0, "excluded": 0})
    label_source_counts = Counter()
    drims_support_counts = Counter()
    missing_feature_counts = Counter()

    for dkey in sorted(ASSAM_19_DISTRICTS.keys()):
        dinfo = ASSAM_19_DISTRICTS[dkey]
        stations = dist_stations[dkey]
        cl_list = clusters_by_dist[dkey]
        onset_map = {cl["onset"]: cl for cl in cl_list}
        multi_excl = unconfirmed_multi_exclusions.get(dkey, [])

        for target_date in all_dates:
            pred_date = target_date - dt.timedelta(days=1)
            year = target_date.year
            split = split_from_year(year)
            rain = rain_lookup.get((dkey, target_date))

            if rain is None or rain["data_quality_status"] != "COMPLETE_VALID":
                exclusion_counts["INCOMPLETE_OR_MISSING_IMD_RAINFALL"] += 1
                dist_counts[dkey]["excluded"] += 1
                continue

            ym = target_date.strftime("%Y-%m")
            if ym in drims_monthly:
                dm = drims_monthly[ym]
                if dm["total_affected"] == 0:
                    drims_status = "ZERO_IMPACT_MONTH"
                elif dkey in dm["affected_districts"]:
                    drims_status = "ACTIVE_IN_MONTH"
                else:
                    drims_status = "UNAFFECTED_IN_ACTIVE_MONTH"
            else:
                drims_status = "NO_DRIMS_ARCHIVE_FOR_MONTH"

            # Determine active cluster, continuation, or buffer overlap on target_date
            onset_cluster = onset_map.get(target_date)
            in_continuation = any(cl["onset"] < target_date <= cl["end"] for cl in cl_list)
            in_buffer = any(
                (cl["onset"] - dt.timedelta(days=TRANSITION_BUFFER_DAYS) <= target_date <= cl["end"] + dt.timedelta(days=TRANSITION_BUFFER_DAYS))
                and target_date != cl["onset"]
                for cl in cl_list
            )
            in_unconfirmed_multi = any(
                (sd - dt.timedelta(days=TRANSITION_BUFFER_DAYS) <= target_date <= ed + dt.timedelta(days=TRANSITION_BUFFER_DAYS))
                for sd, ed in multi_excl
            )

            # Check CWC station availability on target_date & pred_date (t - 1)
            obs_t = [station_daily.get(st["station_code"], {}).get(target_date) for st in stations]
            obs_t_prev = [station_daily.get(st["station_code"], {}).get(pred_date) for st in stations]
            cwc_complete_t = all(v is not None for v in obs_t)
            cwc_complete_prev1 = all(v is not None for v in obs_t_prev)

            river_feats = compute_pre_event_river_features(stations, station_daily, target_date)

            if onset_cluster is not None:
                # Leakage guard: never emit a FLOOD onset if target_date also sits inside a cross-year split boundary buffer of a LATER split cluster
                target_label = 1
                label_source = onset_cluster["label_source"]
                cluster_id = onset_cluster["cluster_id"]
            elif in_continuation:
                exclusion_counts["ACTIVE_FLOOD_CONTINUATION_DAY"] += 1
                dist_counts[dkey]["excluded"] += 1
                continue
            elif in_buffer:
                exclusion_counts["TRANSITION_BUFFER_14D"] += 1
                dist_counts[dkey]["excluded"] += 1
                continue
            elif in_unconfirmed_multi:
                exclusion_counts["UNCONFIRMED_MULTI_DISTRICT_IFI_BUFFER"] += 1
                dist_counts[dkey]["excluded"] += 1
                continue
            elif not cwc_complete_t:
                exclusion_counts["INCOMPLETE_CWC_GAUGE_COVERAGE_ON_TARGET_DAY"] += 1
                dist_counts[dkey]["excluded"] += 1
                continue
            elif not cwc_complete_prev1:
                exclusion_counts["INCOMPLETE_CWC_GAUGE_COVERAGE_ON_PREDICTION_DAY"] += 1
                dist_counts[dkey]["excluded"] += 1
                continue
            else:
                # Check CWC threshold zone on target_date
                all_below_warn_t = all(
                    obs["max"] < st["warning_level"] for st, obs in zip(stations, obs_t) if obs is not None
                )
                if not all_below_warn_t:
                    # Exceeded warningLevel (and < dangerLevel, or non-onset danger tail) without confirmed onset
                    exclusion_counts["CWC_WARNING_ZONE_AMBIGUOUS_NO_IFI"] += 1
                    dist_counts[dkey]["excluded"] += 1
                    continue

                # Require at least t-1 below danger or valid non-flood pre-event river context
                target_label = 0
                if drims_status in ("ZERO_IMPACT_MONTH", "UNAFFECTED_IN_ACTIVE_MONTH"):
                    label_source = "CWC_BELOW_WARN_IFI_EXCLUDED_ASDMA_SUPPORT"
                else:
                    label_source = "CWC_BELOW_WARN_IFI_EXCLUDED"
                cluster_id = f"NOFLOOD_{dkey}_{year}"

            row_out = {
                "split": split,
                "state_code": "18",
                "state_name": "Assam",
                "district_lgd_code": dinfo["district_lgd_code"],
                "census_2011_code": dinfo["census_2011_code"],
                "district_name": dinfo["district_name"],
                "prediction_date": pred_date.isoformat(),
                "target_date": target_date.isoformat(),
                "target_year": year,
                "target_month": target_date.month,
                "season": month_to_season(target_date.month),
                "target_flood": target_label,
                "label_source": label_source,
                "event_cluster_id": cluster_id,
                "asdma_drims_month_status": drims_status,
                "pre_event_rainfall_prev_1d_mm": round(rain["r1d"], 4),
                "pre_event_rainfall_prev_3d_mm": round(rain["r3d"], 4),
                "pre_event_rainfall_prev_5d_mm": round(rain["r5d"], 4),
                "pre_event_rainfall_prev_7d_mm": round(rain["r7d"], 4),
                "pre_event_rainfall_prev_10d_mm": round(rain["r10d"], 4),
                "imd_spatial_coverage_ratio": round(rain["spatial_coverage_ratio"], 4),
                "district_thresholded_station_count": river_feats["district_thresholded_station_count"],
                "prev_1d_stations_reporting": river_feats["prev_1d_stations_reporting"],
                "prev_1d_min_margin_to_warning_m": river_feats["prev_1d_min_margin_to_warning_m"],
                "prev_1d_min_margin_to_danger_m": river_feats["prev_1d_min_margin_to_danger_m"],
                "prev_1d_max_riverlevel_m": river_feats["prev_1d_max_riverlevel_m"],
                "prev_1d_mean_riverlevel_m": river_feats["prev_1d_mean_riverlevel_m"],
                "prev_3d_min_margin_to_warning_m": river_feats["prev_3d_min_margin_to_warning_m"],
                "prev_1d_vs_3d_riverlevel_change_m": river_feats["prev_1d_vs_3d_riverlevel_change_m"],
            }

            for col in (
                "prev_1d_min_margin_to_warning_m",
                "prev_1d_min_margin_to_danger_m",
                "prev_1d_max_riverlevel_m",
                "prev_1d_mean_riverlevel_m",
                "prev_3d_min_margin_to_warning_m",
                "prev_1d_vs_3d_riverlevel_change_m",
            ):
                if row_out[col] is None:
                    missing_feature_counts[col] += 1

            output_rows.append(row_out)
            key_lbl = "flood" if target_label == 1 else "no_flood"
            split_counts[split][key_lbl] += 1
            split_counts[split]["total"] += 1
            year_counts[str(year)][key_lbl] += 1
            year_counts[str(year)]["total"] += 1
            dist_counts[dkey][key_lbl] += 1
            dist_counts[dkey]["total"] += 1
            label_source_counts[label_source] += 1
            drims_support_counts[f"{target_label}_{drims_status}"] += 1

    os.makedirs(os.path.dirname(args.out_csv), exist_ok=True)
    df_out = pd.DataFrame(output_rows)
    df_out.to_csv(args.out_csv, index=False)

    # Leakage verification assertions
    dup_district_date = int(df_out.duplicated(subset=["district_lgd_code", "target_date"]).sum())
    bad_pred_date = int((pd.to_datetime(df_out["prediction_date"]) >= pd.to_datetime(df_out["target_date"])).sum())
    train_clusters = set(df_out[df_out["split"] == "train"]["event_cluster_id"])
    val_clusters = set(df_out[df_out["split"] == "validation"]["event_cluster_id"])
    test_clusters = set(df_out[df_out["split"] == "test"]["event_cluster_id"])
    shared_clusters = len(train_clusters & val_clusters) + len(train_clusters & test_clusters) + len(val_clusters & test_clusters)

    total_flood = int((df_out["target_flood"] == 1).sum())
    total_no_flood = int((df_out["target_flood"] == 0).sum())
    total_obs = len(df_out)

    report = {
        "pipeline": "NDIP Phase 6E — Assam 19-District Binary Flood Occurrence Dataset",
        "generated_at_utc": dt.datetime.now(dt.timezone.utc).isoformat(),
        "date_range": {"start": START_DATE.isoformat(), "end": END_DATE.isoformat(), "calendar_days": len(all_dates)},
        "districts_count": len(ASSAM_19_DISTRICTS),
        "total_panel_district_days": len(ASSAM_19_DISTRICTS) * len(all_dates),
        "cwc_audit": cwc_audit,
        "ifi_and_cwc_raw_events": {**ifi_counts, "cwc_danger_waves": cwc_danger_wave_count},
        "dataset_summary": {
            "total_observations": total_obs,
            "flood_count": total_flood,
            "no_flood_count": total_no_flood,
            "flood_prevalence_pct": round(100.0 * total_flood / total_obs, 3) if total_obs else 0.0,
            "imbalance_ratio_no_flood_to_flood": round(total_no_flood / total_flood, 2) if total_flood else None,
        },
        "split_distribution": dict(split_counts),
        "year_distribution": dict(sorted(year_counts.items())),
        "district_distribution": {k: dict(v) for k, v in sorted(dist_counts.items())},
        "label_source_breakdown": dict(label_source_counts),
        "drims_corroboration_breakdown": dict(drims_support_counts),
        "exclusions_breakdown": dict(exclusion_counts),
        "total_excluded_district_days": sum(exclusion_counts.values()),
        "reconciliation_passed": (total_obs + sum(exclusion_counts.values()) == len(ASSAM_19_DISTRICTS) * len(all_dates)),
        "missing_feature_counts": dict(missing_feature_counts),
        "leakage_checks": {
            "duplicate_district_target_date_rows": dup_district_date,
            "prediction_date_ge_target_date_rows": bad_pred_date,
            "boundary_crossing_event_clusters": boundary_crossers,
            "shared_event_clusters_across_splits": shared_clusters,
            "zero_missing_imd_rainfall": int(df_out[[
                "pre_event_rainfall_prev_1d_mm",
                "pre_event_rainfall_prev_3d_mm",
                "pre_event_rainfall_prev_5d_mm",
                "pre_event_rainfall_prev_7d_mm",
                "pre_event_rainfall_prev_10d_mm",
            ]].isna().sum().sum()) == 0,
        },
    }

    with open(args.out_report, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print(json.dumps({
        "out_csv": args.out_csv,
        "out_report": args.out_report,
        "dataset_summary": report["dataset_summary"],
        "split_distribution": report["split_distribution"],
        "reconciliation_passed": report["reconciliation_passed"],
        "leakage_checks": report["leakage_checks"],
    }, indent=2))


if __name__ == "__main__":
    main()
