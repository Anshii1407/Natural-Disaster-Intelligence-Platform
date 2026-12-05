# NDIP Flood Modeling Sample Preparation & Chronological Split Methodology

**Module:** `ai-service` Flood Risk Prediction (Phase 4)  
**Pipeline Script:** `ai-service/src/data_processing/prepare_flood_modeling_samples.py`  
**Input Dataset:** `ai-service/data/processed/flood_training_dataset.csv` (`2,337,280` district-day rows, `2014–2023`)  
**Report:** `ai-service/data/processed/flood_sampling_report.json`

---

## 1. Chronological Splitting Before Sampling

To eliminate temporal data leakage, the integrated `2014–2023` dataset is partitioned **strictly by calendar year before any sampling decisions occur**:

| Split | Years | Positives (`target_label=1`) | Proxy-Negatives (`target_label=0`) | Total Samples | Ratio (Neg:Pos) |
|:---|:---:|---:|---:|---:|---:|
| **`flood_train.csv`** | `2014–2020` | 343 | 1,029 | 1,372 | 3.0:1 |
| **`flood_validation.csv`** | `2021–2022` | 1,139 | 3,417 | 4,556 | 3.0:1 |
| **`flood_test.csv`** | `2023` | 545 | 1,635 | 2,180 | 3.0:1 |
| **`flood_modeling_dataset.csv`** | `2014–2023` | **2,027** | **6,081** | **8,108** | **3.0:1** |

- Training sampling (`2014–2020`) has zero access to validation or test years (`2021–2023`).
- Validation sampling (`2021–2022`) has zero access to the test year (`2023`).

---

## 2. Label Policy & Exclusion Criteria

### Positive Samples (`target_label = 1`, `sample_label_class = CONFIRMED_FLOOD_EVENT`)
- Only `CONFIRMED_FLOOD_EVENT` rows with `data_quality_status == "COMPLETE_VALID"` (`2,027` rows) are admitted.
- `27` `PARTIAL_RAINFALL_COVERAGE` positive rows (`10` in 2014–2020, `13` in 2021–2022, `4` in 2023) and `155` unmatched post-2011 district flood rows (`flood_training_unmatched_events.csv`) are explicitly segregated into `flood_excluded_samples.csv`.

### Proxy-Negative Samples (`target_label = 0`, `sample_label_class = PROXY_NEGATIVE`)
- Because `India_Flood_Inventory_v3.csv` is presence-only, non-event dates are **not** physically confirmed flood-free days. Every negative sample is explicitly designated `PROXY_NEGATIVE` with provenance `UNLABELLED_NO_EVENT_REPORT_PROXY_NEGATIVE`.
- Candidate pool: `UNLABELLED_NO_EVENT_REPORT` with `data_quality_status == "COMPLETE_VALID"` only.
- Excluded records written to `flood_excluded_samples.csv` (`134,040` rows total): `PARTIAL_RAINFALL_COVERAGE_UNLABELLED` (`105,595`), `PARTIAL_RAINFALL_COVERAGE_POSITIVE` (`27`), `NO_RAINFALL_COVERAGE` (`14,609`), `UNMAPPED_LGD_IDENTIFIER` (`7,304`), `BOUNDARY_OR_GAP_INCOMPLETE_WINDOW` (`6,350`), and `POST_2011_DISTRICT_NO_CENSUS_2011_POLYGON` (`155`).

---

## 3. Temporal Buffer & Stratified Sampling

- **Configurable Same-District Buffer (`--buffer-days 14`):** For each split, any candidate within $\pm 14$ calendar days of any documented flood event in the same district (for `event_year <= split_end_year`, including `PARTIAL_RAINFALL_COVERAGE` flood dates) is excluded (`38,116` candidate-days removed across all splits: `9,115` train, `20,110` validation, `8,891` test).
- **Hierarchical Stratification (`--max-neg-ratio 3`, `--seed 42`):** Within each split independently, up to `3` unique proxy-negatives are drawn without replacement per positive across:
  1. `SAME_DISTRICT_YEAR_MONTH` (`3,469` selected: `878` train, `1,730` val, `861` test)
  2. `SAME_DISTRICT_YEAR_SEASON` (`2,319` selected: `126` train, `1,569` val, `624` test)
  3. `SAME_STATE_YEAR_MONTH` (`293` selected: `25` train, `118` val, `150` test)
  4. `SAME_YEAR_MONTH` (`0` needed)
- This preserves exact `3.0:1` balance by split and by calendar year while eliminating trivial dry-season vs. monsoon shortcuts.

---

## 4. Strict Pre-Event Feature Policy

- **Allowed Pre-Event Rainfall Features:** `pre_event_rainfall_prev_1d_mm`, `pre_event_rainfall_prev_3d_mm`, `pre_event_rainfall_prev_5d_mm`, `pre_event_rainfall_prev_7d_mm`, `pre_event_rainfall_prev_10d_mm` (accumulated strictly over $[t-k, \dots, t-1]$).
- **Allowed Seasonal / Static Geographic Fields:** `event_month`, `state_code`, `district_lgd_code`.
- **Excluded Leakage Columns:** `same_day_rainfall_r1_mm`, `event_raw_row_id`, `event_uei`, `event_source`, `event_mapping_tier`, `event_mapping_confidence`, `event_duplicate_status`, `event_duplicate_group_id`, `event_incident_count`, `label_source`.

---

## 5. Limitations & Class Imbalance Guidance

1. **Controlled vs. Natural Class Balance:** The modeling datasets use a `3:1` proxy-negative to positive ratio (`25%` positive) compared to ~`0.09%` raw unlabelled positive rate; downstream probabilistic models must apply calibration or prior-odds adjustment before operational thresholding.
2. **Temporal Reporting Trend:** `1,684` of `2,027` (`83.1%`) `COMPLETE_VALID` positives occur in `2021–2023` vs. `343` in `2014–2020`, reflecting improved disaster reporting in recent years.
3. **Proxy-Negative Uncertainty:** Unreported localized floods may exist in `PROXY_NEGATIVE` records despite the $\pm 14$-day buffer.
