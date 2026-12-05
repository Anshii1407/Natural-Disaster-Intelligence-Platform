# Phase 4.3 — Final Baseline Flood Model Test Evaluation Report

**Evaluated Model:** `LogisticRegression(C=0.1, class_weight=balanced)`  
**Model Artifact:** `ai-service/models/baseline_flood_v1/flood_baseline_model.joblib`  
**Preprocessor Artifact:** `ai-service/models/baseline_flood_v1/flood_preprocessor.joblib`  
**Test Dataset:** `ai-service/data/processed/flood_test.csv` (`2023-01-15` to `2023-12-06`)

---

## 1. Model & Preprocessing Pipeline

- **Classifier:** `LogisticRegression(C=0.1, class_weight="balanced", max_iter=2000, random_state=42)`
- **Preprocessing (`ColumnTransformer`, `214` encoded features fitted on `2014–2020` train set):**
  - Numeric (`5`): `pre_event_rainfall_prev_1d_mm`, `pre_event_rainfall_prev_3d_mm`, `pre_event_rainfall_prev_5d_mm`, `pre_event_rainfall_prev_7d_mm`, `pre_event_rainfall_prev_10d_mm` -> `SimpleImputer(strategy="median")` + `StandardScaler()`
  - Categorical (`3`): `event_month`, `state_code`, `district_lgd_code` -> `SimpleImputer(strategy="most_frequent")` + `OneHotEncoder(handle_unknown="ignore")`
- **Schema & Parity Verification:** Verified exact input feature order (`8` columns) and identical predictions (`atol=1e-12`) between the saved pipeline and standalone `flood_preprocessor.joblib`.

---

## 2. Test Dataset Summary (`flood_test.csv`, 2023)

| Metric | Value |
|:---|---:|
| Total samples | 2,180 |
| Confirmed flood positives (`target_label = 1`) | 545 (25.0%) |
| `PROXY_NEGATIVE` samples (`target_label = 0`) | 1,635 (75.0%, 3.0:1 ratio) |
| Unique districts / states represented | 221 / 25 |

---

## 3. Final One-Time Test Results (Threshold = 0.5)

| Metric | Test (2023) | Validation Reference (2021–2022) |
|:---|---:|---:|
| **PR-AUC** | **0.3959** | 0.5602 |
| **ROC-AUC** | **0.6705** | 0.7480 |
| **Precision** | **0.3822** | 0.4951 |
| **Recall** | **0.4257** | 0.5759 |
| **F1-score** | **0.4028** | 0.5325 |
| **Accuracy** | **0.6844** | — |

**Confusion Matrix (`[[TN, FP], [FN, TP]]`):** `[[1260, 375], [313, 232]]`  
(`TN = 1260`, `FP = 375`, `FN = 313`, `TP = 232`; visualized in `test_confusion_matrix.png`).

---

## 4. Limitations & Probability Disclaimer

1. **Not Calibrated Real-World Probabilities:** The model was trained on a `3:1` proxy-negative sample (`25%` positive) with `class_weight="balanced"` rather than the ~`0.09%` raw unlabelled district-day rate. Scores are uncalibrated ranking/decision scores, not physical flood probabilities.
2. **Proxy-Negative Test Labels:** Negative test rows indicate absence of a documented IFI flood report outside ±14 days rather than verified flood-free conditions.
3. **Temporal & Spatial Shift:** `2014–2020` training contains `343` positives across `167` districts, whereas `2023` test contains `545` positives across `221` districts (`PR-AUC` `0.5602` → `0.3959`), reflecting reporting expansion and unseen districts.
4. **Hydrological Feature Scope:** Only antecedent `0.25°` rainfall and coarse seasonal/administrative codes are used; catchment runoff, river discharge/gauge levels, topography, and soil moisture are absent.
