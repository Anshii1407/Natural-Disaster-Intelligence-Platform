#!/usr/bin/env python3
"""
train_assam_48h_models.py
-------------------------
NDIP Phase 7 — Assam 48-Hour Early-Warning Binary Flood Model Training & Evaluation.

Strict Experimental Discipline:
- Reads ONLY `ai-service/data/processed/assam_binary_flood_dataset_48h.csv`.
- Preserves existing chronological splits:
    * Train      : 2018-2021 (20,210 rows)
    * Validation : 2022      ( 4,546 rows)
    * Final Test : 2023      ( 5,101 rows)
- Compares:
    * Logistic Regression (Standard & Class-Weighted)
    * Random Forest (Standard, Class-Weighted, Train-Fold Balanced)
    * Gradient Boosting (HistGradientBoosting & GradientBoosting: Standard,
      Class-Weighted / Positive-Weighted, Train-Fold Resampled)
- Compares Feature Sets:
    * `rainfall_only`       : 1/3/5/7d rainfall + month/season
    * `rainfall_plus_river` : rainfall + CWC river levels, margins & 1d/3d changes
- Uses ONLY train (2018-2021) + validation (2022) for preprocessing fits,
  hyperparameter selection, feature ablation, and alert threshold freezing.
  The 2023 test set is evaluated ONCE after freezing model & thresholds.
- Never modifies frontend, backend, APIs, existing 24h datasets, or legacy models.
  Saves all outputs separately under `ai-service/models/assam_binary_48h_v1/`.
"""

from __future__ import annotations

import argparse
import json
import os
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

import joblib
import numpy as np
import pandas as pd
import sklearn
from sklearn.base import BaseEstimator, TransformerMixin, clone
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import (
    GradientBoostingClassifier,
    HistGradientBoostingClassifier,
    RandomForestClassifier,
)
from sklearn.impute import SimpleImputer
from sklearn.inspection import permutation_importance
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    average_precision_score,
    confusion_matrix,
    f1_score,
    fbeta_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler
from sklearn.utils.class_weight import compute_sample_weight

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
AI_SERVICE_DIR = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))

DEFAULT_DATASET_PATH = os.path.join(
    AI_SERVICE_DIR, "data", "processed", "assam_binary_flood_dataset_48h.csv"
)
DEFAULT_OUT_DIR = os.path.join(AI_SERVICE_DIR, "models", "assam_binary_48h_v1")

TARGET_COL = "target_flood_48h"

RAINFALL_ONLY_NUMERIC = [
    "prediction_month",
    "rainfall_prev_1d_mm",
    "rainfall_prev_3d_mm",
    "rainfall_prev_5d_mm",
    "rainfall_prev_7d_mm",
]
RIVER_NUMERIC = [
    "district_thresholded_station_count",
    "stations_reporting_at_cutoff",
    "latest_riverlevel_lag_days",
    "latest_riverlevel_max_m",
    "latest_riverlevel_mean_m",
    "min_margin_to_warning_m",
    "min_margin_to_danger_m",
    "max_stage_prev_3d_margin_to_warning_m",
    "riverlevel_change_1d_m",
    "riverlevel_change_3d_m",
]
CATEGORICAL_COLS = ["season"]

RAINFALL_PLUS_RIVER_NUMERIC = RAINFALL_ONLY_NUMERIC + RIVER_NUMERIC


class CyclicalMonthAndLogTransformer(BaseEstimator, TransformerMixin):
    """
    Adds cyclical month encodings (sin/cos) and optional log1p rainfall transforms
    without touching target or post-cutoff fields.
    """

    def __init__(self, numeric_cols: List[str], categorical_cols: List[str]) -> None:
        self.numeric_cols = list(numeric_cols)
        self.categorical_cols = list(categorical_cols)
        self.output_numeric_cols_: List[str] = []

    def fit(self, X: pd.DataFrame, y: Any = None) -> "CyclicalMonthAndLogTransformer":
        self.output_numeric_cols_ = list(self.numeric_cols) + ["month_sin", "month_cos"]
        return self

    def transform(self, X: pd.DataFrame) -> pd.DataFrame:
        out = X[self.numeric_cols + self.categorical_cols].copy()
        angle = 2.0 * np.pi * (out["prediction_month"].astype(float) - 1.0) / 12.0
        out["month_sin"] = np.sin(angle)
        out["month_cos"] = np.cos(angle)
        return out


def build_preprocessor(
    numeric_cols: List[str],
    scale_numeric: bool,
    impute_median: bool = True,
) -> Pipeline:
    engineered_numeric = list(numeric_cols) + ["month_sin", "month_cos"]

    num_steps: List[Tuple[str, Any]] = []
    if impute_median:
        num_steps.append(("imputer", SimpleImputer(strategy="median", add_indicator=True)))
    if scale_numeric:
        num_steps.append(("scaler", StandardScaler()))

    num_pipe = Pipeline(num_steps) if num_steps else "passthrough"
    cat_pipe = OneHotEncoder(handle_unknown="ignore", sparse_output=False)

    col_tx = ColumnTransformer(
        transformers=[
            ("num", num_pipe, engineered_numeric),
            ("cat", cat_pipe, CATEGORICAL_COLS),
        ],
        remainder="drop",
    )
    return Pipeline(
        [
            ("fe", CyclicalMonthAndLogTransformer(numeric_cols, CATEGORICAL_COLS)),
            ("prep", col_tx),
        ]
    )


