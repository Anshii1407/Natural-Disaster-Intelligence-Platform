#!/usr/bin/env python3
"""
NDIP Phase 4.2 — Controlled Flood Prediction Model Improvement Experiment
=========================================================================
Conducts a controlled, leakage-free experiment comparing engineered pre-event
rainfall & seasonal features across:
  1. LogisticRegression
  2. RandomForestClassifier
  3. HistGradientBoostingClassifier

Strict Experimental Discipline:
  - Trains exclusively on `flood_train.csv` (2014-2020).
  - Selects models and inspects permutation importance strictly on
    `flood_validation.csv` (2021-2022).
  - Does NOT touch `flood_test.csv` (2023) during feature selection, tuning,
    thresholding, or model selection.
  - Compares validation results directly against the preserved original baseline
    (`ai-service/models/baseline_flood_v1/evaluation_results.json`) and retains
    the baseline if gains are marginal (< +0.005 PR-AUC).
  - Saves all artifacts to a separate directory (`ai-service/models/improved_flood_v2/`).

Usage:
    python ai-service/src/modeling/train_improved_models.py
"""

import argparse
import json
import os
import sys
from datetime import datetime
from typing import Any, Dict, List, Tuple

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.inspection import permutation_importance
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from feature_engineering import (
    COMPACT_LOG1P_NUMERIC_FEATURES,
    FULL_ENGINEERED_NUMERIC_FEATURES,
    PreEventRainfallFeatureEngineer,
    RAW_CATEGORICAL_FEATURES,
    RAW_INPUT_COLUMNS,
    RAW_NUMERIC_FEATURES,
)


TARGET_COLUMN = "target_label"
MIN_MEANINGFUL_PR_AUC_GAIN = 0.005

FORBIDDEN_LEAKAGE_COLUMNS = {
    "same_day_rainfall_r1_mm",
    "event_raw_row_id",
    "event_uei",
    "event_source",
    "event_mapping_tier",
    "event_mapping_confidence",
    "event_duplicate_status",
    "event_duplicate_group_id",
    "event_incident_count",
    "label_source",
    "label_provenance",
    "selection_reason",
    "sampling_stratum_tier",
    "sample_label_class",
    "target_label",
    "event_year",
    "event_day",
    "event_date",
}


def parse_args() -> argparse.Namespace:
    base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    parser = argparse.ArgumentParser(
        description="Phase 4.2 controlled flood model improvement experiment."
    )
    parser.add_argument(
        "--train-csv",
        default=os.path.join(base_dir, "data", "processed", "flood_train.csv"),
        help="Path to flood_train.csv",
    )
    parser.add_argument(
        "--val-csv",
        default=os.path.join(base_dir, "data", "processed", "flood_validation.csv"),
        help="Path to flood_validation.csv",
    )
    parser.add_argument(
        "--baseline-eval-json",
        default=os.path.join(base_dir, "models", "baseline_flood_v1", "evaluation_results.json"),
        help="Path to baseline_flood_v1 evaluation_results.json",
    )
    parser.add_argument(
        "--artifacts-dir",
        default=os.path.join(base_dir, "models", "improved_flood_v2"),
        help="Separate output directory preserving baseline_flood_v1",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=42,
        help="Fixed random seed (default: 42)",
    )
    return parser.parse_args()


def load_split(csv_path: str, expected_split: str) -> Tuple[pd.DataFrame, np.ndarray]:
    if not os.path.exists(csv_path):
        raise FileNotFoundError(f"Split CSV not found: {csv_path}")
    dtype_spec = {col: str for col in RAW_CATEGORICAL_FEATURES}
    df = pd.read_csv(csv_path, dtype=dtype_spec)
    if "split" in df.columns and set(df["split"].astype(str).unique()) != {expected_split}:
        raise ValueError(f"Split mismatch in {csv_path}")
    if set(RAW_INPUT_COLUMNS) & FORBIDDEN_LEAKAGE_COLUMNS:
        raise ValueError("Leakage column detected in RAW_INPUT_COLUMNS")

    X = df[RAW_INPUT_COLUMNS].copy()
    for col in RAW_NUMERIC_FEATURES:
        X[col] = pd.to_numeric(X[col], errors="raise")
    for col in RAW_CATEGORICAL_FEATURES:
        X[col] = X[col].astype(str).str.strip()
    if X.isna().any().any():
        raise ValueError(f"Missing values detected in {csv_path}")

    y = df[TARGET_COLUMN].astype(int).to_numpy()
    return X, y


