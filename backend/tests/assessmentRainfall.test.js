import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { request } from './helpers/mockRequest.js';
import { generateToken } from '../src/utils/jwt.js';

describe('Risk Assessment Rainfall Endpoint (GET /api/assessment/rainfall)', () => {
  let originalEnv;
  let originalFetch;
  let citizenToken;

  const validMockRainfall = () => ({
    district_name: 'Dibrugarh',
    state_name: 'Assam',
    district_lgd_code: '286',
    state_code: '18',
    assessment_date: '2026-12-02',
    retrieved_at_utc: '2026-12-01T18:50:00Z',
    observation_window: {
      start_date: '2026-11-22',
      end_date: '2026-12-01',
      cutoff_policy: 'Strictly pre-event calendar days [t-10 .. t-1]; target date t excluded.',
    },
    observation_timestamps: ['2026-11-22', '2026-12-01'],
    daily_observations: [
      {
        date: '2026-12-01',
        rainfall_mm: 4.2,
        valid_grid_cells: 6,
        total_grid_cells: 6,
        spatial_coverage_ratio: 1,
        coverage_status: 'VALID',
      },
    ],
    calculated_features: {
      pre_event_rainfall_prev_1d_mm: 4.2,
      pre_event_rainfall_prev_3d_mm: 9.8,
      pre_event_rainfall_prev_5d_mm: 14.0,
      pre_event_rainfall_prev_7d_mm: 19.6,
      pre_event_rainfall_prev_10d_mm: 24.4,
      event_month: 12,
    },
    data_source: {
      source_id: 'open_meteo',
      source_name: 'Open-Meteo Gridded Daily Precipitation (NWP Analysis / Reanalysis)',
      operational_status: 'operational_nrt_model',
      observation_basis: 'nwp_model_analysis',
      is_direct_gauge_observation: false,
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
    citizenToken = generateToken({ id: 'cit-1', role: 'CITIZEN', email: 'citizen@ndip.gov' });
  });

  afterEach(() => {
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
  });

  test('validates district_lgd_code and rejects future assessment_date (400)', async () => {
    const missingCode = await request(app, {
      method: 'GET',
      url: '/api/assessment/rainfall',
    });
    assert.equal(missingCode.status, 400);
    assert.equal(missingCode.body.success, false);

    const invalidCode = await request(app, {
      method: 'GET',
      url: '/api/assessment/rainfall?district_lgd_code=not_a_number',
    });
    assert.equal(invalidCode.status, 400);

    const futureDate = await request(app, {
      method: 'GET',
      url: '/api/assessment/rainfall?district_lgd_code=286&assessment_date=2099-01-01',
    });
    assert.equal(futureDate.status, 400);
  });

  test('retrieves district rainfall for public /assessment dashboard and supports optional auth', async () => {
    let capturedUrl = '';
    globalThis.fetch = async (url) => {
      capturedUrl = url;
      return {
        ok: true,
        status: 200,
        json: async () => validMockRainfall(),
      };
    };

    const publicRes = await request(app, {
      method: 'GET',
      url: '/api/assessment/rainfall?district_lgd_code=286&state_code=18&assessment_date=2026-12-02',
    });

    assert.equal(publicRes.status, 200);
    assert.equal(publicRes.body.success, true);
    assert.equal(publicRes.body.data.district_name, 'Dibrugarh');
    assert.equal(publicRes.body.data.data_source.source_id, 'open_meteo');
    assert.equal(publicRes.body.data.data_source.is_direct_gauge_observation, false);
    assert.match(
      capturedUrl,
      /\/api\/v1\/rainfall\/district\?district_lgd_code=286&state_code=18&assessment_date=2026-12-02/
    );

    const authRes = await request(app, {
      method: 'GET',
      url: '/api/assessment/rainfall?district_lgd_code=286&state_code=18',
      headers: { authorization: `Bearer ${citizenToken}` },
    });
    assert.equal(authRes.status, 200);
    assert.equal(authRes.body.success, true);
  });

  test('does not weaken ADMIN RBAC protection on GET /api/flood/rainfall', async () => {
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

  test('sanitizes AI service failures and timeouts without leaking internal details', async () => {
    globalThis.fetch = async () => ({
      ok: false,
      status: 503,
      json: async () => ({ detail: 'Secret host 127.0.0.1:8000 key IMD_API_KEY error' }),
    });

    const err503 = await request(app, {
      method: 'GET',
      url: '/api/assessment/rainfall?district_lgd_code=286&state_code=18',
    });
    assert.equal(err503.status, 503);
    assert.equal(err503.body.success, false);
    assert.ok(!err503.body.message.includes('127.0.0.1'));
    assert.ok(!err503.body.message.includes('IMD_API_KEY'));

    const abortErr = new Error('Timed out');
    abortErr.name = 'AbortError';
    globalThis.fetch = async () => {
      throw abortErr;
    };

    const err504 = await request(app, {
      method: 'GET',
      url: '/api/assessment/rainfall?district_lgd_code=286',
    });
    assert.equal(err504.status, 504);
    assert.equal(err504.body.error, 'AI_SERVICE_TIMEOUT');
  });
});