def compute_binary_metrics(
    y_true: np.ndarray,
    y_prob: np.ndarray,
    threshold: float,
) -> Dict[str, Any]:
    y_pred = (y_prob >= threshold).astype(int)
    tn, fp, fn, tp = confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()
    far = float(fp / (fp + tn)) if (fp + tn) > 0 else 0.0
    specificity = float(tn / (tn + fp)) if (tn + fp) > 0 else 0.0
    return {
        "threshold": round(float(threshold), 6),
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
        "f1": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "f2": round(float(fbeta_score(y_true, y_pred, beta=2.0, zero_division=0)), 4),
        "pr_auc": round(float(average_precision_score(y_true, y_prob)), 4),
        "roc_auc": round(float(roc_auc_score(y_true, y_prob)), 4),
        "false_alarm_rate": round(far, 5),
        "specificity": round(specificity, 5),
        "tn": int(tn),
        "fp": int(fp),
        "fn": int(fn),
        "tp": int(tp),
        "predicted_positives": int(tp + fp),
    }


def find_validation_thresholds(
    y_val: np.ndarray,
    prob_val: np.ndarray,
) -> Dict[str, float]:
    """
    Selects alert operating thresholds strictly from validation (2022) probabilities:
      - optimal_f1       : maximizes F1 on validation
      - high_recall_80   : highest threshold achieving >= 0.80 recall on validation
      - f2_balanced      : maximizes F2 (weights recall 2x over precision) on validation
      - default_0_50     : fixed 0.50 reference
    """
    candidates = np.unique(
        np.concatenate(
            [
                np.linspace(0.01, 0.99, 197),
                np.quantile(prob_val, np.linspace(0.5, 0.999, 120)),
            ]
        )
    )
    candidates = np.sort(np.clip(candidates, 1e-4, 1.0 - 1e-4))

    best_f1_thr, best_f1 = 0.5, -1.0
    best_f2_thr, best_f2 = 0.5, -1.0
    high_rec_thr = float(candidates[0])

    for thr in candidates:
        pred = (prob_val >= thr).astype(int)
        rec = recall_score(y_val, pred, zero_division=0)
        f1 = f1_score(y_val, pred, zero_division=0)
        f2 = fbeta_score(y_val, pred, beta=2.0, zero_division=0)
        if f1 > best_f1:
            best_f1 = f1
            best_f1_thr = float(thr)
        if f2 > best_f2:
            best_f2 = f2
            best_f2_thr = float(thr)
        if rec >= 0.80:
            high_rec_thr = float(thr)

    return {
        "optimal_f1": round(best_f1_thr, 6),
        "f2_balanced": round(best_f2_thr, 6),
        "high_recall_80": round(high_rec_thr, 6),
        "default_0_50": 0.5,
    }


def make_train_undersampled_indices(
    y_train: np.ndarray,
    neg_to_pos_ratio: int,
    seed: int = 42,
) -> np.ndarray:
    """
    Deterministic majority undersampling strictly inside training data/folds.
    Never touches validation or test partitions.
    """
    rng = np.random.RandomState(seed)
    pos_idx = np.where(y_train == 1)[0]
    neg_idx = np.where(y_train == 0)[0]
    target_neg = min(len(neg_idx), len(pos_idx) * neg_to_pos_ratio)
    sampled_neg = rng.choice(neg_idx, size=target_neg, replace=False)
    combined = np.concatenate([pos_idx, sampled_neg])
    rng.shuffle(combined)
    return combined


