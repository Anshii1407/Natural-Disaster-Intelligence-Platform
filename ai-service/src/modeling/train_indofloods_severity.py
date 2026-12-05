#!/usr/bin/env python3
"""
NDIP Phase 4 — Simplified INDOFLOODS Flood Severity Classification Pipeline
===========================================================================
Trains, evaluates, and exports a real-data conditional flood severity model
("Flood" = 0 vs. "Severe Flood" = 1) using INDOFLOODS datasets:
  - ai-service/data/raw/floodevents_indofloods.csv
  - ai-service/data/raw/precipitation_variables_indofloods.csv

Key Design & Integrity Guarantees:
  - Uses actual INDOFLOODS labels without fabrication or modification.
  - Conditional severity framing: predicts severity GIVEN a documented flood event,
    not whether flooding will occur on arbitrary non-flood days.
  - Strictly excludes all post-event/hydrological leakage columns (peak stage,
    peak discharge, flood volume, event duration, time to peak, recession time).
  - Maps pre-event precipitation windows (T1d, T3d, T5d, T7d, T10d) + event_month
    to exact API-compatible column names (`pre_event_rainfall_prev_{1,3,5,7,10}d_mm`).
  - Splits strictly by `GaugeID` via StratifiedGroupKFold so records from the same
    river gauge never leak between train and test sets.
  - Selects the best model strictly by measured 4-fold inner group CV F1-score on
    the training split, then evaluates once on the held-out unseen-gauge test split.
  - Computes real model-derived feature importances (standardized coefficients /
    tree importances + held-out permutation importance); zero fabricated SHAP.

Usage:
    python ai-service/src/modeling/train_indofloods_severity.py
"""

import argparse
import json
import os
from datetime import datetime, timezone
from typing import Any, Dict, List, Tuple

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import RandomForestClassifier
from sklearn.impute import SimpleImputer
from sklearn.inspection import permutation_importance
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import FunctionTransformer, OneHotEncoder, StandardScaler
from sklearn.tree import DecisionTreeClassifier


NUMERIC_FEATURES: List[str] = [
    "pre_event_rainfall_prev_1d_mm",
    "pre_event_rainfall_prev_3d_mm",
    "pre_event_rainfall_prev_5d_mm",
    "pre_event_rainfall_prev_7d_mm",
    "pre_event_rainfall_prev_10d_mm",
]

CATEGORICAL_FEATURES: List[str] = ["event_month"]
FEATURE_COLUMNS: List[str] = NUMERIC_FEATURES + CATEGORICAL_FEATURES
TARGET_COLUMN: str = "target_severity"
TARGET_MAPPING: Dict[str, int] = {"Flood": 0, "Severe Flood": 1}

INDOFLOODS_TO_API_RAIN_MAP: Dict[str, str] = {
    "T1d": "pre_event_rainfall_prev_1d_mm",
    "T3d": "pre_event_rainfall_prev_3d_mm",
    "T5d": "pre_event_rainfall_prev_5d_mm",
    "T7d": "pre_event_rainfall_prev_7d_mm",
    "T10d": "pre_event_rainfall_prev_10d_mm",
}

FORBIDDEN_LEAKAGE_COLUMNS = {
    "Peak Flood Level (m)",
    "Peak FL Date",
    "Num Peak FL",
    "Peak Discharge Q (cumec)",
    "Peak Discharge Date",
    "Flood Volume (cumec)",
    "Event Duration (days)",
    "Time to Peak (days)",
    "Recession Time (day)",
    "End Date",
    "Flood Type",
    "EventID",
    "GaugeID",
    "Start Date",
    "target_severity",
}


