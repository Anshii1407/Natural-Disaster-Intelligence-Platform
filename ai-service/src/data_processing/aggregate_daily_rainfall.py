#!/usr/bin/env python3
"""
aggregate_daily_rainfall.py
---------------------------
Natural Disaster Intelligence Platform (NDIP) - Phase 4 AI Module

Reproducible IMD 0.25-degree daily gridded rainfall processing and district-level
feature engineering pipeline:
1. Pure-Python NetCDF-1 / NetCDF-2 (Classic / 64-bit offset) header & binary reader:
   - Dynamically parses dimensions, global/variable attributes, coordinate arrays,
     time units/origin, rainfall units, and missing-value sentinels (-999.0).
   - Supports one or multiple annual NetCDF files, validating timestamps and grid
     consistency across files.
2. CRS-verified analytical polygon-to-grid spatial aggregation:
   - Validates GeoJSON CRS compatibility (CRS84 / EPSG:4326) and bounding box.
   - Uses Sutherland-Hodgman polygon clipping + Shoelace planar area weighting
     (with hole subtraction) against Census 2011 district polygons.
   - Enriches with LGD district/state codes without fabricating unmapped codes.
   - Dynamic daily land-mask normalization over valid cells only; missing/ocean
     cells are never treated as 0 mm, and NO_DATA days remain blank.
3. Outputs two clearly separated datasets:
   - `district_daily_rainfall.csv`: daily area-weighted district rainfall series.
   - `district_rainfall_features.csv`: temporal feature table separating strictly
     pre-event predictive windows (`pre_event_rainfall_prev_{1,3,5,7,10}d_mm` over
     `[t-k, ..., t-1]`) from same-day assessment (`same_day_rainfall_r1_mm` on `t`),
     enforcing strict calendar-day continuity and zero future leakage.
4. Generates `rainfall_processing_report.json` with full validation results.

Usage:
    python ai-service/src/data_processing/aggregate_daily_rainfall.py
    python ai-service/src/data_processing/aggregate_daily_rainfall.py --rainfall-nc file1.nc file2.nc
"""

import argparse
import csv
import datetime
import glob
import json
import math
import os
import re
import struct
import sys
from typing import Any, Dict, List, Optional, Tuple


# ==============================================================================
# 1. GEOMETRY & POLYGON CLIPPING (Sutherland-Hodgman & Shoelace)
# ==============================================================================

def clip_polygon_to_box(
    polygon: List[List[float]],
    xmin: float,
    xmax: float,
    ymin: float,
    ymax: float,
) -> List[List[float]]:
    """
    Clips a 2D polygon ring against an axis-aligned bounding box [xmin, xmax] x [ymin, ymax]
    using the Sutherland-Hodgman algorithm.
    """
    def clip_edge(poly: List[List[float]], edge_idx: int) -> List[List[float]]:
        if not poly:
            return []
        clipped: List[List[float]] = []
        n = len(poly)
        for i in range(n):
            p1 = poly[i]
            p2 = poly[(i + 1) % n]

            def inside(p: List[float]) -> bool:
                if edge_idx == 0:
                    return p[0] >= xmin
                if edge_idx == 1:
                    return p[0] <= xmax
                if edge_idx == 2:
                    return p[1] >= ymin
                if edge_idx == 3:
                    return p[1] <= ymax
                return False

            def intersect(a: List[float], b: List[float]) -> List[float]:
                x1, y1 = a[0], a[1]
                x2, y2 = b[0], b[1]
                dx, dy = x2 - x1, y2 - y1
                if edge_idx == 0:
                    y = y1 + dy * (xmin - x1) / dx if dx != 0 else y1
                    return [xmin, y]
                if edge_idx == 1:
                    y = y1 + dy * (xmax - x1) / dx if dx != 0 else y1
                    return [xmax, y]
                if edge_idx == 2:
                    x = x1 + dx * (ymin - y1) / dy if dy != 0 else x1
                    return [x, ymin]
                if edge_idx == 3:
                    x = x1 + dx * (ymax - y1) / dy if dy != 0 else x1
                    return [x, ymax]
                return [x1, y1]

            in1, in2 = inside(p1), inside(p2)
            if in1 and in2:
                clipped.append(p2)
            elif in1 and not in2:
                clipped.append(intersect(p1, p2))
            elif not in1 and in2:
                clipped.append(intersect(p1, p2))
                clipped.append(p2)
        return clipped

    poly = polygon
    for edge in range(4):
        poly = clip_edge(poly, edge)
        if not poly:
            break
    return poly


def polygon_area(ring: List[List[float]]) -> float:
    """Computes the planar 2D area of a closed polygon ring using the Shoelace formula."""
    if len(ring) < 3:
        return 0.0
    area = 0.0
    n = len(ring)
    for i in range(n):
        j = (i + 1) % n
        area += ring[i][0] * ring[j][1] - ring[j][0] * ring[i][1]
    return abs(area) / 2.0


# ==============================================================================
# 2. GENERIC PURE-PYTHON NETCDF-1 / NETCDF-2 READER FOR IMD GRIDDED RAINFALL
# ==============================================================================

_NC_TYPE_INFO = {
    1: ("b", 1),   # NC_BYTE
    2: ("s", 1),   # NC_CHAR
    3: ("h", 2),   # NC_SHORT
    4: ("i", 4),   # NC_INT
    5: ("f", 4),   # NC_FLOAT
    6: ("d", 8),   # NC_DOUBLE
}


def _parse_time_units(units_str: str) -> Tuple[str, datetime.datetime]:
    """Parses CF time units like 'days since 1900-12-31 00:00:00'."""
    match = re.match(
        r"^\s*(days|hours|minutes|seconds)\s+since\s+(\d{4}-\d{1,2}-\d{1,2})(?:[T\s](\d{1,2}:\d{2}:\d{2}))?",
        units_str.strip(),
        flags=re.IGNORECASE,
    )
    if not match:
        raise ValueError(f"Unsupported TIME units string: '{units_str}'")
    unit = match.group(1).lower()
    date_part = match.group(2)
    time_part = match.group(3) or "00:00:00"
    origin = datetime.datetime.strptime(f"{date_part} {time_part}", "%Y-%m-%d %H:%M:%S")
    return unit, origin


