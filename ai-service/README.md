# NDIP AI Risk Assessment Service (`ai-service`)

FastAPI microservice exposing the Phase 4 baseline flood classification model (`LogisticRegression(C=0.1, class_weight="balanced")`) via `FloodRiskPredictor`.

> **Important Disclaimer:** Returned `model_score` values are uncalibrated raw decision scores from a model trained on a `3:1` proxy-negative sampled dataset (`class_weight="balanced"`). They are **not** calibrated real-world flood probabilities or operational disaster warnings.

---

## Architecture

```
ai-service/
├── app/
│   ├── main.py                  # FastAPI factory, lifespan model loading, /health & /api/health
│   ├── api/routes/flood.py      # POST /api/v1/flood/predict route
│   ├── schemas/flood_schema.py  # Pydantic request/response schemas (reusing inference validation)
│   └── services/flood_service.py# Startup-loaded FloodPredictionService wrapper
├── src/modeling/
│   └── flood_inference.py       # Reusable FloodRiskPredictor & input validation
├── models/baseline_flood_v1/    # Retained baseline model & preprocessor artifacts
└── tests/
    ├── test_flood_inference.py  # Inference unit & parity tests
    └── test_flood_api.py        # FastAPI endpoint & validation tests
```

---

## Endpoints

### 1. `GET /health` (also aliased at `GET /api/health`)

Checks service and model readiness (`200 OK` when loaded; `503 Service Unavailable` if model artifacts failed to load).

Example response (`200 OK`):
```json
{
  "status": "ok",
  "service": "AI Risk Assessment Service (FastAPI)",
  "model_status": "ready",
  "model_loaded": true,
  "model_identifier": "baseline_flood_v1:LogisticRegression(C=0.1, class_weight=balanced)",
  "timestamp": "2026-11-27T18:08:00+00:00"
}
```

### 2. `POST /api/v1/flood/predict`

Classifies a single district-day record from strictly pre-event rainfall windows (`t-1` cutoff) and seasonal/LGD identifiers.

Example request:
```json
{
  "pre_event_rainfall_prev_1d_mm": 62.4,
  "pre_event_rainfall_prev_3d_mm": 115.0,
  "pre_event_rainfall_prev_5d_mm": 140.2,
  "pre_event_rainfall_prev_7d_mm": 158.0,
  "pre_event_rainfall_prev_10d_mm": 180.5,
  "event_month": 7,
  "state_code": "18",
  "district_lgd_code": "286"
}
```

Example response (`200 OK`):
```json
{
  "prediction": 1,
  "model_score": 0.903818,
  "prediction_threshold": 0.5,
  "model_identifier": "baseline_flood_v1:LogisticRegression(C=0.1, class_weight=balanced)",
  "validation_status": "VALID",
  "risk_interpretation": "Raw model score meets or exceeds threshold (0.5); pre-event rainfall pattern is classified as positive (1) relative to the 3:1 proxy-negative baseline. NOT a calibrated real-world flood probability."
}
```

Validation errors (missing/NaN/infinite/negative/non-monotonic rainfall, invalid `event_month`, or invalid `state_code` / `district_lgd_code`) return `422 Unprocessable Content`. Missing rainfall is never zero-filled.

---

## Running Locally

From `ai-service/`:
```bash
venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000
```
Or from the repository root:
```bash
ai-service\venv\Scripts\python.exe -m uvicorn --app-dir ai-service app.main:app --host 0.0.0.0 --port 8000
```

## Running Tests

From the repository root:
```bash
ai-service\venv\Scripts\python.exe -m unittest discover -s ai-service/tests -p "test_*.py" -v
```
