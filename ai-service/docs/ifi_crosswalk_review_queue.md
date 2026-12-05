# IFI District-to-LGD Crosswalk Review Queue

## Overview
- Total single-district records analyzed: 4357
- Total distinct (District, State) pairs: 678
- High-confidence approved pairs (Tier 1 + 2A + 2B): 625 (4226 events, 97.0%)
- Pairs requiring manual / expert review (Tier 3): 53 (131 events, 3.0%)

> [!IMPORTANT]
> **Strict Integrity Guardrail**: No uncertain, clerical, or multi-district candidates in this review queue have been automatically approved. All mappings in this table remain strictly marked as `PENDING_REVIEW` with `confidence_score = 0.00` in the crosswalk dataset until explicit team sign-off.

### 1. Clerical State Inversions / Misattributions in IFI (12 pairs, 13 events)

| Raw District | Raw State | Events | Suggested LGD Entity | Suggested State | Suggested LGD Code | Diagnostic / Review Note |
|:---|:---|:---:|:---|:---|:---:|:---|
| `Siang` | Meghalaya | 2 | Siang | Arunachal Pradesh | 679 | IFI lists Siang under Meghalaya; geographically in Arunachal Pradesh |
| `Dakshina Kannada` | Andhra Pradesh | 1 | Dakshina Kannada | Karnataka | 534 | IFI lists Dakshina Kannada under Andhra Pradesh; geographically in Karnataka |
| `Papum Pare` | Andhra Pradesh | 1 | Papum Pare | Arunachal Pradesh | 237 | IFI lists Papum Pare under Andhra Pradesh; geographically in Arunachal Pradesh |
| `Dakshina Kannada` | Assam | 1 | Dakshina Kannada | Karnataka | 534 | IFI lists Dakshina Kannada under Assam; geographically in Karnataka |
| `Jalpaiguri` | Chhattisgarh | 1 | Jalpaiguri | West Bengal | 314 | IFI lists Jalpaiguri under Chhattisgarh; geographically in West Bengal |
| `Kangra` | Haryana | 1 | Kangra | Himachal Pradesh | 18 | IFI lists Kangra under Haryana; geographically in Himachal Pradesh |
| `Surendranagar` | Karnataka | 1 | Surendranagar | Gujarat | 460 | IFI lists Surendranagar under Karnataka; geographically in Gujarat |
| `Ahmedabad` | Maharashtra | 1 | Ahmedabad | Gujarat | 438 | IFI lists Ahmedabad under Maharashtra; geographically in Gujarat |
| `Rajgarh` | Maharashtra | 1 | Rajgarh | Madhya Pradesh | 422 | IFI lists Rajgarh under Maharashtra; geographically in Madhya Pradesh |
| `South Tripura` | Tamil Nadu | 1 | South Tripura | Tripura | 271 | IFI lists South Tripura under Tamil Nadu; geographically in Tripura |
| `Malda` | Uttar Pradesh | 1 | Malda | West Bengal | 316 | IFI lists Malda under Uttar Pradesh; geographically in West Bengal |
| `Mathura` | Uttarakhand | 1 | Mathura | Uttar Pradesh | 167 | IFI lists Mathura under Uttarakhand; geographically in Uttar Pradesh |

### 2. Typographical Stutter / Repetition Artifacts (3 pairs, 9 events)

| Raw District | Raw State | Events | Suggested LGD Entity | Suggested State | Suggested LGD Code | Diagnostic / Review Note |
|:---|:---|:---:|:---|:---|:---:|:---|
| `Kanniyakumariumari` | Tamil Nadu | 6 | Kanniyakumari | Tamil Nadu | 588 | Repetition typo for Kanniyakumari |
| `Lower Lower Subansiri` | Arunachal Pradesh | 2 | Lower Subansiri | Arunachal Pradesh | 234 | Repetition corruption for Lower Subansiri |
| `Kanpur nagar Nagar` | Uttar Pradesh | 1 | Kanpur Nagar | Uttar Pradesh | 157 | Repetition corruption for Kanpur Nagar |

