# NDIP Baseline Flood Risk Classification Methodology (Phase 4)

**Module:** `ai-service` Flood Risk Prediction  
**Training Script:** `ai-service/src/modeling/train_baseline_models.py`  
**Artifacts Directory:** `ai-service/models/baseline_flood_v1/`

---

## 1. Feature Selection & Preprocessing Pipeline

Only pre-event predictors available prior to onset date $t$ are permitted (`8` input features -> `214` encoded features fitted strictly on `flood_train.csv`):

- **Numeric Pre-Event Rainfall Predictors (`5`):**
  - `pre_event_rainfall_prev_1d_mm`, `pre_event_rainfall_prev_3d_mm`, `pre_event_rainfall_prev_5d_mm`, `pre_event_rainfall_prev_7d_mm`, `pre_event_rainfall_prev_10d_mm`
  - Preprocessed with `SimpleImputer(strategy="median")` + `StandardScaler()`.
- **Categorical Seasonal & Static Geographic Predictors (`3`):**
  - `event_month`, `state_code`, `district_lgd_code`
  - Preprocessed with `SimpleImputer(strategy="most_frequent")` + `OneHotEncoder(handle_unknown="ignore", sparse_output=False)` so districts unseen in `2014–2020` (`train` has `167` districts vs. `324` in `val` and `221` in `test`) map cleanly without failing.
- **Explicitly Excluded Leakage Columns:** `same_day_rainfall_r1_mm`, `event_date`, `event_year`, `event_day`, `target_label`, `sample_label_class`, `label_provenance`, `selection_reason`, `sampling_stratum_tier`, and all event ID / provenance fields.

---

## 2. Train / Validation / Test Methodology & Algorithms

- **Chronological Partitioning (`seed = 42`):**
  - **Train (`flood_train.csv`, `2014–2020`):** `1,372` samples (`343` positives, `1,029` `PROXY_NEGATIVE`)
  - **Validation (`flood_validation.csv`, `2021–2022`):** `4,556` samples (`1,139` positives, `3,417` `PROXY_NEGATIVE`)
  - **Test (`flood_test.csv`, `2023`):** `2,180` samples (`545` positives, `1,635` `PROXY_NEGATIVE`)
- **Compared Model Families (`25` candidate configurations):**
  1. `LogisticRegression` (`C` $\in \{0.1, 1.0, 10.0\}$, `class_weight` $\in \{\text{None}, \text{"balanced"}\}$)
  2. `RandomForestClassifier` (`n_estimators=300`, `max_depth` $\in \{6, 10, \text{None}\}$, `class_weight` $\in \{\text{None}, \text{"balanced"}\}$)
  3. `HistGradientBoostingClassifier` (`max_iter=300`, `learning_rate` $\in \{0.03, 0.05, 0.1\}$, `max_depth` $\in \{3, 5\}$, `l2_regularization` $\in \{0.0, 1.0\}$)
- **Model Selection & Single Test Run:** Models were ranked strictly on `flood_validation.csv` by **PR-AUC (`average_precision_score`)**. Only the single selected winner (`LogisticRegression(C=0.1, class_weight="balanced")`) was evaluated once on `flood_test.csv`.

---

## 3. Evaluation Metrics & Explainability

| Split / Model | PR-AUC | ROC-AUC | F1 | Precision | Recall | Confusion Matrix `[[TN, FP], [FN, TP]]` |
|:---|---:|---:|---:|---:|---:|:---|
| **Val:** `LogisticRegression(C=0.1, class_weight=balanced)` | **0.5602** | 0.7480 | **0.5325** | 0.4951 | 0.5759 | `[[2748, 669], [483, 656]]` |
| **Val:** `RandomForest(max_depth=10, class_weight=None)` | 0.5507 | **0.7542** | 0.0294 | 1.0000 | 0.0149 | `[[3417, 0], [1122, 17]]` |
| **Val:** `HistGradientBoosting(lr=0.03, max_depth=3, l2=1.0)` | 0.4648 | 0.6737 | 0.2593 | 0.6868 | 0.1598 | `[[3334, 83], [957, 182]]` |
| **Test (2023):** `LogisticRegression(C=0.1, class_weight=balanced)` | **0.3959** | **0.6705** | **0.4028** | **0.3822** | **0.4257** | `[[1260, 375], [313, 232]]` |

**Validation Permutation Importance (`PR-AUC` drop, `n_repeats=20`):**  
`pre_event_rainfall_prev_1d_mm` (`+0.2444`), `pre_event_rainfall_prev_5d_mm` (`+0.0771`), `pre_event_rainfall_prev_7d_mm` (`+0.0640`), `event_month` (`+0.0308`), `state_code` (`+0.0059`), `district_lgd_code` (`+0.0017`), `pre_event_rainfall_prev_3d_mm` (`+0.0001`), `pre_event_rainfall_prev_10d_mm` (`-0.0035`).

---

## 4. Proxy-Negative & Model Limitations

1. **Not Calibrated Real-World Probabilities:** The training and evaluation splits use a `3:1` proxy-negative ratio (`25%` positive) rather than the ~`0.09%` raw unlabelled base rate, and `class_weight="balanced"` further rescales decision scores. Outputs must **not** be presented as real-world flood probabilities without calibration and prior-odds adjustment.
2. **Proxy-Negative Label Uncertainty:** Non-event samples represent absence of an IFI flood report outside $\pm 14$ days rather than confirmed zero inundation.
3. **Small & Temporally Shifted Training Set:** `flood_train.csv` (`2014–2020`) contains only `343` positives across `167` districts, whereas `2021–2023` reports shift toward broader district coverage (`324` val / `221` test districts) and urban/flash/dam-release events, contributing to generalization drop on `2023` (`PR-AUC` `0.5602` $\rightarrow$ `0.3959`).
4. **Hydrological Feature Scope:** Current predictors include antecedent `0.25°` gridded rainfall and coarse seasonal/administrative identifiers only; upstream catchment rainfall, river discharge/gauge levels, elevation/slope, and soil moisture are not yet included.
5. **Unmatched & Partial-Coverage Exclusions:** `27` `PARTIAL_RAINFALL_COVERAGE` positives and `155` post-2011 district flood rows are excluded from this baseline dataset.
