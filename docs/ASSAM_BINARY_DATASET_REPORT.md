# NDIP Phase 6E — Assam Binary Flood Occurrence Dataset Report

**Document ID:** `NDIP-AI-P6E-ASSAM-DS-001`  
**Generated At:** `2026-12-02` (`2026-12-02T08:37:26Z`)  
**Pipeline Script:** [`build_assam_binary_flood_dataset.py`](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/src/data_processing/build_assam_binary_flood_dataset.py)  
**Dataset Output:** [`assam_binary_flood_dataset.csv`](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/data/processed/assam_binary_flood_dataset.csv)  
**Machine-Readable Audit:** [`assam_binary_dataset_report.json`](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/data/processed/assam_binary_dataset_report.json)  
**Status:** Built & Audited — **Awaiting Approval Before Model Training**

---

## 1. Scope, Observation Unit & Target Definition

- **Geographic Scope:** **`19` Assam districts** (`state_code = 18`) mapped cleanly via GPS point-in-polygon containment to **`33` official CWC Flood Forecast Stations (FFS)** that possess both `warningLevel` and `dangerLevel` thresholds and 100% Census-2011 / LGD polygon alignment.
- **Temporal Span:** `2018-01-01` to `2023-12-31` (`2,191` calendar days; `19 × 2,191 = 41,629` total candidate district-days).
- **Observation Unit:** One district $d$ on one prediction cycle predicting **next calendar day** `target_date = t` (`target_flood ∈ {0, 1}`) strictly from observations available on or before `prediction_date = t - 1`.
- **Sources Used:**
  - **CWC FFS (`cwc_ffs/`):** `84` Assam stations (`33` thresholded across `19` districts; `17` isolated 1-day telemetry spikes `>= 4.0 m` jump-up/drop-down and `1` repeated header row cleaned; `0` duplicate station-days).
  - **IFI v3 (`flood_events_cleaned.csv` + `India_Flood_Inventory_v3.csv`):** Verified single-district onsets (`320` raw primary in `19` districts) + multi-district events resolved with `Duration(Days)` reconciliation (`75` monthly-summary entries `1st–last` of month deferred to CWC Danger Level onsets; `638` CWC-confirmed daily multi-district district-days clustered into event waves; `111` unconfirmed multi-district entries strictly excluded via `±14` day buffer).
  - **ASDMA DRIMS Monthly Reports (`asdma_drims/`):** `22` monthly JSON files (`2021_05`–`2023_09`) used solely as corroborating metadata (`asdma_drims_month_status`), **never** as standalone daily labels.
  - **IMD `0.25°` Gridded Daily Rainfall (`flood_training_dataset.csv`):** Pre-event windows `[t-10 .. t-1]` (`41,629 / 41,629` `COMPLETE_VALID`).
  - **Excluded as Primary Source:** `rwl_tel_hr_assam_999_2021_2025.csv` (incomplete 3-station NWIC export) was not used.

---

## 2. Dataset Summary & Class Imbalance

| Metric | Value |
| :--- | ---: |
| **Total Candidate Panel (`19` districts × `2,191` days)** | `41,629` |
| **Total Verified Included Observations** | **`28,731`** (`69.02%`) |
| **Total Excluded Uncertain/Transition Observations** | `12,898` (`30.98%`) |
| **Exact Panel Reconciliation (`28,731 + 12,898 == 41,629`)** | **PASSED (`true`)** |
| **Verified `FLOOD` (`target_flood = 1`)** | **`163`** (`0.567%`) |
| **Verified `NO_FLOOD` (`target_flood = 0`)** | **`28,568`** (`99.433%`) |
| **Natural Class Imbalance Ratio (`NO_FLOOD : FLOOD`)** | **`175.26 : 1`** |

