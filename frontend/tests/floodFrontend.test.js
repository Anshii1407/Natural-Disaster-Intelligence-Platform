import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  getLatestAssessmentDateIst,
  validateAssessmentSelection,
  validateFloodForm,
} from '../src/utils/floodValidation.js';
import {
  fetchDistrictRainfallApi,
  predictFloodApi,
} from '../src/services/floodApi.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_ROOT = path.resolve(__dirname, '..');

function makeValidFormState(overrides = {}) {
  return {
    pre_event_rainfall_prev_1d_mm: '18.5',
    pre_event_rainfall_prev_3d_mm: '42.0',
    pre_event_rainfall_prev_5d_mm: '65.2',
    pre_event_rainfall_prev_7d_mm: '90.0',
    pre_event_rainfall_prev_10d_mm: '124.4',
    event_month: '7',
    state_code: '9',
    district_lgd_code: '118',
    ...overrides,
  };
}

test('lgdDistricts.json contains verified states/UTs and LGD district mappings', () => {
  const raw = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/data/lgdDistricts.json'), 'utf8');
  const parsed = JSON.parse(raw);

  assert.equal(parsed.states.length, 36);
  assert.equal(parsed.districts.length, 790);

  for (const dist of parsed.districts) {
    assert.match(dist.state_code, /^\d+$/);
    assert.match(dist.district_lgd_code, /^\d+$/);
    assert.ok(dist.district_name.length > 0);
    assert.ok(dist.state_name.length > 0);
  }

  const post2011 = parsed.districts.filter(
    (d) => !d.census_2011_code || d.census_2011_code === '000'
  );
  assert.ok(post2011.length > 0, 'Expected post-2011 LGD districts with census_2011_code 000');
});

test('validateFloodForm accepts valid 8-field input and returns exact schema', () => {
  const result = validateFloodForm(makeValidFormState());

  assert.equal(result.isValid, true);
  assert.deepEqual(result.fieldErrors, {});
  assert.equal(result.generalError, null);
  assert.deepEqual(Object.keys(result.payload).sort(), [
    'district_lgd_code',
    'event_month',
    'pre_event_rainfall_prev_10d_mm',
    'pre_event_rainfall_prev_1d_mm',
    'pre_event_rainfall_prev_3d_mm',
    'pre_event_rainfall_prev_5d_mm',
    'pre_event_rainfall_prev_7d_mm',
    'state_code',
  ]);
  assert.equal(result.payload.pre_event_rainfall_prev_1d_mm, 18.5);
  assert.equal(result.payload.event_month, 7);
  assert.equal(result.payload.state_code, '9');
  assert.equal(result.payload.district_lgd_code, '118');
});

test('validateFloodForm rejects empty/missing rainfall and never defaults to zero', () => {
  const result = validateFloodForm(
    makeValidFormState({ pre_event_rainfall_prev_3d_mm: '' })
  );

  assert.equal(result.isValid, false);
  assert.equal(result.payload, null);
  assert.match(result.fieldErrors.pre_event_rainfall_prev_3d_mm, /cannot be replaced with 0/i);
});

test('validateFloodForm rejects negative, non-numeric, and non-monotonic rainfall', () => {
  const negativeRes = validateFloodForm(
    makeValidFormState({ pre_event_rainfall_prev_1d_mm: '-1' })
  );
  assert.equal(negativeRes.isValid, false);
  assert.match(negativeRes.fieldErrors.pre_event_rainfall_prev_1d_mm, /cannot be less than 0/i);

  const boolRes = validateFloodForm(
    makeValidFormState({ pre_event_rainfall_prev_1d_mm: true })
  );
  assert.equal(boolRes.isValid, false);
  assert.ok(boolRes.fieldErrors.pre_event_rainfall_prev_1d_mm);

  const nonMonoRes = validateFloodForm(
    makeValidFormState({
      pre_event_rainfall_prev_1d_mm: '50',
      pre_event_rainfall_prev_3d_mm: '30',
    })
  );
  assert.equal(nonMonoRes.isValid, false);
  assert.match(nonMonoRes.fieldErrors.pre_event_rainfall_prev_3d_mm, /at least as much as/i);
});

test('validateFloodForm rejects invalid month, state_code, and district_lgd_code', () => {
  const res = validateFloodForm(
    makeValidFormState({
      event_month: '13',
      state_code: '',
      district_lgd_code: '0',
    })
  );

  assert.equal(res.isValid, false);
  assert.match(res.fieldErrors.event_month, /1–12/);
  assert.match(res.fieldErrors.state_code, /Please select a State/i);
  assert.match(res.fieldErrors.district_lgd_code, /1 or higher/i);
});

test('predictFloodApi requires JWT token before issuing request', async () => {
  let called = false;
  await assert.rejects(
    () =>
      predictFloodApi(validateFloodForm(makeValidFormState()).payload, '', {
        fetchImpl: async () => {
          called = true;
          return {};
        },
      }),
    (err) => err.status === 401 && /Please sign in/i.test(err.message)
  );
  assert.equal(called, false);
});