def build_candidate_specs() -> List[Dict[str, Any]]:
    """Returns candidate model specifications covering all required families & weighting."""
    return [
        # 1. Logistic Regression (Standard & Class-Weighted)
        {
            "model_name": "logreg_standard_C0.1",
            "family": "LogisticRegression",
            "weighting": "unweighted",
            "scale_numeric": True,
            "impute_median": True,
            "resampling": None,
            "estimator_fn": lambda: LogisticRegression(
                C=0.1, max_iter=1500, random_state=42
            ),
        },
        {
            "model_name": "logreg_standard_C1.0",
            "family": "LogisticRegression",
            "weighting": "unweighted",
            "scale_numeric": True,
            "impute_median": True,
            "resampling": None,
            "estimator_fn": lambda: LogisticRegression(
                C=1.0, max_iter=1500, random_state=42
            ),
        },
        {
            "model_name": "logreg_weighted_C0.1",
            "family": "LogisticRegression",
            "weighting": "class_weight=balanced",
            "scale_numeric": True,
            "impute_median": True,
            "resampling": None,
            "estimator_fn": lambda: LogisticRegression(
                C=0.1, max_iter=1500, class_weight="balanced", random_state=42
            ),
        },
        {
            "model_name": "logreg_weighted_C1.0",
            "family": "LogisticRegression",
            "weighting": "class_weight=balanced",
            "scale_numeric": True,
            "impute_median": True,
            "resampling": None,
            "estimator_fn": lambda: LogisticRegression(
                C=1.0, max_iter=1500, class_weight="balanced", random_state=42
            ),
        },
        # 2. Random Forest (Standard, Class-Weighted, Train-Only Undersampled)
        {
            "model_name": "rf_standard_d8",
            "family": "RandomForest",
            "weighting": "unweighted",
            "scale_numeric": False,
            "impute_median": True,
            "resampling": None,
            "estimator_fn": lambda: RandomForestClassifier(
                n_estimators=300,
                max_depth=8,
                min_samples_leaf=5,
                n_jobs=1,
                random_state=42,
            ),
        },
        {
            "model_name": "rf_weighted_d8",
            "family": "RandomForest",
            "weighting": "class_weight=balanced_subsample",
            "scale_numeric": False,
            "impute_median": True,
            "resampling": None,
            "estimator_fn": lambda: RandomForestClassifier(
                n_estimators=300,
                max_depth=8,
                min_samples_leaf=5,
                class_weight="balanced_subsample",
                n_jobs=1,
                random_state=42,
            ),
        },
        {
            "model_name": "rf_weighted_d6",
            "family": "RandomForest",
            "weighting": "class_weight=balanced",
            "scale_numeric": False,
            "impute_median": True,
            "resampling": None,
            "estimator_fn": lambda: RandomForestClassifier(
                n_estimators=300,
                max_depth=6,
                min_samples_leaf=8,
                class_weight="balanced",
                n_jobs=1,
                random_state=42,
            ),
        },
        {
            "model_name": "rf_train_undersampled_10to1",
            "family": "RandomForest",
            "weighting": "train_only_undersample_10to1",
            "scale_numeric": False,
            "impute_median": True,
            "resampling": ("undersample", 10),
            "estimator_fn": lambda: RandomForestClassifier(
                n_estimators=300,
                max_depth=8,
                min_samples_leaf=4,
                n_jobs=1,
                random_state=42,
            ),
        },
        # 3. Gradient Boosting (HistGradientBoosting & Classic GradientBoosting)
        {
            "model_name": "hgb_standard_d4",
            "family": "GradientBoosting",
            "weighting": "unweighted",
            "scale_numeric": False,
            "impute_median": True,
            "resampling": None,
            "estimator_fn": lambda: HistGradientBoostingClassifier(
                max_iter=200,
                max_depth=4,
                learning_rate=0.05,
                min_samples_leaf=20,
                l2_regularization=1.0,
                random_state=42,
            ),
        },
        {
            "model_name": "hgb_weighted_d4",
            "family": "GradientBoosting",
            "weighting": "class_weight=balanced",
            "scale_numeric": False,
            "impute_median": True,
            "resampling": None,
            "estimator_fn": lambda: HistGradientBoostingClassifier(
                max_iter=200,
                max_depth=4,
                learning_rate=0.05,
                min_samples_leaf=20,
                l2_regularization=1.0,
                class_weight="balanced",
                random_state=42,
            ),
        },
        {
            "model_name": "hgb_weighted_d3_reg",
            "family": "GradientBoosting",
            "weighting": "class_weight=balanced",
            "scale_numeric": False,
            "impute_median": True,
            "resampling": None,
            "estimator_fn": lambda: HistGradientBoostingClassifier(
                max_iter=150,
                max_depth=3,
                learning_rate=0.04,
                min_samples_leaf=25,
                l2_regularization=5.0,
                class_weight="balanced",
                random_state=42,
            ),
        },
        {
            "model_name": "gb_standard_d3",
            "family": "GradientBoosting",
            "weighting": "unweighted",
            "scale_numeric": False,
            "impute_median": True,
            "resampling": None,
            "estimator_fn": lambda: GradientBoostingClassifier(
                n_estimators=180,
                max_depth=3,
                learning_rate=0.05,
                subsample=0.8,
                min_samples_leaf=15,
                random_state=42,
            ),
        },
        {
            "model_name": "gb_sample_weighted_d3",
            "family": "GradientBoosting",
            "weighting": "sample_weight=balanced",
            "scale_numeric": False,
            "impute_median": True,
            "resampling": "sample_weight_balanced",
            "estimator_fn": lambda: GradientBoostingClassifier(
                n_estimators=180,
                max_depth=3,
                learning_rate=0.05,
                subsample=0.8,
                min_samples_leaf=15,
                random_state=42,
            ),
        },
        {
            "model_name": "hgb_train_undersampled_10to1",
            "family": "GradientBoosting",
            "weighting": "train_only_undersample_10to1",
            "scale_numeric": False,
            "impute_median": True,
            "resampling": ("undersample", 10),
            "estimator_fn": lambda: HistGradientBoostingClassifier(
                max_iter=150,
                max_depth=3,
                learning_rate=0.05,
                min_samples_leaf=15,
                l2_regularization=2.0,
                random_state=42,
            ),
        },
    ]