### Label Source Provenance (`28,731` Rows)
- **`FLOOD (1)` (`163` de-clustered wave onsets; `92.6%` IFI-anchored):**
  - `IFI_SINGLE_DISTRICT`: `89`
  - `IFI_MULTI_DISTRICT_CWC_CONFIRMED`: `48`
  - `IFI_AND_CWC_CORROBORATED`: `14`
  - `CWC_DANGER_EXCEEDANCE_ONSET`: `12` (`riverlevel_max >= dangerLevel` and `riverlevel_mean >= warningLevel` after `>= 3` consecutive days strictly `< warningLevel`)
- **`NO_FLOOD (0)` (`28,568` verified district-days):**
  - `CWC_BELOW_WARN_IFI_EXCLUDED`: `23,788`
  - `CWC_BELOW_WARN_IFI_EXCLUDED_ASDMA_SUPPORT`: `4,780` (`1,511` in `ZERO_IMPACT_MONTH`, `3,269` in `UNAFFECTED_IN_ACTIVE_MONTH`)
- **ASDMA DRIMS Cross-Check (`2021–2023`):** Of `118` `FLOOD` onsets falling in months covered by DRIMS JSON archives, **`117 / 118` (`99.2%`)** match `ACTIVE_IN_MONTH` (`1` in `UNAFFECTED_IN_ACTIVE_MONTH`, `0` in `ZERO_IMPACT_MONTH`).

### Empirical Feature Separation (`FLOOD` vs `NO_FLOOD` Medians)
| Pre-Event Feature (`<= t - 1`) | `FLOOD (1)` Median (`n = 163`) | `NO_FLOOD (0)` Median (`n = 28,568`) |
| :--- | ---: | ---: |
| `pre_event_rainfall_prev_1d_mm` | **`17.18 mm`** | `0.00 mm` |
| `pre_event_rainfall_prev_7d_mm` | **`94.64 mm`** | `8.25 mm` |
| `pre_event_rainfall_prev_10d_mm` | **`119.56 mm`** | `14.68 mm` |
| `prev_1d_min_margin_to_warning_m` (`warningLevel - level`) | **`+0.06 m`** | `+1.85 m` |
| `prev_1d_vs_3d_riverlevel_change_m` | **`+0.42 m`** *(rising)* | `-0.01 m` *(steady/falling)* |

*(Imbalance Guidance: Because `13,864` of `28,568` `NO_FLOOD` rows occur in dry months `Nov–Mar` where `0` flood onsets exist — `Apr: 1, May: 27, Jun: 44, Jul: 40, Aug: 34, Sep: 5, Oct: 12` — Stage 5 model development must apply **training-only** class weighting / season-aware balancing and evaluate **PR-AUC, ROC-AUC, Balanced Accuracy, F1, Precision/Recall, and Calibration**, never raw accuracy alone.)*

---

## 3. Chronological Train / Validation / Test Split

| Split | Years | `FLOOD (1)` | `NO_FLOOD (0)` | Total Rows | `FLOOD` Share |
| :--- | :---: | ---: | ---: | ---: | ---: |
| **Train** | `2018–2021` | `60` | `19,663` | `19,723` | `0.304%` |
| **Validation** | `2022` | `55` | `4,440` | `4,495` | `1.224%` |
| **Test (Hold-out)** | `2023` | `48` | `4,465` | `4,513` | `1.064%` |
| **Total** | `2018–2023` | **`163`** | **`28,568`** | **`28,731`** | **`0.567%`** |

### Year-Wise Breakdown
| Year | `FLOOD (1)` | `NO_FLOOD (0)` | Total Included | Flood Rate |
| :---: | ---: | ---: | ---: | ---: |
| `2018` | `10` | `5,569` | `5,579` | `0.179%` |
| `2019` | `25` | `4,266` | `4,291` | `0.583%` |
| `2020` | `10` | `4,276` | `4,286` | `0.233%` |
| `2021` | `15` | `5,552` | `5,567` | `0.269%` |
| `2022` | `55` | `4,440` | `4,495` | `1.224%` |
| `2023` | `48` | `4,465` | `4,513` | `1.064%` |

---

## 4. District-Wise Observation Counts (`19` Districts)