test('predictFloodApi posts to Node /api/flood/predict with Bearer JWT and exact payload', async () => {
  const payload = validateFloodForm(makeValidFormState()).payload;
  const captured = {};

  const mockResponse = {
    success: true,
    data: {
      prediction: 1,
      model_score: 0.669973,
      prediction_threshold: 0.5,
      model_identifier: 'indofloods_severity_v1:LogisticRegression(C=0.05, class_weight=balanced)',
      validation_status: 'VALID',
      risk_interpretation: 'Conditional severity prediction: Severe Flood...',
    },
    input: payload,
  };

  const res = await predictFloodApi(payload, 'jwt-admin-token-123', {
    fetchImpl: async (url, init) => {
      captured.url = url;
      captured.init = init;
      return {
        ok: true,
        status: 200,
        json: async () => mockResponse,
      };
    },
  });

  assert.equal(captured.url, 'http://localhost:5000/api/flood/predict');
  assert.equal(captured.init.method, 'POST');
  assert.equal(captured.init.headers.Authorization, 'Bearer jwt-admin-token-123');
  assert.equal(captured.init.headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(captured.init.body), payload);
  assert.deepEqual(res, mockResponse);
});

test('predictFloodApi propagates 401, 403, 400, 503, 504, timeout, and malformed 502 errors safely', async () => {
  const payload = validateFloodForm(makeValidFormState()).payload;

  const cases = [
    { status: 401, body: null, pattern: /session has expired/i },
    { status: 403, body: null, pattern: /Access restricted/i },
    { status: 400, body: { message: 'Invalid pre_event_rainfall_prev_3d_mm total' }, pattern: /Last 3 Days rainfall/ },
    { status: 503, body: null, pattern: /temporarily unavailable/i },
    { status: 504, body: null, pattern: /took too long to respond/i },
  ];

  for (const tc of cases) {
    await assert.rejects(
      () =>
        predictFloodApi(payload, 'tok', {
          fetchImpl: async () => ({
            ok: false,
            status: tc.status,
            json: async () => tc.body,
          }),
        }),
      (err) => err.status === tc.status && tc.pattern.test(err.message)
    );
  }

  await assert.rejects(
    () =>
      predictFloodApi(payload, 'tok', {
        fetchImpl: async () => {
          const abortErr = new Error('aborted');
          abortErr.name = 'AbortError';
          throw abortErr;
        },
      }),
    (err) => err.status === 504 && /took too long to respond/i.test(err.message)
  );

  await assert.rejects(
    () =>
      predictFloodApi(payload, 'tok', {
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => ({ success: false }),
        }),
      }),
    (err) => err.status === 502 && /unexpected response/i.test(err.message)
  );
});

test('App route /flood-prediction is protected with ADMIN role and page uses backend gateway API', () => {
  const appSource = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/App.jsx'), 'utf8');
  assert.match(appSource, /path="flood-prediction"/);
  assert.match(appSource, /<ProtectedRoute requiredRole="ADMIN">\s*<FloodPredictionPage \/>\s*<\/ProtectedRoute>/);

  const pageSource = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/pages/FloodPredictionPage.jsx'), 'utf8');
  assert.match(pageSource, /fetchDistrictRainfallApi/);
  assert.match(pageSource, /predictFloodApi/);
  assert.match(pageSource, /if \(!rf\.suitable_for_model\)/);
  assert.doesNotMatch(pageSource, /8000|api\/v1\/flood|api\/v1\/rainfall/);

  const inputSource = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/components/flood/FloodInputSection.jsx'), 'utf8');
  assert.match(inputSource, /Assess Flood Severity/);
  assert.doesNotMatch(inputSource, /type="number"/);
});

test('validateAssessmentSelection defaults IST date and rejects missing or future dates', () => {
  const fixedNow = Date.UTC(2026, 10, 30, 12, 0, 0); // 2026-11-30 17:30 IST
  assert.equal(getLatestAssessmentDateIst(fixedNow), '2026-11-30');

  const ok = validateAssessmentSelection(
    { state_code: '18', district_lgd_code: '286', assessment_date: '2026-11-30' },
    fixedNow
  );
  assert.equal(ok.isValid, true);

  const badFuture = validateAssessmentSelection(
    { state_code: '18', district_lgd_code: '286', assessment_date: '2026-12-02' },
    fixedNow
  );
  assert.equal(badFuture.isValid, false);
  assert.match(badFuture.fieldErrors.assessment_date, /cannot be later than today/i);
});

