import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { request } from './helpers/mockRequest.js';
import { generateToken } from '../src/utils/jwt.js';

const validPayload = () => ({
  pre_event_rainfall_prev_1d_mm: 62.4,
  pre_event_rainfall_prev_3d_mm: 115.0,
  pre_event_rainfall_prev_5d_mm: 140.2,
  pre_event_rainfall_prev_7d_mm: 158.0,
  pre_event_rainfall_prev_10d_mm: 180.5,
  event_month: 7,
  state_code: '18',
  district_lgd_code: '286',
});

const validAiResponse = () => ({
  prediction: 1,
  model_score: 0.903818,
  prediction_threshold: 0.5,
  model_identifier: 'baseline_flood_v1:LogisticRegression(C=0.1, class_weight=balanced)',
  validation_status: 'VALID',
  risk_interpretation:
    'Raw model score meets or exceeds threshold (0.5); pre-event rainfall pattern is classified as positive (1) relative to the 3:1 proxy-negative baseline. NOT a calibrated real-world flood probability.',
});

describe('Flood Prediction Gateway Integration Tests (POST /api/flood/predict)', () => {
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

  describe('Authorization & RBAC Behavior', () => {
    test('rejects unauthenticated requests (401)', async () => {
      let fetchCalled = false;
      globalThis.fetch = async () => {
        fetchCalled = true;
        throw new Error('Should not reach AI service');
      };

      const res = await request(app, {
        method: 'POST',
        url: '/api/flood/predict',
        body: validPayload(),
      });

      assert.equal(res.status, 401);
      assert.equal(res.body.success, false);
      assert.equal(res.body.error, 'Unauthorized');
      assert.equal(fetchCalled, false);
    });

    test('rejects CITIZEN role (403)', async () => {
      let fetchCalled = false;
      globalThis.fetch = async () => {
        fetchCalled = true;
        throw new Error('Should not reach AI service');
      };

      const res = await request(app, {
        method: 'POST',
        url: '/api/flood/predict',
        headers: { authorization: `Bearer ${citizenToken}` },
        body: validPayload(),
      });

      assert.equal(res.status, 403);
      assert.equal(res.body.success, false);
      assert.equal(res.body.error, 'Forbidden');
      assert.equal(fetchCalled, false);
    });
  });

  describe('Valid Flood Prediction Forwarding', () => {
    test('forwards sanitized 8-field payload to FastAPI and returns structured response (200)', async () => {
      let capturedUrl = null;
      let capturedBody = null;

      globalThis.fetch = async (url, options) => {
        capturedUrl = url;
        capturedBody = JSON.parse(options.body);
        return {
          ok: true,
          status: 200,
          json: async () => validAiResponse(),
        };
      };

      const res = await request(app, {
        method: 'POST',
        url: '/api/flood/predict',
        headers: { authorization: `Bearer ${adminToken}` },
        body: {
          ...validPayload(),
          event_month: '07',
          state_code: 18,
          district_lgd_code: 286,
        },
      });

      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.equal(capturedUrl, 'http://localhost:8000/api/v1/flood/predict');
      assert.deepEqual(Object.keys(capturedBody).sort(), Object.keys(validPayload()).sort());
      assert.equal(capturedBody.event_month, '7');
      assert.equal(capturedBody.state_code, '18');
      assert.equal(capturedBody.district_lgd_code, '286');

      assert.equal(res.body.data.prediction, 1);
      assert.equal(res.body.data.model_score, 0.903818);
      assert.equal(res.body.data.prediction_threshold, 0.5);
      assert.equal(res.body.data.validation_status, 'VALID');
      assert.ok(res.body.data.risk_interpretation.includes('NOT a calibrated'));
    });

    test('forwards OUT_OF_DISTRIBUTION status with null prediction and score safely (200)', async () => {
      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          prediction: null,
          model_score: null,
          prediction_threshold: 0.5,
          model_identifier: 'indofloods_severity_v1:LogisticRegression(C=0.05, class_weight=balanced)',
          validation_status: 'OUT_OF_DISTRIBUTION',
          risk_interpretation:
            'Assessment unavailable — conditions outside model training range. 10-day cumulative rainfall (0.00 mm) is below the 5th percentile of INDOFLOODS flood-event training data (21.80 mm). NOT a calibrated probability.',
        }),
      });

      const res = await request(app, {
        method: 'POST',
        url: '/api/flood/predict',
        headers: { authorization: `Bearer ${adminToken}` },
        body: {
          pre_event_rainfall_prev_1d_mm: 0,
          pre_event_rainfall_prev_3d_mm: 0,
          pre_event_rainfall_prev_5d_mm: 0,
          pre_event_rainfall_prev_7d_mm: 0,
          pre_event_rainfall_prev_10d_mm: 0,
          event_month: 12,
          state_code: '18',
          district_lgd_code: '286',
        },
      });

      assert.equal(res.status, 200);
      assert.equal(res.body.success, true);
      assert.equal(res.body.data.validation_status, 'OUT_OF_DISTRIBUTION');
      assert.equal(res.body.data.prediction, null);
      assert.equal(res.body.data.model_score, null);
      assert.match(res.body.data.risk_interpretation, /outside model training range/i);
    });
  });

  describe('Request Validation (Rejects Before Calling FastAPI)', () => {
    test('rejects arbitrary unexpected fields (400)', async () => {
      let fetchCalled = false;
      globalThis.fetch = async () => {
        fetchCalled = true;
        return {};
      };

      const res = await request(app, {
        method: 'POST',
        url: '/api/flood/predict',
        headers: { authorization: `Bearer ${adminToken}` },
        body: { ...validPayload(), same_day_rainfall_r1_mm: 99.0 },
      });

      assert.equal(res.status, 400);
      assert.equal(res.body.success, false);
      assert.equal(fetchCalled, false);
    });

    test('rejects missing rainfall values without zero-filling (400)', async () => {
      const pMissing = validPayload();
      delete pMissing.pre_event_rainfall_prev_3d_mm;

      const res1 = await request(app, {
        method: 'POST',
        url: '/api/flood/predict',
        headers: { authorization: `Bearer ${adminToken}` },
        body: pMissing,
      });
      assert.equal(res1.status, 400);

      for (const bad of [null, '']) {
        const pBad = { ...validPayload(), pre_event_rainfall_prev_1d_mm: bad };
        const res2 = await request(app, {
          method: 'POST',
          url: '/api/flood/predict',
          headers: { authorization: `Bearer ${adminToken}` },
          body: pBad,
        });
        assert.equal(res2.status, 400);
      }
    });

    test('rejects invalid, non-finite, and negative rainfall values (400)', async () => {
      for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -0.5, 'heavy', true]) {
        const res = await request(app, {
          method: 'POST',
          url: '/api/flood/predict',
          headers: { authorization: `Bearer ${adminToken}` },
          body: { ...validPayload(), pre_event_rainfall_prev_5d_mm: bad },
        });
        assert.equal(res.status, 400);
      }
    });

    test('rejects non-monotonic cumulative rainfall windows (400)', async () => {
      const res = await request(app, {
        method: 'POST',
        url: '/api/flood/predict',
        headers: { authorization: `Bearer ${adminToken}` },
        body: {
          ...validPayload(),
          pre_event_rainfall_prev_1d_mm: 120.0,
          pre_event_rainfall_prev_3d_mm: 50.0,
        },
      });

      assert.equal(res.status, 400);
      assert.ok(res.body.message.includes('Inconsistent cumulative rainfall'));
    });

    test('rejects invalid event_month values (400)', async () => {
      for (const badMonth of [0, 13, -1, 'July', 7.5, true]) {
        const res = await request(app, {
          method: 'POST',
          url: '/api/flood/predict',
          headers: { authorization: `Bearer ${adminToken}` },
          body: { ...validPayload(), event_month: badMonth },
        });
        assert.equal(res.status, 400);
      }
    });

    test('rejects invalid state_code and district_lgd_code values (400)', async () => {
      for (const badCode of ['', '0', '000', '-5', 'ABC', null, true]) {
        const resState = await request(app, {
          method: 'POST',
          url: '/api/flood/predict',
          headers: { authorization: `Bearer ${adminToken}` },
          body: { ...validPayload(), state_code: badCode },
        });
        assert.equal(resState.status, 400);

        const resDist = await request(app, {
          method: 'POST',
          url: '/api/flood/predict',
          headers: { authorization: `Bearer ${adminToken}` },
          body: { ...validPayload(), district_lgd_code: badCode },
        });
        assert.equal(resDist.status, 400);
      }
    });
  });

  describe('AI Service Failure, Timeout & Malformed Response Handling', () => {
    test('handles FastAPI timeout cleanly (504)', async () => {
      process.env.AI_SERVICE_TIMEOUT_MS = '20';
      globalThis.fetch = (_url, { signal }) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => {
            reject(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }));
          });
        });

      const res = await request(app, {
        method: 'POST',
        url: '/api/flood/predict',
        headers: { authorization: `Bearer ${adminToken}` },
        body: validPayload(),
      });

      assert.equal(res.status, 504);
      assert.equal(res.body.success, false);
      assert.equal(res.body.error, 'AI_SERVICE_TIMEOUT');
      assert.equal(res.body.stack, undefined);
      assert.ok(!JSON.stringify(res.body).includes('localhost:8000'));
    });

    test('handles FastAPI connection failure / unavailable service safely (503)', async () => {
      globalThis.fetch = async () => {
        throw Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:8000'), {
          cause: { code: 'ECONNREFUSED' },
        });
      };

      const res = await request(app, {
        method: 'POST',
        url: '/api/flood/predict',
        headers: { authorization: `Bearer ${adminToken}` },
        body: validPayload(),
      });

      assert.equal(res.status, 503);
      assert.equal(res.body.success, false);
      assert.equal(res.body.error, 'AI_SERVICE_UNAVAILABLE');
      assert.equal(res.body.stack, undefined);
      assert.ok(!JSON.stringify(res.body).includes('127.0.0.1'));
      assert.ok(!JSON.stringify(res.body).includes('ECONNREFUSED'));
    });

    test('handles upstream FastAPI 503 model-unavailable safely (503)', async () => {
      globalThis.fetch = async () => ({
        ok: false,
        status: 503,
        json: async () => ({ detail: 'Flood prediction model is currently unavailable.' }),
      });

      const res = await request(app, {
        method: 'POST',
        url: '/api/flood/predict',
        headers: { authorization: `Bearer ${adminToken}` },
        body: validPayload(),
      });

      assert.equal(res.status, 503);
      assert.equal(res.body.success, false);
      assert.equal(res.body.error, 'AI_MODEL_UNAVAILABLE');
    });

    test('handles malformed FastAPI JSON or invalid response schema safely (502)', async () => {
      // Case 1: invalid JSON body
      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected token < in JSON');
        },
      });

      const resNonJson = await request(app, {
        method: 'POST',
        url: '/api/flood/predict',
        headers: { authorization: `Bearer ${adminToken}` },
        body: validPayload(),
      });
      assert.equal(resNonJson.status, 502);
      assert.equal(resNonJson.body.error, 'AI_MALFORMED_RESPONSE');

      // Case 2: schema-invalid JSON payload
      globalThis.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({ prediction: 99, model_score: 1.5 }),
      });

      const resBadSchema = await request(app, {
        method: 'POST',
        url: '/api/flood/predict',
        headers: { authorization: `Bearer ${adminToken}` },
        body: validPayload(),
      });
      assert.equal(resBadSchema.status, 502);
      assert.equal(resBadSchema.body.error, 'AI_MALFORMED_RESPONSE');
    });
  });
});