| District (LGD / C2011) | CWC Thresholded Stations | `FLOOD (1)` | `NO_FLOOD (0)` | Total Included | Excluded Days |
| :--- | :---: | ---: | ---: | ---: | ---: |
| Barpeta (`280` / `303`) | `1` | `8` | `1,345` | `1,353` | `838` |
| Bongaigaon (`281` / `319`) | `1` | `8` | `1,718` | `1,726` | `465` |
| Cachar (`282` / `316`) | `4` | `5` | `1,099` | `1,104` | `1,087` |
| Dhubri (`285` / `301`) | `2` | `7` | `1,421` | `1,428` | `763` |
| Dibrugarh (`286` / `310`) | `4` | `12` | `1,219` | `1,231` | `960` |
| Goalpara (`287` / `302`) | `1` | `8` | `1,548` | `1,556` | `635` |
| Golaghat (`288` / `313`) | `2` | `12` | `1,530` | `1,542` | `649` |
| Hailakandi (`289` / `318`) | `2` | `4` | `1,219` | `1,223` | `968` |
| Jorhat (`290` / `312`) | `1` | `7` | `1,346` | `1,353` | `838` |
| Kamrup (`291` / `321`) | `1` | `10` | `1,705` | `1,715` | `476` |
| Kamrup Metropolitan (`618` / `322`) | `1` | `8` | `1,656` | `1,664` | `527` |
| Kokrajhar (`294` / `300`) | `1` | `7` | `1,713` | `1,720` | `471` |
| Lakhimpur (`295` / `307`) | `3` | `12` | `1,593` | `1,605` | `586` |
| Morigaon (`296` / `304`) | `1` | `7` | `1,696` | `1,703` | `488` |
| Nagaon (`297` / `305`) | `1` | `12` | `1,625` | `1,637` | `554` |
| Nalbari (`298` / `323`) | `1` | `9` | `1,701` | `1,710` | `481` |
| Sivasagar (`300` / `311`) | `2` | `10` | `1,619` | `1,629` | `562` |
| Sonitpur (`301` / `306`) | `2` | `9` | `1,316` | `1,325` | `866` |
| Tinsukia (`302` / `309`) | `2` | `8` | `1,499` | `1,507` | `684` |

---

## 5. Excluded Observations & Missing-Data Analysis

### Excluded Panel Rows (`12,898` District-Days)
| Exclusion Reason | Excluded Rows | Why Excluded |
| :--- | ---: | :--- |
| `TRANSITION_BUFFER_14D` | `4,023` | Within `±14` days before onset or after wave end of any `FLOOD` cluster (prevents pre-flood build-up / recession days entering `NO_FLOOD`). |
| `INCOMPLETE_CWC_GAUGE_COVERAGE_ON_TARGET_DAY` | `3,644` | Missing gauge reading on `target_date = t` across `>= 1` thresholded CWC station in the district (never assumed flood-free). |
| `CWC_WARNING_ZONE_AMBIGUOUS_NO_IFI` | `3,239` | River stage reached `warningLevel <= level < dangerLevel` (or non-onset above-warning day) without an IFI flood record. |
| `ACTIVE_FLOOD_CONTINUATION_DAY` | `1,550` | Active multi-day flood days `t ∈ (onset, cluster_end]` removed so persistence is not conflated with flood onset. |
| `INCOMPLETE_CWC_GAUGE_COVERAGE_ON_PREDICTION_DAY` | `288` | Incomplete gauge coverage on `prediction_date = t - 1` for a candidate `NO_FLOOD` day. |
| `UNCONFIRMED_MULTI_DISTRICT_IFI_BUFFER` | `154` | Named in a multi-district IFI record without CWC exceedance; buffered `±14d` from `NO_FLOOD`. |