test('fetchDistrictRainfallApi calls Node /api/flood/rainfall with Bearer JWT and handles unsuitable/error states', async () => {
  const captured = {};
  const mockRainfallPayload = {
    success: true,
    data: {
      district_name: 'Dibrugarh',
      state_name: 'Assam',
      district_lgd_code: '286',
      state_code: '18',
      assessment_date: '2026-11-30',
      coverage_status: 'INCOMPLETE',
      suitable_for_model: false,
      calculated_features: {
        pre_event_rainfall_prev_1d_mm: 4.0,
        pre_event_rainfall_prev_3d_mm: null,
        pre_event_rainfall_prev_5d_mm: null,
        pre_event_rainfall_prev_7d_mm: null,
        pre_event_rainfall_prev_10d_mm: null,
        event_month: 11,
      },
      data_source: { source_id: 'open_meteo', source_name: 'Open-Meteo' },
      data_freshness: 'near_real_time',
      missing_data_warnings: ['Missing rainfall observations for 2026-11-28'],
    },
  };

  const res = await fetchDistrictRainfallApi(
    { district_lgd_code: '286', state_code: '18', assessment_date: '2026-11-30' },
    'admin-jwt-123',
    {
      fetchImpl: async (url, init) => {
        captured.url = url;
        captured.init = init;
        return {
          ok: true,
          status: 200,
          json: async () => mockRainfallPayload,
        };
      },
    }
  );

  assert.equal(
    captured.url,
    'http://localhost:5000/api/flood/rainfall?district_lgd_code=286&state_code=18&assessment_date=2026-11-30'
  );
  assert.equal(captured.init.method, 'GET');
  assert.equal(captured.init.headers.Authorization, 'Bearer admin-jwt-123');
  assert.equal(res.data.suitable_for_model, false);

  await assert.rejects(
    () =>
      fetchDistrictRainfallApi(
        { district_lgd_code: '286', assessment_date: '2026-11-30' },
        'tok',
        {
          fetchImpl: async () => ({
            ok: false,
            status: 503,
            json: async () => ({ message: 'Source down' }),
          }),
        }
      ),
    (err) => err.status === 503 && /temporarily unavailable/i.test(err.message)
  );

  // User-friendly 404 and traceback sanitization
  await assert.rejects(
    () =>
      fetchDistrictRainfallApi(
        { district_lgd_code: '999999', assessment_date: '2026-11-30' },
        'tok',
        {
          fetchImpl: async () => ({
            ok: false,
            status: 404,
            json: async () => ({ message: 'Not Found' }),
          }),
        }
      ),
    (err) => err.status === 404 && /could not be matched/i.test(err.message)
  );

  await assert.rejects(
    () =>
      fetchDistrictRainfallApi(
        { district_lgd_code: '286', assessment_date: '2026-11-30' },
        'tok',
        {
          fetchImpl: async () => ({
            ok: false,
            status: 422,
            json: async () => ({ message: 'Traceback ECONNREFUSED localhost:8000' }),
          }),
        }
      ),
    (err) => err.status === 422 && !/Traceback|ECONNREFUSED|localhost:8000/i.test(err.message)
  );
});

test('FloodResultPanel clearly renders all 3 availability states and conditional severity disclaimers', () => {
  const panelSource = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/components/flood/FloodResultPanel.jsx'), 'utf8');
  assert.match(panelSource, /Not direct gauge telemetry/);
  assert.match(panelSource, /retrieved_at_utc/);
  assert.match(panelSource, /not a probability threshold/i);
  assert.match(panelSource, /conditional on a flood event occurring/i);
  assert.match(panelSource, /Active input contributions:/);
  assert.match(panelSource, /Assessment Unavailable — Insufficient Rainfall Data/);
  assert.match(panelSource, /Assessment Unavailable — Conditions Outside Model Training Range/);
  assert.match(panelSource, /Assessment Available — Predicted Severity/);
  assert.match(panelSource, /OUT_OF_DISTRIBUTION/);
  assert.match(panelSource, /prediction !== 0 && prediction !== 1/);

  const floodPageSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/pages/FloodPredictionPage.jsx'), 'utf8');
  assert.match(floodPageSrc, /handleFieldChange[\s\S]*?setResult\(null\)/);
  assert.match(floodPageSrc, /handleStateChange[\s\S]*?setResult\(null\)/);
});

test('predictFloodApi handles OUT_OF_DISTRIBUTION null prediction and score for [0, 0, 0, 0, 0] rainfall', async () => {
  const zeroPayload = validateFloodForm(
    makeValidFormState({
      pre_event_rainfall_prev_1d_mm: '0',
      pre_event_rainfall_prev_3d_mm: '0',
      pre_event_rainfall_prev_5d_mm: '0',
      pre_event_rainfall_prev_7d_mm: '0',
      pre_event_rainfall_prev_10d_mm: '0',
      event_month: '12',
    })
  ).payload;

  const mockOod = {
    success: true,
    data: {
      prediction: null,
      model_score: null,
      prediction_threshold: 0.5,
      model_identifier: 'indofloods_severity_v1:LogisticRegression(C=0.05, class_weight=balanced)',
      validation_status: 'OUT_OF_DISTRIBUTION',
      risk_interpretation:
        'Assessment unavailable — conditions outside model training range. 10-day cumulative rainfall (0.00 mm) is below the 5th percentile of INDOFLOODS flood-event training data (21.80 mm).',
    },
    input: zeroPayload,
  };

  const res = await predictFloodApi(zeroPayload, 'admin-jwt-token', {
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => mockOod,
    }),
  });

  assert.equal(res.data.validation_status, 'OUT_OF_DISTRIBUTION');
  assert.equal(res.data.prediction, null);
  assert.equal(res.data.model_score, null);
  assert.match(res.data.risk_interpretation, /outside model training range/i);
});