describe('Automated District Rainfall Gateway Tests (GET /api/flood/rainfall)', () => {
  let originalEnv;
  let originalFetch;
  let adminToken;
  let citizenToken;

  const validMockRainfall = () => ({
    district_name: 'Dibrugarh',
    state_name: 'Assam',
    district_lgd_code: '286',
    state_code: '18',
    assessment_date: '2026-11-30',
    observation_window: {
      start_date: '2026-11-20',
      end_date: '2026-11-29',
      cutoff_policy: 'Strictly pre-event calendar days [t-10 .. t-1]; target date t excluded.',
    },
    observation_timestamps: ['2026-11-20', '2026-11-29'],
    daily_observations: [],
    calculated_features: {
      pre_event_rainfall_prev_1d_mm: 0.0,
      pre_event_rainfall_prev_3d_mm: 0.0,
      pre_event_rainfall_prev_5d_mm: 0.0,
      pre_event_rainfall_prev_7d_mm: 15.07,
      pre_event_rainfall_prev_10d_mm: 15.75,
      event_month: 11,
    },
    data_source: {
      source_id: 'open_meteo',
      source_name: 'Open-Meteo Gridded Daily Precipitation (NWP Analysis / Reanalysis)',
      operational_status: 'operational_nrt_model',
      spatial_aggregation_method: 'Polygon area weighting',
    },
    data_freshness: 'near_real_time',
    coverage_status: 'VALID',
    missing_data_warnings: [],
    suitable_for_model: true,
    model_compatibility_note: 'Compatible with existing severity model.',
  });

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

  test('requires ADMIN JWT authentication on GET /api/flood/rainfall', async () => {
    const noAuth = await request(app, {
      method: 'GET',
      url: '/api/flood/rainfall?district_lgd_code=286',
    });
    assert.equal(noAuth.status, 401);

    const citAuth = await request(app, {
      method: 'GET',
      url: '/api/flood/rainfall?district_lgd_code=286',
      headers: { authorization: `Bearer ${citizenToken}` },
    });
    assert.equal(citAuth.status, 403);
  });

  test('validates district code and rejects future assessment_date (400)', async () => {
    const badCode = await request(app, {
      method: 'GET',
      url: '/api/flood/rainfall?district_lgd_code=abc',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(badCode.status, 400);

    const badDate = await request(app, {
      method: 'GET',
      url: '/api/flood/rainfall?district_lgd_code=286&assessment_date=2099-01-01',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(badDate.status, 400);
  });

  test('forwards valid query to FastAPI /api/v1/rainfall/district and handles 503 safely', async () => {
    let capturedUrl = '';
    globalThis.fetch = async (url) => {
      capturedUrl = url;
      return {
        ok: true,
        status: 200,
        json: async () => validMockRainfall(),
      };
    };

    const okRes = await request(app, {
      method: 'GET',
      url: '/api/flood/rainfall?district_lgd_code=286&state_code=18&assessment_date=2026-11-30',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.success, true);
    assert.equal(okRes.body.data.district_name, 'Dibrugarh');
    assert.match(capturedUrl, /\/api\/v1\/rainfall\/district\?district_lgd_code=286&state_code=18&assessment_date=2026-11-30/);

    globalThis.fetch = async () => {
      throw new Error('ECONNREFUSED');
    };
    const downRes = await request(app, {
      method: 'GET',
      url: '/api/flood/rainfall?district_lgd_code=286',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(downRes.status, 503);
    assert.equal(downRes.body.error, 'AI_SERVICE_UNAVAILABLE');

    // Outdated FastAPI missing /api/v1/rainfall/district returns generic 404 {"detail":"Not Found"}
    globalThis.fetch = async () => ({
      ok: false,
      status: 404,
      json: async () => ({ detail: 'Not Found' }),
    });
    const missingRouteRes = await request(app, {
      method: 'GET',
      url: '/api/flood/rainfall?district_lgd_code=9&state_code=37',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(missingRouteRes.status, 502);
    assert.equal(missingRouteRes.body.error, 'AI_ENDPOINT_UNAVAILABLE');
    assert.match(missingRouteRes.body.message, /Restart the AI service/i);

    // Upstream 503 internal details (like API key env names) are sanitized away
    globalThis.fetch = async () => ({
      ok: false,
      status: 503,
      json: async () => ({ detail: 'IMD_API_KEY is missing on internal host 127.0.0.1' }),
    });
    const sanitized503 = await request(app, {
      method: 'GET',
      url: '/api/flood/rainfall?district_lgd_code=9&state_code=37',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(sanitized503.status, 503);
    assert.ok(!sanitized503.body.message.includes('IMD_API_KEY'));
    assert.ok(!sanitized503.body.message.includes('127.0.0.1'));
  });
});
