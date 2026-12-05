# Assam 48-Hour Early-Warning Binary Flood Dataset — Feasibility & Verification Report

**Date:** December 2, 2026  
**Study Region:** 19 Assam districts with official CWC thresholded gauges (`2018-01-01` to `2023-12-31`)  
**Objective:** Strictly binary flood-onset prediction (`1 = FLOOD`, `0 = NO_FLOOD`) within the next 48 hours using only pre-cutoff observations (`<= prediction_timestamp`)  
**Status:** Dataset built and verified (`reconciliation_passed = true`); **stopped prior to model training pending review**

---

## 1. Preservation of Existing Assets

All existing raw datasets, 24-hour (`t - 1`) pipelines, trained legacy models, APIs, backend gateway, frontend UI, and prior reports remain **untouched and unmodified**:

- Preserved raw archives: `ai-service/data/raw/assam/`
- Preserved 24-hour script: [build_assam_binary_flood_dataset.py](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/src/data_processing/build_assam_binary_flood_dataset.py)
- Preserved 24-hour dataset & JSON report: [assam_binary_flood_dataset.csv](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/data/processed/assam_binary_flood_dataset.csv), [assam_binary_dataset_report.json](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/data/processed/assam_binary_dataset_report.json)
- Preserved prior documentation: [ASSAM_DATA_ACQUISITION_REPORT.md](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/docs/ASSAM_DATA_ACQUISITION_REPORT.md), [ASSAM_BINARY_DATASET_REPORT.md](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/docs/ASSAM_BINARY_DATASET_REPORT.md)

### New 48-Hour Deliverables Created

- Builder script: [build_assam_binary_48h_flood_dataset.py](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/src/data_processing/build_assam_binary_48h_flood_dataset.py)
- Dataset CSV (`29,857` rows): [assam_binary_flood_dataset_48h.csv](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/data/processed/assam_binary_flood_dataset_48h.csv)
- Verification JSON report: [assam_binary_48h_dataset_report.json](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/data/processed/assam_binary_48h_dataset_report.json)

---

## 2. Prediction Timestamp & 48-Hour Horizon Definition

For each district and candidate prediction date $t_0$:

- **`prediction_timestamp`:** `{prediction_date}T23:59:59+05:30` (end-of-day IST warning issue cutoff on calendar day $t_0$).
- **`forecast_window`:** `(prediction_timestamp, prediction_timestamp + 48h]`, i.e., `[{t0 + 1d}T00:00:00+05:30, {t0 + 2d}T23:59:59+05:30]` (complete calendar days $t_0 + 1$ and $t_0 + 2$).
- **Why `23:59:59 IST` Cutoff Was Chosen:** CWC FFS [riverlevel_daily.csv](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/data/raw/assam/cwc_ffs/riverlevel_daily.csv) aggregates hourly readings across calendar day $t_0$ (`00:00`–`23:59`) into daily `riverlevel_mean`, `riverlevel_min`, and `riverlevel_max`. Issuing at `08:30 IST` on $t_0$ while reading day-$t_0$ daily CWC aggregates would leak afternoon/evening gauge readings (`09:00–23:59`). Setting `prediction_timestamp = {t0}T23:59:59+05:30` guarantees that both IMD rainfall ending `t0 08:30 IST` and CWC daily river summaries on day $\le t_0$ are strictly completed prior to issue time.

### Label Rules

- **`target_flood_48h = 1` (`FLOOD`):** $t_0$ is not already inside an active verified flood wave `[onset, end]`, and a verified flood cluster onset occurs strictly after `prediction_timestamp` within the next 48 hours (`onset_date in {t0 + 1d, t0 + 2d}`). Both `t0 = onset - 2` (`24_48H_CALENDAR_DAY_2`) and `t0 = onset - 1` (`0_24H_CALENDAR_DAY_1`) satisfy the 48-hour onset definition and share the exact same `event_cluster_id`.
- **`target_flood_48h = 0` (`NO_FLOOD`):** No verified onset occurs in `{t0 + 1d, t0 + 2d}`, at least one thresholded CWC gauge reports on **all three days** (`t0`, `t0 + 1d`, and `t0 + 2d`) with every gauge strictly below `warningLevel`, and none of `{t0, t0 + 1d, t0 + 2d}` overlaps an active flood wave, a $\pm 14$-day transition buffer, or an unconfirmed multi-district IFI mention.

---

## 3. Critical Temporal-Resolution Assessment (Genuine 48-Hour Precision Check)

**Conclusion:** Existing datasets support a **leakage-free 2-calendar-day (`0–48h` daily-resolved / `~24–48h` approximate) early-warning horizon**, **NOT** sub-daily hour-exact 48-hour timing.

### Observed Granularity Limitations Across Source Datasets

