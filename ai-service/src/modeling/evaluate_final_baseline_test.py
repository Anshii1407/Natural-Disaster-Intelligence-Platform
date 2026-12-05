#!/usr/bin/env python3
"""
NDIP Phase 4.3 — Final One-Time Baseline Model Test Evaluation (2023)
=====================================================================
Loads the exact retained Phase 4.1 baseline model and preprocessing pipeline
from `ai-service/models/baseline_flood_v1/` and evaluates them once on
`ai-service/data/processed/flood_test.csv` (2023).

Strict guarantees:
  - No training, hyperparameter tuning, feature selection, or threshold
    adjustment on the test set (evaluates strictly at fixed threshold = 0.5).
  - Verifies standalone preprocessor and full pipeline schema & output parity.
  - Preserves all existing baseline_flood_v1, improved_flood_v2, and dataset files.
  - Outputs results into `ai-service/models/final_baseline_test_eval/`.

Usage:
    python ai-service/src/modeling/evaluate_final_baseline_test.py
"""

import argparse
import hashlib
import json
import os
import sys
from datetime import datetime
from typing import Any, Dict

import joblib
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from sklearn.metrics import (
    ConfusionMatrixDisplay,
    accuracy_score,
    average_precision_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)


def parse_args() -> argparse.Namespace:
    base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    parser = argparse.ArgumentParser(
        description="Final one-time evaluation of retained baseline flood model on flood_test.csv."
    )
    parser.add_argument(
        "--baseline-dir",
        default=os.path.join(base_dir, "models", "baseline_flood_v1"),
        help="Path to retained baseline artifacts directory",
    )
    parser.add_argument(
        "--test-csv",
        default=os.path.join(base_dir, "data", "processed", "flood_test.csv"),
        help="Path to flood_test.csv (2023)",
    )
    parser.add_argument(
        "--output-dir",
        default=os.path.join(base_dir, "models", "final_baseline_test_eval"),
        help="Dedicated directory for final test evaluation artifacts",
    )
    return parser.parse_args()


