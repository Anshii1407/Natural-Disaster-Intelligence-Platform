# Flood Dataset Audit & Research Feasibility Report
**Phase 4 AI Module — National Disaster Intelligence Platform**  
**Audit Date:** November 20, 2026  
**Scope:** India-Only Flood Risk Prediction (Research & Dataset Preparation Stage)  
**Deliverable Path:** `ai-service/docs/flood_dataset_audit.md`  
**Machine-Readable Companion:** `ai-service/docs/flood_dataset_audit_summary.json`

---

## 1. Executive Summary & Context

As part of Phase 4 (AI/ML) of the **National Disaster Intelligence Platform**, an end-to-end audit was conducted on the four raw historical flood datasets currently available for India-focused flood modeling. The provisional research objective under evaluation is:

> **Provisional Research Objective:** Predict whether a flood event will begin within the next 24 hours at a district/location level across India.

### High-Level Audit Findings

| Dataset | Records | Features | Primary Identifier | Temporal Coverage | Geographic Coverage | Primary Role / Value |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`floodevents_indofloods.csv`** | 4,548 | 13 | `EventID` (100% unique) | 1965-07-21 to 2020-09-25 | 155 CWC River Gauges | Hydrological event benchmarks, durations, peak levels, severity |
| **`precipitation_variables_indofloods.csv`** | 4,548 | 11 | `EventID` (100% unique) | Pre-flood antecedent windows (T1d to T10d) | Basin-aggregated (155 catchments) | Antecedent cumulative rainfall dynamics (1–10 days before flood) |
| **`catchment_characteristics_indofloods.csv`** | 155 | 108 | `GaugeID` (100% unique) | Multi-decadal climatology (1970–2015) | 155 River Catchment Basins | Static geomorphic, topographic, soil, lithology & demographic traits |
| **`India_Flood_Inventory_v3.csv`** (IFI) | 6,876 | 23 | `UEI` (100% unique) | 1967-07-02 to 2023-09-12 | Pan-India (State & District text) | Disaster ground-truth impact (fatalities, injuries, damage extent) |

### Key Takeaways
1. **Internal INDOFLOODS Compatibility is 100% Verified:** The event table (`floodevents_indofloods.csv`) and antecedent precipitation table (`precipitation_variables_indofloods.csv`) match with **100% fidelity on `EventID`** (4,548 records, 0 orphans). Furthermore, all 155 river gauges extracted from `EventID` link seamlessly (100%) to `catchment_characteristics_indofloods.csv`.
2. **Major Spatial Disconnect Between Hydrological & Administrative Datasets:** INDOFLOODS is organized exclusively by Central Water Commission (CWC) **hydrological river gauges** (`GaugeID`), with coordinates and district labels absent from the provided CSV files. In contrast, the IFI-Impacts dataset is organized by **administrative districts and states**, but has **100.0% missing geographic coordinates** (`Latitude` and `Longitude` are empty in all 6,876 records).
3. **Core Feasibility Verdict:** The provisional research objective (**24-hour forward flood onset classification at district level**) **CANNOT be trained on these raw datasets alone**. The primary structural barrier is the **complete absence of negative instances (non-flood days)**: all four datasets are positive-only event inventories. A supervised classifier trained exclusively on positive flood events cannot learn the decision boundary separating rainfall that causes flooding from rainfall that drains safely. Additional continuous meteorological time-series and gauge metadata are mandatory prerequisites.

---

## 2. Repository Architecture & Scope Boundaries

The repository follows a decoupled microservice architecture:
- **Presentation Layer (`frontend/`):** React 18, Vite, Tailwind CSS, Leaflet.js (GIS), and Chart.js providing two interfaces: Citizen Incident Reporting and Government Response Dashboard.
- **Application & Middleware Tier (`backend/`):** Node.js, Express, MongoDB Atlas driver handling authentication (JWT), geospatial queries (GeoJSON `2dsphere`), and REST orchestration.
- **Analytical & Inference Microservice (`ai-service/`):** Python FastAPI service hosting analytical inference endpoints (e.g. `/api/health`, `/api/assess`) and planned Random Forest models.

### Operational Guardrails Enforced
- **Zero modification to frontend or backend code:** All existing route handlers, models, controllers, and UI configurations remain untouched.
- **Zero data synthesis / invention:** All metrics and distributions presented below are derived deterministically from the actual raw files.
- **Read-only handling of raw datasets:** Original data sources in user storage were inspected without alteration.
- **Repository isolation:** No external datasets were downloaded; no Git pushes or commits were triggered.