def build_feature_pipeline(feature_mode: str, include_district_code: bool, scale_numeric: bool) -> Pipeline:
    """
    Constructs preprocessing pipeline:
      1. Deterministic pre-event feature engineering
      2. ColumnTransformer encoding numeric & categorical columns
    """
    num_cols = (
        list(COMPACT_LOG1P_NUMERIC_FEATURES)
        if feature_mode == "compact_log1p"
        else list(FULL_ENGINEERED_NUMERIC_FEATURES)
    )
    cat_cols = ["event_month", "state_code", "district_lgd_code"] if include_district_code else ["event_month", "state_code"]
    num_steps = [("imputer", SimpleImputer(strategy="median"))]
    if scale_numeric:
        num_steps.append(("scaler", StandardScaler()))

    ct = ColumnTransformer(
        transformers=[
            ("num", Pipeline(num_steps), num_cols),
            (
                "cat",
                Pipeline([
                    ("imputer", SimpleImputer(strategy="most_frequent")),
                    ("onehot", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
                ]),
                cat_cols,
            ),
        ],
        remainder="drop",
    )
    return Pipeline(
        steps=[
            ("feature_engineer", PreEventRainfallFeatureEngineer(feature_mode=feature_mode, include_district_code=include_district_code)),
            ("encoder", ct),
        ]
    )


def compute_metrics(y_true: np.ndarray, y_prob: np.ndarray, threshold: float = 0.5) -> Dict[str, Any]:
    y_pred = (y_prob >= threshold).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()
    return {
        "threshold": threshold,
        "pr_auc": round(float(average_precision_score(y_true, y_prob)), 6),
        "roc_auc": round(float(roc_auc_score(y_true, y_prob)), 6),
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 6),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 6),
        "f1_score": round(float(f1_score(y_true, y_pred, zero_division=0)), 6),
        "confusion_matrix": {
            "tn": int(tn),
            "fp": int(fp),
            "fn": int(fn),
            "tp": int(tp),
            "matrix_2x2": [[int(tn), int(fp)], [int(fn), int(tp)]],
        },
    }


def get_controlled_experiments(seed: int) -> List[Dict[str, Any]]:
    """Defines a disciplined, limited comparison across the 3 model families and feature scopes."""
    experiments: List[Dict[str, Any]] = []

    scopes = [
        ("compact_log1p", True, "compact_log1p+dist"),
        ("compact_log1p", False, "compact_log1p_state"),
        ("full", True, "full_eng+dist"),
    ]

    for feat_mode, include_dist, scope_label in scopes:
        # 1. Logistic Regression with engineered features
        for c_val in (0.05, 0.1, 0.5):
            cfg = {"C": c_val, "class_weight": "balanced", "max_iter": 2000, "random_state": seed}
            experiments.append({
                "name": f"LogReg[{scope_label}](C={c_val}, balanced)",
                "family": "LogisticRegression",
                "feature_mode": feat_mode,
                "feature_scope": scope_label,
                "include_district_code": include_dist,
                "scale_numeric": True,
                "params": cfg,
                "estimator": LogisticRegression(**cfg),
            })

        # 2. Random Forest with controlled depth and leaf size
        for max_depth, cw in [(6, "balanced"), (10, "balanced_subsample")]:
            cfg = {
                "n_estimators": 300,
                "max_depth": max_depth,
                "min_samples_leaf": 5,
                "max_features": "sqrt",
                "class_weight": cw,
                "random_state": seed,
                "n_jobs": -1,
            }
            experiments.append({
                "name": f"RandomForest[{scope_label}](depth={max_depth}, leaf=5, {cw})",
                "family": "RandomForestClassifier",
                "feature_mode": feat_mode,
                "feature_scope": scope_label,
                "include_district_code": include_dist,
                "scale_numeric": False,
                "params": cfg,
                "estimator": RandomForestClassifier(**cfg),
            })

        # 3. HistGradientBoostingClassifier with class_weight='balanced' and strong regularization
        for lr, depth, l2 in [(0.03, 3, 2.0), (0.03, 4, 5.0)]:
            cfg = {
                "learning_rate": lr,
                "max_iter": 200,
                "max_depth": depth,
                "min_samples_leaf": 25,
                "l2_regularization": l2,
                "class_weight": "balanced",
                "random_state": seed,
            }
            experiments.append({
                "name": f"HistGB[{scope_label}](lr={lr}, depth={depth}, l2={l2}, balanced)",
                "family": "HistGradientBoostingClassifier",
                "feature_mode": feat_mode,
                "feature_scope": scope_label,
                "include_district_code": include_dist,
                "scale_numeric": False,
                "params": cfg,
                "estimator": HistGradientBoostingClassifier(**cfg),
            })

    return experiments