### 3. Spelling & Transliteration Typos (2 pairs, 8 events)

| Raw District | Raw State | Events | Suggested LGD Entity | Suggested State | Suggested LGD Code | Diagnostic / Review Note |
|:---|:---|:---:|:---|:---|:---:|:---|
| `Ghazipurr` | Uttar Pradesh | 5 | Ghazipur | Uttar Pradesh | 148 | Trailing letter typo for Ghazipur |
| `Jaloree` | Rajasthan | 3 | Jalor | Rajasthan | 107 | Trailing vowel typo for Jalore (Jalor in LGD) |

### 4. Composite / Concatenated Multi-District Strings (8 pairs, 19 events)

| Raw District | Raw State | Events | Suggested LGD Entity | Suggested State | Suggested LGD Code | Diagnostic / Review Note |
|:---|:---|:---:|:---|:---|:---:|:---|
| `Kanpur nagar Dehat` | Uttar Pradesh | 9 | Kanpur Dehat / Kanpur Nagar | Uttar Pradesh |  | Concatenation of Kanpur Dehat and Kanpur Nagar |
| `Upper Lower Subansiri` | Arunachal Pradesh | 4 | Upper Subansiri / Lower Subansiri | Arunachal Pradesh |  | Concatenation of Upper and Lower Subansiri |
| `East West Singhbhum` | Jharkhand | 1 | East Singhbhum / West Singhbhum | Jharkhand |  | Concatenation of East and West Singhbhum |
| `BagalkoteeBijapur` | Karnataka | 1 | Bagalkote / Vijayapura | Karnataka |  | Concatenation of two distinct districts: Bagalkote and Bijapur |
| `Chamarajanagaraa  Kalaburagi` | Karnataka | 1 | Chamarajanagar / Kalaburagi | Karnataka |  | Concatenation of Chamarajanagar and Kalaburagi |
| `Ernakulam ant Thiruvananthapuram` | Kerala | 1 | Ernakulam / Thiruvananthapuram | Kerala |  | Typo "ant" for "and" connecting Ernakulam and Thiruvananthapuram |
| `Paschim Purba Bardhaman` | West Bengal | 1 | Paschim Bardhaman / Purba Bardhaman | West Bengal |  | Composite prefix corruption for Bardhaman districts |
| `Paschim Purba Medinipur` | West Bengal | 1 | Paschim Medinipur / Purba Medinipur | West Bengal |  | Composite prefix corruption for Medinipur districts |

### 5. Sub-district / City / Headquarters Entities (9 pairs, 29 events)

| Raw District | Raw State | Events | Suggested LGD Entity | Suggested State | Suggested LGD Code | Diagnostic / Review Note |
|:---|:---|:---:|:---|:---|:---:|:---|
| `Itanagar` | Arunachal Pradesh | 19 | Papum Pare | Arunachal Pradesh | 237 | State capital city; located in Papum Pare district |
| `Mancachar` | Assam | 2 | South Salmara-Mankachar | Assam | 699 | Historical town in South Salmara-Mankachar district |
| `Manali` | Himachal Pradesh | 2 | Kullu | Himachal Pradesh | 20 | Town located within Kullu district |
| `Chumanung` | Jammu and Kashmir | 1 |  | Jammu and Kashmir |  | Remote valley/settlement; no matching administrative district |
| `Mangalore` | Karnataka | 1 | Dakshina Kannada | Karnataka | 534 | District headquarters city of Dakshina Kannada |
| `Mumbai (Colaba)` | Maharashtra | 1 | Mumbai City | Maharashtra | 491 | Neighborhood located in Mumbai City district |
| `Ramagiri` | Maharashtra | 1 | Nagpur | Maharashtra | 493 | Pilgrimage site/hill in Ramtek, Nagpur district |
| `Bhubaneshwar` | Odisha | 1 | Khordha | Odisha | 356 | State capital city; located in Khordha district |
| `Siliguri` | West Bengal | 1 | Darjeeling / Jalpaiguri | West Bengal |  | Sub-division/city spanning Darjeeling and Jalpaiguri |

