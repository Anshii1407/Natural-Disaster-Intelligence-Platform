import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  LGD_STATES,
  LGD_DISTRICTS,
  computeDistrictCoverageStats,
  HAZARD_CARDS,
  RAINFALL_AVAILABILITY_LABELS,
  computeCumulativeRainfall,
  buildDistrictRainfallSummary,
  buildRiskIndicators,
  buildReferenceInsights,
} from '../src/data/assessmentOverviewData.js';
import { fetchAssessmentDistrictRainfallApi } from '../src/services/assessmentApi.js';
import { predictFloodApi } from '../src/services/floodApi.js';
import { prepareFloodModelInputFromRainfall } from '../src/utils/floodValidation.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_ROOT = path.resolve(__dirname, '..');

function makeTenDayObservations(values) {
  return values.map((val, idx) => ({
    date: `2026-11-${String(22 + idx).padStart(2, '0')}`,
    rainfall_mm: val,
    valid_grid_cells: val === null ? 0 : 6,
    total_grid_cells: 6,
    spatial_coverage_ratio: val === null ? 0 : 1,
    coverage_status: val === null ? 'NO_DATA' : 'VALID',
  }));
}

test('computeDistrictCoverageStats accurately summarizes LGD states and 2011 boundary coverage', () => {
  const stats = computeDistrictCoverageStats();

  assert.equal(stats.totalStates, 36);
  assert.equal(LGD_STATES.length, 36);
  assert.equal(stats.totalDistricts, 790);
  assert.equal(LGD_DISTRICTS.length, 790);
  assert.equal(stats.mappedBoundaryDistricts + stats.post2011PendingDistricts, stats.totalDistricts);
  assert.ok(stats.mappedBoundaryDistricts > 600);
  assert.ok(stats.post2011PendingDistricts > 0);
  assert.equal(
    stats.coveragePercent,
    Math.round((stats.mappedBoundaryDistricts / stats.totalDistricts) * 100)
  );
});

test('HAZARD_CARDS covers Flood, Heatwave, Landslide, and Cyclone with honest AI readiness labels', () => {
  assert.equal(HAZARD_CARDS.length, 4);
  const byId = Object.fromEntries(HAZARD_CARDS.map((card) => [card.id, card]));

  assert.equal(byId.flood.name, 'Flood');
  assert.match(byId.flood.statusLabel, /Conditional Severity Model Ready/);

  for (const plannedId of ['heatwave', 'landslide', 'cyclone']) {
    assert.ok(byId[plannedId], `Missing hazard card: ${plannedId}`);
    assert.match(byId[plannedId].statusLabel, /No AI Model Yet/);
  }
});

test('computeCumulativeRainfall computes exact totals and refuses to replace missing data with zero', () => {
  const complete = makeTenDayObservations([1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0]);
  assert.equal(computeCumulativeRainfall(complete, 1), 10.0);
  assert.equal(computeCumulativeRainfall(complete, 3), 27.0);
  assert.equal(computeCumulativeRainfall(complete, 7), 49.0);
  assert.equal(computeCumulativeRainfall(complete, 10), 55.0);

  // Genuine dry trailing day (0.0) stays 0, while missing (null) in earlier window yields null
  const missingEarlier = makeTenDayObservations([1.0, null, 3.0, 4.0, 5.0, 6.0, 7.0, 2.0, 1.0, 0.0]);
  assert.equal(computeCumulativeRainfall(missingEarlier, 1), 0.0);
  assert.equal(computeCumulativeRainfall(missingEarlier, 3), 3.0);
  assert.equal(computeCumulativeRainfall(missingEarlier, 7), 25.0);
  assert.equal(computeCumulativeRainfall(missingEarlier, 10), null);
});