def fit_and_predict_spec(
    spec: Dict[str, Any],
    X_fit: pd.DataFrame,
    y_fit: np.ndarray,
    X_eval: pd.DataFrame,
    numeric_cols: List[str],
) -> Tuple[Pipeline, np.ndarray]:
    """
    Fits preprocessor + classifier strictly on (X_fit, y_fit) and returns fitted
    pipeline alongside predicted positive probabilities on X_eval.
    Resampling / sample weighting happens strictly inside X_fit.
    """
    prep = build_preprocessor(
        numeric_cols=numeric_cols,
        scale_numeric=spec["scale_numeric"],
        impute_median=spec["impute_median"],
    )
    est = spec["estimator_fn"]()

    resampling = spec.get("resampling")
    fit_kwargs: Dict[str, Any] = {}

    if isinstance(resampling, tuple) and resampling[0] == "undersample":
        idx = make_train_undersampled_indices(y_fit, neg_to_pos_ratio=resampling[1], seed=42)
        X_use = X_fit.iloc[idx]
        y_use = y_fit[idx]
    else:
        X_use = X_fit
        y_use = y_fit
        if resampling == "sample_weight_balanced":
            fit_kwargs["sample_weight"] = compute_sample_weight("balanced", y_use)

    X_fit_tx = prep.fit_transform(X_use, y_use)
    est.fit(X_fit_tx, y_use, **fit_kwargs)

    full_pipe = Pipeline([("preprocessor", prep), ("classifier", est)])
    probs = full_pipe.predict_proba(X_eval)[:, 1]
    return full_pipe, probs


def train_cv_pr_auc(
    spec: Dict[str, Any],
    df_train: pd.DataFrame,
    numeric_cols: List[str],
) -> float:
    """Computes out-of-fold PR-AUC strictly inside train (2018-2021) grouped by event_cluster_id."""
    sgkf = StratifiedGroupKFold(n_splits=4)
    y_tr = df_train[TARGET_COL].to_numpy(dtype=int)
    groups = df_train["event_cluster_id"].astype(str).to_numpy()

    oof_probs = np.zeros(len(df_train), dtype=float)
    for tr_idx, va_idx in sgkf.split(df_train, y_tr, groups):
        _, probs = fit_and_predict_spec(
            spec,
            df_train.iloc[tr_idx],
            y_tr[tr_idx],
            df_train.iloc[va_idx],
            numeric_cols,
        )
        oof_probs[va_idx] = probs
    return round(float(average_precision_score(y_tr, oof_probs)), 4)