---

## 3. In-Depth Dataset Inspection

### 3.1 Dataset 1: `floodevents_indofloods.csv`

- **File Size:** 469,728 bytes (~458.7 KB)
- **Dimensions:** 4,548 rows × 13 columns
- **Primary Identifier:** `EventID` (Format: `INDOFLOODS-gauge-<gauge_num>-<event_serial>`, e.g., `INDOFLOODS-gauge-1010-1`)
  - Unique IDs: 4,548 (100.0%)
  - Duplicate EventIDs: 0
  - Duplicate Rows (across all columns): 0

#### Column-by-Column Data Profile

| # | Column Name | Inferred Type | Null Count | Null % | Min | Median | Max | Mean ± Std |
| :- | :--- | :--- | :- | :- | :- | :- | :- | :- |
| 1 | `EventID` | String | 0 | 0.00% | `...-1010-1` | — | `...-996-9` | Alphanumeric identifier |
| 2 | `Start Date` | Date (`YYYY-MM-DD`) | 0 | 0.00% | `1965-07-21` | `1998-08-01` | `2020-09-24` | 55.2 years covered |
| 3 | `End Date` | Date (`YYYY-MM-DD`) | 0 | 0.00% | `1965-07-21` | `1998-08-03` | `2020-09-25` | Conforms to ISO 8601 |
| 4 | `Peak Flood Level (m)` | Float | 0 | 0.00% | 2.53 | 222.20 | 4,485.00 | 220.16 ± 221.47 m |
| 5 | `Peak FL Date` | Date (`YYYY-MM-DD`) | 0 | 0.00% | `1965-07-21` | `1998-08-02` | `2020-09-24` | Date of maximum stage |
| 6 | `Num Peak FL` | Integer | 0 | 0.00% | 1 | 1 | 74 | 1.14 ± 1.41 peaks |
| 7 | `Peak Discharge Q (cumec)` | Float | 555 | 12.20% | 0.00 | 1,175.00 | 79,618.82 | 2,445.58 ± 4,257.39 m³/s |
| 8 | `Peak Discharge Date` | Date (`YYYY-MM-DD`) | 555 | 12.20% | `1965-07-22` | `1998-07-28` | `2020-09-24` | Co-occurs with Discharge |
| 9 | `Flood Volume (cumec)` | Float | 577 | 12.69% | 0.22 | 2,207.30 | 2,870,214.93 | 8,060.51 ± 51,039.03 m³·s/s |
| 10 | `Event Duration (days)` | Integer | 0 | 0.00% | 1 | 2 | 11,147 | 10.36 ± 180.94 days |
| 11 | `Time to Peak (days)` | Integer | 0 | 0.00% | 1 | 1 | 1,900 | 4.18 ± 46.33 days |
| 12 | `Recession Time (day)` | Integer | 0 | 0.00% | 1 | 2 | 9,357 | 7.18 ± 146.02 days |
| 13 | `Flood Type` | Categorical String | 0 | 0.00% | — | — | — | `Flood`: 4,007 (88.1%)<br>`Severe Flood`: 541 (11.9%) |

#### Geographic Profile
- The dataset records observations from **155 unique hydrological river gauges**.
- The number of flood events recorded per gauge ranges from **1 to 241** (Median: 19, Mean: 29.3 events).
- Gauge coordinates, river names, basin names, and administrative boundaries are **not included** in this table.

#### Temporal Distribution & Seasonality
- **Monsoon Concentration:** 3,268 out of 4,548 events (71.9%) occur during July, August, and September, consistent with the Southwest Monsoon. An additional 483 events occur in October (Northeast Monsoon).
  - Jan: 24 | Feb: 26 | Mar: 33 | Apr: 33 | May: 60 | Jun: 367 | **Jul: 1,187** | **Aug: 1,351** | **Sep: 730** | Oct: 483 | Nov: 208 | Dec: 46

