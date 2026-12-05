# NDIP Flood Training Dataset Methodology (Phase 4 — Step 3)

**Module:** `ai-service` Flood Risk Prediction  
**Pipeline Script:** `ai-service/src/data_processing/build_flood_training_dataset.py`  
**Primary Output:** `ai-service/data/processed/flood_training_dataset.csv`  
**Report:** `ai-service/data/processed/flood_training_dataset_report.json`

---

## 1. Data Sources & Modeling Unit

The dataset models the **District × Date** unit (`district_id` / `district_lgd_code` × `event_date` in `YYYY-MM-DD`) by integrating:

1. **Historical Flood Onsets:** `ai-service/data/processed/flood_district_day_events.csv` (4,208 cleaned single-district event rows; 4,147 unique district-day onsets from `India_Flood_Inventory_v3.csv`, 1968–2023).
2. **District Daily Rainfall & Pre-Event Features:** `ai-service/data/processed/district_daily_rainfall.csv` and `ai-service/data/processed/district_rainfall_features.csv`, derived from IMD $0.25^\circ \times 0.25^\circ$ daily gridded NetCDF rainfall (`RAINFALL`, `mm`, missing sentinel `-999.0`) area-weighted over DataMeet Census 2011 district polygons (`2011_Dist.geojson`, `CRS84` / WGS84).
3. **District Identifier Reference:** `ai-service/data/reference/lgd_district_master.csv`.

**Planned vs. Processed Years (2014–2023):**  
The pipeline processes all 10 annual IMD NetCDF files across `2014–2023` (`RF25_ind2014_rfp25.nc` through `RF25_ind2023_rfp25.nc`, totaling `3,652` consecutive calendar days including leap years `2016` and `2020`; an empty 0-byte `RF25_indselect_rfp25.nc` file is skipped).

---

## 2. Temporal Alignment, Cutoff & Leakage Prevention

- **Prediction Cutoff:** All predictive features (`pre_event_rainfall_prev_1d_mm`, `pre_event_rainfall_prev_3d_mm`, `pre_event_rainfall_prev_5d_mm`, `pre_event_rainfall_prev_7d_mm`, `pre_event_rainfall_prev_10d_mm`) strictly accumulate completed calendar days $[t-k, \dots, t-1]$ ending **the day before** `event_date` $t$.
- **Same-Day Isolation:** `same_day_rainfall_r1_mm` represents rainfall on day $t$ and is explicitly separated for same-day diagnostic assessment only; it **must be excluded** from pre-event forecasting models.
- **Temporal Horizon Assumption:** IMD daily gridded rainfall represents 24-hour accumulations (08:30 IST to 08:30 IST) and `India_Flood_Inventory_v3.csv` records calendar onset dates without sub-daily onset timestamps. Consequently, pre-event features support **next-day flood onset prediction** conditioned on antecedent rainfall through $t-1$, rather than claiming exact sub-daily 24-hour lead precision.
- **Window Completeness:** Any pre-event window intersecting the initial series boundary (`2014-01-01`–`2014-01-10`) or a transient `NO_DATA` outage (e.g., Porbandar `2023-10-12`) is left blank (`""`) rather than zero-filled. Year boundaries (`2014-12-31` $\rightarrow$ `2015-01-01`, ..., `2022-12-31` $\rightarrow$ `2023-01-01`) roll continuously across consecutive years.

---

## 3. Label Definitions & Negative-Sample Policy

Because `India_Flood_Inventory_v3.csv` is a **presence-only (reported impact) inventory**, the absence of a flood report on a given district-day does **not** confirm physical non-flood status. Accordingly, **zero negative labels (`0`) are fabricated in this stage**.

| `label_status` | `flood_event_label` | 2014–2023 Row Count | Definition |
|:---|:---:|---:|:---|
| `CONFIRMED_FLOOD_EVENT` | `"1"` | 2,054 | Documented primary flood onset matched by `(district_lgd_code, event_date)` (2,113 event rows collapsed with `event_incident_count` and full `event_uei` / `event_raw_row_id` provenance). |
| `UNLABELLED_NO_EVENT_REPORT` | `""` | 2,313,313 | LGD-mapped district-day with `VALID` or `PARTIAL_COVERAGE` rainfall and no documented IFI flood report. |
| `UNKNOWN_NO_RAINFALL_COVERAGE` | `""` | 14,609 | District-day with `NO_DATA` IMD land-mask coverage (4 oceanic island districts × 3,652 days + Porbandar `2023-10-12`). |
| `UNKNOWN_UNMAPPED_LGD` | `""` | 7,304 | Census 2011 district enclaves lacking 1:1 LGD codes (`Yanam 634`, `Mahe 636` × 3,652 days). |

### Recommended Next-Stage Proxy-Negative Strategy
Now that the full 10-year (`2014–2023`) historical dataset is constructed, a separate modeling-sampling stage should construct **explicitly labeled proxy negatives** (distinct from confirmed physical non-floods) from `UNLABELLED_NO_EVENT_REPORT` rows by:
1. Restricting candidates to `data_quality_status == "COMPLETE_VALID"`.
2. Applying a temporal exclusion buffer (e.g., $\pm 7$ to $\pm 14$ days around any confirmed flood onset or multi-day flood duration in the same district).
3. Stratifying across monsoon and non-monsoon months (or cross-checking river-gauge levels below warning thresholds where INDOFLOODS station data is available) to avoid trivial seasonal shortcuts.

---

## 4. Key Limitations

1. **Historical Pre-2014 Flood Records:** `1,940` cleaned event rows (`1,939` primary onsets, `1968–2013`) lie before the `2014–2023` target window.
2. **Post-2011 District Polygons:** `155` event rows (`154` primary onsets across `51` post-2011 districts with `census_2011_code = "000"`) during `2014–2023` lack separate Census 2011 polygons and are segregated in `ai-service/data/processed/flood_training_unmatched_events.csv` rather than assigned fabricated parent-district rainfall.
3. **Unreported / Minor Floods:** Presence-only disaster inventories underreport minor localized inundations.
4. **Multi-District Aggregate Events:** `2,378` multi-district IFI records remain in `flood_events_mapping_review.csv` pending spatial decomposition.