def compute_district_generalization(
    df_train: pd.DataFrame,
    df_eval: pd.DataFrame,
    y_eval: np.ndarray,
    prob_eval: np.ndarray,
    threshold: float,
) -> Tuple[pd.DataFrame, Dict[str, Any]]:
    """
    Evaluates recall, cluster detection rate, and false alarm rate per district,
    stratified by historical training flood frequency (2018-2021) to check
    whether the model generalizes beyond frequently flooded basins.
    """
    train_flood_by_dist = (
        df_train.groupby("district_name")[TARGET_COL].sum().to_dict()
    )
    df_tmp = df_eval[["district_name", "event_cluster_id", "onset_lead_days"]].copy()
    df_tmp["y_true"] = y_eval
    df_tmp["y_prob"] = prob_eval
    df_tmp["y_pred"] = (prob_eval >= threshold).astype(int)

    rows: List[Dict[str, Any]] = []
    for dist_name, grp in df_tmp.groupby("district_name"):
        yt = grp["y_true"].to_numpy()
        yp = grp["y_pred"].to_numpy()
        tn, fp, fn, tp = confusion_matrix(yt, yp, labels=[0, 1]).ravel()
        pos_clusters = grp[grp["y_true"] == 1]["event_cluster_id"].unique().tolist()
        detected_clusters = sum(
            1
            for cid in pos_clusters
            if grp.loc[grp["event_cluster_id"] == cid, "y_pred"].max() == 1
        )
        rows.append(
            {
                "district_name": dist_name,
                "train_2018_2021_flood_rows": int(train_flood_by_dist.get(dist_name, 0)),
                "eval_total_rows": int(len(grp)),
                "eval_flood_rows": int((yt == 1).sum()),
                "eval_no_flood_rows": int((yt == 0).sum()),
                "eval_unique_clusters": len(pos_clusters),
                "eval_detected_clusters": detected_clusters,
                "cluster_recall": (
                    round(detected_clusters / len(pos_clusters), 4)
                    if pos_clusters
                    else None
                ),
                "tp": int(tp),
                "fn": int(fn),
                "fp": int(fp),
                "tn": int(tn),
                "row_recall": round(float(tp / (tp + fn)), 4) if (tp + fn) > 0 else None,
                "precision": round(float(tp / (tp + fp)), 4) if (tp + fp) > 0 else None,
                "false_alarm_rate": round(float(fp / (fp + tn)), 5) if (fp + tn) > 0 else 0.0,
            }
        )

    dist_df = pd.DataFrame(rows).sort_values("district_name").reset_index(drop=True)

    # Group by historical training frequency (median split strictly on train_2018_2021_flood_rows)
    med_train = float(np.median([r["train_2018_2021_flood_rows"] for r in rows]))
    lower_freq = dist_df[dist_df["train_2018_2021_flood_rows"] <= med_train]
    higher_freq = dist_df[dist_df["train_2018_2021_flood_rows"] > med_train]

    def agg_tier(sub: pd.DataFrame) -> Dict[str, Any]:
        tp_s = int(sub["tp"].sum())
        fn_s = int(sub["fn"].sum())
        fp_s = int(sub["fp"].sum())
        tn_s = int(sub["tn"].sum())
        cl_tot = int(sub["eval_unique_clusters"].sum())
        cl_det = int(sub["eval_detected_clusters"].sum())
        return {
            "districts_count": int(len(sub)),
            "districts_with_any_eval_flood_detected": int((sub["tp"] > 0).sum()),
            "districts_with_eval_floods": int((sub["eval_flood_rows"] > 0).sum()),
            "flood_rows": int(tp_s + fn_s),
            "tp": tp_s,
            "fn": fn_s,
            "row_recall": round(float(tp_s / (tp_s + fn_s)), 4) if (tp_s + fn_s) > 0 else None,
            "unique_clusters": cl_tot,
            "detected_clusters": cl_det,
            "cluster_recall": round(float(cl_det / cl_tot), 4) if cl_tot > 0 else None,
            "false_alarm_rate": round(float(fp_s / (fp_s + tn_s)), 5) if (fp_s + tn_s) > 0 else 0.0,
        }

    tier_summary = {
        "train_flood_row_median_cutoff": med_train,
        "lower_or_moderate_frequency_districts": agg_tier(lower_freq),
        "higher_frequency_districts": agg_tier(higher_freq),
    }
    return dist_df, tier_summary


def compute_lead_and_cluster_metrics(
    df_eval: pd.DataFrame,
    y_eval: np.ndarray,
    prob_eval: np.ndarray,
    threshold: float,
) -> Dict[str, Any]:
    pred = (prob_eval >= threshold).astype(int)
    tmp = df_eval[["event_cluster_id", "onset_lead_days", "lead_horizon_bucket"]].copy()
    tmp["y_true"] = y_eval
    tmp["y_pred"] = pred

    pos = tmp[tmp["y_true"] == 1]
    day1 = pos[pos["onset_lead_days"] == 1]
    day2 = pos[pos["onset_lead_days"] == 2]

    clusters = pos["event_cluster_id"].unique().tolist()
    clusters_detected = sum(
        1 for cid in clusters if pos.loc[pos["event_cluster_id"] == cid, "y_pred"].max() == 1
    )

    return {
        "day1_0_24h_rows": int(len(day1)),
        "day1_0_24h_tp": int(day1["y_pred"].sum()),
        "day1_0_24h_recall": round(float(day1["y_pred"].mean()), 4) if len(day1) else None,
        "day2_24_48h_rows": int(len(day2)),
        "day2_24_48h_tp": int(day2["y_pred"].sum()),
        "day2_24_48h_recall": round(float(day2["y_pred"].mean()), 4) if len(day2) else None,
        "unique_clusters": len(clusters),
        "clusters_detected_within_48h": clusters_detected,
        "cluster_48h_recall": round(float(clusters_detected / len(clusters)), 4) if clusters else None,
    }


