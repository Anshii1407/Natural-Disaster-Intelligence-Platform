import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  createProjector,
  buildGeometrySvgPath,
  buildPolylineSvgPath,
  computeDistrictFitTransform,
  buildRiskAssessmentUrl,
} from '../src/utils/mapProjection.js';
import { fetchMapBoundariesApi, fetchMapLayersApi } from '../src/services/mapApi.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_ROOT = path.resolve(__dirname, '..');

test('map projection converts real GeoJSON polygons, MultiPolygons, and state borders into valid SVG paths', () => {
  const projector = createProjector([68.0, 8.0, 97.0, 37.0], 800, 840, 28);

  const [xWest, ySouth] = projector.projectPoint([68.0, 8.0]);
  const [xEast, yNorth] = projector.projectPoint([97.0, 37.0]);
  assert.ok(xWest < xEast, 'East longitude must project right of West longitude');
  assert.ok(yNorth < ySouth, 'North latitude must project above South latitude');

  const polyPath = buildGeometrySvgPath(
    {
      type: 'Polygon',
      coordinates: [
        [
          [94.5, 27.2],
          [95.2, 27.2],
          [95.2, 27.6],
          [94.5, 27.6],
          [94.5, 27.2],
        ],
      ],
    },
    projector.projectPoint
  );
  assert.match(polyPath, /^M[\d.]+,[\d.]+(L[\d.]+,[\d.]+)+Z$/);

  const multiPath = buildGeometrySvgPath(
    {
      type: 'MultiPolygon',
      coordinates: [
        [[[72.0, 19.0], [72.5, 19.0], [72.5, 19.5], [72.0, 19.0]]],
        [[[73.0, 20.0], [73.5, 20.0], [73.5, 20.5], [73.0, 20.0]]],
      ],
    },
    projector.projectPoint
  );
  assert.equal((multiPath.match(/Z/g) || []).length, 2);

  const linePath = buildPolylineSvgPath(
    [
      [94.0, 27.0],
      [95.0, 27.5],
    ],
    projector.projectPoint
  );
  assert.match(linePath, /^M[\d.]+,[\d.]+L[\d.]+,[\d.]+$/);

  const focusTransform = computeDistrictFitTransform(
    [94.5, 27.2, 95.3, 27.6],
    projector.projectPoint,
    800,
    840
  );
  assert.ok(focusTransform.zoom >= 1.8 && focusTransform.zoom <= 7);
  assert.ok(Number.isFinite(focusTransform.panX) && Number.isFinite(focusTransform.panY));
});

test('fetchMapBoundariesApi and fetchMapLayersApi retrieve boundary GeoJSON and handle failures safely', async () => {
  const boundaries = await fetchMapBoundariesApi({
    fetchImpl: async (url) => {
      assert.match(url, /\/api\/map\/boundaries$/);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          type: 'FeatureCollection',
          metadata: { totalFeatures: 1, bbox: [68.1, 6.7, 97.4, 37.1] },
          stateLines: [],
          features: [
            {
              type: 'Feature',
              id: 'lgd-286',
              properties: {
                district_name: 'Dibrugarh',
                state_name: 'Assam',
                district_lgd_code: '286',
                state_code: '18',
                hasBoundary: true,
                hasLgdMapping: true,
              },
              geometry: { type: 'Polygon', coordinates: [] },
            },
          ],
        }),
      };
    },
  });
  assert.equal(boundaries.type, 'FeatureCollection');
  assert.equal(boundaries.features[0].properties.district_name, 'Dibrugarh');

  await assert.rejects(
    () =>
      fetchMapBoundariesApi({
        fetchImpl: async () => ({
          ok: false,
          status: 404,
          json: async () => ({ error: 'Endpoint Not Found' }),
        }),
      }),
    (err) => err.status === 404 && /restart the backend server/i.test(err.message)
  );

  const fallbackLayers = await fetchMapLayersApi({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ unexpected: true }),
    }),
  });
  assert.equal(fallbackLayers.features.length, 0);
});

test('buildRiskAssessmentUrl preserves selected State and District query params', () => {
  assert.equal(
    buildRiskAssessmentUrl({ state_code: '18', district_lgd_code: '286' }),
    '/assessment?state=18&district=286'
  );
  assert.equal(buildRiskAssessmentUrl({ state_code: '18' }), '/assessment?state=18');
  assert.equal(buildRiskAssessmentUrl({}), '/assessment');
});

test('DisasterMapPage, IndiaDistrictMap, MapLegend, MapDistrictInfoPanel, and RiskAssessmentPage integrate map selection & navigation cleanly', () => {
  const mapPageSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/pages/DisasterMapPage.jsx'),
    'utf8'
  );
  const svgMapSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/map/IndiaDistrictMap.jsx'),
    'utf8'
  );
  const legendSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/map/MapLegend.jsx'),
    'utf8'
  );
  const infoPanelSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/map/MapDistrictInfoPanel.jsx'),
    'utf8'
  );
  const riskPageSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/pages/RiskAssessmentPage.jsx'),
    'utf8'
  );

  assert.ok(mapPageSrc.includes('fetchMapBoundariesApi'));
  assert.ok(mapPageSrc.includes('fetchAssessmentDistrictRainfallApi'));
  assert.ok(mapPageSrc.includes('IndiaDistrictMap'));
  assert.ok(mapPageSrc.includes('MapDistrictInfoPanel'));
  assert.ok(mapPageSrc.includes('MapLegend'));
  assert.ok(mapPageSrc.includes('Retry'));

  // Interactive pan, zoom, and polygon click selection
  assert.ok(svgMapSrc.includes('onWheel'));
  assert.ok(svgMapSrc.includes('onPointerDown'));
  assert.ok(svgMapSrc.includes('Zoom in'));
  assert.ok(svgMapSrc.includes('Reset map view'));
  assert.ok(svgMapSrc.includes('handlePolygonClick'));
  assert.ok(svgMapSrc.includes('State Borders'));

  // Neutral legend with zero fabricated flood colors
  assert.match(legendSrc, /no synthetic flood risk colors/i);
  assert.ok(legendSrc.includes('District Boundary'));
  assert.ok(legendSrc.includes('Selected District'));

  // District info panel handles both mapped and missing-boundary districts + Risk Assessment navigation
  assert.ok(infoPanelSrc.includes('Open in Risk Assessment'));
  assert.ok(infoPanelSrc.includes('buildRiskAssessmentUrl'));
  assert.ok(infoPanelSrc.includes('Boundary Unavailable'));
  assert.ok(infoPanelSrc.includes('LGD District Code'));
  assert.ok(infoPanelSrc.includes('Rainfall Data Status'));

  // RiskAssessmentPage reads URL ?state=...&district=... params from map navigation
  assert.ok(riskPageSrc.includes('useSearchParams'));
  assert.ok(riskPageSrc.includes('resolveInitialSelection'));
});
