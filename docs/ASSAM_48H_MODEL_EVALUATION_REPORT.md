# Assam 48-Hour Early-Warning Binary Flood Model — Training & Evaluation Report

**Date:** December 2, 2026  
**Dataset:** [assam_binary_flood_dataset_48h.csv](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/data/processed/assam_binary_flood_dataset_48h.csv) (`29,857` rows across `19` Assam districts, `2018–2023`)  
**Training Script:** [train_assam_48h_models.py](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/src/modeling/train_assam_48h_models.py)  
**Model Artifact Directory:** `ai-service/models/assam_binary_48h_v1/` (completely separate from legacy `baseline_flood_v1`, `improved_flood_v2`, and IndoFloods models)  
**Status:** Evaluated and saved (`assam_binary_48h_v1`); **awaiting approval before any application integration**

---

## 1. Important Target & Temporal-Resolution Notice

> **Daily-Resolution Early-Warning Approximation:**  
> As documented in [ASSAM_48H_DATASET_REPORT.md](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/docs/ASSAM_48H_DATASET_REPORT.md), the binary target `target_flood_48h` represents a **daily-resolution, next-two-calendar-day early-warning approximation** (`prediction_timestamp = {t0}T23:59:59+05:30` predicting flood onset in calendar days `{t0 + 1d, t0 + 2d}`), derived from calendar-date IFI onsets (`00:00` timestamps), IMD daily gridded rainfall (`08:30 IST–08:30 IST` ending `t0 08:30 IST`), and daily CWC river stage aggregates (`00:00–23:59`). It is **not** an exact hour-level 48-hour forecast.

---

## 2. Experimental Discipline & Saved Artifacts

- **Strict Chronological Splits (Zero Resampling on Val/Test):**
  - **Train (`2018–2021`):** `20,210` rows (`120` FLOOD, `20,090` NO_FLOOD, `0.594%`)
  - **Validation (`2022`):** `4,546` rows (`110` FLOOD, `4,436` NO_FLOOD, `2.420%`)
  - **Final Test (`2023`):** `5,101` rows (`96` FLOOD across `48` clusters, `5,005` NO_FLOOD, `1.882%`)
- **Imbalance Handling:** Compared standard unweighted models, native `class_weight="balanced"` / `"balanced_subsample"` / `sample_weight="balanced"`, and deterministic `10:1` majority undersampling strictly inside training data/folds (`train_only_undersample_10to1`). Validation (`2022`) and final test (`2023`) partitions were never resampled.
- **No Test Leakage:** Model selection, hyperparameter tuning, preprocessing fits (`SimpleImputer` with missing indicators, `OneHotEncoder`, cyclical month features, `StandardScaler` for linear models), and operating thresholds were frozen strictly using `train` + `validation (2022)`. `test (2023)` was evaluated once after selection.
- **Saved Separate Artifacts (`ai-service/models/assam_binary_48h_v1/`):**
  - Model pipeline: [assam_48h_best_model.joblib](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/models/assam_binary_48h_v1/assam_48h_best_model.joblib)
  - Preprocessor: [assam_48h_preprocessor.joblib](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/models/assam_binary_48h_v1/assam_48h_preprocessor.joblib)
  - Feature schema & thresholds: [feature_schema.json](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/models/assam_binary_48h_v1/feature_schema.json)
  - Validation matrix (`28` models): [validation_model_comparison.csv](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/models/assam_binary_48h_v1/validation_model_comparison.csv)
  - Feature importance (validation): [feature_importance.csv](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/models/assam_binary_48h_v1/feature_importance.csv)
  - District generalization CSV: [district_test_generalization.csv](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/models/assam_binary_48h_v1/district_test_generalization.csv)
  - Complete JSON results: [evaluation_results.json](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/models/assam_binary_48h_v1/evaluation_results.json)

---

## 3. Model Comparison on Validation (`2022`) & Feature Ablation

All 14 classifier variants were evaluated on **both** `rainfall_only` (`5` numeric rainfall/month features + `season`) and `rainfall_plus_river` (`15` numeric rainfall + pre-cutoff CWC stage/margin/change features + `season`), ranked strictly by `validation (2022)` PR-AUC:

### Top Models on Validation (`2022`, `rainfall_plus_river`)