#### Data Quality & Critical Anomalies
1. **Extreme Duration Outliers:** Event `INDOFLOODS-gauge-872-3` has a start date of `1972-12-19` and an end date of `2003-06-26`, giving a duration of **11,147 days (~30.5 years)**. Similarly, `INDOFLOODS-gauge-679-1` records a duration of **2,853 days (~7.8 years)**. These represent gauge threshold misconfigurations, abandoned station records, or sensor datum drifts where water level never dropped below the recorded warning level.
2. **Datum Inconsistencies in Flood Level:** While most gauges measure local stage height above river bed (e.g. 5–25 m), certain gauges (e.g. `INDOFLOODS-gauge-833-3`) record stage levels up to **4,485.0 meters**. These reflect stations utilizing Mean Sea Level (MSL) altitude rather than relative gauge datum. Normalizing without station-level baseline metadata will corrupt ML gradient calculations.
3. **Missing Hydrological Influx:** 555 events (12.20%) lack peak discharge data, and 577 events (12.69%) lack total flood volume.

---

### 3.2 Dataset 2: `precipitation_variables_indofloods.csv`

- **File Size:** 677,548 bytes (~661.7 KB)
- **Dimensions:** 4,548 rows × 11 columns
- **Primary Identifier:** `EventID` (100% matches `floodevents_indofloods.csv`)
  - Unique IDs: 4,548 (100.0%)
  - Duplicate EventIDs: 0
  - Duplicate Rows: 0

#### Column-by-Column Data Profile

| # | Column | Definition | Null Count | Min (mm) | Q1 (mm) | Median (mm) | Q3 (mm) | Max (mm) | Mean ± Std (mm) |
| :- | :--- | :--- | :- | :- | :- | :- | :- | :- | :- |
| 1 | `EventID` | Unique Flood Event ID | 0 (0%) | — | — | — | — | — | Matches 100% of event records |
| 2 | `T1d` | Cumulative Precip 1 day prior | 0 (0%) | 0.00 | 8.65 | 25.15 | 56.21 | 367.71 | 39.30 ± 43.30 |
| 3 | `T2d` | Cumulative Precip 2 days prior | 0 (0%) | 0.00 | 19.13 | 47.55 | 98.76 | 700.43 | 70.49 ± 72.82 |
| 4 | `T3d` | Cumulative Precip 3 days prior | 0 (0%) | 0.00 | 27.89 | 64.08 | 129.82 | 809.32 | 94.43 ± 96.43 |
| 5 | `T4d` | Cumulative Precip 4 days prior | 0 (0%) | 0.00 | 36.13 | 78.90 | 155.07 | 1,015.70 | 115.06 ± 117.55 |
| 6 | `T5d` | Cumulative Precip 5 days prior | 0 (0%) | 0.00 | 43.30 | 92.75 | 180.03 | 1,166.76 | 134.72 ± 137.55 |
| 7 | `T6d` | Cumulative Precip 6 days prior | 0 (0%) | 0.00 | 50.94 | 107.63 | 202.83 | 1,314.22 | 154.06 ± 156.93 |
| 8 | `T7d` | Cumulative Precip 7 days prior | 0 (0%) | 0.00 | 58.59 | 121.72 | 224.62 | 1,400.36 | 173.23 ± 176.56 |
| 9 | `T8d` | Cumulative Precip 8 days prior | 0 (0%) | 0.00 | 65.96 | 135.31 | 242.64 | 1,773.51 | 191.70 ± 195.40 |
| 10 | `T9d` | Cumulative Precip 9 days prior | 0 (0%) | 0.00 | 72.69 | 148.38 | 263.24 | 2,057.00 | 209.83 ± 214.19 |
| 11 | `T10d` | Cumulative Precip 10 days prior | 0 (0%) | 0.00 | 79.87 | 161.44 | 284.15 | 2,123.63 | 227.04 ± 231.21 |

#### Methodological Background
As documented in the IIT Delhi INDOFLOODS technical specification, precipitation estimates were generated from **EM-Earth** (0.1° gridded daily meteorological dataset) aggregated spatially across the delineated upstream polygon of each gauge station.

#### Data Quality & Critical Anomalies
1. **Zero-Precipitation Flood Triggers:**
   - **92 events (2.02%)** record `T1d == 0.0 mm` on the day immediately preceding flood onset.
   - **68 events (1.50%)** record exactly **0.0 mm across all 10 antecedent days** (`T1d` through `T10d` = 0.0 mm).
   - *Physical Cause:* These indicate non-rainfall triggers (e.g., upstream reservoir/barrage discharge, sudden snowmelt, structural dam failures) or localized convective rainfall uncaptured by the 0.1° (~10 km) EM-Earth gridded product.