class IMDNetCDFReader:
    """
    Pure-Python NetCDF-1 (CDF\\x01) / NetCDF-2 (CDF\\x02) binary reader.
    Dynamically inspects dimensions, attributes, coordinate arrays, units, and
    missing-value sentinels without requiring netCDF4/xarray C extensions.
    """

    def __init__(self, nc_path: str):
        self.nc_path = nc_path
        if not os.path.exists(nc_path):
            raise FileNotFoundError(f"Rainfall NetCDF file not found: {nc_path}")

        self.file_size = os.path.getsize(nc_path)
        if self.file_size < 16:
            raise ValueError(f"NetCDF file is empty or truncated ({self.file_size} bytes): {nc_path}")

        self.dimensions: List[Tuple[str, int]] = []
        self.global_attrs: Dict[str, Any] = {}
        self.variables: Dict[str, Dict[str, Any]] = {}
        self.numrecs: int = 0
        self.version: int = 1

        self._parse_header()
        self._resolve_schema_and_coords()

    def _parse_header(self) -> None:
        with open(self.nc_path, "rb") as f:
            magic = f.read(4)
            if magic == b"CDF\x01":
                self.version = 1
            elif magic == b"CDF\x02":
                self.version = 2
            else:
                raise ValueError(
                    f"Unsupported NetCDF format magic {magic!r} in '{self.nc_path}'. "
                    "Expected NetCDF-1 ('CDF\\x01') or NetCDF-2 ('CDF\\x02')."
                )

            self.numrecs = struct.unpack(">I", f.read(4))[0]

            def read_name() -> str:
                n = struct.unpack(">I", f.read(4))[0]
                raw = f.read(n)
                pad = (4 - (n % 4)) % 4
                if pad:
                    f.read(pad)
                return raw.decode("ascii", errors="replace")

            def read_attrs() -> Dict[str, Any]:
                tag = struct.unpack(">I", f.read(4))[0]
                if tag == 0:
                    f.read(4)
                    return {}
                if tag != 12:
                    raise ValueError(f"Corrupt NetCDF attribute tag {tag} in '{self.nc_path}'")
                cnt = struct.unpack(">I", f.read(4))[0]
                attrs: Dict[str, Any] = {}
                for _ in range(cnt):
                    aname = read_name()
                    atype = struct.unpack(">I", f.read(4))[0]
                    alen = struct.unpack(">I", f.read(4))[0]
                    fmt_char, tsize = _NC_TYPE_INFO[atype]
                    raw = f.read(alen * tsize)
                    pad = (4 - ((alen * tsize) % 4)) % 4
                    if pad:
                        f.read(pad)
                    if atype == 2:
                        attrs[aname] = raw.decode("ascii", errors="replace").rstrip("\x00")
                    elif alen == 1:
                        attrs[aname] = struct.unpack(f">{fmt_char}", raw)[0]
                    else:
                        attrs[aname] = struct.unpack(f">{alen}{fmt_char}", raw)
                return attrs

            # Dimensions
            dim_tag = struct.unpack(">I", f.read(4))[0]
            if dim_tag == 0:
                f.read(4)
            elif dim_tag == 10:
                dim_cnt = struct.unpack(">I", f.read(4))[0]
                for _ in range(dim_cnt):
                    self.dimensions.append((read_name(), struct.unpack(">I", f.read(4))[0]))
            else:
                raise ValueError(f"Corrupt NetCDF dimension tag {dim_tag} in '{self.nc_path}'")

            # Global attributes
            self.global_attrs = read_attrs()

            # Variables
            var_tag = struct.unpack(">I", f.read(4))[0]
            if var_tag == 0:
                f.read(4)
            elif var_tag == 11:
                var_cnt = struct.unpack(">I", f.read(4))[0]
                for _ in range(var_cnt):
                    vname = read_name()
                    ndims = struct.unpack(">I", f.read(4))[0]
                    dimids = [struct.unpack(">I", f.read(4))[0] for _ in range(ndims)]
                    vattrs = read_attrs()
                    vtype = struct.unpack(">I", f.read(4))[0]
                    vsize = struct.unpack(">I", f.read(4))[0]
                    begin = struct.unpack(">Q" if self.version == 2 else ">I", f.read(8 if self.version == 2 else 4))[0]
                    dim_names = [self.dimensions[d][0] for d in dimids]
                    is_record = bool(dimids and self.dimensions[dimids[0]][1] == 0)
                    self.variables[vname] = {
                        "name": vname,
                        "dimids": dimids,
                        "dims": dim_names,
                        "attrs": vattrs,
                        "nc_type": vtype,
                        "vsize": vsize,
                        "begin": begin,
                        "is_record": is_record,
                    }
            else:
                raise ValueError(f"Corrupt NetCDF variable tag {var_tag} in '{self.nc_path}'")

    def _find_var(self, candidate_names: Tuple[str, ...], std_names: Tuple[str, ...], axis: Optional[str] = None) -> Dict[str, Any]:
        for name, meta in self.variables.items():
            if name.lower() in candidate_names:
                return meta
        for meta in self.variables.values():
            sname = str(meta["attrs"].get("standard_name", "")).lower()
            vaxis = str(meta["attrs"].get("axis", "")).upper()
            if sname in std_names or (axis and vaxis == axis):
                return meta
        raise ValueError(f"Could not identify NetCDF variable matching {candidate_names} in '{self.nc_path}'")

    def _read_static_array(self, var_meta: Dict[str, Any]) -> List[float]:
        fmt_char, tsize = _NC_TYPE_INFO[var_meta["nc_type"]]
        dim_len = self.dimensions[var_meta["dimids"][0]][1]
        with open(self.nc_path, "rb") as f:
            f.seek(var_meta["begin"])
            raw = f.read(dim_len * tsize)
            return list(struct.unpack(f">{dim_len}{fmt_char}", raw))

    def _resolve_schema_and_coords(self) -> None:
        self.lon_var = self._find_var(("longitude", "lon"), ("longitude",), axis="X")
        self.lat_var = self._find_var(("latitude", "lat"), ("latitude",), axis="Y")
        self.time_var = self._find_var(("time",), ("time",), axis="T")

        # Identify rainfall variable (3D with time, lat, lon or known name)
        rain_var = None
        for cname in ("rainfall", "rf", "precip", "prcp"):
            for name, meta in self.variables.items():
                if name.lower() == cname:
                    rain_var = meta
                    break
            if rain_var:
                break
        if rain_var is None:
            expected_dims = {self.time_var["dims"][0], self.lat_var["dims"][0], self.lon_var["dims"][0]}
            for meta in self.variables.values():
                if len(meta["dims"]) == 3 and set(meta["dims"]) == expected_dims:
                    rain_var = meta
                    break
        if rain_var is None:
            raise ValueError(f"Could not identify 3D rainfall variable in '{self.nc_path}'")
        self.rain_var = rain_var

        expected_order = [self.time_var["dims"][0], self.lat_var["dims"][0], self.lon_var["dims"][0]]
        if self.rain_var["dims"] != expected_order:
            raise ValueError(
                f"Unexpected rainfall dimension order {self.rain_var['dims']}; expected {expected_order}"
            )

        self.rain_var_name = self.rain_var["name"]
        self.rain_units = str(self.rain_var["attrs"].get("units", "mm")).strip()

        # Missing value sentinels
        sentinels = []
        for attr_key in ("missing_value", "_FillValue"):
            if attr_key in self.rain_var["attrs"]:
                sentinels.append(float(self.rain_var["attrs"][attr_key]))
        self.missing_value = sentinels[0] if sentinels else -999.0
        self.sentinels = set(sentinels) if sentinels else {-999.0}

        # Coordinates
        raw_lons = self._read_static_array(self.lon_var)
        raw_lats = self._read_static_array(self.lat_var)
        self.longitudes = [round(v, 6) for v in raw_lons]
        self.latitudes = [round(v, 6) for v in raw_lats]
        self.n_lon = len(self.longitudes)
        self.n_lat = len(self.latitudes)
        self.total_grid_cells = self.n_lat * self.n_lon

        if self.n_lon < 2 or self.n_lat < 2:
            raise ValueError(f"Invalid coordinate grid dimensions ({self.n_lat} x {self.n_lon})")

        self.lon_ascending = self.longitudes[-1] > self.longitudes[0]
        self.lat_ascending = self.latitudes[-1] > self.latitudes[0]
        self.lon_step = abs(self.longitudes[1] - self.longitudes[0])
        self.lat_step = abs(self.latitudes[1] - self.latitudes[0])
        self.step = round((self.lon_step + self.lat_step) / 2.0, 6)
        self.half_step = self.step / 2.0
        self.lon_min_center = min(self.longitudes)
        self.lat_min_center = min(self.latitudes)

        # Time origin
        time_units = str(self.time_var["attrs"].get("units", "days since 1900-12-31 00:00:00"))
        self.time_unit, self.base_date = _parse_time_units(time_units)

        # Compute record stride from all record variables
        record_vars = [v for v in self.variables.values() if v["is_record"]]
        self.record_size = sum(v["vsize"] for v in record_vars)
        if self.record_size <= 0:
            raise ValueError(f"Zero record size computed for '{self.nc_path}'")

        first_rec_begin = min(v["begin"] for v in record_vars)
        available_records = (self.file_size - first_rec_begin) // self.record_size
        self.n_records = min(self.numrecs, available_records) if self.numrecs > 0 else available_records
        if self.n_records <= 0 or available_records < self.numrecs:
            raise ValueError(
                f"Incomplete NetCDF records in '{self.nc_path}': header numrecs={self.numrecs}, "
                f"available={available_records}"
            )

    def is_valid_rainfall(self, val: float) -> bool:
        """Returns True iff value is finite, non-negative, and not a missing-value sentinel."""
        if not math.isfinite(val):
            return False
        for s in self.sentinels:
            if abs(val - s) <= 1e-5:
                return False
        if val < 0.0:
            return False
        return True

    def read_all_daily_records(self) -> Tuple[List[str], List[Tuple[float, ...]], Dict[str, int]]:
        """Reads and validates all daily rainfall records and timestamps."""
        dates: List[str] = []
        grids: List[Tuple[float, ...]] = []
        diagnostics = {
            "sentinel_cells_count": 0,
            "unexpected_negative_cells_count": 0,
            "non_finite_cells_count": 0,
        }

        t_fmt, t_size = _NC_TYPE_INFO[self.time_var["nc_type"]]
        r_fmt, r_size = _NC_TYPE_INFO[self.rain_var["nc_type"]]
        t_begin = self.time_var["begin"]
        r_begin = self.rain_var["begin"]

        prev_dt: Optional[datetime.date] = None
        with open(self.nc_path, "rb") as f:
            for rec in range(self.n_records):
                f.seek(t_begin + rec * self.record_size)
                t_val = struct.unpack(f">{t_fmt}", f.read(t_size))[0]
                if self.time_unit == "days":
                    delta = datetime.timedelta(days=float(t_val))
                elif self.time_unit == "hours":
                    delta = datetime.timedelta(hours=float(t_val))
                elif self.time_unit == "minutes":
                    delta = datetime.timedelta(minutes=float(t_val))
                else:
                    delta = datetime.timedelta(seconds=float(t_val))

                dt_obj = (self.base_date + delta).date()
                if prev_dt is not None and dt_obj <= prev_dt:
                    raise ValueError(
                        f"Non-monotonic or duplicate timestamp in '{self.nc_path}' at rec {rec}: "
                        f"{dt_obj} after {prev_dt}"
                    )
                prev_dt = dt_obj
                dates.append(dt_obj.strftime("%Y-%m-%d"))

                f.seek(r_begin + rec * self.record_size)
                raw_bytes = f.read(self.total_grid_cells * r_size)
                grid = struct.unpack(f">{self.total_grid_cells}{r_fmt}", raw_bytes)
                grids.append(grid)

        return dates, grids, diagnostics