test('buildDistrictRainfallSummary assigns Estimated Weather Data, Actual Data Available, and Data Unavailable accurately', () => {
  const openMeteoPayload = {
    district_name: 'Dibrugarh',
    state_name: 'Assam',
    assessment_date: '2026-12-02',
    retrieved_at_utc: '2026-12-01T18:55:00Z',
    observation_window: {
      start_date: '2026-11-22',
      end_date: '2026-12-01',
    },
    observation_timestamps: ['2026-11-22', '2026-12-01'],
    daily_observations: makeTenDayObservations([0, 0, 1, 2, 0, 3, 4, 1.5, 2.5, 4.0]),
    calculated_features: {
      pre_event_rainfall_prev_1d_mm: 4.0,
      pre_event_rainfall_prev_3d_mm: 8.0,
      pre_event_rainfall_prev_5d_mm: 11.0,
      pre_event_rainfall_prev_7d_mm: 15.0,
      pre_event_rainfall_prev_10d_mm: 18.0,
      event_month: 12,
    },
    data_source: {
      source_id: 'open_meteo',
      source_name: 'Open-Meteo Gridded Daily Precipitation (NWP Analysis / Reanalysis)',
      operational_status: 'operational_nrt_model',
      observation_basis: 'nwp_model_analysis',
      is_direct_gauge_observation: false,
    },
    data_freshness: 'near_real_time',
    coverage_status: 'VALID',
    missing_data_warnings: [],
  };

  const estimatedSummary = buildDistrictRainfallSummary(openMeteoPayload);
  assert.equal(estimatedSummary.availabilityStatus, RAINFALL_AVAILABILITY_LABELS.ESTIMATED);
  assert.equal(estimatedSummary.latestDailyMm, 4.0);
  assert.equal(estimatedSummary.cumulative3dMm, 8.0);
  assert.equal(estimatedSummary.cumulative5dMm, 11.0);
  assert.equal(estimatedSummary.cumulative7dMm, 15.0);
  assert.equal(estimatedSummary.cumulative10dMm, 18.0);
  assert.equal(estimatedSummary.latestObservationDate, '2026-12-01');
  assert.equal(estimatedSummary.isDirectGaugeObservation, false);

  const directGaugeSummary = buildDistrictRainfallSummary({
    ...openMeteoPayload,
    data_source: {
      source_id: 'imd_api',
      source_name: 'Official IMD District Rainfall API',
      operational_status: 'operational',
      observation_basis: 'direct_station_gauge',
      is_direct_gauge_observation: true,
    },
    data_freshness: 'realtime_gauge',
  });
  assert.equal(directGaugeSummary.availabilityStatus, RAINFALL_AVAILABILITY_LABELS.ACTUAL);

  const unmappedSummary = buildDistrictRainfallSummary({
    ...openMeteoPayload,
    calculated_features: {
      pre_event_rainfall_prev_1d_mm: null,
      pre_event_rainfall_prev_3d_mm: null,
      pre_event_rainfall_prev_7d_mm: null,
      pre_event_rainfall_prev_10d_mm: null,
      event_month: 12,
    },
    coverage_status: 'UNMAPPED_BOUNDARY',
    data_freshness: 'unavailable',
    missing_data_warnings: ['District formed after 2011; lacks 2011 boundary polygon.'],
  });
  assert.equal(unmappedSummary.availabilityStatus, RAINFALL_AVAILABILITY_LABELS.UNAVAILABLE);
  assert.equal(unmappedSummary.latestDailyMm, null);
  assert.equal(unmappedSummary.cumulative10dMm, null);
});