def parse_args() -> argparse.Namespace:
    base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    parser = argparse.ArgumentParser(description="Train INDOFLOODS flood severity model.")
    parser.add_argument(
        "--events-csv",
        type=str,
        default=os.path.join(base_dir, "data", "raw", "floodevents_indofloods.csv"),
    )
    parser.add_argument(
        "--precip-csv",
        type=str,
        default=os.path.join(base_dir, "data", "raw", "precipitation_variables_indofloods.csv"),
    )
    parser.add_argument(
        "--processed-out",
        type=str,
        default=os.path.join(base_dir, "data", "processed", "indofloods_severity_dataset.csv"),
    )
    parser.add_argument(
        "--output-dir",
        type=str,
        default=os.path.join(base_dir, "trained_models", "indofloods_severity_v1"),
    )
    parser.add_argument("--random-state", type=int, default=42)
    return parser.parse_args()


def load_and_prepare_dataset(events_csv: str, precip_csv: str) -> Tuple[pd.DataFrame, Dict[str, Any]]:
    """Loads, merges on EventID, enforces schema & anti-leakage checks, and prepares features."""
    if not os.path.exists(events_csv):
        raise FileNotFoundError(f"INDOFLOODS events dataset not found: {events_csv}")
    if not os.path.exists(precip_csv):
        raise FileNotFoundError(f"INDOFLOODS precipitation dataset not found: {precip_csv}")

    fe = pd.read_csv(events_csv)
    pr = pd.read_csv(precip_csv)

    if fe["EventID"].duplicated().any() or pr["EventID"].duplicated().any():
        raise ValueError("Duplicate EventID values detected in raw INDOFLOODS inputs.")

    merged = fe.merge(pr, on="EventID", how="inner", validate="one_to_one")
    if len(merged) != len(fe) or len(merged) != len(pr):
        raise ValueError(
            f"EventID merge mismatch: fe={len(fe)}, pr={len(pr)}, merged={len(merged)}"
        )

    # Validate target labels without altering documented categories
    unexpected_labels = set(merged["Flood Type"].dropna().unique()) - set(TARGET_MAPPING.keys())
    if unexpected_labels or merged["Flood Type"].isna().any():
        raise ValueError(f"Unexpected or missing Flood Type values: {unexpected_labels}")

    merged["GaugeID"] = merged["EventID"].astype(str).str.rsplit("-", n=1).str[0]
    merged["start_date_parsed"] = pd.to_datetime(merged["Start Date"], errors="raise")
    merged["event_year"] = merged["start_date_parsed"].dt.year.astype(int)
    merged["event_month"] = merged["start_date_parsed"].dt.month.astype(int).astype(str)
    merged[TARGET_COLUMN] = merged["Flood Type"].map(TARGET_MAPPING).astype(int)

    merged = merged.rename(columns=INDOFLOODS_TO_API_RAIN_MAP)

    # Validate pre-event rainfall columns have finite non-negative values
    for col in NUMERIC_FEATURES:
        if merged[col].isna().any():
            raise ValueError(f"Missing values detected in required rainfall feature: {col}")
        if (merged[col] < 0).any():
            raise ValueError(f"Negative values detected in rainfall feature: {col}")

    # Assert zero leakage between chosen model features and forbidden post-event columns
    overlap = set(FEATURE_COLUMNS).intersection(FORBIDDEN_LEAKAGE_COLUMNS)
    if overlap:
        raise RuntimeError(f"Leakage columns detected in FEATURE_COLUMNS: {overlap}")

    dup_precip_vectors = int(merged.duplicated(subset=NUMERIC_FEATURES, keep=False).sum())
    dup_gauge_date = int(merged.duplicated(subset=["GaugeID", "Start Date"], keep=False).sum())
    zero_rain_10d = int((merged["pre_event_rainfall_prev_10d_mm"] == 0.0).sum())

    # Deduplicate exact identical (GaugeID, Start Date) if any exist (expected 0)
    if dup_gauge_date > 0:
        merged = merged.drop_duplicates(subset=["GaugeID", "Start Date"], keep="first").reset_index(drop=True)

    summary = {
        "raw_events_rows": int(len(fe)),
        "raw_precip_rows": int(len(pr)),
        "matched_event_rows": int(len(merged)),
        "unique_gauges": int(merged["GaugeID"].nunique()),
        "date_min": str(merged["start_date_parsed"].min().date()),
        "date_max": str(merged["start_date_parsed"].max().date()),
        "class_counts": {k: int((merged["Flood Type"] == k).sum()) for k in TARGET_MAPPING},
        "zero_10d_precip_events": zero_rain_10d,
        "identical_precip_profile_rows": dup_precip_vectors,
        "duplicate_gauge_start_date_rows": dup_gauge_date,
    }
    return merged, summary