def extract_feature_names_from_preprocessor(prep: Pipeline) -> List[str]:
    col_tx: ColumnTransformer = prep.named_steps["prep"]
    names: List[str] = []
    for name, trans, cols in col_tx.transformers_:
        if name == "remainder" and trans == "drop":
            continue
        if hasattr(trans, "get_feature_names_out"):
            try:
                names.extend(list(trans.get_feature_names_out(cols)))
            except TypeError:
                names.extend(list(trans.get_feature_names_out()))
        else:
            names.extend(list(cols))
    return names


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Train & evaluate Assam 48h early-warning flood classification models."
    )
    parser.add_argument("--dataset", default=DEFAULT_DATASET_PATH)
    parser.add_argument("--out-dir", default=DEFAULT_OUT_DIR)
    args = parser.parse_args()

    os.makedirs(args.out_dir, exist_ok=True)
    df = pd.read_csv(args.dataset)

    df_train = df[df["split"] == "train"].copy().reset_index(drop=True)
    df_val = df[df["split"] == "validation"].copy().reset_index(drop=True)
    df_test = df[df["split"] == "test"].copy().reset_index(drop=True)

    y_train = df_train[TARGET_COL].to_numpy(dtype=int)
    y_val = df_val[TARGET_COL].to_numpy(dtype=int)
    y_test = df_test[TARGET_COL].to_numpy(dtype=int)

    print(
        f"Loaded 48h dataset: train={len(df_train)} ({y_train.sum()} pos), "
        f"val={len(df_val)} ({y_val.sum()} pos), test={len(df_test)} ({y_test.sum()} pos)"
    )

    feature_sets = {
        "rainfall_only": RAINFALL_ONLY_NUMERIC,
        "rainfall_plus_river": RAINFALL_PLUS_RIVER_NUMERIC,
    }
    specs = build_candidate_specs()

    comparison_rows: List[Dict[str, Any]] = []
    fitted_candidates: List[Dict[str, Any]] = []

    for fset_name, num_cols in feature_sets.items():
        for spec in specs:
            cv_pr_auc = train_cv_pr_auc(spec, df_train, num_cols)
            pipe, val_probs = fit_and_predict_spec(
                spec, df_train, y_train, df_val, num_cols
            )
            thrs = find_validation_thresholds(y_val, val_probs)

            m_f1 = compute_binary_metrics(y_val, val_probs, thrs["optimal_f1"])
            m_f2 = compute_binary_metrics(y_val, val_probs, thrs["f2_balanced"])
            m_rec80 = compute_binary_metrics(y_val, val_probs, thrs["high_recall_80"])
            m_050 = compute_binary_metrics(y_val, val_probs, 0.5)

            lead_f2 = compute_lead_and_cluster_metrics(
                df_val, y_val, val_probs, thrs["f2_balanced"]
            )

            row = {
                "feature_set": fset_name,
                "model_name": spec["model_name"],
                "family": spec["family"],
                "weighting": spec["weighting"],
                "train_cv_pr_auc": cv_pr_auc,
                "val_pr_auc": m_f1["pr_auc"],
                "val_roc_auc": m_f1["roc_auc"],
                # Default 0.50
                "val_precision_050": m_050["precision"],
                "val_recall_050": m_050["recall"],
                "val_f1_050": m_050["f1"],
                "val_far_050": m_050["false_alarm_rate"],
                # Validation Optimal F1
                "val_thr_opt_f1": thrs["optimal_f1"],
                "val_precision_opt_f1": m_f1["precision"],
                "val_recall_opt_f1": m_f1["recall"],
                "val_f1_opt_f1": m_f1["f1"],
                "val_far_opt_f1": m_f1["false_alarm_rate"],
                # Validation F2-Balanced Alert Threshold
                "val_thr_f2": thrs["f2_balanced"],
                "val_precision_f2": m_f2["precision"],
                "val_recall_f2": m_f2["recall"],
                "val_f1_f2": m_f2["f1"],
                "val_f2_f2": m_f2["f2"],
                "val_far_f2": m_f2["false_alarm_rate"],
                "val_cluster_recall_f2": lead_f2["cluster_48h_recall"],
                # Validation High-Recall (~80%) Threshold
                "val_thr_rec80": thrs["high_recall_80"],
                "val_precision_rec80": m_rec80["precision"],
                "val_recall_rec80": m_rec80["recall"],
                "val_far_rec80": m_rec80["false_alarm_rate"],
            }
            comparison_rows.append(row)
            fitted_candidates.append(
                {
                    "feature_set": fset_name,
                    "numeric_cols": num_cols,
                    "spec": spec,
                    "pipeline": pipe,
                    "val_probs": val_probs,
                    "val_thresholds": thrs,
                    "metrics_row": row,
                    "val_metrics_by_thr": {
                        "default_0_50": m_050,
                        "optimal_f1": m_f1,
                        "f2_balanced": m_f2,
                        "high_recall_80": m_rec80,
                    },
                }
            )
            print(
                f"  [{fset_name:19s}] {spec['model_name']:28s} | "
                f"CV PR-AUC={cv_pr_auc:.4f} | Val PR-AUC={m_f1['pr_auc']:.4f} "
                f"ROC-AUC={m_f1['roc_auc']:.4f} | F2-thr({thrs['f2_balanced']:.3f}): "
                f"P={m_f2['precision']:.3f} R={m_f2['recall']:.3f} FAR={m_f2['false_alarm_rate']:.4f}"
            )

    comp_df = pd.DataFrame(comparison_rows).sort_values(
        ["val_pr_auc", "val_roc_auc", "val_f2_f2"], ascending=[False, False, False]
    ).reset_index(drop=True)
    comp_csv_path = os.path.join(args.out_dir, "validation_model_comparison.csv")
    comp_df.to_csv(comp_csv_path, index=False)

    # Best validation candidate per feature set (for clean ablation comparison)
    best_rain_only = max(
        [c for c in fitted_candidates if c["feature_set"] == "rainfall_only"],
        key=lambda c: (c["metrics_row"]["val_pr_auc"], c["metrics_row"]["val_roc_auc"], c["metrics_row"]["val_f2_f2"]),
    )
    best_rain_river = max(
        [c for c in fitted_candidates if c["feature_set"] == "rainfall_plus_river"],
        key=lambda c: (c["metrics_row"]["val_pr_auc"], c["metrics_row"]["val_roc_auc"], c["metrics_row"]["val_f2_f2"]),
    )

    # Overall best candidate strictly from validation (2022)
    winner = max(
        fitted_candidates,
        key=lambda c: (
            c["metrics_row"]["val_pr_auc"],
            c["metrics_row"]["val_roc_auc"],
            c["metrics_row"]["val_f2_f2"],
        ),
    )

    print(
        f"\n[SELECTED STRICTLY ON VALIDATION 2022] {winner['spec']['model_name']} "
        f"({winner['feature_set']}) | Val PR-AUC={winner['metrics_row']['val_pr_auc']:.4f}, "
        f"ROC-AUC={winner['metrics_row']['val_roc_auc']:.4f}"
    )

    # Freeze winner pipeline & validation thresholds, evaluate ONCE on 2023 test set
    win_pipe: Pipeline = winner["pipeline"]
    win_thrs = winner["val_thresholds"]
    test_probs = win_pipe.predict_proba(df_test)[:, 1]

    test_metrics_by_thr = {
        name: compute_binary_metrics(y_test, test_probs, thr)
        for name, thr in win_thrs.items()
    }
    test_lead_by_thr = {
        name: compute_lead_and_cluster_metrics(df_test, y_test, test_probs, thr)
        for name, thr in win_thrs.items()
    }

    # Evaluate rainfall-only best benchmark on test too strictly for ablation reporting
    ro_pipe: Pipeline = best_rain_only["pipeline"]
    ro_thrs = best_rain_only["val_thresholds"]
    ro_test_probs = ro_pipe.predict_proba(df_test)[:, 1]
    ro_test_metrics = {
        name: compute_binary_metrics(y_test, ro_test_probs, thr)
        for name, thr in ro_thrs.items()
    }

    # District generalization on Validation (2022) & Final Test (2023) at F2-balanced alert threshold
    primary_thr_name = "f2_balanced"
    primary_thr_val = win_thrs[primary_thr_name]
    val_dist_df, val_tier_summary = compute_district_generalization(
        df_train, df_val, y_val, winner["val_probs"], primary_thr_val
    )
    test_dist_df, test_tier_summary = compute_district_generalization(
        df_train, df_test, y_test, test_probs, primary_thr_val
    )
    test_dist_csv = os.path.join(args.out_dir, "district_test_generalization.csv")
    test_dist_df.to_csv(test_dist_csv, index=False)

    # Also compute district generalization at high_recall_80 threshold
    _, test_tier_rec80 = compute_district_generalization(
        df_train, df_test, y_test, test_probs, win_thrs["high_recall_80"]
    )

    # Permutation feature importance computed strictly on Validation (2022) (not test!)
    val_cols = winner["numeric_cols"] + CATEGORICAL_COLS
    perm = permutation_importance(
        win_pipe,
        df_val[val_cols],
        y_val,
        scoring="average_precision",
        n_repeats=15,
        random_state=42,
        n_jobs=1,
    )
    fi_df = pd.DataFrame(
        {
            "feature": val_cols,
            "val_perm_pr_auc_drop_mean": np.round(perm.importances_mean, 5),
            "val_perm_pr_auc_drop_std": np.round(perm.importances_std, 5),
        }
    ).sort_values("val_perm_pr_auc_drop_mean", ascending=False).reset_index(drop=True)
    fi_csv_path = os.path.join(args.out_dir, "feature_importance.csv")
    fi_df.to_csv(fi_csv_path, index=False)

    # Save artifacts separately in assam_binary_48h_v1/
    model_path = os.path.join(args.out_dir, "assam_48h_best_model.joblib")
    prep_path = os.path.join(args.out_dir, "assam_48h_preprocessor.joblib")
    schema_path = os.path.join(args.out_dir, "feature_schema.json")
    eval_json_path = os.path.join(args.out_dir, "evaluation_results.json")

    joblib.dump(win_pipe, model_path)
    joblib.dump(win_pipe.named_steps["preprocessor"], prep_path)

    tx_names = extract_feature_names_from_preprocessor(win_pipe.named_steps["preprocessor"])
    feature_schema = {
        "model_version": "assam_binary_48h_v1",
        "created_at": datetime.now().isoformat(),
        "sklearn_version": sklearn.__version__,
        "target_column": TARGET_COL,
        "prediction_definition": {
            "prediction_timestamp": "{prediction_date}T23:59:59+05:30",
            "forecast_window": "[prediction_date + 1d, prediction_date + 2d]",
            "important_approximation_note": (
                "Current target is a daily-resolution, next-two-calendar-day early-warning "
                "approximation derived from date-only IFI onsets, daily IMD rainfall (08:30 IST), "
                "and daily CWC stage aggregates — not an exact hour-level 48-hour forecast."
            ),
        },
        "selected_feature_set": winner["feature_set"],
        "raw_input_columns": val_cols,
        "numeric_features": winner["numeric_cols"],
        "categorical_features": CATEGORICAL_COLS,
        "engineered_in_pipeline": ["month_sin", "month_cos", "median_imputation_with_missing_indicators", "one_hot_season"],
        "transformed_feature_names": tx_names,
        "frozen_alert_thresholds_from_validation": win_thrs,
        "recommended_primary_threshold": {
            "name": primary_thr_name,
            "value": primary_thr_val,
        },
    }
    with open(schema_path, "w", encoding="utf-8") as fh:
        json.dump(feature_schema, fh, indent=2)

    eval_payload = {
        "generated_at": datetime.now().isoformat(),
        "dataset_path": os.path.relpath(args.dataset, AI_SERVICE_DIR).replace("\\", "/"),
        "target_approximation_notice": feature_schema["prediction_definition"]["important_approximation_note"],
        "splits": {
            "train": {"years": "2018-2021", "rows": int(len(df_train)), "flood": int(y_train.sum()), "no_flood": int((y_train == 0).sum())},
            "validation": {"years": "2022", "rows": int(len(df_val)), "flood": int(y_val.sum()), "no_flood": int((y_val == 0).sum())},
            "test": {"years": "2023", "rows": int(len(df_test)), "flood": int(y_test.sum()), "no_flood": int((y_test == 0).sum())},
        },
        "selected_model": {
            "model_name": winner["spec"]["model_name"],
            "family": winner["spec"]["family"],
            "weighting": winner["spec"]["weighting"],
            "feature_set": winner["feature_set"],
            "train_cv_pr_auc": winner["metrics_row"]["train_cv_pr_auc"],
            "validation_metrics_by_threshold": winner["val_metrics_by_thr"],
        },
        "feature_ablation_validation_and_test": {
            "rainfall_only_best": {
                "model_name": best_rain_only["spec"]["model_name"],
                "family": best_rain_only["spec"]["family"],
                "weighting": best_rain_only["spec"]["weighting"],
                "validation_pr_auc": best_rain_only["metrics_row"]["val_pr_auc"],
                "validation_roc_auc": best_rain_only["metrics_row"]["val_roc_auc"],
                "validation_metrics_by_threshold": best_rain_only["val_metrics_by_thr"],
                "test_2023_metrics_by_threshold": ro_test_metrics,
            },
            "rainfall_plus_river_best": {
                "model_name": best_rain_river["spec"]["model_name"],
                "family": best_rain_river["spec"]["family"],
                "weighting": best_rain_river["spec"]["weighting"],
                "validation_pr_auc": best_rain_river["metrics_row"]["val_pr_auc"],
                "validation_roc_auc": best_rain_river["metrics_row"]["val_roc_auc"],
                "validation_metrics_by_threshold": best_rain_river["val_metrics_by_thr"],
                "test_2023_metrics_by_threshold": test_metrics_by_thr,
            },
        },
        "final_test_2023_evaluation": {
            "metrics_by_threshold": test_metrics_by_thr,
            "lead_and_cluster_metrics_by_threshold": test_lead_by_thr,
        },
        "district_generalization": {
            "primary_threshold_name": primary_thr_name,
            "primary_threshold_value": primary_thr_val,
            "validation_2022_tier_summary": val_tier_summary,
            "test_2023_tier_summary": test_tier_summary,
            "test_2023_high_recall_80_tier_summary": test_tier_rec80,
            "test_2023_per_district": test_dist_df.to_dict(orient="records"),
        },
        "validation_top_features": fi_df.to_dict(orient="records"),
        "validation_all_candidates": comparison_rows,
    }
    with open(eval_json_path, "w", encoding="utf-8") as fh:
        json.dump(eval_payload, fh, indent=2)

    print("\n=== FINAL 2023 TEST RESULTS (FROZEN WINNER) ===")
    for thr_name, m in test_metrics_by_thr.items():
        ld = test_lead_by_thr[thr_name]
        print(
            f"  [{thr_name:14s} thr={m['threshold']:.4f}] "
            f"PR-AUC={m['pr_auc']:.4f} ROC-AUC={m['roc_auc']:.4f} | "
            f"P={m['precision']:.4f} R={m['recall']:.4f} F1={m['f1']:.4f} FAR={m['false_alarm_rate']:.5f} | "
            f"CM(TN={m['tn']},FP={m['fp']},FN={m['fn']},TP={m['tp']}) | "
            f"Day1R={ld['day1_0_24h_recall']} Day2R={ld['day2_24_48h_recall']} ClustR={ld['cluster_48h_recall']}"
        )


if __name__ == "__main__":
    main()