| Rank | Model Name | Family | Imbalance Strategy | Train CV PR-AUC | Val PR-AUC | Val ROC-AUC | F2-Thr (`P` / `R` / `FAR`) |
| ---: | :--- | :--- | :--- | ---: | ---: | ---: | :--- |
| **1** | **`rf_train_undersampled_10to1`** | RandomForest | Train-only `10:1` undersample | `0.4850` | **`0.5590`** | `0.9441` | `0.2734`: `0.316` / `0.673` / `0.0361` |
| 2 | `hgb_standard_d4` | HistGradientBoosting | Unweighted | `0.4609` | `0.5551` | `0.9555` | `0.0131`: `0.293` / `0.673` / `0.0404` |
| 3 | `hgb_weighted_d3_reg` | HistGradientBoosting | `class_weight="balanced"` | `0.4144` | `0.5550` | **`0.9575`** | `0.5450`: `0.253` / `0.746` / `0.0546` |
| 4 | `rf_standard_d8` | RandomForest | Unweighted | **`0.5216`** | `0.5467` | `0.9425` | `0.0200`: `0.293` / `0.664` / `0.0397` |
| 5 | `hgb_train_undersampled_10to1` | HistGradientBoosting | Train-only `10:1` undersample | `0.4344` | `0.5424` | `0.9564` | `0.3050`: `0.398` / `0.618` / `0.0232` |
| 6 | `hgb_weighted_d4` | HistGradientBoosting | `class_weight="balanced"` | `0.4104` | `0.5410` | `0.9567` | `0.3850`: `0.238` / `0.782` / `0.0620` |
| 7 | `gb_standard_d3` | GradientBoosting | Unweighted | `0.4945` | `0.5370` | `0.9394` | `0.0105`: `0.291` / `0.618` / `0.0374` |
| 8 | `rf_weighted_d6` | RandomForest | `class_weight="balanced"` | `0.3183` | `0.5234` | `0.9509` | `0.6300`: `0.285` / `0.700` / `0.0435` |
| 9 | `rf_weighted_d8` | RandomForest | `class_weight="balanced_subsample"` | `0.3155` | `0.5185` | `0.9503` | `0.3900`: `0.278` / `0.727` / `0.0469` |
| 10 | `gb_sample_weighted_d3` | GradientBoosting | `sample_weight="balanced"` | `0.3442` | `0.5009` | `0.9474` | `0.3050`: `0.219` / `0.773` / `0.0685` |
| 11 | `logreg_standard_C0.1` | LogisticRegression | Unweighted | `0.2443` | `0.4549` | `0.9196` | `0.0234`: `0.244` / `0.646` / `0.0496` |
| 14 | `logreg_weighted_C0.1` | LogisticRegression | `class_weight="balanced"` | `0.1484` | `0.3421` | `0.9221` | `0.8140`: `0.274` / `0.582` / `0.0383` |

### Feature Ablation: `rainfall_only` vs `rainfall_plus_river`

| Feature Set | Best Validation Model | Val (`2022`) PR-AUC / ROC-AUC | Test (`2023`) PR-AUC / ROC-AUC | Test `f2_balanced` (`P` / `R` / `F1` / `FAR`) |
| :--- | :--- | :--- | :--- | :--- |
| `rainfall_only` | `logreg_standard_C0.1` | `0.2494` / `0.9035` | `0.4226` / `0.9776` | `0.2847` / `0.8125` / `0.4216` / `0.03916` |
| **`rainfall_plus_river`** | **`rf_train_undersampled_10to1`** | **`0.5590` / `0.9441`** | **`0.8140` / `0.9865`** | **`0.4560` / `0.8646` / `0.5971` / `0.01978`** |

Adding strictly pre-cutoff river gauge levels, threshold margins (`warningLevel - level`, `dangerLevel - level`), and 1-day/3-day river-level changes more than **doubles Validation PR-AUC** (`0.2494 -> 0.5590`), boosts **Test PR-AUC by `+0.3914`** (`0.4226 -> 0.8140`), and cuts Test False Alarm Rate in **half** (`0.03916 -> 0.01978`) while increasing recall (`0.8125 -> 0.8646`).

Top validation permutation PR-AUC importance drivers ([feature_importance.csv](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/models/assam_binary_48h_v1/feature_importance.csv)): `rainfall_prev_1d_mm` (`+0.03493`), `min_margin_to_warning_m` (`+0.02460`), `riverlevel_change_3d_m` (`+0.02195`), `min_margin_to_danger_m` (`+0.01132`), `rainfall_prev_3d_mm` (`+0.00938`), `rainfall_prev_7d_mm` (`+0.00783`), `riverlevel_change_1d_m` (`+0.00690`).

---

## 4. Final Test (`2023`) Performance — Frozen `rf_train_undersampled_10to1`

Evaluated once on `5,101` held-out `2023` district-days (`96` positive rows across `48` distinct flood clusters; `5,005` negatives):

- **Threshold-Independent Metrics:** **`PR-AUC = 0.8140`**, **`ROC-AUC = 0.9865`**