| Source Dataset | Verified Native Temporal Granularity | Exact Observation & Impact on 48h Timing |
| :--- | :--- | :--- |
| **India Flood Inventory v3** ([India_Flood_Inventory_v3.csv](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/data/raw/India_Flood_Inventory_v3.csv)) | Calendar date only (`00:00` placeholder) | Across all `579` Assam `2018–2023` entries inspected, `nonZeroTime = 0` (every timestamp ends in `00:00`). An onset dated `t0 + 1d` could occur early (`~1h` after `t0 23:59:59`) or late (`~24h`); `t0 + 2d` spans `24–48h`. |
| **CWC FFS Daily River Level** ([riverlevel_daily.csv](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/data/raw/assam/cwc_ffs/riverlevel_daily.csv)) | Daily calendar aggregate (`mean`, `min`, `max`) | Aggregated by calendar day; lacks exact hour/minute timestamps when stations crossed `warningLevel` or `dangerLevel`. |
| **IMD 0.25° Gridded Daily Rainfall** | Daily 24h accumulation (`08:30 IST` to `08:30 IST`) | Rainfall for day $t_0$ closes at `t0 08:30 IST`, leaving a **15.5-hour blind window (`t0 08:30` to `t0 23:59:59 IST`)** unmeasured before `prediction_timestamp`. |
| **ASDMA DRIMS** (`ai-service/data/raw/assam/asdma_drims/`) | Monthly summaries (`2021_05`–`2023_09`) | Monthly aggregate district counts only; unsuitable for daily/sub-daily onset timestamps. |
| **NWIC Hourly Telemetry** ([rwl_tel_hr_assam_999_2021_2025.csv](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/data/raw/assam/rwl_tel_hr_assam_999_2021_2025.csv)) | Hourly (`DD-MM-YYYY HH:MM`), partial | Only `3` Assam Dept stations (`Udalguri`, `DARRANG`, `Kamrup Metropolitan` — covering 1 of 19 study districts), starting `2022-01-01`, with zero `warningLevel`/`dangerLevel` thresholds. |

### Additional Data Required for True Sub-Daily 48-Hour Timing

To upgrade from 2-calendar-day early warning to genuine sub-daily `0–48h` onset prediction:

1. **Hourly CWC FFS River Stage (`2018–2023`)** covering all `33` thresholded stations across the 19 study districts (e.g., hourly upstream source `riverlevel.csv` with explicit `HH:MM IST` timestamps and warning/danger threshold crossing timestamps).
2. **Hourly / Sub-Daily Gridded or Gauge Rainfall (`2018–2023`)** (e.g., IMD AWS/ARG hourly rain gauges, GPM IMERG 30-min/hourly precipitation, or ERA5-Land hourly precipitation) to eliminate the `08:30–23:59 IST` gap.
3. **Timestamped Flood Onset Bulletins** (`HH:MM IST` from official ASDMA daily situation reports or verified CWC threshold-crossing timestamps) replacing `00:00` calendar-date IFI stamps.

*Note on Operational Evaluation:* Because the CSV exposes both `onset_lead_days` (`1` vs `2`) and `lead_horizon_bucket` (`0_24H_CALENDAR_DAY_1` vs `24_48H_CALENDAR_DAY_2`), downstream evaluation can report both aggregate `0–48h` recall (`326` positives) and strict `24–48h` (`onset_lead_days == 2`, `163` positives) sensitivity separately.

---

## 4. Panel Reconciliation, Class Balance & Chronological Splits

### Panel Reconciliation (`reconciliation_passed = true`)

| Metric / Disposition | District-Days | Share |
| :--- | ---: | ---: |
| Total Panel (`19 districts × 2,191 days`, `2018-01-01..2023-12-31`) | **41,629** | 100.0% |
| **Included Observations (`assam_binary_flood_dataset_48h.csv`)** | **29,857** | **71.72%** |
| Excluded — Ambiguous CWC `>= warningLevel` without IFI (`t0`, `t0+1`, `t0+2`) | 3,926 | 9.43% |
| Excluded — Pre/post-flood $\pm 14$-day transition buffer (`t0`, `t0+1`, `t0+2`) | 3,925 | 9.43% |
| Excluded — Missing CWC monitoring on `t0`, `t0+1`, or `t0+2` | 1,938 | 4.66% |
| Excluded — Active flood wave already underway on `prediction_date` ($t_0$) | 1,713 | 4.11% |
| Excluded — Unconfirmed multi-district IFI exclusion window | 156 | 0.37% |
| Excluded — Split boundary or post-2023 horizon (`2021/2022/2023 Dec 30–31`) | 114 | 0.27% |

### Class Balance & Event Clusters