def build_preprocessors() -> Tuple[ColumnTransformer, ColumnTransformer]:
    """Builds separate linear (log1p + scaled) and tree preprocessors over exact FEATURE_COLUMNS."""
    month_categories = [[str(m) for m in range(1, 13)]]

    pre_linear = ColumnTransformer(
        transformers=[
            (
                "num",
                Pipeline(
                    steps=[
                        ("imputer", SimpleImputer(strategy="median")),
                        ("log1p", FunctionTransformer(np.log1p, feature_names_out="one-to-one")),
                        ("scaler", StandardScaler()),
                    ]
                ),
                NUMERIC_FEATURES,
            ),
            (
                "cat",
                OneHotEncoder(handle_unknown="ignore", categories=month_categories, sparse_output=False),
                CATEGORICAL_FEATURES,
            ),
        ],
        remainder="drop",
    )

    pre_tree = ColumnTransformer(
        transformers=[
            ("num", SimpleImputer(strategy="median"), NUMERIC_FEATURES),
            (
                "cat",
                OneHotEncoder(handle_unknown="ignore", categories=month_categories, sparse_output=False),
                CATEGORICAL_FEATURES,
            ),
        ],
        remainder="drop",
    )
    return pre_linear, pre_tree


def build_candidate_models(random_state: int) -> List[Dict[str, Any]]:
    """Returns candidate pipelines for Logistic Regression, Random Forest, and Decision Tree."""
    def _lr_pipe() -> Pipeline:
        pre_lin, _ = build_preprocessors()
        return Pipeline(
            steps=[
                ("preprocessor", pre_lin),
                (
                    "classifier",
                    LogisticRegression(
                        C=0.05,
                        max_iter=1000,
                        class_weight="balanced",
                        random_state=random_state,
                    ),
                ),
            ]
        )

    def _rf_pipe() -> Pipeline:
        _, pre_tree = build_preprocessors()
        return Pipeline(
            steps=[
                ("preprocessor", pre_tree),
                (
                    "classifier",
                    RandomForestClassifier(
                        n_estimators=200,
                        max_depth=6,
                        min_samples_leaf=15,
                        class_weight="balanced",
                        random_state=random_state,
                    ),
                ),
            ]
        )

    def _dt_pipe() -> Pipeline:
        _, pre_tree = build_preprocessors()
        return Pipeline(
            steps=[
                ("preprocessor", pre_tree),
                (
                    "classifier",
                    DecisionTreeClassifier(
                        max_depth=4,
                        min_samples_leaf=20,
                        class_weight="balanced",
                        random_state=random_state,
                    ),
                ),
            ]
        )

    return [
        {
            "key": "logistic_regression",
            "display_name": "LogisticRegression(C=0.05, class_weight=balanced)",
            "factory": _lr_pipe,
        },
        {
            "key": "random_forest",
            "display_name": "RandomForestClassifier(n_estimators=200, max_depth=6, class_weight=balanced)",
            "factory": _rf_pipe,
        },
        {
            "key": "decision_tree",
            "display_name": "DecisionTreeClassifier(max_depth=4, class_weight=balanced)",
            "factory": _dt_pipe,
        },
    ]