2. **Cumulative Monotonicity:** Values are strictly non-decreasing ($T1d \le T2d \le \dots \le T10d$), validating correct mathematical integration over the antecedent window.
3. **Absence of Negative (Non-Flood) Control Days:** Data exists **only** for the 10 days preceding an actual flood event. There are zero records representing 10-day rainfall sequences on dry or non-flood days.

---

### 3.3 Dataset 3: `catchment_characteristics_indofloods.csv`

- **File Size:** 146,653 bytes (~143.2 KB)
- **Dimensions:** 155 rows × 108 columns
- **Primary Identifier:** `GaugeID` (e.g. `INDOFLOODS-gauge-1013`)
  - Unique IDs: 155 (100.0%)
  - Duplicate GaugeIDs: 0
  - Duplicate Rows: 0

#### Feature Category Breakdown (108 Columns)

```
Catchment Attributes (108 Features)
├── Geomorphology & Basin Topometry (62 cols)
│   ├── Basin Geometry: Stream Order, Maximal Flow Length, Downvalley Length, Drainage Area
│   ├── Relief & Slope: Catchment Relief, Catchment Length, Catchment Perimeter
│   ├── Hydro-Morphometric Indices: Sinuosity Index, Form Factor, Relief Ratio, Elongation Ratio,
│   │   Circularity Ratio, Lemniscates Value, Drainage Texture, Drainage Density, Compactness Coeff
│   └── Stream Order Hierarchies: Stream count, total length, mean length, and bifurcation ratios (Orders 1–8)
├── Climatology / Bioclimatic Indices (19 cols)
│   └── WorldClim Bio1 to Bio19: Annual Mean Temp, Diurnal Range, Seasonality, Wettest/Driest Quarters
├── Socioeconomic & Anthropogenic (23 cols)
│   ├── Economic Dynamics: GDP (PPP) & GDP per capita (1990, 1995, 2000, 2005, 2010, 2015)
│   ├── Development: Human Development Index (HDI) (1990–2015)
│   └── Infrastructure & Demographics: Nighttime Light, Road Density, Urban %, Population Count, Pop Density
└── Land Surface Properties (4 cols)
    ├── Koppen-Geiger Climate Classification (Categorical)
    ├── CCI Land Cover 2015 Classification (Categorical)
    ├── SoilGrids WRB Soil Classification (Categorical)
    └── GLiM Lithology Classification (Categorical)
```

#### Key Physical Distributions

| Characteristic | Min | Median | Max | Mean ± Std | Physical Unit |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Drainage Area** | 24.71 | 4,400.07 | 305,683.81 | 22,622.25 ± 51,239.75 | km² |
| **Catchment Relief** | 24.00 | 1,029.00 | 7,651.00 | 1,489.17 ± 1,480.95 | m |
| **Catchment Length** | 6.70 | 134.42 | 1,085.34 | 208.64 ± 204.46 | km |
| **Sinuosity Index** | 1.05 | 1.34 | 3.32 | 1.41 ± 0.27 | Ratio |
| **Annual Precipitation** | 272.00 | 1,173.00 | 3,313.00 | 1,327.99 ± 593.68 | mm |
| **Road Density** | 22.84 | 443.05 | 1,480.79 | 499.71 ± 276.77 | m/km² |
| **Urban Percentage** | 0.00 | 1.25 | 39.80 | 3.19 ± 5.61 | % |
| **Population Density** | 0.44 | 258.98 | 2,751.52 | 344.41 ± 349.52 | Persons/km² |

#### Categorical Attributes Distribution
- **Koppen-Geiger Climate Type:** Tropical: 112 (72.3%) | Arid: 28 (18.1%) | Temperate: 10 (6.5%) | No dominant class: 5 (3.2%)
- **Dominant Land Cover:** Cropland: 83 (53.5%) | No dominant class: 47 (30.3%) | Mosaic vegetation: 15 (9.7%) | Forest: 10 (6.5%)
- **Dominant Soil Type:** Vertisols: 54 (34.8%) | No dominant class: 36 (23.2%) | Cambisols: 23 (14.8%) | Luvisols: 19 (12.3%) | Acrisols: 10 (6.5%) | Leptosols: 9 (5.8%) | Lixisols: 3 (1.9%) | Fluvisols: 1 (0.6%)
- **Dominant Lithology:** No dominant class: 66 (42.6%) | Basic volcanic rocks: 36 (23.2%) | Metamorphics: 35 (22.6%) | Unconsolidated sediments: 9 (5.8%) | Acid plutonic rocks: 8 (5.2%) | Siliciclastic sedimentary rocks: 1 (0.6%)