### 6. Historical Ambiguities (Dual State Names) (1 pairs, 14 events)

| Raw District | Raw State | Events | Suggested LGD Entity | Suggested State | Suggested LGD Code | Diagnostic / Review Note |
|:---|:---|:---:|:---|:---|:---:|:---|
| `Raigarh` | Maharashtra | 14 | Raigarh | Maharashtra | 490 | Could refer to Raigad MH (LGD 490 Raigarh) or Raigarh CG (LGD 386) |

### 7. Historical Multi-District Administrative Divisions (2 pairs, 9 events)

| Raw District | Raw State | Events | Suggested LGD Entity | Suggested State | Suggested LGD Code | Diagnostic / Review Note |
|:---|:---|:---:|:---|:---|:---:|:---|
| `Garhwal` | Uttarakhand | 8 |  | Uttarakhand |  | Historical division covering multiple districts |
| `Garhwal` | Uttar Pradesh | 1 |  | Uttarakhand |  | Historical division covering multiple districts (Pauri, Tehri, Chamoli, etc.) |

### 8. Regional Revenue Divisions (1 pairs, 1 events)

| Raw District | Raw State | Events | Suggested LGD Entity | Suggested State | Suggested LGD Code | Diagnostic / Review Note |
|:---|:---|:---:|:---|:---|:---:|:---|
| `Marathwada` | Maharashtra | 1 |  | Maharashtra |  | Revenue division covering 8 districts (Aurangabad, Nanded, etc.) |

### 9. State Name Recorded in District Column (2 pairs, 3 events)

| Raw District | Raw State | Events | Suggested LGD Entity | Suggested State | Suggested LGD Code | Diagnostic / Review Note |
|:---|:---|:---:|:---|:---|:---:|:---|
| `Tripura` | Tripura | 2 |  | Tripura |  | State name repeated in District field |
| `Chhatisgarh` | Madhya Pradesh,  Chhattisgarh | 1 |  | Chhattisgarh |  | State name in District field |

### 10. Non-District Regional / Narrative Phrases (11 pairs, 21 events)

| Raw District | Raw State | Events | Suggested LGD Entity | Suggested State | Suggested LGD Code | Diagnostic / Review Note |
|:---|:---|:---:|:---|:---|:---:|:---|
| `East Uttar Kashi Pradesh` | Uttar Pradesh | 5 |  |  |  | Corrupted regional phrase (East UP) |
| `Kashmir Valley` | Jammu and Kashmir | 3 |  |  |  | Geographic basin covering multiple districts |
| `North westduar` | West Bengal | 3 |  |  |  | Geographic Dooars region (Jalpaiguri/Alipurduar) |
| `Kashmir valley` | Jammu and Kashmir | 2 |  |  |  | Geographic basin covering multiple districts |
| `North Bengal` | West Bengal | 2 |  |  |  | Northern geographic zone covering 8 districts |
| `South Assam` | Assam | 1 |  |  |  | Barak valley regional grouping (Cachar, Karimganj, Hailakandi) |
| `Hilly areas` | Jammu and Kashmir | 1 |  |  |  | Non-district regional descriptive phrase |
| `South Kashmir` | Jammu and Kashmir | 1 |  |  |  | Regional grouping of southern J&K districts |
| `Ghat area` | Maharashtra | 1 |  |  |  | Geomorphic mountain zone; non-district entity |
| `East Uttar Kashi Pradesh` | Uttar Pradesh, Uttarakhand | 1 |  |  |  | Corrupted regional phrase (East UP) |
| `Greater Kolkata area` | West Bengal | 1 |  |  |  | Urban agglomeration covering Kolkata, Howrah, 24 Parganas |

### 11. Other Unresolved Records (2 pairs, 5 events)

| Raw District | Raw State | Events | Suggested LGD Entity | Suggested State | Suggested LGD Code | Diagnostic / Review Note |
|:---|:---|:---:|:---|:---|:---:|:---|
| `Goa` | Daman and Diu | 4 |  |  |  | No name match in LGD master |
| `Purbi West Singhbhum` | Bihar | 1 |  |  |  | No name match in LGD master |