### Missing Feature Analysis (`28,731` Included Rows)
- **Pre-Event IMD Rainfall (`1d`, `3d`, `5d`, `7d`, `10d`):** **`0` missing values** (`100%` `COMPLETE_VALID`).
- **Pre-Event River Level & Warning Context (`t - 1`):**
  - `prev_1d_min_margin_to_warning_m`, `prev_1d_min_margin_to_danger_m`, `prev_1d_max_riverlevel_m`, `prev_1d_mean_riverlevel_m`, `prev_3d_min_margin_to_warning_m`: **`1` missing value (`0.003%`)** (one verified `FLOOD` onset in Kamrup Metropolitan on `2022-05-12` where `t-1` gauge reading was missing; preserved honestly as blank without zero-filling).
  - `prev_1d_vs_3d_riverlevel_change_m`: **`185` missing values (`0.64%`)** (where a gauge lacked an observation on `t - 3`; preserved as blank).

---

## 6. Feature Schema (Strictly Pre-Event Cutoff `<= prediction_date`)

**Permitted Predictors (Strictly Pre-Event):**
- `pre_event_rainfall_prev_1d_mm`, `prev_3d_mm`, `prev_5d_mm`, `prev_7d_mm`, `prev_10d_mm` (`[t-10 .. t-1]`)
- `prev_1d_min_margin_to_warning_m`, `prev_1d_min_margin_to_danger_m`, `prev_1d_max_riverlevel_m`, `prev_1d_mean_riverlevel_m` (`t-1` only)
- `prev_3d_min_margin_to_warning_m`, `prev_1d_vs_3d_riverlevel_change_m`, `district_thresholded_station_count`, `prev_1d_stations_reporting` (`[t-3 .. t-1]` only)
- `target_month`, `season`, `district_lgd_code`

**Metadata / Audit Columns (MUST be dropped before model `.fit()`):**
`split`, `state_code`, `state_name`, `census_2011_code`, `district_name`, `prediction_date`, `target_date`, `target_year`, `target_flood`, `label_source`, `event_cluster_id`, `asdma_drims_month_status`, `imd_spatial_coverage_ratio`.

---

## 7. Leakage Verification Checks (All Passed)

| Check | Result |
| :--- | :---: |
| Duplicate `(district_lgd_code, target_date)` rows | **`0`** |
| Rows with `prediction_date >= target_date` | **`0`** |
| Event clusters (with `±14d` buffer) crossing `2021/2022` or `2022/2023` split boundaries | **`0`** (`[]`) |
| Shared `event_cluster_id` values across `train` / `validation` / `test` | **`0`** |
| Missing pre-event IMD rainfall entries | **`0`** |

---

## 8. Known Limitations & Data Coverage Notes

1. **Geographic Scope (`19` of `35` Assam Districts):** `16` remaining Assam districts (e.g., Dhemaji, Darrang, Udalguri, Baksa, Chirang, Karimganj, Karbi Anglong, Dima Hasao, plus `8` post-2011 districts) lack CWC FFS stations with documented `warningLevel` metadata in `cwc_ffs/` and are excluded rather than unverified.
2. **Pre-2022 Positive Reporting Asymmetry:** Even after recovering multi-district IFI events (`2018–2021`) and CWC Danger Level exceedances, `2018–2021` averages `15` clustered `FLOOD` onsets/year vs `55` (`2022`) and `48` (`2023`), reflecting single-district IFI expansion starting in `2022`. Validation/test evaluations must therefore report **PR-AUC, Recall, Precision, F1, Balanced Accuracy, and calibration** rather than assuming constant baseline flood prevalence across splits.
3. **River-Level Predictor Availability at Live Inference Time:** Because the model uses `t-1` CWC river-level features alongside rainfall, live production inference will later require either connecting a CWC FFS `riverlevel` feed or comparing a rainfall+season-only ablation vs rainfall+river-level model during Stage 5 evaluation.

---

**Next Step (Awaiting Approval):**
The dataset (`28,731` verified district-days across `19` Assam districts) has passed construction and anti-leakage audits. Please confirm if you approve proceeding to **Assam Binary Model Training & Evaluation** (comparing Logistic Regression, Random Forest, and Gradient Boosting with training-only imbalance handling, simple baselines, probability calibration, and a rainfall-only vs rainfall+CWC-river ablation — while keeping existing production models untouched).
