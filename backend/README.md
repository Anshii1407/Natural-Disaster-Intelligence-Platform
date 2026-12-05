# NDIP Main Backend (`backend/`)

Node.js / Express API gateway for authentication, RBAC, MongoDB Atlas persistence, and integration with the Phase 4 Flood Prediction FastAPI microservice (`ai-service/`).

---

## Flood Prediction Integration (`Node.js -> FastAPI`)

- **Gateway Endpoint:** `POST /api/flood/predict`
- **Authorization:** Protected by `authenticate` (Bearer JWT) and `requireRole('ADMIN')` (`401` unauthenticated, `403` for `CITIZEN`).
- **Validation:** [validateFloodPrediction.js](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/backend/src/middleware/validateFloodPrediction.js) enforces the exact 8 pre-event columns (`pre_event_rainfall_prev_{1,3,5,7,10}d_mm`, `event_month`, `state_code`, `district_lgd_code`), rejecting extra fields, missing/null/non-finite/negative rainfall, non-monotonic cumulative windows, and invalid month/state/district codes before forwarding.
- **AI Client:** [aiFloodClient.js](file:///c:/Users/Asus/Natural-Disaster-Intelligence-Platform/backend/src/services/aiFloodClient.js) calls `POST ${AI_SERVICE_URL}/api/v1/flood/predict` with `AbortController` timeout enforcement (`AI_SERVICE_TIMEOUT_MS`), validating the response schema and mapping connection failures (`503`), timeouts (`504`), and malformed responses (`502`) without exposing internal URLs or stack traces.

### Required Environment Variables (`backend/.env`)

```dotenv
PORT=5000
NODE_ENV=development
MONGODB_URI=<your-mongodb-uri>
JWT_SECRET=<your-jwt-secret>
AI_SERVICE_URL=http://localhost:8000
AI_SERVICE_TIMEOUT_MS=5000
```

> Never expose `AI_SERVICE_URL`, `JWT_SECRET`, or `INTERNAL_SERVICE_KEY` to the frontend.

---

## Running Both Services Locally

1. **Start FastAPI AI Service** (from `ai-service/`):
   ```bash
   venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8000
   ```
2. **Start Node.js Backend** (from `backend/`):
   ```bash
   npm run dev
   ```

### Example Request & Response (`POST http://localhost:5000/api/flood/predict`)

Headers:
```text
Authorization: Bearer <ADMIN_JWT_TOKEN>
Content-Type: application/json
```

Request Body:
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

Response (`200 OK`):
```json
{
  "success": true,
  "data": {
    "prediction": 1,
    "model_score": 0.903818,
    "prediction_threshold": 0.5,
    "model_identifier": "baseline_flood_v1:LogisticRegression(C=0.1, class_weight=balanced)",
    "validation_status": "VALID",
    "risk_interpretation": "Raw model score meets or exceeds threshold (0.5); pre-event rainfall pattern is classified as positive (1) relative to the 3:1 proxy-negative baseline. NOT a calibrated real-world flood probability."
  },
  "input": {
    "pre_event_rainfall_prev_1d_mm": 62.4,
    "pre_event_rainfall_prev_3d_mm": 115,
    "pre_event_rainfall_prev_5d_mm": 140.2,
    "pre_event_rainfall_prev_7d_mm": 158,
    "pre_event_rainfall_prev_10d_mm": 180.5,
    "event_month": "7",
    "state_code": "18",
    "district_lgd_code": "286"
  }
}
```

---

## Known Limitations

- `model_score` is an uncalibrated decision score from a `3:1` proxy-negative `LogisticRegression` baseline (`class_weight="balanced"`), **not** a calibrated real-world flood probability.
- Missing rainfall inputs are rejected (`400`) and never zero-filled.
- Heatwave AI integration is not yet implemented.
- On the baseline `2023` test split, `PR-AUC` is `0.3959` (`ROC-AUC` `0.6705`, `F1` `0.4028`) without river-gauge, terrain, or soil-moisture features.
