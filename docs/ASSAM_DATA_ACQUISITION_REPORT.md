# NDIP Phase 6D — Assam Flood Dataset Acquisition & Verification Report

**Document ID:** `NDIP-AI-P6D-ASSAM-001`  
**Retrieval Date:** December 2, 2026 (`2026-12-02`)  
**Study Region:** Assam (`state_code = 18`)  
**Target Scope:** Binary flood occurrence prediction (`0 = NO_FLOOD`, `1 = FLOOD`)  
**Status:** Acquisition & Verification Complete — **Awaiting Approval Before Dataset Construction**

---

## 1. Executive Summary

Both requested official portals (`nwdp.nwic.gov.in` and ASDMA) plus an authoritative Central Water Commission (CWC) Flood Forecast Station (FFS) mirror (`ffs.india-water.gov.in` via CivicDataLab's Assam flood ecosystem) were tested live, downloaded into [`ai-service/data/raw/assam/`](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/data/raw/assam), and audited row by row:

1. **NWIC Telemetry CSV (`rwl_tel_hr_assam_999_2021_2025.csv`) is genuine and accessible**, **but severely limited in coverage**: it contains only **`3` Assam Department stations** across **`3` districts** starting in **`2022-01-01`** (`0` rows in `2021`), contains **`16,356` duplicate `(Station, Timestamp)` rows**, lacks `Warning Level` / `Danger Level` columns completely, and mislabels `NH17 Crossing Boko` under `Kamrup Metropolitan (618)` even though its GPS falls inside `Kamrup`.
2. **Official ASDMA Daily Flood Report PDFs (`2018–2023`) are NOT directly downloadable via tested historical endpoints**: `http://asdma.gov.in` / `www.asdma.gov.in` timed out (`UND_ERR_CONNECT_TIMEOUT`), while the current official portal [`https://sdrf.assam.gov.in/dfr/download?type=flood`](https://sdrf.assam.gov.in/dfr/download?type=flood) actively serves `2025` PDFs (`HTTP 200`, verified on `2025-06-15`) but returned `HTTP 302` redirects without PDFs for tested `2018–2024` dates. However, **`22` monthly ASDMA FRIMS/DRIMS JSON exports (`2021_05`–`2023_09`) + `combined_loss_damage_data_V1.csv`** were acquired and verified (`35` Assam districts).
3. **Critical Breakthrough — CWC Flood Forecast Stations (`cwc_ffs/`):** **`84` official CWC FFS stations in Assam** (`2016-01-01` to `2024-05-31`, `201,374` valid daily station observations, `0` duplicate station-days) together with official CWC `warningLevel` / `dangerLevel` metadata were acquired and verified. **`84/84` (`100%`) map cleanly into `25` Assam districts**, and **`19` districts (`33` stations)** carry explicit CWC Warning & Danger Levels across all years **`2018–2023` (`39,941` district-days)**. Cross-checked against IFI `2018–2023` in those `19` districts, **`320 / 320` IFI onsets have CWC daily water levels** and **`268 / 320` (`83.8%`) coincide within `±3` days of a CWC Warning Level exceedance**.

No models were trained or modified, no application/API files were altered, and no `NO_FLOOD` labels were fabricated.

---

## 2. Files Successfully Downloaded & Preserved

All raw downloaded artifacts are stored untouched under [`ai-service/data/raw/assam/`](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/data/raw/assam):

### 2.1 NWIC River Water Level Telemetry (Task 2)
- **File:** [`rwl_tel_hr_assam_999_2021_2025.csv`](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/data/raw/assam/rwl_tel_hr_assam_999_2021_2025.csv) (`10,558,346` bytes)
- **Source URL:** `https://nwdp.nwic.gov.in/dataset/6273c426-32f9-4fdf-b67f-e4e7a46d8554/resource/51640870-5961-4696-b986-b744231f1c9f/download/rwl_tel_hr_assam_999_2021_2025.csv`
- **Retrieval Date:** `2026-12-02` (`HTTP 200`, `text/csv`, Open Data license `other-open`)
- **Additional NWIC Catalog Check:** CWC basin-wise CSVs on `nwdp.nwic.gov.in` (`package_search`) cover peninsular basins + Basin `28` (`Minor rivers draining into Myanmar and Bangladesh` — tested head showed Mizoram/Kolodyne stations), but **publish zero CWC river water level CSVs for the Brahmaputra basin**. (`2026–2030` Assam file `rwl_tel_hr_assam_999_2026_2030.csv` exists on NWIC but is outside our `2018–2023` IMD training period.)

### 2.2 ASDMA FRIMS / DRIMS Monthly Situation API Exports (Task 1)
- **Directory:** [`ai-service/data/raw/assam/asdma_drims/`](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/data/raw/assam/asdma_drims) (`23` files, retrieved `2026-12-02`)
- **Source Origin:** ASDMA FRIMS / DRIMS API (`https://drims.veldev.com` / `asdma.gov.in` reports pipeline archived by CivicDataLab `flood-data-ecosystem-Assam`, `Sources/DRIMS/data/DRIMS_api_output/`)
- **Files Downloaded:**
  - `2021_05.json` (`15,847` B) through `2021_10.json` (`29,611` B) — `6` files
  - `2022_04.json` (`59,477` B) through `2022_12.json` (`6,853` B) — `9` files
  - `2023_02.json` (`1,095` B), `2023_03.json` (`1,095` B), `2023_05.json` (`87,130` B) through `2023_09.json` (`83,441` B) — `7` files
  - `combined_loss_damage_data_V1.csv` (`80,785` B, `1,425` revenue-circle monthly rows)

### 2.3 CWC Flood Forecast Stations (`ffs.india-water.gov.in`) Hydrological Observations & District Boundaries
- **Directory:** [`ai-service/data/raw/assam/cwc_ffs/`](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/ai-service/data/raw/assam/cwc_ffs) (`7` files, retrieved `2026-12-02`)
- **Source Origin:** Official CWC `https://ffs.india-water.gov.in/` station telemetry, warning/danger thresholds, and coordinates compiled in `CivicDataLab/flood-data-ecosystem-Assam` (`Sources/FFS/data/` & `Maps/Geojson/`):
  - `riverlevel_daily.csv` (`14,803,204` B) — Daily `mean`, `min`, `max` river stage across Assam FFS stations
  - `station_coordinates.csv` (`85,233` B) — `1,521` CWC stations (`name, stationCode, lat, lon`)
  - `station_more_details.csv` (`212,664` B) — `1,521` CWC stations (`warningLevel`, `dangerLevel`, `highestFlowLevel`, `type`, `meteorologicalSubDivision`)
  - `station_details.csv` (`5,106,079` B) — `1,657` station metadata records (`altitude`, `zeroRl`, `catchmentArea`, `streamLocalriverId`)
  - `state_stations.geojson` (`22,674` B) — **`84` Assam CWC stations**
  - `Assam.geojson` (`1,553,716` B) & `assam_district_2024-11.geojson` (`5,761,649` B, all **`35` Assam districts**)

---

## 3. Files Unavailable Automatically or Requiring Manual Download

| Target Resource | Tested Endpoint / Path | Observed Result | Manual Action Required (If Needed) |
| :--- | :--- | :--- | :--- |
| **Legacy ASDMA Flood Report PDFs (`2018–2023`)** | `http://asdma.gov.in/`, `http://www.asdma.gov.in/pdf/flood_report/2022/Daily_Flood_Report_07.07.2022.pdf`, `https://www.asdma.gov.in/pdf/flood_report/{2018..2023}/...` | `UND_ERR_CONNECT_TIMEOUT` (HTTP port 80) / `fetch failed` (HTTPS) | Check internal ASDMA archives or state RTI/institutional archive if pre-2021 (`2018–2020`) daily SitRep PDFs are specifically desired. |
| **ASDMA DFR Portal Historical PDFs (`2018–2024`)** | `https://sdrf.assam.gov.in/dfr/download` (`POST` with valid `_token`, cookie, `type=flood`) | `2025-06-15` returned `HTTP 200` (`706,898` B valid PDF); **`2018-07-15`, `2019-07-15`, `2020-07-15`, `2021-07-15`, `2022-06-20`, `2023-06-20`, and `2024-07-05` all returned `HTTP 302` redirects** without generating a PDF. | Manual retrieval from ASDMA / `drims.veldev.com` cumulative API (if credentials/historical daily endpoints are granted) for daily—not monthly—SitReps in `2018–2023`. |
| **CWC Brahmaputra Basin Historical Telemetry on NWIC** | `https://nwdp.nwic.gov.in/api/3/action/package_search?q=river+water+level+organization:cwc` | **Zero** Brahmaputra/Assam `River Water Level` CSVs published by CWC on NWIC. | Direct institutional requisition via **CWC Classified Data Release Portal** / Brahmaputra & Barak Basin Organization (`Shillong`) for additional non-FFS Gauge-Discharge stations. |

---

## 4. Detailed Verification of Acquired Sources

### 4.1 NWIC `rwl_tel_hr_assam_999_2021_2025.csv`
- **Columns (`23`):** `SlNo`, `Station`, `Agency`, `State LGD Code`, `State`, `District LGD Code`, `District`, `Tehsil`, `Block`, `Village`, `River`, `Basin`, `Tributary`, `Subtributary`, `SubSubtributary`, `Local River`, `Latitude`, `Longitude`, `Is_DischargeDataAvailable`, `RL_of_zeroGauge`, `MeanSeaLevel`, `Data Acquisition Time`, `River Water Level Telemetry Hourly (meter)`.
- **Actual Date Coverage:** **`2022-01-01 20:00` to `2025-09-17 05:00`** (`0` rows in `2021`; `2022: 17,334`, `2023: 27,692`, `2024: 21,911`, `2025: 11,275` hourly records).
- **Row Count, Missing Values & Duplicates (`78,212` rows):**
  - **`16,356` duplicate `(Station, Data Acquisition Time)` rows** (`20.9%` duplication rate).
  - **`1,844` invalid/non-numeric water level readings**.
  - **`100%` (`78,212 / 78,212`) empty/`'-'`** in `River`, `Basin`, `Tributary`, `Subtributary`, `SubSubtributary`, `Local River`, `Tehsil`, `Block`, and `Village`.
  - **`Warning Level`, `Danger Level`, `Highest Flood Level` columns are absent** (`RL_of_zeroGauge = '0'`, `MeanSeaLevel = '0'` everywhere).
- **District Coverage & Coordinate Verification (`3` stations, `3` districts only):**
  1. `NH15 Crossing Dhansirighat` (`26.69583, 92.25778`) — CSV: `Udalguri (617)` → 2011 GeoJSON match: **`Udalguri (326)`** (Match).
  2. `NH15 Crossing Fakirpara Tangni` (`26.50833, 92.11639`) — CSV: `DARRANG (283)` → 2011 GeoJSON match: **`Darrang (325)`** (Match).
  3. `NH17 Crossing Boko` (`25.97750, 91.23417`) — CSV: `Kamrup Metropolitan (618)` → **2011 GeoJSON match: `Kamrup (321)` (Mislabeled in raw NWIC CSV!)**.
- **Assessment:** Unsuitable as a standalone Assam state-wide ground-truth source due to 3-district coverage, missing `2018–2021` dates, zero flood thresholds, and raw duplication/district-code errors.

### 4.2 ASDMA FRIMS / DRIMS Monthly Exports (`asdma_drims/`)
- **Actual Structure & Date Coverage:** **`22` monthly cumulative JSON summaries** (`2021_05`–`2021_10`, `2022_04`–`2022_12`, `2023_02`–`2023_03`, `2023_05`–`2023_09`) plus `1,425` monthly revenue-circle rows in `combined_loss_damage_data_V1.csv`.
- **District Coverage:** All **`35` Assam districts** appear cleanly across the JSON dictionary (naming normalization needed for `Kamrup (M)`, `Karbi Anglong West`, `South Salmara`, `Dima-Hasao`, `Morigaon`).
- **Explicit Affected vs Unaffected Identification:**
  - **Affected:** Explicitly lists `affectedDistricts.districts` and `affectedRevenueCircles.districts`, plus `cwcDetails` (`riversAtWarningLevel`, `riversAtDangerLevel`, `riversAtFloodLevel`).
  - **Unaffected:** Explicitly reports `affectedDistricts.total = 0` in zero-flood months (`3` of `22` files) and lists only affected districts within active months; **however, because these exports are monthly rather than daily**, they corroborate **flood-free months** (e.g., `2022_11`, `2023_02`, `2023_03` and unaffected districts within a given month), **not individual day-to-day flood transitions inside an active monsoon month**.

### 4.3 CWC Flood Forecast Stations (`cwc_ffs/`)
- **Actual Date Coverage (`riverlevel_daily.csv`):** **`2016-01-01` to `2024-05-31`** across **`84` Assam stations** (`201,374` valid daily observations; `1` embedded repeated CSV header row to strip on ingestion; **`0` duplicate `(stationCode, Date)` rows**).
  - Yearly observation counts: `2016: 14,982`, `2017: 20,841`, `2018: 23,114`, `2019: 23,075`, `2020: 24,562`, `2021: 28,107`, `2022: 28,299`, `2023: 27,054`, `2024 (Jan–May): 11,340`.
- **Station-to-District Polygon Mapping (`state_stations.geojson` × `assam_district_2024-11.geojson`):**
  - **`84 / 84` (`100%`) of stations map cleanly inside `25` of Assam's `35` current LGD districts** (`10` remaining districts lack a mapped FFS station in this bundle).
  - **`19` Assam districts (`33` stations)** carry explicit CWC **`warningLevel`** and **`dangerLevel`** attributes in `station_more_details.csv`:
    `Barpeta`, `Bongaigaon`, `Cachar`, `Dhubri`, `Dibrugarh`, `Goalpara`, `Golaghat`, `Hailakandi`, `Jorhat`, `Kamrup`, `Kamrup Metro`, `Kokrajhar`, `Lakhimpur`, `Morigaon`, `Nagaon`, `Nalbari`, `Sivasagar`, `Sonitpur`, `Tinsukia`.
  - *(Note: `7` additional stations in `station_more_details.csv` list `dangerLevel` without `warningLevel`; `51` stations without `warningLevel` cannot establish threshold-based `NO_FLOOD` without station threshold lookup.)*
- **`2018–2023` Coverage Across the `19` CWC-Thresholded Assam Districts:**
  - **`39,941` district-days** with valid thresholded daily stage observations:
    - **`34,263` district-days** where **all** thresholded CWC stations in the district remained strictly `< warningLevel` (`2018: 6,006`, `2019: 5,292`, `2020: 4,828`, `2021: 6,310`, `2022: 5,829`, `2023: 5,998`).
    - **`5,678` district-days** where `>= 1` CWC station reached/exceeded `warningLevel` (`2018: 904`, `2019: 832`, `2020: 1,444`, `2021: 615`, `2022: 1,013`, `2023: 870`), including **`1,577` district-days `>= dangerLevel`**.
- **Cross-Verification Against IFI (`2018–2023`, `19` Thresholded Districts):**
  - All **`320` cleaned IFI primary flood onsets** inside those `19` districts (`2018–2023`) have matching `riverlevel_daily.csv` records (`320 / 320`), and **`268 / 320` (`83.8%`) coincide within `±3` days of a CWC `warningLevel` exceedance**. The remaining `52` highlight localized/pluvial/tributary floods where a mainstem river gauge stayed below warning threshold—proving we must enforce **both** CWC `< warningLevel` **and** IFI/DRIMS negative exclusion rules together.

---

## 5. Key Verification Answers (Task 3 Checklist)

1. **Do daily ASDMA reports explicitly identify affected and unaffected districts?**
   - **Yes in structure, but only at monthly granularity in the retrieved `2021–2023` DRIMS API JSONs** (`22` months). Daily pre-2025 ASDMA PDFs could not be downloaded from `asdma.gov.in` (timeout) or `sdrf.assam.gov.in/dfr/download` (`302` redirect). Therefore, ASDMA DRIMS data alone can verify **flood-free months and unaffected districts within a month**, while **`cwc_ffs/riverlevel_daily.csv` supplies exact daily gauge observations (`2016–2024-05`)**.
2. **Can telemetry stations be reliably mapped to Assam districts?**
   - **CWC FFS (`84` stations): Yes (`84/84 = 100%` polygon containment across `25` districts; `19` districts with both `warningLevel` and `dangerLevel`).** However, river gauges monitor river basins passing *through* a district rather than non-riverine urban/pluvial drainage in distant blocks, and `10` Assam districts have no CWC FFS station in this dataset.
   - **NWIC Assam Dept (`3` stations): Only after GPS coordinate override**, because `NH17 Crossing Boko` has an incorrect `District LGD Code` (`618`, Kamrup Metropolitan) in the raw CSV despite coordinates lying in `Kamrup`.
3. **Why is a combined multi-source rule required rather than single-source labeling?**
   - IFI v3 under-reports Assam single-district floods in `2018–2020` (`0` single-district rows in `2018–2020` vs `13` multi-district aggregates + `3,180` CWC above-warning district-days in `2018–2020`), whereas CWC river stage alone can miss localized pluvial/dam/embankment floods (`52/320` IFI events). Combining **CWC FFS daily stage (`2018–2023`) + IFI cleaned & multi-district review flags (`2018–2023`) + ASDMA DRIMS monthly unaffected checks (`2021–2023`) + IMD `0.25°` pre-event rainfall (`2014–2023`)** solves both gaps honestly without fabricating any label.

---

## 6. Recommended Next Steps (Awaiting Approval Before Dataset Construction)

Do **not** start model training yet. Once you approve proceeding to **Assam Binary Dataset Construction**, the exact build & audit pipeline will be:

1. **Spatial Scope (`19` CWC-Thresholded + IMD-Covered Assam Districts, `2018–2023`):**
   - Notice all **`19` CWC-thresholded districts** exist cleanly inside Census-2011 polygons (`2011_Dist.geojson`), giving **100% continuity with local `2018–2023` IMD `0.25°` rainfall** without needing synthetic interpolation for post-2011 districts! *(Charaideo/Majuli/Hojai/Biswanath/Bajali/Tamulpur can remain documented exclusions until modern LGD-aligned IMD aggregation is validated, or aggregated via `assam_district_2024-11.geojson`.)*
2. **Verified `FLOOD = 1` Definition:**
   - Primary onset date $t$ where **either**:
     - (a) A verified IFI v3 single-district flood onset begins in district $d$ on date $t$, **or**
     - (b) A CWC FFS river gauge in district $d$ transitions from `>= 3` consecutive days strictly `< warningLevel` to `>= warningLevel` (hydrological flood-wave onset), cross-checked to remove sensor spikes/outliers and keep ongoing flood durations `[onset, end]` grouped inside a single event cluster.
3. **Verified `NO_FLOOD = 0` Definition (Strict Corroboration):**
   - District-day $t$ in one of the `19` monitored districts is eligible for `NO_FLOOD` **only if ALL hold**:
     - All thresholded CWC stations in district $d$ report valid readings on day $t$ (and `t-1`) strictly below warning threshold (e.g., `riverlevel_max <= warningLevel - 0.5m` safety margin, or `< warningLevel` verified cleanly during audit),
     - Day $t$ is outside `[start_date - 14d, end_date + 14d]` of every single-district **and** multi-district Assam IFI record,
     - Day $t$ does not fall in an ASDMA DRIMS positive-affected district-month where local impact occurred without mainstem gauge rise,
     - `COMPLETE_VALID` (`>= 95%`) IMD `0.25°` pre-event rainfall exists over `[t-10 .. t-1]`.
4. **Stratification & Chronological Split (`2018–2023`):**
   - Seasonally matched sampling (`3:1` or `4:1` `NO_FLOOD:FLOOD` within same district/month/monsoon season) using strictly pre-event features `[t-10 .. t-1]`.
   - Event-cluster grouped chronological split: **Train (`2018–2021`)**, **Validation (`2022`)**, **Held-out Test (`2023`)**, audited for zero leakage and class balance **before** any model training is started.

Please confirm if you approve constructing and auditing this verified **`2018–2023` `19`-district Assam binary dataset** as the next step.