#### Data Quality & Missingness Pattern
- **Structural Hydro-Morphometric Nulls:**
  - 8th Order Streams (Count, Length, Mean Length, Bifurcation, Length Ratio): **100.0% null (155/155)**
  - 7th Order Streams: **96.77% null (150/155)**
  - 6th Order Streams: **87.10% null (135/155)**
  - 5th Order Streams: **60.65% null (94/155)**
  - 4th Order Streams: **40.00% null (62/155)**
  *Significance:* This is physically expected (only major river systems like the Ganges/Brahmaputra reach 6th or 7th Strahler orders). However, unhandled null columns will cause tree algorithms or linear encoders to fail if not pruned or explicitly imputed.
- **Zero Nulls in Climate, Anthropogenic, and Soil Features:** Across all 155 catchments, the remaining 66 variables (including Bio1–Bio19, GDP, HDI, Population, Road Density) have **0.0% missing values**.
- **Geographic Blindness:** Like the event table, this dataset contains **no station names, coordinates, or district associations**.

---

### 3.4 Dataset 4: `India_Flood_Inventory_v3.csv` (IFI-Impacts)

- **File Size:** 1,801,579 bytes (~1.72 MB)
- **Dimensions:** 6,876 rows × 23 columns
- **Primary Identifier:** `UEI` (Unique Event Identifier, e.g., `UEI-IMD-FL-1967-0001`)
  - Unique UEIs: 6,876 (100.0%)
  - Duplicate UEIs: 0
  - Duplicate Rows: 0
  - Header Artifact: First column header contains UTF-8 Byte Order Mark (`\ufeffUnnamed: 0`).

#### Column-by-Column Data Profile

| # | Column Name | Inferred Type | Null Count | Null % | Value Samples / Characteristics |
| :- | :--- | :--- | :- | :- | :- |
| 1 | `\ufeffUnnamed: 0` | Integer | 0 | 0.00% | Row sequence index (563 to 7438) |
| 2 | `UEI` | String | 0 | 0.00% | Primary key: `UEI-IMD-FL-YYYY-XXXX` |
| 3 | `Start Date` | Date/Time | 20 | 0.29% | Format: `DD-MM-YYYY HH:MM` (Min: `1967-07-02`) |
| 4 | `End Date` | Date/Time | 20 | 0.29% | Format: `DD-MM-YYYY HH:MM` (Max: `2023-09-12`) |
| 5 | `Duration(Days)` | Integer | 19 | 0.28% | Median: 3 days, Mean: 5.6 days, Max: 122 days |
| 6 | `Main Cause` | String | 31 | 0.45% | `flood`, `heavy rains, floods`, `flash flood` |
| 7 | `Location` | Empty / Null | **6,876** | **100.00%** | **100% missing** |
| 8 | `Districts` | String (CSV list) | 60 | 0.87% | Comma-delimited list of impacted districts |
| 9 | `State` | String | 0 | 0.00% | Impacted state(s) (e.g. `Maharashtra`, `Assam`) |
| 10 | `Latitude` | Empty / Null | **6,876** | **100.00%** | **100% missing** |
| 11 | `Longitude` | Empty / Null | **6,876** | **100.00%** | **100% missing** |
| 12 | `Severity` | Empty / Null | **6,876** | **100.00%** | **100% missing** |
| 13 | `Area Affected` | Empty / Null | **6,876** | **100.00%** | **100% missing** |
| 14 | `Human fatality` | Integer / Float | 3,106 | 45.17% | Reported in 3,770 events (Median: 3, Max: 5,000) |
| 15 | `Human injured` | Integer / Float | 5,818 | 84.61% | Reported in 1,058 events (Median: 2, Max: 1,500) |
| 16 | `Human Displaced` | Integer / String | 6,754 | 98.23% | Reported in 122 events only |
| 17 | `Animal Fatality` | Integer / String | 6,305 | 91.70% | Reported in 571 events |
| 18 | `Description of Casualties/injured`| Text | 3,609 | 52.49% | Qualitative narrative of casualties |
| 19 | `Extent of damage` | Text | 3,121 | 45.39% | Qualitative narrative of economic impact |
| 20 | `Event Source` | String | 0 | 0.00% | Source agency (100% `IMD`) |
| 21 | `Event Souce ID` | Empty / Null | **6,876** | **100.00%** | **100% missing** (spelling in raw header) |
| 22 | `District_LGD_Codes` | String (CSV list) | 304 | 4.42% | Local Government Directory codes (contains `'None'`) |
| 23 | `State_Codes` | String / Int | 258 | 3.75% | Census / LGD state code identifiers |