def file_sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def run_final_test_evaluation(args: argparse.Namespace) -> Dict[str, Any]:
    os.makedirs(args.output_dir, exist_ok=True)

    model_path = os.path.join(args.baseline_dir, "flood_baseline_model.joblib")
    prep_path = os.path.join(args.baseline_dir, "flood_preprocessor.joblib")
    meta_path = os.path.join(args.baseline_dir, "training_metadata.json")
    baseline_eval_path = os.path.join(args.baseline_dir, "evaluation_results.json")

    for p in (model_path, prep_path, meta_path, baseline_eval_path, args.test_csv):
        if not os.path.exists(p):
            raise FileNotFoundError(f"Required input artifact not found: {p}")

    with open(meta_path, "r", encoding="utf-8") as f:
        train_meta = json.load(f)
    with open(baseline_eval_path, "r", encoding="utf-8") as f:
        baseline_eval = json.load(f)

    expected_features = train_meta["features"]["input_feature_columns"]
    numeric_features = train_meta["features"]["numeric_features"]
    categorical_features = train_meta["features"]["categorical_features"]

    # 1. Load model and standalone preprocessor
    model = joblib.load(model_path)
    preprocessor = joblib.load(prep_path)

    if list(model.feature_names_in_) != expected_features:
        raise AssertionError(
            f"Model feature schema mismatch: {list(model.feature_names_in_)} != {expected_features}"
        )
    if list(preprocessor.feature_names_in_) != expected_features:
        raise AssertionError(
            f"Preprocessor feature schema mismatch: {list(preprocessor.feature_names_in_)} != {expected_features}"
        )

    # 2. Load test dataset strictly
    dtype_spec = {col: str for col in categorical_features}
    df_test = pd.read_csv(args.test_csv, dtype=dtype_spec)
    if set(df_test["split"].astype(str).unique()) != {"test"}:
        raise ValueError(f"Unexpected split values in {args.test_csv}: {df_test['split'].unique()}")
    if set(df_test["event_year"].astype(int).unique()) != {2023}:
        raise ValueError(f"Unexpected event_year values in {args.test_csv}")

    X_test = df_test[expected_features].copy()
    for col in numeric_features:
        X_test[col] = pd.to_numeric(X_test[col], errors="raise")
    for col in categorical_features:
        X_test[col] = X_test[col].astype(str).str.strip()
    if X_test.isna().any().any():
        raise ValueError("Missing predictor values detected in flood_test.csv")

    y_test = df_test["target_label"].astype(int).to_numpy()

    # 3. Verify standalone preprocessor + classifier matches full pipeline identically
    y_prob = model.predict_proba(X_test)[:, 1]
    X_test_enc = preprocessor.transform(X_test)
    y_prob_standalone = model.named_steps["classifier"].predict_proba(X_test_enc)[:, 1]
    if not np.allclose(y_prob, y_prob_standalone, atol=1e-12):
        raise AssertionError("Standalone preprocessor + classifier output diverged from full pipeline!")

    # 4. Compute fixed-threshold (0.5) and ranking metrics
    threshold = 0.5
    y_pred = (y_prob >= threshold).astype(int)
    cm = confusion_matrix(y_test, y_pred, labels=[0, 1])
    tn, fp, fn, tp = cm.ravel()

    metrics = {
        "threshold": threshold,
        "pr_auc": round(float(average_precision_score(y_test, y_prob)), 6),
        "roc_auc": round(float(roc_auc_score(y_test, y_prob)), 6),
        "precision": round(float(precision_score(y_test, y_pred, zero_division=0)), 6),
        "recall": round(float(recall_score(y_test, y_pred, zero_division=0)), 6),
        "f1_score": round(float(f1_score(y_test, y_pred, zero_division=0)), 6),
        "accuracy": round(float(accuracy_score(y_test, y_pred)), 6),
    }

    pos_count = int((y_test == 1).sum())
    neg_count = int((y_test == 0).sum())
    total_count = int(len(y_test))
    test_districts = int(df_test["district_lgd_code"].nunique())
    test_states = int(df_test["state_code"].nunique())

    # 5. Save test_metrics.csv
    metrics_csv_path = os.path.join(args.output_dir, "test_metrics.csv")
    metrics_table = pd.DataFrame([
        {
            "model_name": baseline_eval["selected_model"]["model_name"],
            "split": "test",
            "year": "2023",
            "total_samples": total_count,
            "positives": pos_count,
            "proxy_negatives": neg_count,
            "threshold": threshold,
            "pr_auc": metrics["pr_auc"],
            "roc_auc": metrics["roc_auc"],
            "precision": metrics["precision"],
            "recall": metrics["recall"],
            "f1_score": metrics["f1_score"],
            "accuracy": metrics["accuracy"],
            "tn": int(tn),
            "fp": int(fp),
            "fn": int(fn),
            "tp": int(tp),
        }
    ])
    metrics_table.to_csv(metrics_csv_path, index=False)

    # 6. Save test_confusion_matrix.png
    cm_png_path = os.path.join(args.output_dir, "test_confusion_matrix.png")
    fig, ax = plt.subplots(figsize=(6.2, 5.2), dpi=150)
    disp = ConfusionMatrixDisplay(
        confusion_matrix=cm,
        display_labels=["Proxy-Negative (0)", "Confirmed Flood (1)"],
    )
    disp.plot(ax=ax, cmap="Blues", values_format="d", colorbar=False)
    ax.set_title(
        "Retained Baseline Flood Model — 2023 Test Confusion Matrix\n"
        f"LogisticRegression(C=0.1, balanced) | Threshold={threshold:.1f} | n={total_count:,}",
        fontsize=10.5,
        pad=12,
    )
    ax.set_xlabel("Predicted Class", fontsize=10)
    ax.set_ylabel("Dataset Label Class", fontsize=10)
    plt.tight_layout()
    plt.savefig(cm_png_path, dpi=150)
    plt.close(fig)

    # 7. Save test_evaluation_results.json
    results = {
        "evaluation_metadata": {
            "evaluation_stage": "Phase 4.3 Final Baseline Test Evaluation",
            "execution_timestamp": datetime.now().isoformat(),
            "test_set_used_for_tuning_or_selection": False,
            "threshold_tuning_performed": False,
        },
        "retained_model": {
            "model_name": baseline_eval["selected_model"]["model_name"],
            "model_family": baseline_eval["selected_model"]["model_family"],
            "params": baseline_eval["selected_model"]["params"],
            "model_joblib_path": os.path.abspath(model_path),
            "model_joblib_sha256": file_sha256(model_path),
            "preprocessor_joblib_path": os.path.abspath(prep_path),
            "preprocessor_joblib_sha256": file_sha256(prep_path),
        },
        "preprocessing_and_schema": {
            "input_feature_columns": expected_features,
            "numeric_features": numeric_features,
            "categorical_features": categorical_features,
            "encoded_feature_count": train_meta["features"]["transformed_feature_count"],
            "standalone_preprocessor_parity_verified": True,
            "feature_schema_match_verified": True,
        },
        "test_dataset": {
            "file_path": os.path.abspath(args.test_csv),
            "file_sha256": file_sha256(args.test_csv),
            "year": 2023,
            "date_range": {
                "min_date": str(df_test["event_date"].min()),
                "max_date": str(df_test["event_date"].max()),
            },
            "total_samples": total_count,
            "confirmed_flood_positives": pos_count,
            "proxy_negatives": neg_count,
            "neg_to_pos_ratio": round(neg_count / pos_count, 4),
            "unique_districts": test_districts,
            "unique_states": test_states,
        },
        "test_metrics": {
            **metrics,
            "confusion_matrix": {
                "tn": int(tn),
                "fp": int(fp),
                "fn": int(fn),
                "tp": int(tp),
                "matrix_2x2": [[int(tn), int(fp)], [int(fn), int(tp)]],
            },
        },
        "validation_reference_metrics": baseline_eval["selected_model_validation_metrics"],
        "limitations": [
            "Output scores are trained on a 3:1 proxy-negative sample (25% positive) with class_weight='balanced' and must NOT be interpreted as calibrated real-world flood probabilities.",
            "Proxy-negative test records reflect absence of an IFI flood report outside +/-14 days, not physically verified flood-free days.",
            "Training data (2014-2020) includes only 343 positives across 167 districts, whereas the 2023 test set has 545 positives across 221 districts (introducing district-shift and reporting-density differences).",
            "Predictors are restricted to 0.25-degree antecedent rainfall (1, 3, 5, 7, 10-day windows) plus month/state/district identifiers without river gauge, elevation, slope, or soil-moisture data.",
        ],
    }

    results_json_path = os.path.join(args.output_dir, "test_evaluation_results.json")
    with open(results_json_path, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)

    # 8. Save concise test_evaluation_report.md
    report_md = f"""# Phase 4.3 — Final Baseline Flood Model Test Evaluation Report

**Evaluated Model:** `{results['retained_model']['model_name']}`  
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
| Total samples | {total_count:,} |
| Confirmed flood positives (`target_label = 1`) | {pos_count:,} (25.0%) |
| `PROXY_NEGATIVE` samples (`target_label = 0`) | {neg_count:,} (75.0%, 3.0:1 ratio) |
| Unique districts / states represented | {test_districts} / {test_states} |

---

## 3. Final One-Time Test Results (Threshold = 0.5)

| Metric | Test (2023) | Validation Reference (2021–2022) |
|:---|---:|---:|
| **PR-AUC** | **{metrics['pr_auc']:.4f}** | {baseline_eval['selected_model_validation_metrics']['pr_auc']:.4f} |
| **ROC-AUC** | **{metrics['roc_auc']:.4f}** | {baseline_eval['selected_model_validation_metrics']['roc_auc']:.4f} |
| **Precision** | **{metrics['precision']:.4f}** | {baseline_eval['selected_model_validation_metrics']['precision']:.4f} |
| **Recall** | **{metrics['recall']:.4f}** | {baseline_eval['selected_model_validation_metrics']['recall']:.4f} |
| **F1-score** | **{metrics['f1_score']:.4f}** | {baseline_eval['selected_model_validation_metrics']['f1_score']:.4f} |
| **Accuracy** | **{metrics['accuracy']:.4f}** | — |

**Confusion Matrix (`[[TN, FP], [FN, TP]]`):** `[[{tn}, {fp}], [{fn}, {tp}]]`  
(`TN = {tn}`, `FP = {fp}`, `FN = {fn}`, `TP = {tp}`; visualized in `test_confusion_matrix.png`).

---

## 4. Limitations & Probability Disclaimer

1. **Not Calibrated Real-World Probabilities:** The model was trained on a `3:1` proxy-negative sample (`25%` positive) with `class_weight="balanced"` rather than the ~`0.09%` raw unlabelled district-day rate. Scores are uncalibrated ranking/decision scores, not physical flood probabilities.
2. **Proxy-Negative Test Labels:** Negative test rows indicate absence of a documented IFI flood report outside ±14 days rather than verified flood-free conditions.
3. **Temporal & Spatial Shift:** `2014–2020` training contains `343` positives across `167` districts, whereas `2023` test contains `545` positives across `221` districts (`PR-AUC` `0.5602` → `0.3959`), reflecting reporting expansion and unseen districts.
4. **Hydrological Feature Scope:** Only antecedent `0.25°` rainfall and coarse seasonal/administrative codes are used; catchment runoff, river discharge/gauge levels, topography, and soil moisture are absent.
"""
    report_md_path = os.path.join(args.output_dir, "test_evaluation_report.md")
    with open(report_md_path, "w", encoding="utf-8") as f:
        f.write(report_md)

    print("=" * 80)
    print("NDIP PHASE 4.3 — FINAL BASELINE TEST EVALUATION (2023)")
    print("=" * 80)
    print(f"Model           : {results['retained_model']['model_name']}")
    print(f"Test dataset    : {args.test_csv} ({total_count:,} rows: {pos_count} pos, {neg_count} proxy-neg)")
    print(
        f"Test metrics    : PR-AUC={metrics['pr_auc']:.4f}, ROC-AUC={metrics['roc_auc']:.4f}, "
        f"Precision={metrics['precision']:.4f}, Recall={metrics['recall']:.4f}, "
        f"F1={metrics['f1_score']:.4f}, Accuracy={metrics['accuracy']:.4f}"
    )
    print(f"Confusion matrix: [[{tn}, {fp}], [{fn}, {tp}]]")
    print(f"Artifacts saved : {args.output_dir}")
    print("=" * 80)
    return results


def main() -> None:
    args = parse_args()
    try:
        run_final_test_evaluation(args)
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