def compute_classification_metrics(y_true: np.ndarray, y_pred: np.ndarray, y_score: np.ndarray) -> Dict[str, Any]:
    cm = confusion_matrix(y_true, y_pred, labels=[0, 1])
    tn, fp, fn, tp = (int(cm[0, 0]), int(cm[0, 1]), int(cm[1, 0]), int(cm[1, 1]))
    return {
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
        "f1_score": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "roc_auc": round(float(roc_auc_score(y_true, y_score)), 4),
        "confusion_matrix": {"tn": tn, "fp": fp, "fn": fn, "tp": tp},
        "support": {"flood_0": int((y_true == 0).sum()), "severe_flood_1": int((y_true == 1).sum())},
    }


def extract_model_explainability(
    fitted_pipeline: Pipeline,
    X_test: pd.DataFrame,
    y_test: np.ndarray,
    random_state: int,
) -> pd.DataFrame:
    """Extracts genuine model-derived feature importances (coefficients or Gini + permutation)."""
    preprocessor = fitted_pipeline.named_steps["preprocessor"]
    classifier = fitted_pipeline.named_steps["classifier"]

    transformed_names = list(preprocessor.get_feature_names_out())
    rows: List[Dict[str, Any]] = []

    if hasattr(classifier, "coef_"):
        coefs = classifier.coef_[0]
        for fname, coef_val in zip(transformed_names, coefs):
            rows.append(
                {
                    "feature": fname,
                    "importance_type": "standardized_log_odds_coef",
                    "value": round(float(coef_val), 6),
                    "abs_importance": round(float(abs(coef_val)), 6),
                    "direction": "increases_severe_flood_score" if coef_val >= 0 else "decreases_severe_flood_score",
                }
            )
    elif hasattr(classifier, "feature_importances_"):
        imps = classifier.feature_importances_
        for fname, imp_val in zip(transformed_names, imps):
            rows.append(
                {
                    "feature": fname,
                    "importance_type": "mean_decrease_impurity",
                    "value": round(float(imp_val), 6),
                    "abs_importance": round(float(abs(imp_val)), 6),
                    "direction": "non_directional_split_importance",
                }
            )

    # Also compute held-out permutation importance at raw input-feature level
    perm = permutation_importance(
        fitted_pipeline,
        X_test,
        y_test,
        scoring="f1",
        n_repeats=10,
        random_state=random_state,
    )
    for col, mean_imp, std_imp in zip(X_test.columns, perm.importances_mean, perm.importances_std):
        rows.append(
            {
                "feature": col,
                "importance_type": "heldout_permutation_f1",
                "value": round(float(mean_imp), 6),
                "abs_importance": round(float(abs(mean_imp)), 6),
                "direction": f"std={round(float(std_imp), 6)}",
            }
        )

    imp_df = pd.DataFrame(rows).sort_values(by=["importance_type", "abs_importance"], ascending=[True, False])
    return imp_df.reset_index(drop=True)