- **`FLOOD (1)`:** **`326`** observations across **`163`** verified flood event clusters (`1.092%` positive rate)
  - `0_24H_CALENDAR_DAY_1` (`onset_lead_days = 1`): `163`
  - `24_48H_CALENDAR_DAY_2` (`onset_lead_days = 2`): `163`
  - Label sources: `IFI_SINGLE_DISTRICT` (`178`), `IFI_MULTI_DISTRICT_CWC_CONFIRMED` (`96`), `IFI_AND_CWC_CORROBORATED` (`28`), `CWC_DANGER_EXCEEDANCE_ONSET` (`24`)
- **`NO_FLOOD (0)`:** **`29,531`** observations (`CWC_48H_BELOW_WARN_IFI_EXCLUDED`)

### Chronological Event-Grouped Splits

| Split | Years | Total Rows | `FLOOD (1)` | `NO_FLOOD (0)` | Positive Rate |
| :--- | :--- | ---: | ---: | ---: | ---: |
| `train` | `2018–2021` | 20,210 | 120 | 20,090 | 0.594% |
| `validation` | `2022` | 4,546 | 110 | 4,436 | 2.420% |
| `test` | `2023` | 5,101 | 96 | 5,005 | 1.882% |
| **Total** | **`2018–2023`** | **29,857** | **326** | **29,531** | **1.092%** |

Year breakdown (`FLOOD / NO_FLOOD`): `2018`: `20 / 5,612`; `2019`: `50 / 4,431`; `2020`: `20 / 4,285`; `2021`: `30 / 5,762`; `2022`: `110 / 4,436`; `2023`: `96 / 5,005`. All 19 districts are covered (`8`–`24` positive rows and `1,284`–`1,910` negative rows per district).

---

## 5. Strictly Pre-Cutoff Feature Schema & Leakage Verification

### Model Features (`17` columns, all observed strictly $\le$ `prediction_timestamp`)

- **Temporal / Seasonal:** `prediction_year`, `prediction_month`, `season`
- **IMD Rainfall ($\le t_0$ 08:30 IST):** `rainfall_prev_1d_mm` (`[t0]`), `rainfall_prev_3d_mm` (`[t0-2..t0]`), `rainfall_prev_5d_mm` (`[t0-4..t0]`), `rainfall_prev_7d_mm` (`[t0-6..t0]`)
- **CWC River Stage ($\le t_0$ 23:59:59 IST):** `district_thresholded_station_count`, `stations_reporting_at_cutoff`, `latest_riverlevel_lag_days`, `latest_riverlevel_max_m`, `latest_riverlevel_mean_m`, `min_margin_to_warning_m`, `min_margin_to_danger_m`, `max_stage_prev_3d_margin_to_warning_m`, `riverlevel_change_1d_m`, `riverlevel_change_3d_m`

Target/audit metadata columns (`target_flood_48h`, `onset_date`, `onset_lead_days`, `lead_horizon_bucket`, `label_source`, `event_cluster_id`, `asdma_drims_month_status`, `forecast_window_start`, `forecast_window_end`) are **strictly non-feature metadata** and must never enter model inputs.

### Feature Missingness & Pre-Cutoff Signal Sanity

- Missing counts across `29,857` rows (`0` zero-filling; preserved empty/null): `0` missing rainfall/calendar features; `2` missing CWC cutoff readings (one 2-day positive cluster window where CWC had a $>3$-day station gap); `136` missing `riverlevel_change_1d_m`; `236` missing `riverlevel_change_3d_m`.
- Class medians (`FLOOD` vs `NO_FLOOD`):
  - `rainfall_prev_1d_mm`: `16.28` mm vs `0.0` mm
  - `rainfall_prev_3d_mm`: `47.03` mm vs `1.1` mm
  - `rainfall_prev_5d_mm`: `72.925` mm vs `4.07` mm
  - `rainfall_prev_7d_mm`: `91.53` mm vs `7.4` mm
  - `min_margin_to_warning_m`: `0.13` m vs `2.02` m (`warningLevel - max_stage`)
  - `min_margin_to_danger_m`: `1.105` m vs `2.91` m (`dangerLevel - max_stage`)
  - `riverlevel_change_3d_m`: `+0.51` m vs `-0.01` m

### Leakage Audit Summary

- `shared_event_clusters_across_splits`: **`0`**
- `true_cross_split_forecast_windows`: **`0`**
- `forecast_horizon_violations`: **`0`**
- `onset_after_cutoff_violations`: **`0`** (`0` positives with `onset - t0 not in {1, 2}`)
- `post_cutoff_rainfall_days_used`: **`0`**
- `post_cutoff_river_days_used`: **`0`**

---

## 6. Next Step

Dataset construction, reconciliation, and leakage verification are complete. **No model training has been run.** Review this report and confirm whether to proceed to Phase 7 model training and evaluation on [assam_binary_flood_dataset_48h.csv](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/data/processed/assam_binary_flood_dataset_48h.csv).
