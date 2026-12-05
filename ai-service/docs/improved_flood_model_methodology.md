# Phase 4.2 — Flood Risk Model Improvement Experiment Methodology

**Experiment Script:** `ai-service/src/modeling/train_improved_models.py`  
**Feature Transformer:** `ai-service/src/modeling/feature_engineering.py`  
**Experiment Artifacts:** `ai-service/models/improved_flood_v2/`  
**Original Baseline (Preserved):** `ai-service/models/baseline_flood_v1/`

---

## 1. Experimental Hypothesis & Feature Engineering

All candidate features were derived strictly from the 8 approved pre-event columns (`pre_event_rainfall_prev_{1,3,5,7,10}d_mm`, `event_month`, `state_code`, `district_lgd_code`) without same-day, target, or post-onset data:

1. **`compact_log1p` (`6` numeric features):**
   - `log1p_prev_1d`, `log1p_prev_3d`, `log1p_prev_5d`, `log1p_prev_7d`, `log1p_prev_10d` (reduces right-skewness of cumulative rainfall)
   - `rain_1d_to_7d_share = prev_1d / (prev_7d + 1.0)` (zero-safe acute vs. weekly buildup ratio in `[0, 1)`)
   - Tested both with (`compact_log1p+dist`) and without (`compact_log1p_state`) high-cardinality `district_lgd_code` one-hot encoding.
2. **`full` (`21` numeric features):**
   - Adds raw windows, disjoint lag slices (`lag2_3`, `lag4_5`, `lag6_7`, `lag8_10`), `rain_3d_to_10d_share`, daily intensity acceleration (`rain_3d_vs_prior7d_rate_diff_mm`, `rain_1d_vs_prev2d_diff_mm`), and cyclical/monsoon encodings (`month_sin`, `month_cos`, `is_monsoon_season`).

---

## 2. Controlled Model Comparison (`flood_train.csv` -> `flood_validation.csv`)

Evaluated `22` controlled configurations across `LogisticRegression` (`class_weight="balanced"`), `RandomForestClassifier` (`class_weight` in `{"balanced", "balanced_subsample"}`), and `HistGradientBoostingClassifier` (`class_weight="balanced"`, strong L2 and `min_samples_leaf=25`). `flood_test.csv` (`2023`) was **never accessed**.

| Model (`flood_validation.csv`, `n=4,556`, `1,139` pos) | PR-AUC | ROC-AUC | F1 | Precision | Recall | CM `[[TN, FP], [FN, TP]]` |
|:---|---:|---:|---:|---:|---:|:---|
| **Original Baseline:** `LogisticRegression(C=0.1, balanced)` | **0.5602** | 0.7480 | **0.5325** | **0.4951** | 0.5759 | `[[2748, 669], [483, 656]]` |
| **Exp Best LogReg:** `LogReg[compact_log1p_state](C=0.5, balanced)` | 0.5481 | **0.7649** | 0.5167 | 0.3984 | **0.7349** | `[[2153, 1264], [302, 837]]` |
| **Exp Best RF:** `RandomForest[compact_log1p+dist](depth=10, leaf=5, balanced_subsample)` | 0.5223 | 0.7441 | 0.5170 | 0.4162 | 0.6822 | `[[2327, 1090], [362, 777]]` |
| **Exp Best HistGB:** `HistGB[compact_log1p_state](lr=0.03, depth=3, l2=2.0, balanced)` | 0.4616 | 0.6849 | 0.4661 | 0.3668 | 0.6392 | `[[2160, 1257], [411, 728]]` |

---

## 3. Selection Decision & Findings

- **Decision:** **`RETAIN_ORIGINAL_BASELINE`** (`LogisticRegression(C=0.1, class_weight="balanced")`).
- **Justification:**
  1. None of the engineered models exceeded the original baseline's validation **PR-AUC (`0.5602`)**; the top experimental model (`LogReg[compact_log1p_state](C=0.5, balanced)`) scored `0.5481` (`-0.0121` PR-AUC).
  2. Although `LogReg[compact_log1p_state]` improved `ROC-AUC` (`0.7649` vs `0.7480`) and `Recall` (`0.7349` vs `0.5759`), it nearly doubled false positives (`1,264` vs `669`, dropping precision from `0.4951` to `0.3984`) because `log1p` compression softened the separation of extreme heavy-rainfall events in the high-precision tail.
  3. Adding `21` collinear engineered features (`full` scope) degraded all three model families on the small `2014–2020` training sample (`343` positives), confirming that simpler linear regularization generalizes better than high-dimensional engineered expansions given current features.
- **Validation Explainability (`PR-AUC` permutation drop on `LogReg[compact_log1p_state]`):**
  - Top raw inputs: `pre_event_rainfall_prev_1d_mm` (`+0.2713`), `pre_event_rainfall_prev_5d_mm` (`+0.1327`), `pre_event_rainfall_prev_7d_mm` (`+0.0910`), `event_month` (`+0.0601`).

---

## 4. Limitations

1. Meaningful PR-AUC gains are bounded by missing physical predictors (catchment runoff/upstream rainfall, river-gauge levels, elevation/slope, soil moisture) rather than algebraic transforms of the same `0.25°` rainfall windows.
2. `2014–2020` training contains only `343` positives across `167` districts, limiting tree/boosting capacity.
3. Proxy-negative labels (`3:1` ratio) and `class_weight="balanced"` produce uncalibrated decision scores, not real-world flood probabilities.
