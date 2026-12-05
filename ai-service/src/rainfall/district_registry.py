"""
District spatial registry reusing verified NDIP LGD master and Census 2011
district boundary polygons (`2011_Dist.geojson` + `SpatialWeightingEngine`).
"""

import csv
import json
import os
import sys
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple

DATA_PROC_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "data_processing")
)
if DATA_PROC_DIR not in sys.path:
    sys.path.insert(0, DATA_PROC_DIR)

from aggregate_daily_rainfall import (  # noqa: E402
    SpatialWeightingEngine,
    validate_geojson_crs,
)

# Standard IMD 0.25-degree Pan-India reference grid coordinates
INDIA_GRID_LON_STEP = 0.25
INDIA_GRID_LAT_STEP = 0.25
INDIA_GRID_LONGITUDES: List[float] = [66.5 + INDIA_GRID_LON_STEP * i for i in range(135)]
INDIA_GRID_LATITUDES: List[float] = [6.5 + INDIA_GRID_LAT_STEP * j for j in range(129)]


class DistrictNotFoundError(LookupError):
    """Raised when a requested district_lgd_code or state_code does not match verified LGD records."""


class DistrictBoundaryError(ValueError):
    """Raised when a district lacks usable polygon geometry (e.g., post-2011 LGD district)."""

    def __init__(self, message: str, status_code: str = "UNMAPPED_BOUNDARY"):
        super().__init__(message)
        self.status_code = status_code


@dataclass(frozen=True)
class GridCellWeight:
    grid_index: int
    lon: float
    lat: float
    area_weight: float


@dataclass(frozen=True)
class DistrictSpatialProfile:
    district_lgd_code: str
    district_name: str
    state_code: str
    state_name: str
    census_2011_code: str
    total_polygon_area: float
    cells: Tuple[GridCellWeight, ...]
    spatial_aggregation_method: str