#### Geographic Profile & District Granularity Analysis
- **Top 10 Most Impacted States:** Maharashtra (1,016 events), Assam (916), Kerala (608), Karnataka (494), Uttar Pradesh (475), Himachal Pradesh (365), West Bengal (344), Madhya Pradesh (270), Rajasthan (264), Tamil Nadu (188).
- **Severe Spatial Aggregation Issue in `Districts`:**
  - Single district listed: **4,438 events (64.5%)**
  - 2 to 5 districts listed: **1,477 events (21.5%)**
  - 6 to 20 districts listed: **662 events (9.6%)**
  - Over 20 districts listed: **239 events (3.5%)**
  - *Extreme Case:* Several single event records list up to **267 districts** spanning multiple states for a single widespread monsoon wave. Treating this single row as a localized district observation creates enormous spatial distortion.

---

## 4. Cross-Dataset Compatibility Analysis

### 4.1 INDOFLOODS Floodevents vs. Precipitation Variables
- **Matching Key:** `EventID`
- **Audit Result:**
  - Total Events in `floodevents_indofloods.csv`: 4,548
  - Total Events in `precipitation_variables_indofloods.csv`: 4,548
  - Exact Matched Events: **4,548 (100.0%)**
  - Unmatched / Orphaned in Floodevents: **0**
  - Unmatched / Orphaned in Precipitation: **0**
- **Conclusion:** **Full 1-to-1 Compatibility.** The precipitation features represent antecedent conditions for every recorded flood event in the inventory.

### 4.2 INDOFLOODS Floodevents vs. Catchment Characteristics
- **Matching Key:** `GaugeID`
- **Extraction Logic:** In `floodevents_indofloods.csv`, `EventID` follows the pattern `INDOFLOODS-gauge-<gauge_num>-<event_serial>`. By splitting on hyphen and extracting the first three tokens (`'-'.join(EventID.split('-')[:3])`), each event maps to its parent station ID.
- **Audit Result:**
  - Unique GaugeIDs in Floodevents: 155
  - Unique GaugeIDs in Catchment Characteristics: 155
  - Matched GaugeIDs: **155 (100.0%)**
  - Unmatched Gauges: **0**
  - Floodevents Matchable to Catchment Attributes: **4,548 / 4,548 (100.0%)**
- **Conclusion:** **Full 1-to-1 Compatibility.** Every historical flood event can be enriched with its 108 catchment attributes.

### 4.3 IFI-Impacts vs. INDOFLOODS Compatibility
- **Direct Linkage Check:**
  - Does IFI-Impacts contain `EventID` or `GaugeID`? **No.**
  - Does INDOFLOODS contain `UEI` or IMD disaster identifiers? **No.**
  - Can they be linked by geographic coordinates? **No.** (IFI coordinates are 100% null; INDOFLOODS coordinates are absent from the provided tables).
  - Can they be linked by district or state names? **No.** (INDOFLOODS tables contain zero district or state strings).
- **Temporal Overlap:**
  - INDOFLOODS span: July 1965 to September 2020 (55.2 years)
  - IFI-Impacts span: July 1967 to September 2023 (56.2 years)
  - Common Overlapping Years: **53 years (1967 to 2020 inclusive)**
- **Conclusion:** **Structurally Incompatible without an external gauge metadata bridge.** Although both datasets cover the same multi-decadal era in India, there is no common primary, foreign, spatial, or administrative key connecting them.

---

## 5. Research Feasibility Evaluation

### Objective: "Predict whether a flood event will begin within the next 24 hours at a district/location level"