def run_training_pipeline(args: argparse.Namespace) -> Dict[str, Any]:
    df, data_summary = load_and_prepare_dataset(args.events_csv, args.precip_csv)

    X = df[FEATURE_COLUMNS].copy()
    y = df[TARGET_COLUMN].values
    groups = df["GaugeID"].values

    # Outer split: 80% gauges train / 20% unseen gauges held-out test via StratifiedGroupKFold
    outer_sgkf = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=args.random_state)
    train_idx, test_idx = next(outer_sgkf.split(X, y, groups))

    train_gauges = set(groups[train_idx])
    test_gauges = set(groups[test_idx])
    assert train_gauges.isdisjoint(test_gauges), "Gauge overlap detected between train and test splits!"

    df["split"] = "train"
    df.loc[df.index[test_idx], "split"] = "test"

    os.makedirs(os.path.dirname(args.processed_out), exist_ok=True)
    processed_cols = [
        "EventID",
        "GaugeID",
        "Start Date",
        "event_year",
        "Flood Type",
        TARGET_COLUMN,
        "split",
    ] + FEATURE_COLUMNS
    df[processed_cols].to_csv(args.processed_out, index=False)

    X_train, y_train, groups_train = X.iloc[train_idx], y[train_idx], groups[train_idx]
    X_test, y_test = X.iloc[test_idx], y[test_idx]

    # Inner 4-fold group CV on X_train for unbiased model selection
    inner_sgkf = StratifiedGroupKFold(n_splits=4, shuffle=True, random_state=args.random_state)
    candidates = build_candidate_models(args.random_state)

    comparison_rows: List[Dict[str, Any]] = []
    fitted_models: Dict[str, Pipeline] = {}

    for cand in candidates:
        fold_metrics: List[Dict[str, Any]] = []
        for f_tr, f_val in inner_sgkf.split(X_train, y_train, groups_train):
            pipe_cv = cand["factory"]()
            pipe_cv.fit(X_train.iloc[f_tr], y_train[f_tr])
            val_prob = pipe_cv.predict_proba(X_train.iloc[f_val])[:, 1]
            val_pred = (val_prob >= 0.5).astype(int)
            fold_metrics.append(compute_classification_metrics(y_train[f_val], val_pred, val_prob))

        # Fit once on full train_idx and evaluate on untouched test_idx for exact reported metrics
        final_pipe = cand["factory"]()
        final_pipe.fit(X_train, y_train)
        fitted_models[cand["key"]] = final_pipe

        test_prob = final_pipe.predict_proba(X_test)[:, 1]
        test_pred = (test_prob >= 0.5).astype(int)
        test_m = compute_classification_metrics(y_test, test_pred, test_prob)

        comparison_rows.append(
            {
                "model_key": cand["key"],
                "model_name": cand["display_name"],
                "cv_mean_accuracy": round(float(np.mean([m["accuracy"] for m in fold_metrics])), 4),
                "cv_mean_precision": round(float(np.mean([m["precision"] for m in fold_metrics])), 4),
                "cv_mean_recall": round(float(np.mean([m["recall"] for m in fold_metrics])), 4),
                "cv_mean_f1": round(float(np.mean([m["f1_score"] for m in fold_metrics])), 4),
                "cv_mean_roc_auc": round(float(np.mean([m["roc_auc"] for m in fold_metrics])), 4),
                "test_accuracy": test_m["accuracy"],
                "test_precision": test_m["precision"],
                "test_recall": test_m["recall"],
                "test_f1": test_m["f1_score"],
                "test_roc_auc": test_m["roc_auc"],
                "test_tn": test_m["confusion_matrix"]["tn"],
                "test_fp": test_m["confusion_matrix"]["fp"],
                "test_fn": test_m["confusion_matrix"]["fn"],
                "test_tp": test_m["confusion_matrix"]["tp"],
            }
        )

    # Select winning model strictly by inner 4-fold group CV F1-score, tie-breaking on CV ROC-AUC
    comparison_df = pd.DataFrame(comparison_rows).sort_values(
        by=["cv_mean_f1", "cv_mean_roc_auc"], ascending=[False, False]
    ).reset_index(drop=True)

    best_row = comparison_df.iloc[0].to_dict()
    best_key = best_row["model_key"]
    best_pipeline = fitted_models[best_key]

    os.makedirs(args.output_dir, exist_ok=True)
    model_path = os.path.join(args.output_dir, "flood_severity_model.joblib")
    preprocessor_path = os.path.join(args.output_dir, "flood_severity_preprocessor.joblib")
    comparison_csv_path = os.path.join(args.output_dir, "model_comparison.csv")
    feature_imp_csv_path = os.path.join(args.output_dir, "feature_importance.csv")
    feature_imp_json_path = os.path.join(args.output_dir, "feature_importance.json")
    eval_json_path = os.path.join(args.output_dir, "evaluation_results.json")
    metadata_json_path = os.path.join(args.output_dir, "training_metadata.json")

    joblib.dump(best_pipeline, model_path)
    joblib.dump(best_pipeline.named_steps["preprocessor"], preprocessor_path)
    comparison_df.to_csv(comparison_csv_path, index=False)

    imp_df = extract_model_explainability(best_pipeline, X_test, y_test, args.random_state)
    imp_df.to_csv(feature_imp_csv_path, index=False)
    with open(feature_imp_json_path, "w", encoding="utf-8") as f:
        json.dump(imp_df.to_dict(orient="records"), f, indent=2)

    eval_payload = {
        "pipeline_name": "indofloods_severity_v1",
        "task_definition": "Conditional flood severity classification given a documented flood event (Flood=0 vs Severe Flood=1).",
        "selected_model": {
            "model_key": best_key,
            "model_name": best_row["model_name"],
            "selection_criterion": "Highest 4-fold StratifiedGroupKFold (GaugeID) inner CV F1-score (tie-break ROC-AUC).",
            "decision_threshold": 0.5,
            "probability_calibrated": False,
        },
        "split_summary": {
            "strategy": "StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=42) grouped by GaugeID",
            "train_rows": int(len(X_train)),
            "train_gauges": int(len(train_gauges)),
            "train_severe_rate": round(float(y_train.mean()), 4),
            "test_rows": int(len(X_test)),
            "test_gauges": int(len(test_gauges)),
            "test_severe_rate": round(float(y_test.mean()), 4),
        },
        "model_comparison": comparison_rows,
        "heldout_test_metrics": {
            "accuracy": best_row["test_accuracy"],
            "precision": best_row["test_precision"],
            "recall": best_row["test_recall"],
            "f1_score": best_row["test_f1"],
            "roc_auc": best_row["test_roc_auc"],
            "confusion_matrix": {
                "tn": int(best_row["test_tn"]),
                "fp": int(best_row["test_fp"]),
                "fn": int(best_row["test_fn"]),
                "tp": int(best_row["test_tp"]),
            },
        },
    }
    with open(eval_json_path, "w", encoding="utf-8") as f:
        json.dump(eval_payload, f, indent=2)

    metadata_payload = {
        "pipeline_name": "indofloods_severity_v1",
        "created_at_utc": datetime.now(timezone.utc).isoformat(),
        "sklearn_version": sklearn.__version__,
        "dataset_summary": data_summary,
        "target": {
            "source_column": "Flood Type",
            "encoded_column": TARGET_COLUMN,
            "mapping": TARGET_MAPPING,
            "conditional_scope": "Conditional on a documented flood event at a CWC river gauge.",
        },
        "features": {
            "input_feature_columns": FEATURE_COLUMNS,
            "numeric_features": NUMERIC_FEATURES,
            "categorical_features": CATEGORICAL_FEATURES,
            "source_column_mapping": INDOFLOODS_TO_API_RAIN_MAP,
            "excluded_leakage_columns": sorted(FORBIDDEN_LEAKAGE_COLUMNS),
        },
        "limitations": [
            "Predicts conditional severity (Flood vs Severe Flood) given a documented flood event; not a zero-vs-flood occurrence forecaster.",
            "Trained on 155 CWC river gauge basins in INDOFLOODS; no gauge-to-LGD-district coordinates exist in the dataset.",
            "Pre-event rainfall alone has moderate discriminative power across unseen gauges because Flood vs Severe Flood depends on basin-specific danger-level stage thresholds and geomorphology.",
            "Output scores from class_weight='balanced' models are uncalibrated decision scores, NOT calibrated real-world probabilities.",
        ],
    }
    with open(metadata_json_path, "w", encoding="utf-8") as f:
        json.dump(metadata_payload, f, indent=2)

    # Verify reload parity on test set
    reloaded = joblib.load(model_path)
    np.testing.assert_allclose(
        reloaded.predict_proba(X_test)[:, 1],
        best_pipeline.predict_proba(X_test)[:, 1],
        atol=1e-9,
    )

    return eval_payload


def main() -> None:
    args = parse_args()
    eval_payload = run_training_pipeline(args)
    print(json.dumps(eval_payload, indent=2))


if __name__ == "__main__":
    main()