def run_experiment(args: argparse.Namespace) -> Dict[str, Any]:
    start_time = datetime.now()
    os.makedirs(args.artifacts_dir, exist_ok=True)

    with open(args.baseline_eval_json, "r", encoding="utf-8") as f:
        baseline_eval = json.load(f)
    baseline_val = baseline_eval["selected_model_validation_metrics"]
    baseline_name = baseline_eval["selected_model"]["model_name"]

    X_train, y_train = load_split(args.train_csv, "train")
    X_val, y_val = load_split(args.val_csv, "validation")

    print("=" * 84)
    print("NDIP PHASE 4.2 — CONTROLLED FLOOD MODEL IMPROVEMENT EXPERIMENT")
    print("=" * 84)
    print(f"Train rows     : {len(X_train):,} (pos={(y_train == 1).sum()})")
    print(f"Val rows       : {len(X_val):,} (pos={(y_val == 1).sum()})")
    print(f"Baseline (val) : {baseline_name} | PR-AUC={baseline_val['pr_auc']:.4f}, Recall={baseline_val['recall']:.4f}")
    print("-" * 84)

    experiments = get_controlled_experiments(args.seed)
    comparison_rows: List[Dict[str, Any]] = []
    trained_pipelines: Dict[str, Pipeline] = {}

    for exp in experiments:
        prep = build_feature_pipeline(
            feature_mode=exp["feature_mode"],
            include_district_code=exp["include_district_code"],
            scale_numeric=exp["scale_numeric"],
        )
        pipe = Pipeline(steps=[("preprocessor", prep), ("classifier", exp["estimator"])])
        pipe.fit(X_train, y_train)
        val_probs = pipe.predict_proba(X_val)[:, 1]
        metrics = compute_metrics(y_val, val_probs, threshold=0.5)
        trained_pipelines[exp["name"]] = pipe

        comparison_rows.append({
            "model_name": exp["name"],
            "model_family": exp["family"],
            "feature_scope": exp["feature_scope"],
            "params_json": json.dumps(exp["params"]),
            "val_pr_auc": metrics["pr_auc"],
            "val_roc_auc": metrics["roc_auc"],
            "val_f1_score": metrics["f1_score"],
            "val_precision": metrics["precision"],
            "val_recall": metrics["recall"],
            "val_tn": metrics["confusion_matrix"]["tn"],
            "val_fp": metrics["confusion_matrix"]["fp"],
            "val_fn": metrics["confusion_matrix"]["fn"],
            "val_tp": metrics["confusion_matrix"]["tp"],
            "pr_auc_delta_vs_baseline": round(metrics["pr_auc"] - baseline_val["pr_auc"], 6),
        })

    comparison_rows.sort(
        key=lambda r: (r["val_pr_auc"], r["val_recall"], r["val_roc_auc"]),
        reverse=True,
    )

    best_by_family: Dict[str, Dict[str, Any]] = {}
    for r in comparison_rows:
        if r["model_family"] not in best_by_family:
            best_by_family[r["model_family"]] = r

    print("Best validation candidate per model family:")
    for fam in ("LogisticRegression", "RandomForestClassifier", "HistGradientBoostingClassifier"):
        r = best_by_family[fam]
        print(
            f"  {r['model_name']:56s} | PR-AUC={r['val_pr_auc']:.4f} ({r['pr_auc_delta_vs_baseline']:+.4f}) "
            f"ROC={r['val_roc_auc']:.4f} F1={r['val_f1_score']:.4f} P={r['val_precision']:.4f} R={r['val_recall']:.4f}"
        )

    best_exp = comparison_rows[0]
    best_name = best_exp["model_name"]
    best_pipe = trained_pipelines[best_name]
    pr_auc_gain = round(best_exp["val_pr_auc"] - baseline_val["pr_auc"], 6)
    beats_baseline_meaningfully = pr_auc_gain >= MIN_MEANINGFUL_PR_AUC_GAIN
    selection_decision = (
        f"SELECTED_IMPROVED_MODEL ({best_name}; +{pr_auc_gain:.4f} PR-AUC vs baseline)"
        if beats_baseline_meaningfully
        else f"RETAIN_ORIGINAL_BASELINE (best experiment delta {pr_auc_gain:+.4f} < +{MIN_MEANINGFUL_PR_AUC_GAIN:.3f} threshold)"
    )
    print("-" * 84)
    print(f"Selection decision: {selection_decision}")

    # Permutation importance on validation set across BOTH engineered features and raw input columns
    print("Computing validation permutation importance (PR-AUC drop)...")
    # 1. Raw input columns
    perm_raw = permutation_importance(
        best_pipe,
        X_val,
        y_val,
        scoring="average_precision",
        n_repeats=20,
        random_state=args.seed,
        n_jobs=-1,
    )
    raw_fi_rows = [
        {
            "feature": col,
            "level": "raw_input",
            "importance_mean_pr_auc_drop": round(float(perm_raw.importances_mean[i]), 6),
            "importance_std": round(float(perm_raw.importances_std[i]), 6),
        }
        for i, col in enumerate(RAW_INPUT_COLUMNS)
    ]

    # 2. Engineered columns (before one-hot encoding, so engineered signals are directly interpretable)
    fe_step = best_pipe.named_steps["preprocessor"].named_steps["feature_engineer"]
    X_val_eng = fe_step.transform(X_val)
    post_fe_pipe = Pipeline([
        ("encoder", best_pipe.named_steps["preprocessor"].named_steps["encoder"]),
        ("classifier", best_pipe.named_steps["classifier"]),
    ])
    perm_eng = permutation_importance(
        post_fe_pipe,
        X_val_eng,
        y_val,
        scoring="average_precision",
        n_repeats=20,
        random_state=args.seed,
        n_jobs=-1,
    )
    eng_fi_rows = [
        {
            "feature": col,
            "level": "engineered_feature",
            "importance_mean_pr_auc_drop": round(float(perm_eng.importances_mean[i]), 6),
            "importance_std": round(float(perm_eng.importances_std[i]), 6),
        }
        for i, col in enumerate(X_val_eng.columns)
    ]
    all_fi_rows = sorted(
        eng_fi_rows + raw_fi_rows,
        key=lambda r: (r["level"], -r["importance_mean_pr_auc_drop"]),
    )

    # Save artifacts in separate directory improved_flood_v2
    model_path = os.path.join(args.artifacts_dir, "flood_improved_model.joblib")
    prep_path = os.path.join(args.artifacts_dir, "flood_improved_preprocessor.joblib")
    feat_list_path = os.path.join(args.artifacts_dir, "feature_list.json")
    comp_path = os.path.join(args.artifacts_dir, "validation_model_comparison.csv")
    fi_path = os.path.join(args.artifacts_dir, "feature_importance.csv")
    eval_path = os.path.join(args.artifacts_dir, "evaluation_results.json")
    meta_path = os.path.join(args.artifacts_dir, "training_metadata.json")

    joblib.dump(best_pipe, model_path)
    joblib.dump(best_pipe.named_steps["preprocessor"], prep_path)
    pd.DataFrame(comparison_rows).to_csv(comp_path, index=False)
    pd.DataFrame(all_fi_rows).to_csv(fi_path, index=False)

    feature_list_doc = {
        "raw_input_columns": RAW_INPUT_COLUMNS,
        "selected_feature_mode": fe_step.feature_mode,
        "engineered_numeric_features": fe_step.numeric_output_columns_,
        "selected_categorical_features": fe_step.categorical_output_columns_,
        "encoded_feature_count": int(len(best_pipe.named_steps["preprocessor"].named_steps["encoder"].get_feature_names_out())),
        "excluded_leakage_columns": sorted(FORBIDDEN_LEAKAGE_COLUMNS),
    }
    with open(feat_list_path, "w", encoding="utf-8") as f:
        json.dump(feature_list_doc, f, indent=2)

    # Reload verification & schema check
    reloaded_pipe = joblib.load(model_path)
    reloaded_prep = joblib.load(prep_path)
    if list(reloaded_pipe.feature_names_in_) != RAW_INPUT_COLUMNS:
        raise AssertionError("Reloaded model feature schema mismatch!")
    if not np.allclose(best_pipe.predict_proba(X_val)[:, 1], reloaded_pipe.predict_proba(X_val)[:, 1], atol=1e-12):
        raise AssertionError("Reloaded model predictions diverged!")
    _ = reloaded_prep.transform(X_val.iloc[:5])

    val_best_metrics = compute_metrics(y_val, best_pipe.predict_proba(X_val)[:, 1], threshold=0.5)
    evaluation_results = {
        "baseline_reference": {
            "model_name": baseline_name,
            "validation_metrics": baseline_val,
        },
        "best_experiment_candidate": {
            "model_name": best_name,
            "model_family": best_exp["model_family"],
            "feature_scope": best_exp["feature_scope"],
            "params": json.loads(best_exp["params_json"]),
            "validation_metrics": val_best_metrics,
            "pr_auc_delta_vs_baseline": pr_auc_gain,
        },
        "selection_decision": selection_decision,
        "beats_baseline_meaningfully": beats_baseline_meaningfully,
        "min_meaningful_pr_auc_gain_threshold": MIN_MEANINGFUL_PR_AUC_GAIN,
        "test_set_used_for_selection": False,
        "validation_best_per_family": best_by_family,
        "feature_importance_engineered_top10": sorted(
            eng_fi_rows, key=lambda r: r["importance_mean_pr_auc_drop"], reverse=True
        )[:10],
        "feature_importance_raw_inputs": sorted(
            raw_fi_rows, key=lambda r: r["importance_mean_pr_auc_drop"], reverse=True
        ),
    }
    with open(eval_path, "w", encoding="utf-8") as f:
        json.dump(evaluation_results, f, indent=2)

    metadata = {
        "pipeline_name": "NDIP Phase 4.2 Flood Risk Model Improvement Experiment",
        "version": "2.0.0",
        "execution_timestamp": datetime.now().isoformat(),
        "execution_duration_seconds": round((datetime.now() - start_time).total_seconds(), 2),
        "library_versions": {
            "python": sys.version.split()[0],
            "scikit_learn": sklearn.__version__,
            "numpy": np.__version__,
            "pandas": pd.__version__,
            "joblib": joblib.__version__,
        },
        "random_seed": args.seed,
        "datasets": {
            "train_csv": os.path.abspath(args.train_csv),
            "val_csv": os.path.abspath(args.val_csv),
            "train_rows": int(len(X_train)),
            "val_rows": int(len(X_val)),
            "test_csv_touched": False,
        },
        "artifacts": {
            "model_joblib": os.path.abspath(model_path),
            "preprocessor_joblib": os.path.abspath(prep_path),
            "feature_list_json": os.path.abspath(feat_list_path),
            "validation_comparison_csv": os.path.abspath(comp_path),
            "feature_importance_csv": os.path.abspath(fi_path),
            "evaluation_results_json": os.path.abspath(eval_path),
        },
        "verification": {
            "model_reload_check_passed": True,
            "preprocessor_reload_check_passed": True,
            "raw_input_schema_exact_match": True,
            "test_set_not_used_in_experiment": True,
        },
    }
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(metadata, f, indent=2)

    print(f"Saved all experiment artifacts to: {args.artifacts_dir}")
    print("Model reload & schema verification PASSED!")
    print("=" * 84)
    return evaluation_results


def main() -> None:
    args = parse_args()
    try:
        run_experiment(args)
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