```
+----------------------------------------------------------------------------------------------------+
|                                    FEASIBILITY EVALUATION MATRIX                                   |
+----------------------------------------------------+-----------------------+-----------------------+
| Evaluation Dimension                               | Feasibility Status    | Severity / Impact     |
+----------------------------------------------------+-----------------------+-----------------------+
| 1. Supervised Classification Labels                | ❌ INFEASIBLE         | CRITICAL BLOCKER      |
|    (No negative / non-flood samples available)     |                       | (Selection Bias)      |
+----------------------------------------------------+-----------------------+-----------------------+
| 2. Temporal Resolution & Continuous Inference      | ❌ INFEASIBLE         | CRITICAL BLOCKER      |
|    (Only pre-event snapshots; no continuous series)|                       | (Operational Gap)     |
+----------------------------------------------------+-----------------------+-----------------------+
| 3. District-Level Spatial Granularity              | ❌ INFEASIBLE         | HIGH SEVERITY         |
|    (Catchment vs. multi-district mismatch)         |                       | (Spatial Disconnect)  |
+----------------------------------------------------+-----------------------+-----------------------+
| 4. Forecast Lead Time (24h Ahead)                  | ❌ INFEASIBLE         | HIGH SEVERITY         |
|    (Historical reanalysis vs. operational NWP)     |                       | (Lead Time Inversion) |
+----------------------------------------------------+-----------------------+-----------------------+
| 5. Conditional Severity Classification             | ✅ FEASIBLE           | LOW SEVERITY          |
|    (Flood vs. Severe Flood given an event)         |                       | (Supported by Data)   |
+----------------------------------------------------+-----------------------+-----------------------+
| 6. Static Catchment Susceptibility Profiling       | ✅ FEASIBLE           | LOW SEVERITY          |
|    (Topographic & environmental risk ranking)      |                       | (Supported by Data)   |
+----------------------------------------------------+-----------------------+-----------------------+
```

### Detailed Evaluation

#### 1. What is Supported
1. **Conditional Flood Severity Classification:** Given that a flood event occurs at a monitored gauge, classifying whether it will be a standard `Flood` (stage > Warning Level) or a `Severe Flood` (stage > Danger Level) is well-supported. The event table provides 4,007 `Flood` and 541 `Severe Flood` labels, accompanied by antecedent precipitation and catchment traits.
2. **Catchment Susceptibility & Index Scoring:** The 108 static characteristics across 155 basins can train an unsupervised or semi-supervised flood susceptibility index (e.g. ranking basins by flash flood propensity using relief ratio, drainage density, and soil permeability).
3. **Antecedent Rainfall Threshold Modeling:** Determining the minimum 1-day, 3-day, or 7-day cumulative rainfall required to exceed river warning levels across specific geomorphic catchment clusters.
4. **Historical Impact Correlation:** In IFI-Impacts, analyzing the relationship between duration, season, and state-level human casualties.

#### 2. What is NOT Supported (Critical Gaps)
1. **Absence of Negative Samples (Survival / Positive-Only Bias):**
   - Both INDOFLOODS and IFI-Impacts catalog **only confirmed flood events**.
   - Neither dataset contains normal dry days, moderate rainy days that did not produce flooding, or monsoon days where flood thresholds were not reached.
   - *Machine Learning Impact:* Training a binary classifier on positive-only data results in a degenerate model with no negative class baseline. The model cannot learn what rainfall volume is "safe."
2. **Absence of Continuous Daily Meteorological Time-Series:**
   - The precipitation dataset is not a continuous chronological calendar of daily rainfall. It consists only of retrospective 10-day vectors ($T1d \dots T10d$) tied to known flood start dates.
   - Continuous operational inference (evaluating every district every morning at 06:00 IST) is impossible without an unbroken daily meteorological feed.