class DistrictSpatialRegistry:
    """
    Loads `lgd_district_master.csv` and `2011_Dist.geojson` once and lazily computes
    analytical Sutherland-Hodgman + Shoelace grid cell weights per district.
    """

    SPATIAL_METHOD = (
        "Analytical Sutherland-Hodgman polygon-to-0.25deg-grid clipping with "
        "Shoelace planar area weighting over valid cells (reused from aggregate_daily_rainfall.py)"
    )

    def __init__(
        self,
        lgd_csv_path: Optional[str] = None,
        geojson_path: Optional[str] = None,
    ):
        ai_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
        self.lgd_csv_path = lgd_csv_path or os.path.join(
            ai_dir, "data", "reference", "lgd_district_master.csv"
        )
        self.geojson_path = geojson_path or os.path.join(
            ai_dir, "data", "reference", "2011_Dist.geojson"
        )

        self._lgd_by_code: Dict[str, Dict[str, str]] = {}
        self._geojson_features_by_census: Dict[str, Dict[str, Any]] = {}
        self._weights_cache: Dict[str, DistrictSpatialProfile] = {}
        self._engine = SpatialWeightingEngine(
            longitudes=INDIA_GRID_LONGITUDES,
            latitudes=INDIA_GRID_LATITUDES,
            lon_step=INDIA_GRID_LON_STEP,
            lat_step=INDIA_GRID_LAT_STEP,
        )
        self._crs_label: Optional[str] = None
        self._loaded = False

    def _ensure_loaded(self) -> None:
        if self._loaded:
            return

        if not os.path.exists(self.lgd_csv_path):
            raise FileNotFoundError(f"LGD district master CSV not found: {self.lgd_csv_path}")
        if not os.path.exists(self.geojson_path):
            raise FileNotFoundError(f"District boundaries GeoJSON not found: {self.geojson_path}")

        with open(self.lgd_csv_path, "r", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                d_code = str(row.get("district_lgd_code", "")).strip()
                if d_code:
                    self._lgd_by_code[d_code] = {
                        "district_lgd_code": d_code,
                        "district_name": str(row.get("district_name", "")).strip(),
                        "state_code": str(row.get("state_code", "")).strip(),
                        "state_name": str(row.get("state_name", "")).strip(),
                        "census_2011_code": str(row.get("census_2011_code", "")).strip(),
                    }

        with open(self.geojson_path, "r", encoding="utf-8") as f:
            geo = json.load(f)
        self._crs_label = validate_geojson_crs(geo)

        for feat in geo.get("features", []):
            props = feat.get("properties") or {}
            raw_cid = str(props.get("censuscode", "")).strip()
            if raw_cid and raw_cid != "0":
                norm_cid = str(int(raw_cid)) if raw_cid.isdigit() else raw_cid
                self._geojson_features_by_census[norm_cid] = feat

        self._loaded = True

    def get_district_metadata(
        self,
        district_lgd_code: str,
        state_code: Optional[str] = None,
    ) -> Dict[str, str]:
        self._ensure_loaded()
        norm_dist = str(int(str(district_lgd_code).strip()))
        entry = self._lgd_by_code.get(norm_dist)
        if not entry:
            raise DistrictNotFoundError(
                f"District code '{norm_dist}' was not found in verified Indian LGD district records."
            )

        if state_code is not None and str(state_code).strip() != "":
            norm_state = str(int(str(state_code).strip()))
            if entry["state_code"] != norm_state:
                raise DistrictNotFoundError(
                    f"District '{entry['district_name']}' belongs to {entry['state_name']} "
                    f"(state_code={entry['state_code']}), not state_code={norm_state}."
                )
        return entry

    def get_spatial_profile(
        self,
        district_lgd_code: str,
        state_code: Optional[str] = None,
    ) -> DistrictSpatialProfile:
        entry = self.get_district_metadata(district_lgd_code, state_code=state_code)
        d_code = entry["district_lgd_code"]

        if d_code in self._weights_cache:
            return self._weights_cache[d_code]

        census_code = entry["census_2011_code"]
        if not census_code or census_code == "000":
            raise DistrictBoundaryError(
                f"District '{entry['district_name']}' ({entry['state_name']}) was formed after Census 2011 "
                "and does not have a verified boundary polygon in 2011_Dist.geojson. "
                "Rainfall from unrelated neighboring districts is never substituted.",
                status_code="UNMAPPED_BOUNDARY",
            )

        norm_census_code = str(int(census_code)) if census_code.isdigit() else census_code
        feature = self._geojson_features_by_census.get(norm_census_code)
        if feature is None:
            raise DistrictBoundaryError(
                f"No polygon geometry found in 2011_Dist.geojson for '{entry['district_name']}' "
                f"(Census 2011 code {census_code}).",
                status_code="UNMAPPED_BOUNDARY",
            )

        computed = self._engine.precompute_district_weights([feature])
        weight_info = computed.get(norm_census_code)
        if not weight_info or not weight_info["cells"] or weight_info["total_area"] <= 0:
            raise DistrictBoundaryError(
                f"District '{entry['district_name']}' has no valid grid intersections on the 0.25-degree India grid.",
                status_code="NO_DATA",
            )

        cells = tuple(
            GridCellWeight(
                grid_index=grid_k,
                lon=INDIA_GRID_LONGITUDES[i],
                lat=INDIA_GRID_LATITUDES[j],
                area_weight=c_area,
            )
            for grid_k, i, j, c_area in weight_info["cells"]
        )

        profile = DistrictSpatialProfile(
            district_lgd_code=d_code,
            district_name=entry["district_name"],
            state_code=entry["state_code"],
            state_name=entry["state_name"],
            census_2011_code=census_code,
            total_polygon_area=float(weight_info["total_area"]),
            cells=cells,
            spatial_aggregation_method=self.SPATIAL_METHOD,
        )
        self._weights_cache[d_code] = profile
        return profile