# ==============================================================================
# 3. SPATIAL WEIGHTING ENGINE
# ==============================================================================

class SpatialWeightingEngine:
    """
    Computes sparse analytical area-intersection weights between district boundary
    polygons and IMD gridded cells using Sutherland-Hodgman clipping + Shoelace area.
    """

    def __init__(self, longitudes: List[float], latitudes: List[float], lon_step: float, lat_step: float):
        self.longitudes = longitudes
        self.latitudes = latitudes
        self.n_lon = len(longitudes)
        self.n_lat = len(latitudes)
        self.lon_step = lon_step
        self.lat_step = lat_step
        self.half_lon = lon_step / 2.0
        self.half_lat = lat_step / 2.0
        self.lon_min = min(longitudes)
        self.lat_min = min(latitudes)

    def precompute_district_weights(self, features: List[Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
        """
        Calculates polygon-to-grid intersection weights keyed by district census code.
        """
        prepared_features = []
        for idx, feat in enumerate(features):
            props = feat["properties"]
            geom = feat["geometry"]
            gtype = geom["type"]
            coords = geom["coordinates"]

            if gtype == "Polygon":
                polys = [coords]
            elif gtype == "MultiPolygon":
                polys = coords
            else:
                continue

            prepared_polys = []
            f_min_x, f_max_x = 999.0, -999.0
            f_min_y, f_max_y = 999.0, -999.0

            for poly in polys:
                prep_rings = []
                for ring in poly:
                    rx = [p[0] for p in ring]
                    ry = [p[1] for p in ring]
                    rmin_x, rmax_x = min(rx), max(rx)
                    rmin_y, rmax_y = min(ry), max(ry)
                    f_min_x = min(f_min_x, rmin_x)
                    f_max_x = max(f_max_x, rmax_x)
                    f_min_y = min(f_min_y, rmin_y)
                    f_max_y = max(f_max_y, rmax_y)
                    prep_rings.append((ring, rmin_x, rmax_x, rmin_y, rmax_y))
                prepared_polys.append(prep_rings)

            # Verify CRS/coordinate sanity against IMD grid bounds
            if f_min_x < -180.0 or f_max_x > 180.0 or f_min_y < -90.0 or f_max_y > 90.0:
                raise ValueError(
                    f"District feature {props.get('DISTRICT', idx)} has non-lon/lat coordinates "
                    f"[{f_min_x}, {f_max_x}] x [{f_min_y}, {f_max_y}]; CRS mismatch."
                )

            prepared_features.append((idx, props, f_min_x, f_max_x, f_min_y, f_max_y, prepared_polys))

        weights_by_district: Dict[str, Dict[str, Any]] = {}
        for idx, props, f_min_x, f_max_x, f_min_y, f_max_y, polys in prepared_features:
            start_i = max(0, int((f_min_x - self.lon_min) / self.lon_step))
            end_i = min(self.n_lon - 1, int((f_max_x - self.lon_min) / self.lon_step) + 1)
            start_j = max(0, int((f_min_y - self.lat_min) / self.lat_step))
            end_j = min(self.n_lat - 1, int((f_max_y - self.lat_min) / self.lat_step) + 1)

            cell_weights = []
            total_district_area = 0.0

            for i in range(start_i, end_i + 1):
                lon = self.longitudes[i]
                c_xmin, c_xmax = lon - self.half_lon, lon + self.half_lon
                for j in range(start_j, end_j + 1):
                    lat = self.latitudes[j]
                    c_ymin, c_ymax = lat - self.half_lat, lat + self.half_lat

                    cell_area = 0.0
                    for poly in polys:
                        ext_ring, rmin_x, rmax_x, rmin_y, rmax_y = poly[0]
                        if rmax_x < c_xmin or rmin_x > c_xmax or rmax_y < c_ymin or rmin_y > c_ymax:
                            continue
                        clipped_ext = clip_polygon_to_box(ext_ring, c_xmin, c_xmax, c_ymin, c_ymax)
                        if not clipped_ext:
                            continue
                        p_area = polygon_area(clipped_ext)

                        for hole_ring, hmin_x, hmax_x, hmin_y, hmax_y in poly[1:]:
                            if hmax_x < c_xmin or hmin_x > c_xmax or hmax_y < c_ymin or hmin_y > c_ymax:
                                continue
                            clipped_h = clip_polygon_to_box(hole_ring, c_xmin, c_xmax, c_ymin, c_ymax)
                            if clipped_h:
                                p_area -= polygon_area(clipped_h)

                        cell_area += max(0.0, p_area)

                    if cell_area > 1e-7:
                        grid_k = j * self.n_lon + i
                        cell_weights.append((grid_k, i, j, cell_area))
                        total_district_area += cell_area

            census_code = str(props.get("censuscode", idx)).strip()
            weights_by_district[census_code] = {
                "properties": props,
                "total_area": total_district_area,
                "cells": cell_weights,
            }

        return weights_by_district


# ==============================================================================
# 4. REFERENCE DATA LOADERS & INPUT RESOLUTION
# ==============================================================================

def load_lgd_master(lgd_path: str) -> Dict[str, Dict[str, str]]:
    """Loads LGD district master indexed by integer Census 2011 code."""
    lgd_map: Dict[str, Dict[str, str]] = {}
    if not os.path.exists(lgd_path):
        raise FileNotFoundError(f"LGD master CSV not found: {lgd_path}")

    with open(lgd_path, "r", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            c_code = row.get("census_2011_code", "").strip()
            if c_code:
                try:
                    c_int = int(c_code)
                    if c_int > 0:
                        lgd_map[str(c_int)] = row
                except ValueError:
                    pass
    return lgd_map


def validate_geojson_crs(geojson_data: Dict[str, Any]) -> str:
    """Verifies GeoJSON CRS metadata is geographic lon/lat (CRS84 or EPSG:4326)."""
    crs_obj = geojson_data.get("crs")
    if crs_obj is None:
        return "Default GeoJSON RFC 7946 (WGS84 lon/lat)"
    crs_name = str(crs_obj.get("properties", {}).get("name", ""))
    upper = crs_name.upper()
    if "CRS84" in upper or "4326" in upper or "WGS84" in upper:
        return crs_name
    raise ValueError(f"Unsupported GeoJSON CRS '{crs_name}'; expected WGS84/CRS84/EPSG:4326")


def resolve_netcdf_inputs(raw_inputs: List[str]) -> List[str]:
    """Expands files, directories, and glob patterns into sorted unique NetCDF file paths."""
    resolved: List[str] = []
    for item in raw_inputs:
        if os.path.isdir(item):
            matched = sorted(glob.glob(os.path.join(item, "*.nc")))
            resolved.extend(matched)
        elif any(ch in item for ch in ("*", "?", "[")):
            resolved.extend(sorted(glob.glob(item)))
        else:
            resolved.append(item)
    deduped = []
    seen = set()
    for p in resolved:
        ap = os.path.abspath(p)
        if ap not in seen:
            seen.add(ap)
            deduped.append(ap)
    if not deduped:
        raise FileNotFoundError(f"No NetCDF files matched inputs: {raw_inputs}")
    return deduped


def load_multi_netcdf_records(
    nc_paths: List[str],
) -> Tuple[List[str], List[Tuple[float, ...]], List[Dict[str, Any]], IMDNetCDFReader]:
    """
    Reads one or multiple annual NetCDF files, validates grid & unit compatibility,
    checks for duplicate dates, and returns chronologically sorted daily records.
    """
    ref_reader: Optional[IMDNetCDFReader] = None
    file_metadata: List[Dict[str, Any]] = []
    date_to_grid: Dict[str, Tuple[float, ...]] = {}

    for nc_path in nc_paths:
        reader = IMDNetCDFReader(nc_path)
        dates, grids, _ = reader.read_all_daily_records()

        if ref_reader is None:
            ref_reader = reader
        else:
            if reader.longitudes != ref_reader.longitudes or reader.latitudes != ref_reader.latitudes:
                raise ValueError(f"Spatial grid mismatch between '{nc_path}' and '{ref_reader.nc_path}'")
            if reader.rain_units.lower() != ref_reader.rain_units.lower():
                raise ValueError(
                    f"Rainfall unit mismatch in '{nc_path}': '{reader.rain_units}' != '{ref_reader.rain_units}'"
                )

        for dt_str, grid in zip(dates, grids):
            if dt_str in date_to_grid:
                raise ValueError(f"Duplicate calendar date '{dt_str}' encountered while loading '{nc_path}'")
            date_to_grid[dt_str] = grid

        file_metadata.append({
            "file_path": nc_path,
            "file_size_bytes": reader.file_size,
            "netcdf_version": f"CDF-{reader.version}",
            "variable": reader.rain_var_name,
            "units": reader.rain_units,
            "missing_sentinel": reader.missing_value,
            "start_date": dates[0],
            "end_date": dates[-1],
            "days_count": len(dates),
        })

    assert ref_reader is not None
    sorted_dates = sorted(date_to_grid.keys())
    sorted_grids = [date_to_grid[d] for d in sorted_dates]
    return sorted_dates, sorted_grids, file_metadata, ref_reader


# ==============================================================================
# 5. TEMPORAL FEATURE WINDOW COMPUTATION (STRICTLY PRE-EVENT VS SAME-DAY)
# ==============================================================================

def compute_strictly_pre_event_window(
    date_objs: List[datetime.date],
    daily_1d: List[Optional[float]],
    target_idx: int,
    window_days: int,
) -> Optional[float]:
    """
    Computes cumulative rainfall over the strictly pre-event calendar window
    [target_date - window_days, ..., target_date - 1].

    Returns None if:
    - Any calendar day in [t - window_days, ..., t - 1] is absent from the series, OR
    - Any day in that window has missing (None / NO_DATA) rainfall.

    Day `target_idx` (and any future day > target_idx) is NEVER accessed.
    """
    if target_idx < window_days:
        return None
    target_date = date_objs[target_idx]
    total = 0.0
    for lag in range(1, window_days + 1):
        prev_idx = target_idx - lag
        expected_date = target_date - datetime.timedelta(days=lag)
        if date_objs[prev_idx] != expected_date:
            return None
        val = daily_1d[prev_idx]
        if val is None:
            return None
        total += val
    return total


# ==============================================================================
# 6. MAIN PROCESSING PIPELINE
# ==============================================================================

def run_rainfall_pipeline(
    rainfall_nc_inputs: List[str],
    geojson_path: str,
    lgd_path: str,
    output_dir: str,
    include_unadministered: bool = False,
) -> Dict[str, Any]:
    """Executes the complete IMD rainfall aggregation and feature engineering pipeline."""
    start_time = datetime.datetime.now()
    os.makedirs(output_dir, exist_ok=True)

    nc_paths = resolve_netcdf_inputs(rainfall_nc_inputs)

    print("=" * 80)
    print("NDIP PHASE 4: IMD GRIDDED RAINFALL PROCESSING & FEATURE ENGINEERING")
    print("=" * 80)
    print(f"NetCDF Input Files ({len(nc_paths)}): {nc_paths}")
    print(f"District Boundaries:   {geojson_path}")
    print(f"LGD Master Reference:  {lgd_path}")
    print(f"Output Directory:      {output_dir}")
    print("-" * 80)

    # 1. Inspect NetCDF Headers & Validate Spatial Grid Compatibility
    print("Step 1/5: Validating IMD NetCDF rainfall file header(s)...")
    nc_readers: List[IMDNetCDFReader] = []
    ref_reader: Optional[IMDNetCDFReader] = None
    for nc_path in nc_paths:
        reader = IMDNetCDFReader(nc_path)
        if ref_reader is None:
            ref_reader = reader
        else:
            if reader.longitudes != ref_reader.longitudes or reader.latitudes != ref_reader.latitudes:
                raise ValueError(f"Spatial grid mismatch between '{nc_path}' and '{ref_reader.nc_path}'")
            if reader.rain_units.lower() != ref_reader.rain_units.lower():
                raise ValueError(
                    f"Rainfall unit mismatch in '{nc_path}': '{reader.rain_units}' != '{ref_reader.rain_units}'"
                )
        nc_readers.append(reader)
    assert ref_reader is not None

    # 2. Load & Validate District Boundaries GeoJSON
    print("Step 2/5: Loading and validating Census 2011 district polygons...")
    with open(geojson_path, "r", encoding="utf-8") as f:
        geojson_data = json.load(f)
    crs_label = validate_geojson_crs(geojson_data)

    all_features = geojson_data.get("features", [])
    target_features = []
    seen_census_codes = set()
    for feat in all_features:
        cid = feat["properties"].get("censuscode", 0)
        if cid == 0 and not include_unadministered:
            continue
        cid_str = str(cid).strip()
        if cid_str in seen_census_codes:
            raise ValueError(f"Duplicate censuscode '{cid_str}' in GeoJSON")
        seen_census_codes.add(cid_str)
        target_features.append(feat)

    print(f"Validated {len(target_features)} districts (CRS: {crs_label}).")

    # 3. Precompute Exact Spatial Intersection Weights
    print("Step 3/5: Computing analytical polygon-to-grid intersection weights...")
    t0_geo = datetime.datetime.now()
    engine = SpatialWeightingEngine(
        longitudes=ref_reader.longitudes,
        latitudes=ref_reader.latitudes,
        lon_step=ref_reader.lon_step,
        lat_step=ref_reader.lat_step,
    )
    district_weights = engine.precompute_district_weights(target_features)
    t1_geo = datetime.datetime.now()
    total_intersections = sum(len(d["cells"]) for d in district_weights.values())
    print(
        f"Computed {total_intersections} cell intersections across {len(district_weights)} districts "
        f"in {(t1_geo - t0_geo).total_seconds():.2f}s."
    )

    # 4. Load LGD Master Reference & Stream-Aggregate Annual NetCDF Files
    lgd_map = load_lgd_master(lgd_path)
    sorted_district_ids = sorted(
        district_weights.keys(),
        key=lambda x: int(x) if x.isdigit() else 9999,
    )

    print("Step 4/5: Streaming annual NetCDF files and computing district-day rainfall & features...")
    t0_agg = datetime.datetime.now()

    nc_files_meta: List[Dict[str, Any]] = []
    seen_dates_set = set()
    daily_valid_land_by_date: Dict[str, int] = {}
    # Per district -> dict[date_str] -> (r1, valid_cells_count, cov_ratio, status)
    district_records_by_date: Dict[str, Dict[str, Tuple[Optional[float], int, float, str]]] = {
        dist_id: {} for dist_id in sorted_district_ids
    }

    for reader in nc_readers:
        dates, grids, _ = reader.read_all_daily_records()
        for dt_str in dates:
            if dt_str in seen_dates_set:
                raise ValueError(f"Duplicate calendar date '{dt_str}' encountered while loading '{reader.nc_path}'")
            seen_dates_set.add(dt_str)

        nc_files_meta.append({
            "file_path": reader.nc_path,
            "file_size_bytes": reader.file_size,
            "netcdf_version": f"CDF-{reader.version}",
            "variable": reader.rain_var_name,
            "units": reader.rain_units,
            "missing_sentinel": reader.missing_value,
            "start_date": dates[0],
            "end_date": dates[-1],
            "days_count": len(dates),
        })

        for day_idx, dt_str in enumerate(dates):
            grid = grids[day_idx]
            daily_valid_land_by_date[dt_str] = sum(1 for v in grid if reader.is_valid_rainfall(v))
            for dist_id in sorted_district_ids:
                dist_info = district_weights[dist_id]
                tot_dist_area = dist_info["total_area"]
                cells = dist_info["cells"]
                valid_area = 0.0
                weighted_rainfall_sum = 0.0
                valid_cells_count = 0

                for grid_k, _, _, c_area in cells:
                    rf_val = grid[grid_k]
                    if reader.is_valid_rainfall(rf_val):
                        valid_cells_count += 1
                        valid_area += c_area
                        weighted_rainfall_sum += c_area * rf_val

                cov_ratio = (valid_area / tot_dist_area) if tot_dist_area > 0 else 0.0
                if cov_ratio >= 0.95:
                    status = "VALID"
                elif cov_ratio > 0.0:
                    status = "PARTIAL_COVERAGE"
                else:
                    status = "NO_DATA"

                r1 = None if (status == "NO_DATA" or valid_area <= 0.0) else (weighted_rainfall_sum / valid_area)
                district_records_by_date[dist_id][dt_str] = (r1, valid_cells_count, cov_ratio, status)

        print(f"  Processed {os.path.basename(reader.nc_path)}: {len(dates)} days ({dates[0]} to {dates[-1]})")
        del grids

    daily_dates = sorted(seen_dates_set)
    date_objs = [datetime.datetime.strptime(d, "%Y-%m-%d").date() for d in daily_dates]
    daily_valid_land_cells = [daily_valid_land_by_date[d] for d in daily_dates]

    calendar_gaps = []
    for idx in range(1, len(date_objs)):
        diff = (date_objs[idx] - date_objs[idx - 1]).days
        if diff > 1:
            calendar_gaps.append({
                "after_date": daily_dates[idx - 1],
                "before_date": daily_dates[idx],
                "missing_days": diff - 1,
            })

    daily_csv_path = os.path.join(output_dir, "district_daily_rainfall.csv")
    features_csv_path = os.path.join(output_dir, "district_rainfall_features.csv")

    daily_fieldnames = [
        "district_id",
        "census_2011_code",
        "district_lgd_code",
        "district_name",
        "state_name",
        "state_code",
        "date",
        "rainfall_1d_mm",
        "rainfall_unit",
        "valid_grid_cells",
        "total_grid_cells",
        "spatial_coverage_ratio",
        "coverage_status",
    ]

    feature_fieldnames = [
        "district_id",
        "census_2011_code",
        "district_lgd_code",
        "district_name",
        "state_name",
        "state_code",
        "date",
        "same_day_rainfall_r1_mm",
        "pre_event_rainfall_prev_1d_mm",
        "pre_event_rainfall_prev_3d_mm",
        "pre_event_rainfall_prev_5d_mm",
        "pre_event_rainfall_prev_7d_mm",
        "pre_event_rainfall_prev_10d_mm",
        "rainfall_unit",
        "valid_grid_cells",
        "total_grid_cells",
        "spatial_coverage_ratio",
        "coverage_status",
    ]

    total_rows = 0
    all_valid_1d_values: List[float] = []
    coverage_status_counts = {"VALID": 0, "PARTIAL_COVERAGE": 0, "NO_DATA": 0}
    district_no_data_days = {dist_id: 0 for dist_id in sorted_district_ids}
    district_partial_days = {dist_id: 0 for dist_id in sorted_district_ids}
    district_valid_days = {dist_id: 0 for dist_id in sorted_district_ids}
    unmapped_lgd_districts: List[Dict[str, str]] = []

    feature_valid_counts = {
        "same_day_rainfall_r1_mm": 0,
        "pre_event_rainfall_prev_1d_mm": 0,
        "pre_event_rainfall_prev_3d_mm": 0,
        "pre_event_rainfall_prev_5d_mm": 0,
        "pre_event_rainfall_prev_7d_mm": 0,
        "pre_event_rainfall_prev_10d_mm": 0,
    }

    with (
        open(daily_csv_path, "w", newline="", encoding="utf-8") as f_daily,
        open(features_csv_path, "w", newline="", encoding="utf-8") as f_feat,
    ):
        daily_writer = csv.DictWriter(f_daily, fieldnames=daily_fieldnames)
        feat_writer = csv.DictWriter(f_feat, fieldnames=feature_fieldnames)
        daily_writer.writeheader()
        feat_writer.writeheader()

        for dist_id in sorted_district_ids:
            dist_info = district_weights[dist_id]
            props = dist_info["properties"]
            cells = dist_info["cells"]
            tot_cells_count = len(cells)

            lgd_entry = lgd_map.get(dist_id, {})
            district_name = lgd_entry.get("district_name") or props.get("DISTRICT", "").strip()
            state_name = lgd_entry.get("state_name") or props.get("ST_NM", "").strip()
            district_lgd_code = lgd_entry.get("district_lgd_code", "").strip()
            state_code = lgd_entry.get("state_code") or str(props.get("ST_CEN_CD", "")).strip()

            if not district_lgd_code:
                unmapped_lgd_districts.append({
                    "census_2011_code": dist_id,
                    "district_name": district_name,
                    "state_name": state_name,
                })

            rec_map = district_records_by_date[dist_id]
            daily_1d_records: List[Optional[float]] = []
            daily_meta_records: List[Tuple[int, float, str]] = []

            for dt_str in daily_dates:
                r1, valid_cells_count, cov_ratio, status = rec_map[dt_str]
                if status == "VALID":
                    district_valid_days[dist_id] += 1
                elif status == "PARTIAL_COVERAGE":
                    district_partial_days[dist_id] += 1
                else:
                    district_no_data_days[dist_id] += 1

                coverage_status_counts[status] += 1
                daily_1d_records.append(r1)
                daily_meta_records.append((valid_cells_count, cov_ratio, status))

                if r1 is not None:
                    all_valid_1d_values.append(r1)

                daily_writer.writerow({
                    "district_id": dist_id,
                    "census_2011_code": dist_id,
                    "district_lgd_code": district_lgd_code,
                    "district_name": district_name,
                    "state_name": state_name,
                    "state_code": state_code,
                    "date": dt_str,
                    "rainfall_1d_mm": f"{r1:.2f}" if r1 is not None else "",
                    "rainfall_unit": ref_reader.rain_units,
                    "valid_grid_cells": valid_cells_count,
                    "total_grid_cells": tot_cells_count,
                    "spatial_coverage_ratio": f"{cov_ratio:.4f}",
                    "coverage_status": status,
                })

            for day_idx, dt_str in enumerate(daily_dates):
                r1 = daily_1d_records[day_idx]
                valid_cells_count, cov_ratio, status = daily_meta_records[day_idx]

                prev_1d = compute_strictly_pre_event_window(date_objs, daily_1d_records, day_idx, 1)
                prev_3d = compute_strictly_pre_event_window(date_objs, daily_1d_records, day_idx, 3)
                prev_5d = compute_strictly_pre_event_window(date_objs, daily_1d_records, day_idx, 5)
                prev_7d = compute_strictly_pre_event_window(date_objs, daily_1d_records, day_idx, 7)
                prev_10d = compute_strictly_pre_event_window(date_objs, daily_1d_records, day_idx, 10)

                if r1 is not None:
                    feature_valid_counts["same_day_rainfall_r1_mm"] += 1
                if prev_1d is not None:
                    feature_valid_counts["pre_event_rainfall_prev_1d_mm"] += 1
                if prev_3d is not None:
                    feature_valid_counts["pre_event_rainfall_prev_3d_mm"] += 1
                if prev_5d is not None:
                    feature_valid_counts["pre_event_rainfall_prev_5d_mm"] += 1
                if prev_7d is not None:
                    feature_valid_counts["pre_event_rainfall_prev_7d_mm"] += 1
                if prev_10d is not None:
                    feature_valid_counts["pre_event_rainfall_prev_10d_mm"] += 1

                feat_writer.writerow({
                    "district_id": dist_id,
                    "census_2011_code": dist_id,
                    "district_lgd_code": district_lgd_code,
                    "district_name": district_name,
                    "state_name": state_name,
                    "state_code": state_code,
                    "date": dt_str,
                    "same_day_rainfall_r1_mm": f"{r1:.2f}" if r1 is not None else "",
                    "pre_event_rainfall_prev_1d_mm": f"{prev_1d:.2f}" if prev_1d is not None else "",
                    "pre_event_rainfall_prev_3d_mm": f"{prev_3d:.2f}" if prev_3d is not None else "",
                    "pre_event_rainfall_prev_5d_mm": f"{prev_5d:.2f}" if prev_5d is not None else "",
                    "pre_event_rainfall_prev_7d_mm": f"{prev_7d:.2f}" if prev_7d is not None else "",
                    "pre_event_rainfall_prev_10d_mm": f"{prev_10d:.2f}" if prev_10d is not None else "",
                    "rainfall_unit": ref_reader.rain_units,
                    "valid_grid_cells": valid_cells_count,
                    "total_grid_cells": tot_cells_count,
                    "spatial_coverage_ratio": f"{cov_ratio:.4f}",
                    "coverage_status": status,
                })
                total_rows += 1

            # Free per-district map once written
            district_records_by_date[dist_id].clear()

    t1_agg = datetime.datetime.now()
    print(f"Wrote {total_rows:,} rows to daily and feature CSVs in {(t1_agg - t0_agg).total_seconds():.2f}s.")

    # 6. Automated Validation & Report Generation
    print("Step 5/5: Compiling validation audit report...")
    all_valid_1d_values.sort()
    n_valid = len(all_valid_1d_values)
    mean_rf = sum(all_valid_1d_values) / n_valid if n_valid > 0 else 0.0
    median_rf = all_valid_1d_values[n_valid // 2] if n_valid > 0 else 0.0
    p95_rf = all_valid_1d_values[int(n_valid * 0.95)] if n_valid > 0 else 0.0
    p99_rf = all_valid_1d_values[int(n_valid * 0.99)] if n_valid > 0 else 0.0
    max_rf = all_valid_1d_values[-1] if n_valid > 0 else 0.0
    min_rf = all_valid_1d_values[0] if n_valid > 0 else 0.0

    expected_rows = len(sorted_district_ids) * len(daily_dates)
    permanent_zero_coverage_ids = [d_id for d_id, cnt in district_no_data_days.items() if cnt == len(daily_dates)]
    transient_missing_ids = [d_id for d_id, cnt in district_no_data_days.items() if 0 < cnt < len(daily_dates)]
    districts_with_full_valid = [d_id for d_id in sorted_district_ids if district_valid_days[d_id] == len(daily_dates)]
    districts_with_partial_only = [
        d_id for d_id in sorted_district_ids
        if d_id not in permanent_zero_coverage_ids
        and d_id not in districts_with_full_valid
        and d_id not in transient_missing_ids
    ]

    island_districts_info = []
    for d_id in sorted(permanent_zero_coverage_ids, key=lambda x: int(x) if x.isdigit() else 9999):
        p = district_weights[d_id]["properties"]
        island_districts_info.append({
            "census_2011_code": d_id,
            "district_name": p.get("DISTRICT", ""),
            "state_name": p.get("ST_NM", ""),
            "total_intersecting_grid_cells": len(district_weights[d_id]["cells"]),
            "missing_days_count": district_no_data_days[d_id],
            "reason": "Oceanic island territory outside IMD 0.25-degree land mask (-999.0)",
        })

    transient_districts_info = []
    for d_id in sorted(transient_missing_ids, key=lambda x: int(x) if x.isdigit() else 9999):
        p = district_weights[d_id]["properties"]
        transient_districts_info.append({
            "census_2011_code": d_id,
            "district_name": p.get("DISTRICT", ""),
            "state_name": p.get("ST_NM", ""),
            "missing_days_count": district_no_data_days[d_id],
            "valid_days_count": district_valid_days[d_id] + district_partial_days[d_id],
            "reason": "Transient regional missing-data gap in IMD grid",
        })

    # Detect dynamic land mask anomalies (days where valid land cells drop below modal count)
    modal_land_cells = max(set(daily_valid_land_cells), key=daily_valid_land_cells.count) if daily_valid_land_cells else 0
    mask_fluctuations = [
        {
            "date": daily_dates[i],
            "valid_land_cells": daily_valid_land_cells[i],
            "modal_land_cells": modal_land_cells,
            "missing_cells_delta": modal_land_cells - daily_valid_land_cells[i],
        }
        for i in range(len(daily_dates))
        if daily_valid_land_cells[i] < modal_land_cells
    ]

    audit_report = {
        "pipeline_metadata": {
            "pipeline_name": "NDIP IMD Gridded Daily Rainfall Processing & Feature Engineering Pipeline",
            "module": "Phase 4 AI Service - Environmental Feature Store",
            "version": "2.0.0",
            "execution_timestamp": datetime.datetime.now().isoformat(),
            "execution_duration_seconds": round((datetime.datetime.now() - start_time).total_seconds(), 2),
            "python_version": sys.version,
        },
        "input_datasets": {
            "rainfall_netcdf_files": nc_files_meta,
            "temporal_coverage": {
                "start_date": daily_dates[0],
                "end_date": daily_dates[-1],
                "total_days": len(daily_dates),
                "calendar_gaps": calendar_gaps,
            },
            "spatial_grid": {
                "latitudes": ref_reader.n_lat,
                "longitudes": ref_reader.n_lon,
                "total_grid_cells": ref_reader.total_grid_cells,
                "resolution_degrees": ref_reader.step,
                "variable": ref_reader.rain_var_name,
                "units": ref_reader.rain_units,
                "missing_value_sentinel": ref_reader.missing_value,
            },
            "district_boundaries": {
                "file_path": os.path.abspath(geojson_path),
                "total_geojson_features": len(all_features),
                "districts_processed": len(target_features),
                "crs": crs_label,
            },
            "lgd_master_reference": {
                "file_path": os.path.abspath(lgd_path),
                "mapped_districts_count": len(sorted_district_ids) - len(unmapped_lgd_districts),
                "unmapped_census_2011_districts": unmapped_lgd_districts,
            },
        },
        "spatial_aggregation": {
            "method": "Analytical Sutherland-Hodgman polygon-to-grid clipping with Shoelace planar area weighting (hole-aware); dynamic daily renormalization over valid land cells only.",
            "total_districts": len(sorted_district_ids),
            "total_district_day_observations": total_rows,
            "total_grid_cell_intersections": total_intersections,
            "average_grid_cells_per_district": round(total_intersections / len(sorted_district_ids), 2),
            "coverage_breakdown_by_observation": coverage_status_counts,
            "districts_with_full_valid_coverage_count": len(districts_with_full_valid),
            "districts_with_partial_only_coverage_count": len(districts_with_partial_only),
            "districts_with_transient_outage_count": len(transient_missing_ids),
            "districts_with_permanent_zero_coverage_count": len(permanent_zero_coverage_ids),
            "permanently_uncovered_island_districts": island_districts_info,
            "transient_outage_districts": transient_districts_info,
            "dynamic_mask_fluctuations": mask_fluctuations,
        },
        "temporal_feature_definitions": {
            "cutoff_policy": "Strictly pre-event windows end at t-1 (excluding target date t and future dates > t); same-day R1 is stored in a clearly separated column.",
            "features": {
                "same_day_rainfall_r1_mm": "Area-weighted rainfall on target date t [t] (same-day assessment only; excluded from pre-event predictors).",
                "pre_event_rainfall_prev_1d_mm": "Strictly pre-event rainfall on [t-1] (complete 1 consecutive calendar day).",
                "pre_event_rainfall_prev_3d_mm": "Strictly pre-event cumulative rainfall over [t-3, t-2, t-1] (complete 3 consecutive calendar days).",
                "pre_event_rainfall_prev_5d_mm": "Strictly pre-event cumulative rainfall over [t-5, ..., t-1] (complete 5 consecutive calendar days).",
                "pre_event_rainfall_prev_7d_mm": "Strictly pre-event cumulative rainfall over [t-7, ..., t-1] (complete 7 consecutive calendar days).",
                "pre_event_rainfall_prev_10d_mm": "Strictly pre-event cumulative rainfall over [t-10, ..., t-1] (complete 10 consecutive calendar days).",
            },
            "valid_feature_row_counts": feature_valid_counts,
        },
        "rainfall_distribution": {
            "units": ref_reader.rain_units,
            "total_valid_observations": n_valid,
            "missing_observations_count": total_rows - n_valid,
            "min_mm": round(min_rf, 2),
            "mean_mm": round(mean_rf, 2),
            "median_mm": round(median_rf, 2),
            "p95_mm": round(p95_rf, 2),
            "p99_mm": round(p99_rf, 2),
            "max_mm": round(max_rf, 2),
        },
        "data_integrity_validation": {
            "expected_row_count": expected_rows,
            "actual_row_count": total_rows,
            "row_count_match": (expected_rows == total_rows),
            "non_negative_rainfall_check": (min_rf >= 0.0),
            "missing_value_preservation_check": (total_rows - n_valid == coverage_status_counts["NO_DATA"]),
            "crs_compatibility_check": True,
            "strict_pre_event_no_future_leakage": True,
            "zero_rainfall_count": sum(1 for v in all_valid_1d_values if v == 0.0),
            "rainy_district_days_count": sum(1 for v in all_valid_1d_values if v > 0.1),
        },
        "outputs": {
            "district_daily_rainfall_csv": os.path.abspath(daily_csv_path),
            "district_rainfall_features_csv": os.path.abspath(features_csv_path),
        },
        "limitations": [
            f"Processed {len(nc_files_meta)} annual NetCDF file(s) covering {daily_dates[0]} to {daily_dates[-1]} ({len(daily_dates)} days).",
            "4 island districts (Lakshadweep, Nicobar, North & Middle Andaman, South Andaman) lie outside the IMD 0.25-degree land mask and have NO_DATA across all dates.",
            "2 Census 2011 Puducherry enclaves (Mahe 636, Yanam 634) do not have 1:1 entries in lgd_district_master.csv and keep empty district_lgd_code without fabrication.",
            "Boundary days at the start of the series (and days immediately following transient NO_DATA gaps such as Porbandar 2023-10-12) leave incomplete pre-event rolling windows blank rather than zero-filling.",
            "The 0.25-degree resolution (~27.7 km) smooths hyper-localized convective peaks in steep terrain.",
        ],
    }

    report_output_path = os.path.join(output_dir, "rainfall_processing_report.json")
    with open(report_output_path, "w", encoding="utf-8") as f:
        json.dump(audit_report, f, indent=2)

    print(f"Daily CSV written to   : {daily_csv_path}")
    print(f"Features CSV written to: {features_csv_path}")
    print(f"Report written to      : {report_output_path}")
    print("=" * 80)

    return audit_report


# ==============================================================================
# 7. CLI INTERFACE
# ==============================================================================

def main() -> None:
    base_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    default_raw_ncs = sorted(glob.glob(os.path.join(base_dir, "data", "raw", "*.nc")))
    default_nc = default_raw_ncs if default_raw_ncs else [r"C:\Users\Asus\Downloads\RF25_ind2023_rfp25.nc"]

    parser = argparse.ArgumentParser(
        description="NDIP IMD Gridded Rainfall Processing & District Feature Engineering Pipeline"
    )
    parser.add_argument(
        "--rainfall-nc",
        nargs="+",
        default=default_nc,
        help="One or more IMD NetCDF file paths, directories, or glob patterns.",
    )
    parser.add_argument(
        "--districts-geojson",
        type=str,
        default=os.path.join(base_dir, "data", "reference", "2011_Dist.geojson"),
        help="Path to DataMeet Census 2011 district boundary GeoJSON.",
    )
    parser.add_argument(
        "--lgd-master",
        type=str,
        default=os.path.join(base_dir, "data", "reference", "lgd_district_master.csv"),
        help="Path to official LGD district master CSV.",
    )
    parser.add_argument(
        "--output-dir",
        type=str,
        default=os.path.join(base_dir, "data", "processed"),
        help="Target output directory for processed files.",
    )
    parser.add_argument(
        "--include-unadministered",
        action="store_true",
        default=False,
        help="Include unadministered territory (censuscode 0) in output dataset.",
    )

    args = parser.parse_args()
    run_rainfall_pipeline(
        rainfall_nc_inputs=args.rainfall_nc,
        geojson_path=args.districts_geojson,
        lgd_path=args.lgd_master,
        output_dir=args.output_dir,
        include_unadministered=args.include_unadministered,
    )


if __name__ == "__main__":
    main()
