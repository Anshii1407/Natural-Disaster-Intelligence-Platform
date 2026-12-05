"""
Controlled pre-event feature engineering for NDIP Phase 4.2 flood experiments.

Derives strictly pre-event rainfall increments, intensity shares, log1p-scaled
accumulations, and cyclical seasonal indicators exclusively from the 8 approved
input columns without using same-day, target, or post-onset information.
"""

from typing import List
import numpy as np
import pandas as pd
from sklearn.base import BaseEstimator, TransformerMixin


RAW_NUMERIC_FEATURES: List[str] = [
    "pre_event_rainfall_prev_1d_mm",
    "pre_event_rainfall_prev_3d_mm",
    "pre_event_rainfall_prev_5d_mm",
    "pre_event_rainfall_prev_7d_mm",
    "pre_event_rainfall_prev_10d_mm",
]

RAW_CATEGORICAL_FEATURES: List[str] = [
    "event_month",
    "state_code",
    "district_lgd_code",
]

RAW_INPUT_COLUMNS: List[str] = RAW_NUMERIC_FEATURES + RAW_CATEGORICAL_FEATURES

COMPACT_LOG1P_NUMERIC_FEATURES: List[str] = [
    "log1p_prev_1d",
    "log1p_prev_3d",
    "log1p_prev_5d",
    "log1p_prev_7d",
    "log1p_prev_10d",
    "rain_1d_to_7d_share",
]

FULL_ENGINEERED_NUMERIC_FEATURES: List[str] = RAW_NUMERIC_FEATURES + [
    "rainfall_lag2_3_mm",
    "rainfall_lag4_5_mm",
    "rainfall_lag6_7_mm",
    "rainfall_lag8_10_mm",
    "rain_1d_to_7d_share",
    "rain_3d_to_10d_share",
    "rain_3d_vs_prior7d_rate_diff_mm",
    "rain_1d_vs_prev2d_diff_mm",
    "log1p_prev_1d",
    "log1p_prev_3d",
    "log1p_prev_5d",
    "log1p_prev_7d",
    "log1p_prev_10d",
    "month_sin",
    "month_cos",
    "is_monsoon_season",
]


class PreEventRainfallFeatureEngineer(BaseEstimator, TransformerMixin):
    """
    Deterministic transformer constructing engineered pre-event rainfall and
    seasonal features from `RAW_INPUT_COLUMNS`.

    Modes:
      - feature_mode='compact_log1p': log1p rainfall accumulations + 1d/7d share
      - feature_mode='full': raw + disjoint lags + shares + rate diffs + log1p + cyclical month
    """

    def __init__(self, feature_mode: str = "full", include_district_code: bool = True):
        self.feature_mode = feature_mode
        self.include_district_code = include_district_code

    def fit(self, X: pd.DataFrame, y=None):
        if isinstance(X, pd.DataFrame):
            self.feature_names_in_ = np.asarray(X.columns, dtype=object)
        if self.feature_mode == "compact_log1p":
            self.numeric_output_columns_ = list(COMPACT_LOG1P_NUMERIC_FEATURES)
        elif self.feature_mode == "full":
            self.numeric_output_columns_ = list(FULL_ENGINEERED_NUMERIC_FEATURES)
        else:
            raise ValueError(f"Unsupported feature_mode: {self.feature_mode}")

        self.categorical_output_columns_ = (
            ["event_month", "state_code", "district_lgd_code"]
            if self.include_district_code
            else ["event_month", "state_code"]
        )
        self.output_columns_ = self.numeric_output_columns_ + self.categorical_output_columns_
        return self

    def transform(self, X: pd.DataFrame) -> pd.DataFrame:
        df = X.copy()
        for col in RAW_NUMERIC_FEATURES:
            df[col] = pd.to_numeric(df[col], errors="raise").astype(float)

        r1 = df["pre_event_rainfall_prev_1d_mm"]
        r3 = df["pre_event_rainfall_prev_3d_mm"]
        r5 = df["pre_event_rainfall_prev_5d_mm"]
        r7 = df["pre_event_rainfall_prev_7d_mm"]
        r10 = df["pre_event_rainfall_prev_10d_mm"]

        out = pd.DataFrame(index=df.index)
        out["log1p_prev_1d"] = np.log1p(r1)
        out["log1p_prev_3d"] = np.log1p(r3)
        out["log1p_prev_5d"] = np.log1p(r5)
        out["log1p_prev_7d"] = np.log1p(r7)
        out["log1p_prev_10d"] = np.log1p(r10)
        out["rain_1d_to_7d_share"] = r1 / (r7 + 1.0)

        if self.feature_mode == "full":
            lag2_3 = (r3 - r1).clip(lower=0.0)
            lag4_5 = (r5 - r3).clip(lower=0.0)
            lag6_7 = (r7 - r5).clip(lower=0.0)
            lag8_10 = (r10 - r7).clip(lower=0.0)
            prior7 = (r10 - r3).clip(lower=0.0)

            for col in RAW_NUMERIC_FEATURES:
                out[col] = df[col]
            out["rainfall_lag2_3_mm"] = lag2_3
            out["rainfall_lag4_5_mm"] = lag4_5
            out["rainfall_lag6_7_mm"] = lag6_7
            out["rainfall_lag8_10_mm"] = lag8_10
            out["rain_3d_to_10d_share"] = r3 / (r10 + 1.0)
            out["rain_3d_vs_prior7d_rate_diff_mm"] = (r3 / 3.0) - (prior7 / 7.0)
            out["rain_1d_vs_prev2d_diff_mm"] = r1 - (lag2_3 / 2.0)

            month_num = pd.to_numeric(df["event_month"], errors="raise").astype(float)
            angle = 2.0 * np.pi * (month_num / 12.0)
            out["month_sin"] = np.sin(angle)
            out["month_cos"] = np.cos(angle)
            out["is_monsoon_season"] = month_num.isin([6.0, 7.0, 8.0, 9.0]).astype(float)

        for col in self.categorical_output_columns_:
            out[col] = df[col].astype(str).str.strip()

        return out[self.output_columns_]