test('buildRiskIndicators clearly integrates live rainfall state while keeping other baselines marked', () => {
  const nationalIndicators = buildRiskIndicators(null);
  assert.equal(nationalIndicators.length, 4);

  const byId = Object.fromEntries(nationalIndicators.map((item) => [item.id, item]));
  assert.equal(byId.rainfall.isRealData, false);
  assert.equal(byId.rainfall.dataTag, 'Demonstration Baseline');
  assert.equal(byId.temperature.isRealData, false);
  assert.equal(byId.temperature.dataTag, 'Demonstration Baseline');
  assert.equal(byId.exposure.isRealData, false);
  assert.equal(byId.exposure.dataTag, 'Demonstration Baseline');
  assert.equal(byId.vulnerability.isRealData, true);
  assert.equal(byId.vulnerability.dataTag, 'National Directory Summary');

  const dibrugarh = {
    district_lgd_code: '286',
    district_name: 'Dibrugarh',
    state_code: '18',
    state_name: 'Assam',
    census_2011_code: '310',
  };

  const loadingIndicators = buildRiskIndicators(dibrugarh, { status: 'loading' });
  assert.equal(loadingIndicators.find((i) => i.id === 'rainfall').dataTag, 'Retrieving Data...');

  const readyIndicators = buildRiskIndicators(dibrugarh, {
    status: 'ready',
    summary: {
      availabilityStatus: RAINFALL_AVAILABILITY_LABELS.ESTIMATED,
      latestDailyMm: 5.5,
      cumulative10dMm: 50.0,
      latestObservationDate: '2026-12-01',
    },
  });
  const rainReady = readyIndicators.find((i) => i.id === 'rainfall');
  assert.equal(rainReady.dataTag, RAINFALL_AVAILABILITY_LABELS.ESTIMATED);
  assert.equal(rainReady.isRealData, true);
  assert.match(rainReady.statusText, /does not predict flood occurrence/i);

  const errorIndicators = buildRiskIndicators(dibrugarh, {
    status: 'error',
    error: 'Service unavailable',
  });
  const rainErr = errorIndicators.find((i) => i.id === 'rainfall');
  assert.equal(rainErr.dataTag, RAINFALL_AVAILABILITY_LABELS.UNAVAILABLE);
  assert.equal(rainErr.percent, 0);
});

test('fetchAssessmentDistrictRainfallApi calls GET /api/assessment/rainfall and handles errors/abort safely', async () => {
  await assert.rejects(
    () => fetchAssessmentDistrictRainfallApi({}),
    (err) => err.status === 400
  );

  let capturedUrl = '';
  let capturedHeaders = {};
  const okRes = await fetchAssessmentDistrictRainfallApi(
    { district_lgd_code: '286', state_code: '18', assessment_date: '2026-12-02' },
    {
      fetchImpl: async (url, init) => {
        capturedUrl = url;
        capturedHeaders = init.headers;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            data: { district_name: 'Dibrugarh', coverage_status: 'VALID' },
          }),
        };
      },
    }
  );
  assert.equal(okRes.success, true);
  assert.match(
    capturedUrl,
    /\/api\/assessment\/rainfall\?district_lgd_code=286&state_code=18&assessment_date=2026-12-02/
  );
  assert.equal(capturedHeaders.Authorization, undefined);

  // Distinguishes backend Endpoint Not Found (404) from DISTRICT_NOT_FOUND (404)
  await assert.rejects(
    () =>
      fetchAssessmentDistrictRainfallApi(
        { district_lgd_code: '286', state_code: '18' },
        {
          fetchImpl: async () => ({
            ok: false,
            status: 404,
            json: async () => ({
              success: false,
              error: 'Endpoint Not Found',
              path: '/api/assessment/rainfall?district_lgd_code=286&state_code=18',
            }),
          }),
        }
      ),
    (err) => err.status === 404 && /restart the backend server/i.test(err.message)
  );

  await assert.rejects(
    () =>
      fetchAssessmentDistrictRainfallApi(
        { district_lgd_code: '999999' },
        {
          fetchImpl: async () => ({
            ok: false,
            status: 404,
            json: async () => ({
              success: false,
              error: 'DISTRICT_NOT_FOUND',
              message: 'Selected district could not be matched in verified administrative records.',
            }),
          }),
        }
      ),
    (err) => err.status === 404 && /could not be matched/i.test(err.message)
  );

  // Handles sanitized 503 error
  await assert.rejects(
    () =>
      fetchAssessmentDistrictRainfallApi(
        { district_lgd_code: '286' },
        {
          fetchImpl: async () => ({
            ok: false,
            status: 503,
            json: async () => ({ message: 'Temporary error' }),
          }),
        }
      ),
    (err) => err.status === 503 && /temporarily unavailable/i.test(err.message)
  );

  // Handles external AbortController cancellation cleanly when district changes
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () =>
      fetchAssessmentDistrictRainfallApi(
        { district_lgd_code: '286' },
        { signal: controller.signal }
      ),
    (err) => err.isCallerAbort === true && err.name === 'AbortError'
  );
});

