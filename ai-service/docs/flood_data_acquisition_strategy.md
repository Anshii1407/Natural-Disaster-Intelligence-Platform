# Flood Prediction Data Acquisition Strategy — Phase 4
**Project:** National Disaster Intelligence Platform (NDIP)  
**Document Code:** `NDIP-AI-P4-DAS-001`  
**Date:** November 20, 2026  
**Status:** Approved Research Strategy  
**Location:** `ai-service/docs/flood_data_acquisition_strategy.md`

---

## 1. Executive Summary & Strategy Context

The dataset audit conducted in Task 1 established that the raw datasets currently available to the project (`floodevents_indofloods.csv`, `precipitation_variables_indofloods.csv`, `catchment_characteristics_indofloods.csv`, and `India_Flood_Inventory_v3.csv`) contain high-value historical flood records but suffer from two foundational structural barriers that preclude direct model training:

1. **Selection / Survival Bias (Absence of Negative Samples):** All 4,548 IndoFloods events and 6,876 IFI records represent positive flood occurrences. Training a binary classification model ("Will a flood begin in the next 24 hours?") on positive-only data is mathematically invalid; the model cannot learn the boundary between heavy rainfall that triggers a flood and heavy rainfall that drains safely.
2. **Spatial and Administrative Disconnect:** IndoFloods records are indexed by hydrologic river gauges without coordinates or district labels in the local tables, while IFI-Impacts records are administrative disaster reports with 100% missing coordinates and frequent multi-district aggregation (up to 267 districts per record).

This document establishes a **comprehensive, low-cost data acquisition strategy** for India-only flood risk prediction. It identifies, evaluates, and prioritizes free, authoritative, and scientifically validated data sources to build an analysis-ready training dataset, integrate the existing audited datasets without discarding them, and support future 24-hour operational inference in the `ai-service` FastAPI microservice.

---

## 2. Comprehensive Identification & Evaluation of Candidate Sources

### 2.1 Domain A: Historical Daily Rainfall Data

