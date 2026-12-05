#!/usr/bin/env python3
"""
NDIP Phase 4 — Flood Risk Prediction: Baseline Model Training & Evaluation
===========================================================================
Trains and compares reproducible baseline classification models on the
chronologically split NDIP flood modeling datasets:
  - Train      : ai-service/data/processed/flood_train.csv (2014-2020)
  - Validation : ai-service/data/processed/flood_validation.csv (2021-2022)
  - Test       : ai-service/data/processed/flood_test.csv (2023)

Models compared:
  1. LogisticRegression (linear baseline)
  2. RandomForestClassifier
  3. HistGradientBoostingClassifier

Strict leakage & safety guarantees:
  - Uses only approved pre-event rainfall predictors (1, 3, 5, 7, 10-day windows)
    and seasonal/static geographic identifiers (`event_month`, `state_code`,
    `district_lgd_code`).
  - Explicitly rejects any leakage columns (`same_day_rainfall_r1_mm`, event IDs,
    post-event or label-source columns).
  - Selects the best model strictly on `flood_validation.csv` (by PR-AUC).
  - Evaluates the selected best model exactly once on `flood_test.csv`.
  - Saves model, standalone preprocessor, comparison table, evaluation metrics,
    permutation feature importance, and training metadata, then verifies
    reloading and feature-schema alignment.

Usage:
    python ai-service/src/modeling/train_baseline_models.py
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


NUMERIC_FEATURES = [
    "pre_event_rainfall_prev_1d_mm",
    "pre_event_rainfall_prev_3d_mm",
    "pre_event_rainfall_prev_5d_mm",
    "pre_event_rainfall_prev_7d_mm",
    "pre_event_rainfall_prev_10d_mm",
]

CATEGORICAL_FEATURES = [
    "event_month",
    "state_code",
    "district_lgd_code",
]

FEATURE_COLUMNS = NUMERIC_FEATURES + CATEGORICAL_FEATURES
TARGET_COLUMN = "target_label"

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
        description="Train and evaluate baseline flood classification models."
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
        "--test-csv",
        default=os.path.join(base_dir, "data", "processed", "flood_test.csv"),
        help="Path to flood_test.csv",
    )
    parser.add_argument(
        "--artifacts-dir",
        default=os.path.join(base_dir, "models", "baseline_flood_v1"),
        help="Directory to store trained model, preprocessor, and evaluation artifacts",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=42,
        help="Fixed random seed (default: 42)",
    )
    return parser.parse_args()


def load_split_dataframe(csv_path: str, expected_split: str) -> Tuple[pd.DataFrame, np.ndarray]:
    """Loads a split CSV, verifies schema, non-missing features, and split purity."""
    if not os.path.exists(csv_path):
        raise FileNotFoundError(f"Split CSV not found: {csv_path}")

    dtype_spec = {col: str for col in CATEGORICAL_FEATURES}
    df = pd.read_csv(csv_path, dtype=dtype_spec)

    if "split" in df.columns:
        splits = set(df["split"].astype(str).unique())
        if splits != {expected_split}:
            raise ValueError(f"Expected split='{expected_split}' in {csv_path}, found {splits}")

    missing_cols = [c for c in FEATURE_COLUMNS + [TARGET_COLUMN] if c not in df.columns]
    if missing_cols:
        raise ValueError(f"Missing required columns in {csv_path}: {missing_cols}")

    overlap = set(FEATURE_COLUMNS) & FORBIDDEN_LEAKAGE_COLUMNS
    if overlap:
        raise ValueError(f"Leakage columns detected in FEATURE_COLUMNS: {overlap}")

    X = df[FEATURE_COLUMNS].copy()
    for col in NUMERIC_FEATURES:
        X[col] = pd.to_numeric(X[col], errors="raise")
    for col in CATEGORICAL_FEATURES:
        X[col] = X[col].astype(str).str.strip()

    if X.isna().any().any():
        bad = X.columns[X.isna().any()].tolist()
        raise ValueError(f"Missing values detected in features {bad} in {csv_path}")

    y = df[TARGET_COLUMN].astype(int).to_numpy()
    if not set(np.unique(y)).issubset({0, 1}):
        raise ValueError(f"Unexpected target labels in {csv_path}: {np.unique(y)}")

    return X, y


def build_preprocessor() -> ColumnTransformer:
    """
    Constructs the explicit preprocessing pipeline:
      - Numeric pre-event rainfall windows: median imputation + StandardScaler
      - Categorical seasonal/spatial features: most-frequent imputation + OneHotEncoder(ignore unknown)
    """
    numeric_transformer = Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="median")),
            ("scaler", StandardScaler()),
        ]
    )
    categorical_transformer = Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="most_frequent")),
            ("onehot", OneHotEncoder(handle_unknown="ignore", sparse_output=False)),
        ]
    )
    return ColumnTransformer(
        transformers=[
            ("num", numeric_transformer, NUMERIC_FEATURES),
            ("cat", categorical_transformer, CATEGORICAL_FEATURES),
        ],
        remainder="drop",
    )


def compute_classification_metrics(y_true: np.ndarray, y_prob: np.ndarray, threshold: float = 0.5) -> Dict[str, Any]:
    """Computes standard binary classification and ranking metrics."""
    y_pred = (y_prob >= threshold).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()
    return {
        "threshold": threshold,
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 6),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 6),
        "f1_score": round(float(f1_score(y_true, y_pred, zero_division=0)), 6),
        "pr_auc": round(float(average_precision_score(y_true, y_prob)), 6),
        "roc_auc": round(float(roc_auc_score(y_true, y_prob)), 6),
        "confusion_matrix": {
            "tn": int(tn),
            "fp": int(fp),
            "fn": int(fn),
            "tp": int(tp),
            "matrix_2x2": [[int(tn), int(fp)], [int(fn), int(tp)]],
        },
        "support": {
            "positives": int((y_true == 1).sum()),
            "proxy_negatives": int((y_true == 0).sum()),
            "total": int(len(y_true)),
        },
    }


def get_candidate_models(seed: int) -> List[Tuple[str, str, Dict[str, Any], Any]]:
    """Defines reproducible candidate configurations across the 3 required model families."""
    candidates = []

    for c_val in (0.1, 1.0, 10.0):
        for cw in (None, "balanced"):
            cfg = {"C": c_val, "class_weight": cw, "max_iter": 2000, "random_state": seed}
            candidates.append((
                f"LogisticRegression(C={c_val}, class_weight={cw})",
                "LogisticRegression",
                cfg,
                LogisticRegression(**cfg),
            ))

    for max_depth in (6, 10, None):
        for cw in (None, "balanced"):
            cfg = {
                "n_estimators": 300,
                "max_depth": max_depth,
                "min_samples_leaf": 3,
                "class_weight": cw,
                "random_state": seed,
                "n_jobs": -1,
            }
            candidates.append((
                f"RandomForest(max_depth={max_depth}, class_weight={cw})",
                "RandomForestClassifier",
                cfg,
                RandomForestClassifier(**cfg),
            ))

    for lr in (0.03, 0.05, 0.1):
        for max_depth in (3, 5):
            for l2 in (0.0, 1.0):
                cfg = {
                    "learning_rate": lr,
                    "max_iter": 300,
                    "max_depth": max_depth,
                    "min_samples_leaf": 15,
                    "l2_regularization": l2,
                    "random_state": seed,
                }
                candidates.append((
                    f"HistGradientBoosting(lr={lr}, max_depth={max_depth}, l2={l2})",
                    "HistGradientBoostingClassifier",
                    cfg,
                    HistGradientBoostingClassifier(**cfg),
                ))

    return candidates


def train_and_evaluate(args: argparse.Namespace) -> Dict[str, Any]:
    start_time = datetime.now()
    os.makedirs(args.artifacts_dir, exist_ok=True)

    print("=" * 80)
    print("NDIP PHASE 4 — BASELINE FLOOD RISK MODEL TRAINING & EVALUATION")
    print("=" * 80)
    print(f"Train CSV      : {args.train_csv}")
    print(f"Validation CSV : {args.val_csv}")
    print(f"Test CSV       : {args.test_csv}")
    print(f"Artifacts Dir  : {args.artifacts_dir}")
    print(f"Random Seed    : {args.seed}")
    print("-" * 80)

    X_train, y_train = load_split_dataframe(args.train_csv, "train")
    X_val, y_val = load_split_dataframe(args.val_csv, "validation")
    X_test, y_test = load_split_dataframe(args.test_csv, "test")

    print(
        f"Loaded splits: train={len(X_train):,} (pos={(y_train == 1).sum()}), "
        f"val={len(X_val):,} (pos={(y_val == 1).sum()}), "
        f"test={len(X_test):,} (pos={(y_test == 1).sum()})"
    )

    candidates = get_candidate_models(args.seed)
    comparison_rows: List[Dict[str, Any]] = []
    trained_pipelines: Dict[str, Pipeline] = {}

    for model_label, family, params, estimator in candidates:
        pipeline = Pipeline(
            steps=[
                ("preprocessor", build_preprocessor()),
                ("classifier", estimator),
            ]
        )
        pipeline.fit(X_train, y_train)
        val_probs = pipeline.predict_proba(X_val)[:, 1]
        val_metrics = compute_classification_metrics(y_val, val_probs, threshold=0.5)

        trained_pipelines[model_label] = pipeline
        comparison_rows.append({
            "model_name": model_label,
            "model_family": family,
            "params_json": json.dumps(params),
            "val_pr_auc": val_metrics["pr_auc"],
            "val_roc_auc": val_metrics["roc_auc"],
            "val_f1_score": val_metrics["f1_score"],
            "val_precision": val_metrics["precision"],
            "val_recall": val_metrics["recall"],
            "val_tn": val_metrics["confusion_matrix"]["tn"],
            "val_fp": val_metrics["confusion_matrix"]["fp"],
            "val_fn": val_metrics["confusion_matrix"]["fn"],
            "val_tp": val_metrics["confusion_matrix"]["tp"],
        })

    # Rank strictly by validation PR-AUC (primary), then ROC-AUC, then F1
    comparison_rows.sort(
        key=lambda r: (r["val_pr_auc"], r["val_roc_auc"], r["val_f1_score"]),
        reverse=True,
    )

    best_entry = comparison_rows[0]
    best_name = best_entry["model_name"]
    best_pipeline = trained_pipelines[best_name]

    # Best representative per model family for clean reporting
    best_by_family: Dict[str, Dict[str, Any]] = {}
    for row in comparison_rows:
        fam = row["model_family"]
        if fam not in best_by_family:
            best_by_family[fam] = row

    print("-" * 80)
    print("Best validation result per model family (ranked by PR-AUC):")
    for fam in ("HistGradientBoostingClassifier", "RandomForestClassifier", "LogisticRegression"):
        if fam in best_by_family:
            r = best_by_family[fam]
            print(
                f"  {r['model_name']:56s} | PR-AUC={r['val_pr_auc']:.4f} "
                f"ROC-AUC={r['val_roc_auc']:.4f} F1={r['val_f1_score']:.4f} "
                f"P={r['val_precision']:.4f} R={r['val_recall']:.4f}"
            )
    print(f"Selected best model (via validation): {best_name}")

    # Single final evaluation on test set (never used for selection/tuning)
    test_probs = best_pipeline.predict_proba(X_test)[:, 1]
    test_metrics = compute_classification_metrics(y_test, test_probs, threshold=0.5)
    val_best_probs = best_pipeline.predict_proba(X_val)[:, 1]
    val_best_metrics = compute_classification_metrics(y_val, val_best_probs, threshold=0.5)

    print("-" * 80)
    print(
        f"FINAL TEST EVALUATION ({best_name}): "
        f"PR-AUC={test_metrics['pr_auc']:.4f}, ROC-AUC={test_metrics['roc_auc']:.4f}, "
        f"F1={test_metrics['f1_score']:.4f}, Precision={test_metrics['precision']:.4f}, "
        f"Recall={test_metrics['recall']:.4f}, CM={test_metrics['confusion_matrix']['matrix_2x2']}"
    )

    # Feature importance on validation set using permutation importance over raw input columns
    print("Computing permutation feature importance on validation set...")
    perm = permutation_importance(
        best_pipeline,
        X_val,
        y_val,
        scoring="average_precision",
        n_repeats=20,
        random_state=args.seed,
        n_jobs=-1,
    )
    fi_rows = []
    for idx, col in enumerate(FEATURE_COLUMNS):
        fi_rows.append({
            "feature": col,
            "feature_group": "pre_event_rainfall" if col in NUMERIC_FEATURES else "seasonal_or_spatial",
            "importance_mean_pr_auc_drop": round(float(perm.importances_mean[idx]), 6),
            "importance_std": round(float(perm.importances_std[idx]), 6),
        })
    fi_rows.sort(key=lambda r: r["importance_mean_pr_auc_drop"], reverse=True)

    # Save artifacts
    model_path = os.path.join(args.artifacts_dir, "flood_baseline_model.joblib")
    preprocessor_path = os.path.join(args.artifacts_dir, "flood_preprocessor.joblib")
    comparison_path = os.path.join(args.artifacts_dir, "validation_model_comparison.csv")
    fi_path = os.path.join(args.artifacts_dir, "feature_importance.csv")
    eval_path = os.path.join(args.artifacts_dir, "evaluation_results.json")
    meta_path = os.path.join(args.artifacts_dir, "training_metadata.json")

    joblib.dump(best_pipeline, model_path)
    joblib.dump(best_pipeline.named_steps["preprocessor"], preprocessor_path)
    pd.DataFrame(comparison_rows).to_csv(comparison_path, index=False)
    pd.DataFrame(fi_rows).to_csv(fi_path, index=False)

    # Reload verification & schema check
    reloaded_model = joblib.load(model_path)
    reloaded_prep = joblib.load(preprocessor_path)
    if list(reloaded_model.feature_names_in_) != FEATURE_COLUMNS:
        raise AssertionError(
            f"Reloaded feature schema mismatch: {list(reloaded_model.feature_names_in_)} != {FEATURE_COLUMNS}"
        )
    reloaded_probs = reloaded_model.predict_proba(X_test)[:, 1]
    if not np.allclose(test_probs, reloaded_probs, atol=1e-12):
        raise AssertionError("Reloaded model predictions diverged from trained model predictions!")

    transformed_feature_names = reloaded_prep.get_feature_names_out().tolist()

    evaluation_results = {
        "selected_model": {
            "model_name": best_name,
            "model_family": best_entry["model_family"],
            "params": json.loads(best_entry["params_json"]),
            "selection_criterion": "Validation PR-AUC (average_precision_score)",
        },
        "validation_best_per_family": best_by_family,
        "selected_model_validation_metrics": val_best_metrics,
        "selected_model_final_test_metrics": test_metrics,
        "feature_importance_validation_pr_auc_drop": fi_rows,
        "probability_caveat": (
            "Model scores are trained on a 3:1 proxy-negative sampled dataset (25% positive) rather than "
            "the ~0.09% natural unlabelled rate and must NOT be interpreted directly as calibrated real-world flood probabilities."
        ),
    }
    with open(eval_path, "w", encoding="utf-8") as f:
        json.dump(evaluation_results, f, indent=2)

    training_metadata = {
        "pipeline_name": "NDIP Flood Risk Prediction Baseline Training",
        "version": "1.0.0",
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
            "test_csv": os.path.abspath(args.test_csv),
            "train_rows": int(len(X_train)),
            "val_rows": int(len(X_val)),
            "test_rows": int(len(X_test)),
        },
        "features": {
            "input_feature_columns": FEATURE_COLUMNS,
            "numeric_features": NUMERIC_FEATURES,
            "categorical_features": CATEGORICAL_FEATURES,
            "transformed_feature_count": len(transformed_feature_names),
            "excluded_leakage_columns": sorted(FORBIDDEN_LEAKAGE_COLUMNS),
        },
        "artifacts": {
            "model_joblib": os.path.abspath(model_path),
            "preprocessor_joblib": os.path.abspath(preprocessor_path),
            "validation_comparison_csv": os.path.abspath(comparison_path),
            "feature_importance_csv": os.path.abspath(fi_path),
            "evaluation_results_json": os.path.abspath(eval_path),
        },
        "verification": {
            "model_reload_check_passed": True,
            "feature_schema_match_passed": True,
            "zero_leakage_features_verified": True,
            "test_evaluated_once_only": True,
        },
    }
    with open(meta_path, "w", encoding="utf-8") as f:
        json.dump(training_metadata, f, indent=2)

    print(f"Saved model & artifacts to: {args.artifacts_dir}")
    print("Reload & feature-schema verification PASSED!")
    print("=" * 80)
    return evaluation_results


def main() -> None:
    args = parse_args()
    try:
        train_and_evaluate(args)
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