test('buildReferenceInsights generates clear national and district guidance without AI claims', () => {
  const nationalInsights = buildReferenceInsights(null);
  assert.equal(nationalInsights.areaLabel, 'All India (National Overview)');
  assert.match(nationalInsights.riskSummary, /36 States\/UTs, 790 districts/);
  assert.ok(nationalInsights.contributingFactors.length >= 3);
  assert.ok(nationalInsights.preparednessActions.length >= 3);

  const post2011Insights = buildReferenceInsights({
    district_name: 'Alluri Sitharama Raju',
    state_name: 'Andhra Pradesh',
    census_2011_code: '000',
  });
  assert.equal(post2011Insights.areaLabel, 'Alluri Sitharama Raju, Andhra Pradesh');
  assert.match(post2011Insights.riskSummary, /formed after 2011/i);
  assert.match(post2011Insights.riskSummary, /not yet operational/i);
});

test('prepareFloodModelInputFromRainfall validates complete rainfall inputs and blocks missing/unmapped data', () => {
  const noDataCheck = prepareFloodModelInputFromRainfall(null);
  assert.equal(noDataCheck.isReady, false);
  assert.equal(noDataCheck.payload, null);

  const unmappedCheck = prepareFloodModelInputFromRainfall({
    district_lgd_code: '745',
    state_code: '28',
    coverage_status: 'UNMAPPED_BOUNDARY',
    suitable_for_model: false,
    calculated_features: {
      pre_event_rainfall_prev_1d_mm: null,
      pre_event_rainfall_prev_3d_mm: null,
      pre_event_rainfall_prev_5d_mm: null,
      pre_event_rainfall_prev_7d_mm: null,
      pre_event_rainfall_prev_10d_mm: null,
      event_month: 12,
    },
  });
  assert.equal(unmappedCheck.isReady, false);
  assert.match(unmappedCheck.reason, /formed after 2011/i);

  // Even if suitable_for_model is mistakenly flagged true while a window is missing, validation blocks inference
  const incompleteFlaggedTrue = prepareFloodModelInputFromRainfall({
    district_lgd_code: '286',
    state_code: '18',
    coverage_status: 'INCOMPLETE',
    suitable_for_model: true,
    calculated_features: {
      pre_event_rainfall_prev_1d_mm: 5.0,
      pre_event_rainfall_prev_3d_mm: 12.0,
      pre_event_rainfall_prev_5d_mm: null,
      pre_event_rainfall_prev_7d_mm: 20.0,
      pre_event_rainfall_prev_10d_mm: 30.0,
      event_month: 12,
    },
  });
  assert.equal(incompleteFlaggedTrue.isReady, false);
  assert.match(incompleteFlaggedTrue.reason, /Last 5 Days/i);

  const validCheck = prepareFloodModelInputFromRainfall({
    district_lgd_code: '286',
    state_code: '18',
    coverage_status: 'VALID',
    suitable_for_model: true,
    calculated_features: {
      pre_event_rainfall_prev_1d_mm: 4.0,
      pre_event_rainfall_prev_3d_mm: 10.5,
      pre_event_rainfall_prev_5d_mm: 14.0,
      pre_event_rainfall_prev_7d_mm: 19.2,
      pre_event_rainfall_prev_10d_mm: 24.4,
      event_month: 12,
    },
  });
  assert.equal(validCheck.isReady, true);
  assert.deepEqual(validCheck.payload, {
    pre_event_rainfall_prev_1d_mm: 4.0,
    pre_event_rainfall_prev_3d_mm: 10.5,
    pre_event_rainfall_prev_5d_mm: 14.0,
    pre_event_rainfall_prev_7d_mm: 19.2,
    pre_event_rainfall_prev_10d_mm: 24.4,
    event_month: 12,
    state_code: '18',
    district_lgd_code: '286',
  });
});

