import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { request } from './helpers/mockRequest.js';
import { generateToken } from '../src/utils/jwt.js';

const validPredictPayload = () => ({
  district_lgd_code: '286',
  state_code: '18',
  prediction_date: '2023-06-15',
  rainfall_prev_1d_mm: 42.5,
  rainfall_prev_3d_mm: 98.0,
  rainfall_prev_5d_mm: 130.4,
  rainfall_prev_7d_mm: 165.0,
  district_thresholded_station_count: 2,
  stations_reporting_at_cutoff: 2,
  latest_riverlevel_lag_days: 0,
  latest_riverlevel_max_m: 105.62,
  latest_riverlevel_mean_m: 105.41,
  min_margin_to_warning_m: 0.08,
  min_margin_to_danger_m: 1.15,
  max_stage_prev_3d_margin_to_warning_m: 0.08,
  riverlevel_change_1d_m: 0.45,
  riverlevel_change_3d_m: 0.92,
});

const validAi48hResponse = () => ({
  district_lgd_code: '286',
  district_name: 'Dibrugarh',
  state_code: '18',
  state_name: 'Assam',
  prediction_status: 'VALID',
  flood_risk_score: 0.642,
  alert_threshold: 0.2734,
  alert_category: 'FLOOD_WARNING',
  alert_triggered: true,
  prediction_date: '2023-06-15',
  prediction_timestamp: '2023-06-15T23:59:59+05:30',
  forecast_window: {
    start_date: '2023-06-16',
    end_date: '2023-06-17',
    start_timestamp: '2023-06-16T00:00:00+05:30',
    end_timestamp: '2023-06-17T23:59:59+05:30',
    horizon_type: 'next_two_calendar_days',
    label: '2023-06-16 to 2023-06-17 (next two calendar days)',
  },
  model_version: 'assam_binary_48h_v1',
  input_data_sources: { rainfall_source: 'open_meteo', river_source: 'cwc_ffs_daily' },
  data_freshness: {
    rainfall_freshness: 'historical',
    river_freshness: 'historical_archive_cutoff_day',
    river_observation_lag_days: 0,
  },
  missing_data_warnings: [],
  resolution_disclaimer:
    'Daily-resolution next-two-calendar-day early-warning estimate ([prediction_date + 1d, prediction_date + 2d]), not an exact hour-level 48-hour forecast.',
  risk_interpretation: 'Flood warning triggered for Dibrugarh.',
  inputs_used: null,
});