| Frozen Alert Operating Point (Selected on Val `2022`) | Threshold | Precision | Recall | F1 | FAR (`FP/(FP+TN)`) | Confusion Matrix (`TN, FP, FN, TP`) | Day-1 (`0–24h`) Recall | Day-2 (`24–48h`) Recall | Cluster 48h Recall |
| :--- | ---: | ---: | ---: | ---: | ---: | :--- | ---: | ---: | ---: |
| `optimal_f1` | `0.5800` | `0.8841` | `0.6354` | `0.7394` | `0.00160` | `TN=4997, FP=8, FN=35, TP=61` | `0.6667` (`32/48`) | `0.6042` (`29/48`) | `0.7083` (`34/48`) |
| `default_0_50` | `0.5000` | `0.8148` | `0.6875` | `0.7458` | `0.00300` | `TN=4990, FP=15, FN=30, TP=66` | `0.7292` (`35/48`) | `0.6458` (`31/48`) | `0.7708` (`37/48`) |
| **`f2_balanced` (Recommended Early Warning)** | **`0.2734`** | `0.4560` | **`0.8646`** | `0.5971` | `0.01978` | `TN=4906, FP=99, FN=13, TP=83` | `0.8333` (`40/48`) | **`0.8958`** (`43/48`) | **`0.9167`** (`44/48`) |
| `high_recall_80` | `0.1500` | `0.2189` | **`0.9167`** | `0.3534` | `0.06274` | `TN=4691, FP=314, FN=8, TP=88` | `0.9167` (`44/48`) | `0.9167` (`44/48`) | **`0.9583`** (`46/48`) |

At the recommended `f2_balanced` alert threshold (`0.2734`), the model detects **`44 of 48` (`91.67%`)** unique 2023 flood event clusters within the 48-hour pre-onset window—including **`89.58%` (`43/48`)** recall at the Day-2 (`24–48h`) horizon—with a **`1.98%`** false alarm rate (`99 FP / 5,005` negatives).

---

## 5. District-Level Generalization Beyond Frequent Flood Basins

Neither district names nor district LGD codes were passed to the classifier. Splitting the 19 study districts strictly by median historical `2018–2021` training flood rows (`<= 6` vs `> 6`) at the `f2_balanced` (`0.2734`) threshold:

### Tier Summary (`Test 2023`, `f2_balanced` `0.2734`)

| Historical Train Frequency Tier | Districts (Active in `2023`) | Active Districts Detected | Flood Rows (`TP / Total`) | Row Recall | Clusters Detected | Cluster Recall | False Alarm Rate |
| :--- | :---: | :---: | :---: | ---: | :---: | ---: | ---: |
| **Lower/Moderate (`train <= 6`)** | 12 (`9` active) | **`9 / 9` (`100%`)** | `40 / 48` | `0.8333` | **`22 / 24`** | **`0.9167`** | `0.02022` |
| **Higher Frequency (`train > 6`)** | 7 (`7` active) | **`7 / 7` (`100%`)** | `43 / 48` | `0.8958` | **`22 / 24`** | **`0.9167`** | `0.01898` |

On both lower/moderate-frequency and higher-frequency districts, **`2023` cluster recall is identical at `91.67%` (`22/24`)**, and on `2022` Validation all `19/19` active districts (`12/12` lower/moderate, `7/7` higher-frequency) had floods detected (`70.59%` vs `80.95%` cluster recall).

Per-district `2023` breakdown (`f2_balanced = 0.2734`, full table in [district_test_generalization.csv](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/models/assam_binary_48h_v1/district_test_generalization.csv)):
- **`100%` Cluster Recall (`13/16` active districts):** Barpeta (`3/3`), Bongaigaon (`3/3`), Dhubri (`2/2`), Dibrugarh (`4/4`), Goalpara (`2/2`), Golaghat (`4/4`), Jorhat (`1/1`), Kamrup (`4/4`), Kamrup Metropolitan (`3/3`), Lakhimpur (`4/4`), Nalbari (`3/3`), Sivasagar (`3/3`), Sonitpur (`5/5`).
- **Partial Cluster Recall (`3/16` active districts):** Kokrajhar (`1/2`), Morigaon (`1/2`), Nagaon (`1/3`).
- **Zero-Flood Districts in `2023`:** Cachar (`FP=24`, `FAR=0.06761`), Hailakandi (`FP=17`, `FAR=0.04928`), Tinsukia (`FP=8`, `FAR=0.03101`).

---

## 6. Next Step

No changes have been made to the backend, FastAPI service, frontend, authentication, legacy models, or 24-hour datasets. Please confirm if and how you would like to integrate `assam_binary_48h_v1` into the application.