test('predictFloodApi supports external AbortController cancellation when district changes mid-request', async () => {
  const controller = new AbortController();
  controller.abort();

  await assert.rejects(
    () =>
      predictFloodApi(
        {
          pre_event_rainfall_prev_1d_mm: 4,
          pre_event_rainfall_prev_3d_mm: 8,
          pre_event_rainfall_prev_5d_mm: 10,
          pre_event_rainfall_prev_7d_mm: 12,
          pre_event_rainfall_prev_10d_mm: 15,
          event_month: 12,
          state_code: '18',
          district_lgd_code: '286',
        },
        'valid-admin-jwt',
        { signal: controller.signal }
      ),
    (err) => err.isCallerAbort === true && err.name === 'AbortError'
  );
});

test('RiskAssessmentPage keeps Flood Severity AI workflow completely inline without redirecting to /flood-prediction', () => {
  const pageSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/pages/RiskAssessmentPage.jsx'), 'utf8');
  const geoSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/assessment/GeographicAssessmentSection.jsx'),
    'utf8'
  );
  const hazardSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/assessment/HazardOverviewGrid.jsx'),
    'utf8'
  );
  const cardSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/assessment/DistrictRainfallCard.jsx'),
    'utf8'
  );
  const floodSectionSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/assessment/AssessmentFloodPredictionSection.jsx'),
    'utf8'
  );
  const insightsSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/assessment/AssessmentInsightsSection.jsx'),
    'utf8'
  );

  for (const componentName of [
    'AssessmentOverviewCards',
    'GeographicAssessmentSection',
    'HazardOverviewGrid',
    'RiskIndicatorsSection',
    'AssessmentInsightsSection',
    'AssessmentFloodPredictionSection',
  ]) {
    assert.ok(pageSrc.includes(componentName), `RiskAssessmentPage should render ${componentName}`);
  }

  // Inline prediction result panel must sit directly below RiskIndicatorsSection and not redirect to /flood-prediction
  assert.ok(
    pageSrc.indexOf('<RiskIndicatorsSection') < pageSrc.indexOf('<AssessmentFloodPredictionSection'),
    'Inline Flood result panel should render below the Rainfall/Indicators section'
  );
  assert.ok(
    pageSrc.indexOf('<AssessmentFloodPredictionSection') < pageSrc.indexOf('<HazardOverviewGrid'),
    'Inline Flood result panel should appear before lower Hazard Overview cards'
  );

  assert.ok(pageSrc.includes('fetchAssessmentDistrictRainfallApi'));
  assert.ok(pageSrc.includes('predictFloodApi'));
  assert.ok(pageSrc.includes('prepareFloodModelInputFromRainfall'));
  assert.ok(pageSrc.includes('predictionAbortRef'));
  assert.ok(pageSrc.includes('effectivePredictionState'));
  assert.ok(pageSrc.includes('cancelActivePrediction'));
  assert.doesNotMatch(pageSrc, /\/flood-prediction|open-meteo\.com|leaflet|mapbox|google\.maps/i);
  assert.doesNotMatch(geoSrc, /\/flood-prediction/);
  assert.doesNotMatch(hazardSrc, /\/flood-prediction/);

  // Selected District assessment card provides inline Run AI Flood Assessment button for ADMIN
  assert.ok(geoSrc.includes('Run AI Flood Assessment'));
  assert.ok(geoSrc.includes('isAdmin'));
  assert.ok(geoSrc.includes('onRunAssessment'));

  // Rainfall card displays all 5 windows (1, 3, 5, 7, 10-day)
  for (const label of ['3-Day Total', '5-Day Total', '7-Day Total', '10-Day Total']) {
    assert.ok(cardSrc.includes(label), `DistrictRainfallCard should render ${label}`);
  }

  assert.ok(floodSectionSrc.includes('Run AI Flood Assessment'));
  assert.ok(floodSectionSrc.includes('FloodResultPanel'));
  assert.ok(floodSectionSrc.includes('Retry'));
  assert.ok(floodSectionSrc.includes('isAdmin'));
  assert.match(floodSectionSrc, /not a flood probability/i);
  assert.ok(cardSrc.includes('Retry'));
  assert.ok(cardSrc.includes('Unavailable'));
  assert.ok(cardSrc.includes('summary.warnings'));
  assert.ok(insightsSrc.includes('Reference Guidance (Not AI-Generated)'));
});