3. **Spatial Representation Disconnect:**
   - INDOFLOODS represents hydrological drainage basins upstream of CWC river gauges.
   - Real-world disaster management (and the user's objective) requires **district-level** predictions. River basins do not respect administrative district borders: a single catchment can intersect 5 districts, and a single district can contain 3 distinct sub-basins.
   - Without the missing CWC gauge metadata table, even mapping gauges to districts cannot be completed.
4. **Coarse Aggregation in IFI-Impacts:**
   - 2,378 events in IFI-Impacts list multiple districts, up to 267 districts in a single record. This precludes using IFI-Impacts as a ground-truth label for fine-grained 24-hour onset prediction at a specific district.

#### 3. Potential Label Leakage Risks
If any of the following features from `floodevents_indofloods.csv` are included in model training, they introduce **100% fatal label leakage** because they are measured during or after the flood:
- `Peak Flood Level (m)`
- `Peak FL Date`
- `Num Peak FL`
- `Peak Discharge Q (cumec)`
- `Peak Discharge Date`
- `Flood Volume (cumec)`
- `Event Duration (days)`
- `Time to Peak (days)`
- `Recession Time (day)`

*Antecedent precipitation timing note:* `T1d` represents precipitation on the calendar day prior to the flood start date. If the flood start date was triggered at 04:00 AM, and `T1d` incorporates daily rainfall through 08:30 AM of that day, sub-daily temporal leakage may occur.

#### 4. Geographic Limitations
- Only **155 river gauges** are represented in INDOFLOODS across all of India. India contains 780+ administrative districts and thousands of river tributaries. Over 75% of Indian districts do not contain an INDOFLOODS gauge.
- The 155 gauges are predominantly situated on major interstate rivers (Ganges, Brahmaputra, Godavari, Krishna, Mahanadi, Narmada, Tapi). Mountainous flash flood basins (e.g. Upper Himachal, Uttarakhand) and urban flood basins are heavily underrepresented.

#### 5. Temporal Limitations & Data Biases
- **Reporting Bias in IFI-Impacts:** Records are derived from newspaper reports and government disaster memoranda, resulting in strong bias toward destructive events causing human deaths. Minor or localized floods with zero fatalities are under-reported.
- **Extreme Event Bias & Sensor Gaps:** Decadal gaps and multi-year single events (e.g. 11,147 days) indicate temporal discontinuities in gauge operation.

---

## 6. Prerequisite External Data Requirements

To enable true 24-hour forward district-level flood prediction in Phase 4, the following data assets are required:

1. **Continuous Daily Meteorological Reanalysis & Forecasts:**
   - Daily gridded precipitation, temperature, and relative humidity across India (e.g., IMD 0.25° gridded daily rainfall or ECMWF ERA5-Land reanalysis) from 2000 to 2024.
   - This provides continuous sequences for **both flood and non-flood days**, enabling creation of a balanced, leakage-free binary classification dataset.
2. **CWC Station Metadata Table (The Missing INDOFLOODS Bridge):**
   - The original IIT Delhi metadata table containing: `GaugeID`, `Station Name`, `Latitude`, `Longitude`, `River Name`, `Basin`, `Warning Level (m)`, `Danger Level (m)`, and `State`.
3. **Official Administrative GIS Shapefiles:**
   - Survey of India / Local Government Directory (LGD) district boundaries (GeoJSON) to compute spatial intersections between river catchments and administrative districts.
4. **Operational Forecast API Integration:**
   - For runtime inference in `ai-service`, real-time 24-hour weather forecasts (e.g. IMD NWP, Open-Meteo, ECMWF) are required to replace retrospective reanalysis inputs.

---

## 7. Actionable Next Steps for Phase 4 AI Pipeline

```
Recommended Phase 4 AI Preparation Roadmap
├── Step 1: Ingest CWC Gauge Station Metadata (Resolve GaugeID -> Lat/Lon/District)
├── Step 2: Formulate Intermediate ML Tasks on Available Data
│   ├── Task A: Flood Severity Classifier (Flood vs. Severe Flood given high rain)
│   └── Task B: Catchment Vulnerability Scoring (Topographic & soil runoff index)
├── Step 3: Construct Balanced Daily Dataset with Negative Sampling
│   ├── Select representative districts/gauges (2010–2023)
│   ├── Extract continuous daily rainfall & streamflow
│   └── Label 24h onset windows (Positive: flood onset; Negative: non-flood rainy/dry days)
└── Step 4: Align FastAPI Microservice Feature Schema
    └── Standardize inference schema: [forecast_rainfall_24h, antecedent_3d_rain, catchment_soil_index]
```

### Immediate Guidelines for the Engineering Team
- **Do not train models on raw INDOFLOODS as a binary onset predictor:** It lacks negative samples and will severely overfit to rainfall magnitudes observed only during floods.
- **Drop high-order stream features:** Drop stream order columns 5 through 8 in `catchment_characteristics_indofloods.csv` or apply binary sparsity flags (`has_higher_order_streams`) to prevent unhandled null exceptions.
- **Clean extreme outliers before any exploratory analysis:** Filter out events where duration exceeds 90 days or where peak stage exceeds physically plausible river stage heights.

---
*Report certified by AI Engineering Team — Phase 4 Research Audit.*