#### Source A1: IMD High-Resolution Gridded Daily Rainfall Dataset
- **Official URL:** [imdpune.gov.in](https://www.imdpune.gov.in/) | Open-source Python library: [imdlib (GitHub)](https://github.com/scrim-network/imdlib)
- **Variables Available:** Daily cumulative rainfall (mm).
- **Geographic Coverage:** Pan-India mainland ($6.5^\circ\text{N} - 38.5^\circ\text{N}, 66.5^\circ\text{E} - 100.0^\circ\text{E}$).
- **Temporal Coverage:** 1901 to 2023+ (updated annually).
- **Spatial Resolution:** $0.25^\circ \times 0.25^\circ$ (~$27\text{ km} \times 27\text{ km}$).
- **Format:** Binary (`.GRD`), NetCDF (`.nc`), convertible to Pandas/GeoTIFF via `imdlib`.
- **Accessibility & Procedure:** Freely accessible via the Python package `imdlib` (`pip install imdlib`). Automated download and caching directly from IMD Pune servers without paywalls.
- **Licensing & Restrictions:** Government of India Open Data / IMD Data Policy (Free for research and educational use; citation of Pai et al., 2014 required).
- **Model Relevance:** **Highest.** Serves as the national meteorological gold standard for India, calibrated against thousands of India Meteorological Department rain gauges.
- **Limitations:** Spatial resolution ($0.25^\circ$) may smooth localized convective cloudbursts in small urban/mountainous catchments; daily aggregation is fixed to 08:30 IST to 08:30 IST.

#### Source A2: ECMWF ERA5-Land Global Atmospheric Reanalysis
- **Official URL:** [Copernicus Climate Data Store (CDS)](https://cds.climate.copernicus.eu/)
- **Variables Available:** Total precipitation, liquid water equivalent, snowfall, hourly rain rate.
- **Geographic Coverage:** Global, full India coverage.
- **Temporal Coverage:** 1950 to present (latency: 5 days behind real time).
- **Spatial Resolution:** $0.1^\circ \times 0.1^\circ$ (~$9\text{ km} \times 9\text{ km}$).
- **Format:** GRIB, NetCDF-4.
- **Accessibility & Procedure:** Free registration on Copernicus CDS; programmatic batch downloads via Python `cdsapi`.
- **Licensing & Restrictions:** Open Data, Creative Commons Attribution 4.0 International (CC-BY 4.0). Full commercial and research use permitted.
- **Model Relevance:** **Very High.** Provides high-resolution, physically consistent meteorological forcing data.
- **Limitations:** Reanalysis product combining numerical weather models with satellite/station data; may exhibit regional precipitation bias along the Western Ghats and Himalayan foothills.

#### Source A3: NASA GPM IMERG (Integrated Multi-satellitE Retrievals for GPM)
- **Official URL:** [gpm.nasa.gov](https://gpm.nasa.gov/data/imerg) | [NASA Earthdata](https://earthdata.nasa.gov/)
- **Variables Available:** Calibrated precipitation rate (mm/hr), accumulation.
- **Geographic Coverage:** Quasi-global ($60^\circ\text{N} - 60^\circ\text{S}$), 100% India coverage.
- **Temporal Coverage:** June 2000 to present.
- **Spatial Resolution:** $0.1^\circ \times 0.1^\circ$ (~$10\text{ km} \times 10\text{ km}$).
- **Format:** HDF5, GeoTIFF, NetCDF-4.
- **Accessibility & Procedure:** Free NASA Earthdata user account; REST API and OPeNDAP access.
- **Licensing & Restrictions:** NASA Open Data Policy (unrestricted public use).
- **Model Relevance:** High for cross-validation; sub-daily (30-minute) resolution enables rapid onset detection.
- **Limitations:** Satellite infrared/microwave retrievals can underestimate heavy monsoonal orographic rainfall compared to surface gauges.

---

### 2.2 Domain B: Historical Weather & Land-Surface Data

#### Source B1: IMD Gridded Daily Temperature Dataset
- **Official URL:** [imdpune.gov.in](https://www.imdpune.gov.in/) via `imdlib`
- **Variables Available:** Daily Maximum Temperature ($T_{\max}$), Daily Minimum Temperature ($T_{\min}$).
- **Geographic Coverage:** Pan-India.
- **Temporal Coverage:** 1951 to 2023+.
- **Spatial Resolution:** $0.5^\circ \times 0.5^\circ$ or $1.0^\circ \times 1.0^\circ$.
- **Format:** Binary, NetCDF, Pandas DataFrame via `imdlib`.
- **Accessibility & Procedure:** Automated download via `imdlib.load('tmax', start, end)`.
- **Licensing & Restrictions:** Open for academic and research use (Srivastava et al., 2009).
- **Model Relevance:** High for calculating evapotranspiration and supporting the platform's dual heatwave/flood architecture.
- **Limitations:** $0.5^\circ$ resolution is coarser than the $0.25^\circ$ rainfall grid; does not supply relative humidity directly.

#### Source B2: ECMWF ERA5-Land Multi-Parameter Land Surface Variables
- **Official URL:** [cds.climate.copernicus.eu](https://cds.climate.copernicus.eu/)
- **Variables Available:** 2-meter air temperature, 2-meter dewpoint temperature (yielding relative humidity), surface pressure, volumetric soil water layer 1 (0–7 cm), layer 2 (7–28 cm), layer 3 (28–100 cm), total runoff, surface runoff, skin temperature.
- **Geographic Coverage:** Full India coverage.
- **Temporal Coverage:** 1950 to present.
- **Spatial Resolution:** $0.1^\circ \times 0.1^\circ$ (~$9\text{ km}$).
- **Format:** NetCDF-4 / GRIB.
- **Accessibility & Procedure:** Python `cdsapi` batch scripts.
- **Licensing & Restrictions:** Creative Commons CC-BY 4.0.
- **Model Relevance:** **Critical / Exceptional.** Soil moisture ($0-7\text{ cm}$ and $7-28\text{ cm}$) represents catchment saturation deficit—the key physical determinant of whether 50 mm of rain causes catastrophic runoff or infiltrates benignly.
- **Limitations:** Download volumes are substantial (multi-gigabyte NetCDF files requiring automated chunking and extraction).

---

### 2.3 Domain C: Flood-Event Records & Ground-Truth Labels

#### Source C1: INDOFLOODS (HydroSense Lab, IIT Delhi) — Existing Audited Asset
- **Official URL:** [Zenodo DOI: 10.5281/zenodo.14584654](https://doi.org/10.5281/zenodo.14584654) | Citation: Kuntla & Saharia (BAMS, 2025)
- **Variables Available:** 4,548 gauge-observed flood events, start/end dates, peak stage, peak discharge, event volume, flood type (`Flood` vs. `Severe Flood`), 108 catchment attributes.
- **Geographic Coverage:** 155 Central Water Commission (CWC) river basins across India.
- **Temporal Coverage:** 1965 to 2020.
- **Spatial Resolution:** Point gauge and basin polygon scale.
- **Format:** Tabular CSV and ESRI Shapefiles.
- **Accessibility & Procedure:** Already partially downloaded in project workspace; full Zenodo bundle contains missing `metadata.csv` (station coordinates, river names, danger levels).
- **Licensing & Restrictions:** Open Access under Creative Commons Attribution (CC-BY).
- **Model Relevance:** **Primary Ground Truth for Riverine Floods.** Grounded in physical stage exceedance of CWC Warning Levels.
- **Limitations:** Only 155 stations nationwide; does not catalog non-flood days.

#### Source C2: India Flood Inventory (IFI-Impacts v3) — Existing Audited Asset
- **Official URL:** Mohanty, Saharia, et al. (IIT Delhi / IMD Disaster Data)
- **Variables Available:** 6,876 disaster impact events, start/end dates, duration, impacted state, impacted districts, human fatalities, injuries, displaced persons, qualitative damage text.
- **Geographic Coverage:** Pan-India administrative districts.
- **Temporal Coverage:** 1967 to 2023.
- **Spatial Resolution:** District and state administrative level.
- **Format:** CSV.
- **Accessibility & Procedure:** Already downloaded in project storage.
- **Licensing & Restrictions:** Academic research release.
- **Model Relevance:** **Primary Ground Truth for Societal & Human Impact.** Reflects real-world flooding that caused economic or humanitarian distress.
- **Limitations:** Coordinates are 100% missing; 2,378 events list multiple districts (up to 267); reporting bias favors deadly events.

#### Source C3: Dartmouth Flood Observatory (DFO) Global Active Archive of Large Flood Events
- **Official URL:** [floodobservatory.colorado.edu](https://floodobservatory.colorado.edu/)
- **Variables Available:** Flood event ID, start date, end date, duration, centroid coordinates, impacted area ($km^2$), main cause (heavy rain, tropical storm, snowmelt), severity rating (1, 1.5, 2), human fatalities.
- **Geographic Coverage:** Global; comprehensive coverage of major Indian floods from 1985 to present.
- **Temporal Coverage:** 1985 to present (updated continuously).
- **Spatial Resolution:** Inundation polygons and event centroids.
- **Format:** ESRI Shapefiles, Tabular Excel/CSV, MapInfo.
- **Accessibility & Procedure:** Directly downloadable from the DFO web portal via HTTP without registration.
- **Licensing & Restrictions:** Free and open for research and non-profit applications with attribution.
- **Model Relevance:** High. Provides an independent satellite/media-derived cross-verification layer to filter multi-district IFI records.
- **Limitations:** Skewed toward large regional events; small flash floods under $100\text{ km}^2$ are frequently omitted.

---

### 2.4 Domain D: District-Level Geographic Boundaries

#### Source D1: DataMeet India Community Maps (with LGD Crosswalk)
- **Official URL:** [github.com/datameet/maps](https://github.com/datameet/maps) | [projects.datameet.org/maps](http://projects.datameet.org/maps/)
- **Variables Available:** District boundaries, state boundaries, district centroid coordinates, Census 2011 codes, Local Government Directory (LGD) codes.
- **Geographic Coverage:** All 28 States and 8 Union Territories of India (700+ districts).
- **Temporal Coverage:** 2011 to 2024 boundary iterations.
- **Spatial Resolution:** High-precision vector polygons (1:50,000 to 1:250,000 equivalent).
- **Format:** ESRI Shapefile, GeoJSON, TopoJSON.
- **Accessibility & Procedure:** Direct clone or download from GitHub repository.
- **Licensing & Restrictions:** Creative Commons Attribution 4.0 International (CC-BY 4.0).
- **Model Relevance:** **Essential / Baseline.** Forms the spatial geometry engine for aggregating gridded meteorological pixels into district-level observations.
- **Limitations:** District boundaries in India undergo frequent administrative bifurcations; historical alignment between pre-2014 and post-2020 district boundaries requires crosswalk mapping.

#### Source D2: Survey of India (SoI) Administrative Boundary Database
- **Official URL:** [onlinemaps.surveyofindia.gov.in](https://onlinemaps.surveyofindia.gov.in/)
- **Variables Available:** Official national, state, and district boundary lines.
- **Geographic Coverage:** Sovereign territory of India.
- **Temporal Coverage:** Current official delineation.
- **Spatial Resolution:** 1:1,000,000 scale.
- **Format:** PDF, Shapefile (restricted access portal).
- **Accessibility & Procedure:** Government portal requires Aadhaar/mobile verification; programmatic API access is restricted.
- **Licensing & Restrictions:** National Geospatial Policy 2022 guidelines; commercial resale restricted.
- **Model Relevance:** Baseline for legal validation of international/state borders.
- **Limitations:** Heavy registration hurdles; non-API downloadable format compared to DataMeet.

---

### 2.5 Domain E: River, Basin & Hydrological Data

#### Source E1: India-WRIS (Water Resources Information System) / NWIC
- **Official URL:** [india-wris.gov.in](https://india-wris.gov.in/) | [nwic.gov.in](https://nwic.gov.in/)
- **Variables Available:** Hydro-Observation station water levels (meters), river discharge ($m^3/s$), CWC Warning Levels, CWC Danger Levels, High Flood Levels (HFL), reservoir storage capacities.
- **Geographic Coverage:** Pan-India river basins.
- **Temporal Coverage:** Historical daily logs (1970s onwards) and real-time telemetry (hourly/daily).
- **Spatial Resolution:** Point observation stations across major and medium river reaches.
- **Format:** CSV, Excel, WebGIS JSON.
- **Accessibility & Procedure:** Publicly available stations can be exported directly from the India-WRIS Map Explorer or NWIC downloads.
- **Licensing & Restrictions:** Ministry of Jal Shakti Open Data; certain strategic border rivers (e.g. Indus/Brahmaputra transboundary reaches) are designated "Classified" and require formal institutional clearance.
- **Model Relevance:** **Critical Bridge.** Supplies the real-time and historical stage data necessary to monitor river rising limbs and define localized flooding thresholds.
- **Limitations:** Frequent telemetry gaps during extreme floods due to station sensor submergence or power failures.

#### Source E2: HydroSHEDS / HydroBASINS (USGS / WWF)
- **Official URL:** [hydrosheds.org](https://www.hydrosheds.org/products/hydrobasins)
- **Variables Available:** Hydrologically conditioned river networks, flow direction, flow accumulation, drainage sub-basin polygons stratified from Level 1 (continental) to Level 12 (micro-catchment).
- **Geographic Coverage:** Global, complete seamless India coverage.
- **Temporal Coverage:** Static topology based on SRTM elevation data.
- **Spatial Resolution:** 15 arc-seconds (~500 m) and 3 arc-seconds (~90 m).
- **Format:** ESRI Shapefiles, Geopackage.
- **Accessibility & Procedure:** Direct public download from the HydroSHEDS portal.
- **Licensing & Restrictions:** Free for academic, scientific, and commercial use under the HydroSHEDS license agreement.
- **Model Relevance:** High. Enables spatial routing and upstream-downstream topology linking rainfall falling in upper catchment districts to downstream flood risk.
- **Limitations:** Does not account for artificial river canal diversions, barrages, or urban storm drains.

---

### 2.6 Domain F: Weather Forecast Data for Operational 24-Hour Predictions

#### Source F1: Open-Meteo Weather Forecast API
- **Official URL:** [open-meteo.com](https://open-meteo.com/en/docs)
- **Variables Available:** Hourly and daily forecast precipitation, rain accumulation, temperature, relative humidity, wind speed, surface pressure, soil moisture forecasts from ECMWF IFS (9 km), NOAA GFS (13 km), and DWD ICON.
- **Geographic Coverage:** Global, seamless India coverage.
- **Temporal Coverage:** Real-time 24-hour to 7-day forward forecasts.
- **Spatial Resolution:** ~$9\text{ km} - 13\text{ km}$ ($0.1^\circ$).
- **Format:** Standard REST JSON endpoint.
- **Accessibility & Procedure:** Free public tier: up to **10,000 requests/day**, **600 requests/minute**, **zero API key required**. Programmatic calls via Python `requests` or `urllib3`.
- **Licensing & Restrictions:** Free for non-commercial and research use under CC-BY 4.0; open-source container engine (AGPLv3) allows local self-hosting if query volume exceeds 10,000/day.
- **Model Relevance:** **Highest Operational Fit.** Perfectly aligns with the `ai-service` FastAPI microservice inference pipeline outlined in the NDIP architecture.
- **Limitations:** Free public tier is rate-limited per IP; operational deployment across all 700+ Indian districts requires caching forecasts every 6 hours.

#### Source F2: IMD National Weather Forecasting Centre (NWFC) / Mausam Portal
- **Official URL:** [mausam.imd.gov.in](https://mausam.imd.gov.in/)
- **Variables Available:** District-level Quantitative Precipitation Forecast (QPF), heavy rainfall warnings (Color codes: Green, Yellow, Orange, Red), 5-day daily district forecast bulletins.
- **Geographic Coverage:** All administrative districts in India.
- **Temporal Coverage:** Daily forecasts issued at 08:30 IST and 17:30 IST.
- **Spatial Resolution:** District aggregate.
- **Format:** Web HTML, PDF bulletins, RSS feeds.
- **Accessibility & Procedure:** Public website; programmatic access requires web scraping as no public RESTful API is provided.
- **Licensing & Restrictions:** Government of India public notices; open for public dissemination.
- **Model Relevance:** High institutional authority; provides official government alert benchmarks for comparison with the platform's AI predictions.
- **Limitations:** Lack of structured, machine-readable JSON endpoints hinders automated low-latency microservice querying.

---

## 3. Comparison of Candidate Sources & Final Selection

### 3.1 Systematic Source Comparison

| Category | Candidate Source | Spatial Resolution | Temporal Span | Format & Access | Cost & License | Overall Grade | Primary Advantage | Primary Drawback |
| :--- | :--- | :--- | :--- | :--- | :--- | :---: | :--- | :--- |
| **Rainfall** | **IMD Gridded (`imdlib`)** | **$0.25^\circ$ (~27 km)** | **1901–2023+** | **NetCDF/Py (`imdlib`)** | **Free (Govt India)** | **A+** | **National ground-truth calibration** | $0.25^\circ$ resolution |
| Rainfall | ECMWF ERA5-Land | $0.1^\circ$ (~9 km) | 1950–present | NetCDF (CDS API) | Free (CC-BY 4.0) | A | High spatial resolution ($0.1^\circ$) | Large file volumes |
| Rainfall | NASA GPM IMERG | $0.1^\circ$ (~10 km) | 2000–present | HDF5/GeoTIFF | Free (NASA Open) | B+ | 30-minute sub-daily latency | Satellite orographic bias |
| **Weather/Soil** | **ECMWF ERA5-Land** | **$0.1^\circ$ (~9 km)** | **1950–present** | **NetCDF (CDS API)** | **Free (CC-BY 4.0)** | **A+** | **4-layer soil moisture & runoff** | 5-day publication lag |
| Weather | IMD Gridded Temp | $0.5^\circ$ (~55 km) | 1951–2023+ | NetCDF/Py (`imdlib`) | Free (Govt India) | B | Consistent with IMD rain grid | No soil moisture/humidity |
| **Ground Truth** | **INDOFLOODS (Zenodo)** | **Gauge & Catchment** | **1965–2020** | **CSV + Shapefiles** | **Free (CC-BY)** | **A+** | **Physical stage/warning exceedance** | 155 stations only |
| **Ground Truth** | **IFI-Impacts (IIT-D)** | **District Text** | **1967–2023** | **CSV (Project local)** | **Free (Academic)** | **A** | **Ground-truth societal damage** | 100% missing lat/lon |
| Ground Truth | DFO Colorado Archive | Event Polygons | 1985–present | Shapefile/CSV | Free (Open) | B+ | Independent satellite verification | Omits minor flash floods |
| **Boundaries** | **DataMeet India Maps** | **Vector Polygons** | **2011–2024** | **GeoJSON / Shapefile** | **Free (CC-BY 4.0)** | **A+** | **LGD & Census code mapped** | Periodic district splits |
| Boundaries | Survey of India | 1:1,000,000 | Current | Restricted Portal | Free (Registration) | C+ | Official legal demarcation | Friction in programmatic access|
| **Hydro/Basin** | **India-WRIS / NWIC** | **Point Gauges** | **1970–present** | **CSV / Web Portal** | **Free (Govt India)** | **A** | **Official CWC warning/danger levels**| Classified border stations |
| Hydro/Basin | HydroSHEDS / Basins | 15 arc-sec (~500 m)| Static | Geopackage / Shp | Free (Public) | A- | Topographic river routing | Lacks man-made barrages |
| **Forecast API** | **Open-Meteo REST API** | **$0.1^\circ$ (~9–13 km)** | **Real-time 24h–7d** | **RESTful JSON** | **Free (10k req/day)** | **A+** | **Zero-key REST, ECMWF/GFS feeds**| Rate limit on high volume |
| Forecast API | IMD NWFC Mausam | District Bulletins | Daily (5 days) | HTML / PDF | Free (Govt India) | B | Official national warnings | No public JSON API |

---

### 3.2 Scientifically Justified Recommendations

#### 1. Best Historical Rainfall Source: IMD High-Resolution Daily Gridded Rainfall ($0.25^\circ$) via `imdlib`
- **Scientific Justification:** Rainfall in India is governed by the complex dynamics of the South Asian Monsoon, where coastal and orographic interactions (such as the Western Ghats and northeastern ranges) create localized precipitation gradients. Satellite products often suffer from severe radar attenuation or thermal infrared calibration biases during intense monsoon downpours. The IMD $0.25^\circ$ dataset incorporates measurements from thousands of surface rain gauges across India, making it the most accurate, ground-validated historical precipitation product available. Its availability through the peer-reviewed `imdlib` Python library allows for programmatic, reproducible, and cache-managed ingestion.

#### 2. Best Flood-Event Ground-Truth Strategy: Two-Tier Hybrid Labeling
- **Scientific Justification:** No single dataset captures both physical river flood dynamics and societal impact across all Indian districts. The recommended strategy combines both audited assets:
  - **Tier 1 (Hydrological Precision — Catchment Scale):** Use **INDOFLOODS** enriched with its Zenodo metadata (`metadata.csv`) across the 155 river basins. This provides 4,548 positive events with unambiguous physical ground truth (river stage exceeding CWC Warning Levels).
  - **Tier 2 (Administrative Impact — District Scale):** Use **IFI-Impacts**, filtered strictly for events that list a single district (4,438 events), cross-verified against **Dartmouth Flood Observatory (DFO)** inundation polygons. This produces high-confidence administrative flood impact labels.

#### 3. Best Geographic Mapping Source: DataMeet India District Boundaries (GeoJSON / LGD Aligned)
- **Scientific Justification:** The National Disaster Intelligence Platform requires clean, web-ready GeoJSON polygons for Leaflet GIS visualization on the frontend and spatial zonal averaging on the backend. DataMeet provides open-access (CC-BY 4.0), topological vector boundaries that map directly to Local Government Directory (LGD) codes, matching the `District_LGD_Codes` field in the IFI-Impacts dataset.

#### 4. Best Supplementary Environmental Source: ECMWF ERA5-Land Land-Surface Reanalysis
- **Scientific Justification:** Surface runoff is a function of both precipitation intensity and antecedent soil saturation. During dry pre-monsoon conditions, a 75 mm rainfall event may be absorbed completely by dry vertisol or cambisol soils with zero flooding. Conversely, late in the monsoon (August/September), when root-zone soil saturation reaches 100%, even a moderate 30 mm rainfall event will trigger immediate surface runoff and inundation. ERA5-Land supplies continuous volumetric soil water across multiple depths ($0-7\text{ cm}, 7-28\text{ cm}$) and surface runoff at $0.1^\circ$ resolution, providing the critical physical variables that bridge rainfall to flood onset.

#### 5. Best Future Operational Forecast Source: Open-Meteo REST API
- **Scientific Justification:** The project's FastAPI microservice (`ai-service`) requires low-latency, programmatic weather forecast ingestion to compute risk scores for user queries. Open-Meteo provides a RESTful JSON endpoint with no required API key, querying the ECMWF Integrated Forecasting System (IFS) at $9\text{ km}$ resolution. The free tier quota of 10,000 queries per day is sufficient to update 24-hour forecasts across all 700+ Indian districts multiple times daily.

---

## 4. Cross-Dataset Compatibility Analysis

```
+----------------------------------------------------------------------------------------------------+
|                                    COMPATIBILITY AUDIT SUMMARY                                     |
+--------------------------+-----------------------+-------------------------------------------------+
| Dimension                | Status                | Resolution / Engineering Solution               |
+--------------------------+-----------------------+-------------------------------------------------+
| Date/Time Compatibility  | Reconcilable          | Standardize daily window to 08:30 IST           |
| Geographic Compatibility | Reconcilable          | Zonal polygon aggregation via DataMeet GeoJSON  |
| Spatial Resolution       | Reconcilable          | Area-weighted raster resampling to 0.1°         |
| Historical Era Overlap   | 100% Compatible       | Benchmark window: 2000–2020 (21 complete years) |
| Label Reliability        | Addressed by Filter   | Retain single-district IFI + INDOFLOODS gauges  |
| Data Leakage Guardrails  | Enforced by Cutoff    | Strict T-24h temporal feature freeze            |
| Missing Data Mitigation  | Controlled            | Forward-fill soil traits; flag missing sensors  |
+--------------------------+-----------------------+-------------------------------------------------+
```

### 4.1 Date and Time Alignment
- **The Observation Window Problem:** IMD historical daily rainfall is logged at **08:30 IST** (representing rain accumulated over the prior 24 hours from $t-1$ 08:30 IST to $t$ 08:30 IST). Global reanalyses (ERA5-Land) and satellite products (GPM) operate on **UTC** (00:00 UTC to 23:59 UTC).
- **Resolution:** Define a standard daily evaluation timestamp at **00:00 UTC (05:30 IST)**. ERA5-Land hourly variables are aggregated across the 24-hour window matching the IMD operational reporting cycle, preventing temporal phase lag between rainfall and soil response.

### 4.2 District and Geographic Boundary Compatibility
- **The Gridded-to-Vector Mismatch:** IMD rainfall ($0.25^\circ$), ERA5-Land weather/soil ($0.1^\circ$), and catchment attributes exist as regular spatial grids or river basin polygons, whereas disaster management operates by administrative districts.
- **Resolution:** Use **Zonal Statistics** (area-weighted spatial overlay). For each district polygon $D_i$ in the DataMeet GeoJSON layer, calculate:
  $$\bar{P}_{D_i, t} = \frac{\sum_{k \in \text{cells}} w_{i, k} \cdot P_{k, t}}{\sum_{k \in \text{cells}} w_{i, k}}$$
  where $w_{i, k}$ is the fractional overlap area between grid cell $k$ and district polygon $D_i$.

### 4.3 Historical Period Overlap
- **Target Period:** **2000 to 2020 (21 full calendar years)**.
  - IMD Gridded Rainfall: Available 1901–2023+ (100% coverage).
  - ERA5-Land: Available 1950–present (100% coverage).
  - INDOFLOODS Events: Available 1965–2020 (100% coverage).
  - IFI-Impacts: Available 1967–2023 (100% coverage).
  - GPM IMERG: Available 2000–present (100% coverage).
  - DFO Global Archive: Available 1985–present (100% coverage).
- Selecting 2000–2020 yields **7,670 continuous daily timesteps** across all target spatial units, capturing hundreds of distinct monsoon flood events while providing millions of valid negative (non-flood) control days.

### 4.4 Label Reliability & Mitigating Reporting Bias
- **Issue:** IFI-Impacts relies on post-disaster media reports, leading to under-reporting in sparsely populated rural districts and severe multi-district aggregation during major monsoon depressions.
- **Resolution:**
  - For district-level modeling, discard multi-district records where district count exceeds 5 unless intersected and confirmed by a satellite inundation polygon from the Dartmouth Flood Observatory.
  - Prioritize records that include non-zero human fatalities or verified monetary damage descriptions as confirmed positive flood outcomes.

### 4.5 Data Leakage Prevention
- **Issue:** Using features observed during or after the flood onset (e.g., peak discharge, maximum water stage, event duration) causes fatal target leakage.
- **Strict Protocol:** All input features for day $t$ must be computed exclusively from data available prior to the forecast issuance time $T_0$ (e.g., $T_0 = 06:00\text{ IST}$ on day $t$). No observations recorded after $T_0$ may enter the feature matrix.

---

## 5. Proposed Dataset Architecture

```
+----------------------------------------------------------------------------------------------------+
|                                    PROPOSED DATASET ARCHITECTURE                                   |
|                         Spatiotemporal Observation Unit: District-Day (d, t)                       |
+----------------------------------------------------------------------------------------------------+
|                                        INPUT FEATURE VECTOR X                                      |
+----------------------------------------------------------------------------------------------------+
| 1. Static Physical & Geomorphic Attributes (Catchment / District Scale)                           |
|    - Drainage Area (km²), Catchment Relief (m), Sinuosity Index, Form Factor, Relief Ratio        |
|    - Drainage Density, Soil Hydrologic Class (WRB), Dominant Lithology                            |
|    - Urban Percentage (%), Road Density (m/km²), Baseline Population Density                      |
+----------------------------------------------------------------------------------------------------+
| 2. Dynamic Antecedent Meteorological Features (Observed History: Days t-10 to t-1)                 |
|    - 1-Day Prior Rainfall (T1d), 3-Day Cumulative (T3d), 7-Day Cumulative (T7d), 10-Day (T10d)   |
|    - Rainfall Anomaly (% departure from 30-year district daily climatological mean)                |
|    - Antecedent 3-Day Mean Temperature (°C), Antecedent Relative Humidity (%)                     |
+----------------------------------------------------------------------------------------------------+
| 3. Dynamic Antecedent Land-Surface Hydrological State (Observed History: Day t-1)                 |
|    - Surface Soil Moisture Volumetric Water Content (0–7 cm depth, m³/m³)                         |
|    - Root-Zone Soil Moisture Volumetric Water Content (7–28 cm depth, m³/m³)                      |
|    - Catchment Saturation Index (% of field capacity)                                             |
|    - Antecedent 3-Day Surface Runoff Depth (mm)                                                   |
+----------------------------------------------------------------------------------------------------+
| 4. Forward Forecast Weather Features (Lead Time Window: t to t + 24 hours)                         |
|    - 24-Hour Forecasted Precipitation Sum (mm) [from NWP / Open-Meteo]                           |
|    - 24-Hour Forecasted Max Precipitation Intensity (mm/hr)                                       |
|    - Forecasted Probability of Precipitation > 50 mm (Heavy Rain Threshold)                       |
+----------------------------------------------------------------------------------------------------+
|                                        OUTPUT TARGET LABELS Y                                      |
+----------------------------------------------------------------------------------------------------+
| Binary Label: Y_onset ∈ {0, 1} (Will a flood event initiate within the next 24 hours?)             |
| Multi-Class Risk: R_level ∈ {Low, Medium, High} (Risk category for NDIP UI & Government Dashboard)|
+----------------------------------------------------------------------------------------------------+
```

### 5.1 Observation Unit & Tabular Schema
The foundational unit of analysis is the **District-Day $(d, t)$** for administrative alerting, complemented by the **Catchment-Day $(c, t)$** for hydrological gauge basins:
- Index: `District_LGD_Code` (Integer) $\times$ `Date` (`YYYY-MM-DD`).
- Total Dimensions: 700+ districts $\times$ 7,670 days (2000–2020) $\approx 5.37 \times 10^6$ candidate rows.

### 5.2 Negative Sampling Strategy (Solving the Positive-Only Barrier)
To eliminate selection bias without creating synthetic labels:
1. **Natural Calendar Expansion:** All days in the continuous 2000–2020 record where no flood event occurred for a given district are natural negative candidates ($Y=0$).
2. **Stratified Negative Subsampling:** Because flood days represent $<0.5\%$ of all calendar days, training on the raw 5.37-million-row matrix would result in severe class imbalance. We recommend a stratified sampling strategy:
   - **All Positive Flood Onset Days:** 100% of verified historical flood start dates ($Y=1$).
   - **Hard Negatives (Heavy Rain Without Flooding):** Sample days where 24-hour rainfall exceeded the 90th percentile for that district, but no flood was triggered. This forces the model to learn the true physical infiltration capacity of the soil.
   - **Normal Negatives (Seasonal Dry & Moderate Days):** Randomly sample non-flood monsoon and non-monsoon days at a 1:10 or 1:15 positive-to-negative ratio.

### 5.3 Integration of Existing Audited Datasets
- **Preserving INDOFLOODS:** The 108 catchment attributes in `catchment_characteristics_indofloods.csv` provide the exact physical parameters (drainage density, relief ratio, form factor, soil classification) needed for the static physical feature group. Once the Zenodo metadata table is downloaded, each gauge's upstream polygon will be mapped to its corresponding administrative district.
- **Preserving IFI-Impacts:** The 4,438 single-district records in `India_Flood_Inventory_v3.csv` will serve as the primary positive onset labels for administrative district training, as well as the benchmark for testing impact severity (correlating predicted risk with historical fatalities and infrastructure damage).

### 5.4 Cross-Validation & Splitting Protocol
Because weather and flood observations exhibit strong spatial and temporal autocorrelation, standard random k-fold cross-validation will cause severe data leakage and inflated evaluation scores. The splitting protocol must enforce:
1. **Temporal Forward Splitting:**
   - Training Set: 2000 to 2014 (15 years).
   - Validation Set: 2015 to 2017 (3 years).
   - Held-Out Test Set: 2018 to 2020 (3 years).
2. **Spatial Block Holdout (Generalization Test):**
   - Completely hold out 10% of districts (e.g., across distinct agro-climatic zones) to test whether the model generalizes to unmonitored districts.

---

## 6. Research Limitations, Unresolved Issues & Assumptions

1. **"Absence of Evidence is Not Evidence of Absence":**
   - *Issue:* In remote, rural, or tribal districts with low media presence, minor flood events may have occurred without being recorded in IFI-Impacts. Labeling those days as $Y=0$ introduces label noise.
   - *Mitigation:* Treat unverified non-flood days during extreme rainfall (>150 mm/day) as "uncertain" and exclude them from training or downweight them in the loss function.
2. **Unmodeled Anthropogenic Infrastructure (Reservoir & Dam Operations):**
   - *Issue:* In many Indian river basins (e.g., Damodar, Krishna, Mahanadi), flooding is heavily influenced by reservoir gate operations and sudden dam releases, which do not follow natural rainfall-runoff physics.
   - *Mitigation:* While dam release logs are not publicly available through an automated API, upstream reservoir storage percentages from India-WRIS should be included where available as a proxy for buffer capacity.
3. **Urban Drainage vs. Riverine Basin Flooding:**
   - *Issue:* Flooding in major metropolitan districts (Mumbai, Bengaluru, Chennai) is primarily driven by urban storm drainage blockages and micro-scale cloudbursts, whereas rural flooding is driven by regional river stage exceedances.
   - *Mitigation:* The urban percentage feature from the audited catchment characteristics dataset must be incorporated to enable the model to separate urban impervious runoff from natural basin hydrology.
4. **No Claim of Operational Prediction Without Experimental Verification:**
   - In accordance with research integrity standards, this strategy does not claim the model can predict actual floods until the acquired datasets are assembled, leakage-free pipelines are verified, and empirical evaluation metrics (precision, recall, ROC-AUC on the held-out 2018–2020 test set) are demonstrated.

---

## 7. Recommended Next Research Tasks

To proceed systematically into the dataset construction phase without disrupting existing code:

```
Next Phase 4 Research Milestones
├── Task 1: Ingest INDOFLOODS Zenodo Metadata (DOI: 10.5281/zenodo.14584654)
│   └── Extract `metadata.csv` to map 155 CWC GaugeIDs to Lat/Lon and Districts
├── Task 2: Ingest DataMeet India District GeoJSON Layer
│   └── Standardize 700+ District LGD codes and compute district centroid coordinates
├── Task 3: Pilot Meteorological Extraction via `imdlib`
│   └── Ingest IMD 0.25° daily rainfall for a 5-year pilot window (2015–2020) across 5 sample districts
├── Task 4: Construct Pilot District-Day Matrix with Negative Sampling
│   └── Combine antecedent rainfall, soil moisture, and IFI/INDOFLOODS labels into a proof-of-concept dataframe
└── Task 5: Document Feature Pipeline & Schema Validation Specification
    └── Finalize the input/output contract for the FastAPI microservice (`ai-service/app/main.py`)
```

---
*Strategy Document certified for Phase 4 AI Research Pipeline.*