describe('Assam 48h Early-Warning Gateway Tests (/api/flood/assam-48h/*)', () => {
  let originalEnv;
  let originalFetch;
  let adminToken;
  let citizenToken;

  beforeEach(() => {
    originalEnv = { ...process.env };
    originalFetch = globalThis.fetch;
    process.env.JWT_SECRET = 'unit-test-jwt-secret-very-secure-key-12345';
    process.env.AI_SERVICE_URL = 'http://localhost:8000';
    process.env.AI_SERVICE_TIMEOUT_MS = '5000';
    adminToken = generateToken({ id: 'admin-1', role: 'ADMIN', email: 'admin@ndip.gov' });
    citizenToken = generateToken({ id: 'cit-1', role: 'CITIZEN', email: 'citizen@ndip.gov' });
  });

  afterEach(() => {
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
  });

  test('enforces authentication (401) and ADMIN authorization (403) across 48h routes', async () => {
    let fetchCalled = false;
    globalThis.fetch = async () => {
      fetchCalled = true;
      throw new Error('Should not call AI service');
    };

    const unauthPredict = await request(app, {
      method: 'POST',
      url: '/api/flood/assam-48h/predict',
      body: validPredictPayload(),
    });
    assert.equal(unauthPredict.status, 401);

    const citizenAssess = await request(app, {
      method: 'POST',
      url: '/api/flood/assam-48h/assess',
      headers: { authorization: `Bearer ${citizenToken}` },
      body: { district_lgd_code: '286' },
    });
    assert.equal(citizenAssess.status, 403);

    const citizenInfo = await request(app, {
      method: 'GET',
      url: '/api/flood/assam-48h/model-info',
      headers: { authorization: `Bearer ${citizenToken}` },
    });
    assert.equal(citizenInfo.status, 403);
    assert.equal(fetchCalled, false);
  });

  test('forwards valid predict & assess payloads to FastAPI and returns structured result (200)', async () => {
    let seenUrl = null;
    globalThis.fetch = async (url) => {
      seenUrl = url;
      return {
        ok: true,
        status: 200,
        json: async () => validAi48hResponse(),
      };
    };

    const resPredict = await request(app, {
      method: 'POST',
      url: '/api/flood/assam-48h/predict',
      headers: { authorization: `Bearer ${adminToken}` },
      body: validPredictPayload(),
    });
    assert.equal(resPredict.status, 200);
    assert.equal(resPredict.body.success, true);
    assert.equal(seenUrl, 'http://localhost:8000/api/v1/flood/assam-48h/predict');
    assert.equal(resPredict.body.data.model_version, 'assam_binary_48h_v1');
    assert.equal(resPredict.body.data.alert_threshold, 0.2734);

    const resAssess = await request(app, {
      method: 'POST',
      url: '/api/flood/assam-48h/assess',
      headers: { authorization: `Bearer ${adminToken}` },
      body: { district_lgd_code: '286', state_code: '18', prediction_date: '2023-06-15' },
    });
    assert.equal(resAssess.status, 200);
    assert.equal(seenUrl, 'http://localhost:8000/api/v1/flood/assam-48h/assess');
    assert.equal(resAssess.body.data.alert_category, 'FLOOD_WARNING');
  });

  test('rejects invalid 48h inputs (negative, non-monotonic, future date, unexpected fields) with 400', async () => {
    const pNeg = validPredictPayload();
    pNeg.rainfall_prev_1d_mm = -1;
    const r1 = await request(app, {
      method: 'POST',
      url: '/api/flood/assam-48h/predict',
      headers: { authorization: `Bearer ${adminToken}` },
      body: pNeg,
    });
    assert.equal(r1.status, 400);

    const pMono = validPredictPayload();
    pMono.rainfall_prev_1d_mm = 100;
    pMono.rainfall_prev_3d_mm = 20;
    const r2 = await request(app, {
      method: 'POST',
      url: '/api/flood/assam-48h/predict',
      headers: { authorization: `Bearer ${adminToken}` },
      body: pMono,
    });
    assert.equal(r2.status, 400);

    const r3 = await request(app, {
      method: 'POST',
      url: '/api/flood/assam-48h/assess',
      headers: { authorization: `Bearer ${adminToken}` },
      body: { district_lgd_code: '286', prediction_date: '2099-01-01' },
    });
    assert.equal(r3.status, 400);

    const r4 = await request(app, {
      method: 'POST',
      url: '/api/flood/assam-48h/assess',
      headers: { authorization: `Bearer ${adminToken}` },
      body: { district_lgd_code: '286', unexpected: true },
    });
    assert.equal(r4.status, 400);
  });

  test('propagates UNAVAILABLE_INSUFFICIENT_DATA cleanly and rejects malformed or failing AI responses', async () => {
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        ...validAi48hResponse(),
        prediction_status: 'UNAVAILABLE_INSUFFICIENT_DATA',
        flood_risk_score: null,
        alert_category: 'UNAVAILABLE',
        alert_triggered: null,
        missing_data_warnings: ['No live CWC river telemetry available.'],
      }),
    });

    const unavailRes = await request(app, {
      method: 'POST',
      url: '/api/flood/assam-48h/assess',
      headers: { authorization: `Bearer ${adminToken}` },
      body: { district_lgd_code: '286' },
    });
    assert.equal(unavailRes.status, 200);
    assert.equal(unavailRes.body.data.prediction_status, 'UNAVAILABLE_INSUFFICIENT_DATA');
    assert.equal(unavailRes.body.data.flood_risk_score, null);

    // Upstream 503 propagation
    globalThis.fetch = async () => ({
      ok: false,
      status: 503,
      json: async () => ({ detail: 'Model unavailable' }),
    });
    const res503 = await request(app, {
      method: 'POST',
      url: '/api/flood/assam-48h/assess',
      headers: { authorization: `Bearer ${adminToken}` },
      body: { district_lgd_code: '286' },
    });
    assert.equal(res503.status, 503);
    assert.equal(res503.body.error, 'AI_MODEL_UNAVAILABLE');

    // Malformed payload rejection
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({ prediction_status: 'VALID', flood_risk_score: 'bad' }),
    });
    const res502 = await request(app, {
      method: 'POST',
      url: '/api/flood/assam-48h/assess',
      headers: { authorization: `Bearer ${adminToken}` },
      body: { district_lgd_code: '286' },
    });
    assert.equal(res502.status, 502);
    assert.equal(res502.body.error, 'AI_MALFORMED_RESPONSE');
  });
});
