import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { request } from './helpers/mockRequest.js';

describe('Interactive Map Boundary API (GET /api/map/boundaries)', () => {
  test('returns real simplified India district polygons joined with LGD codes and state borders', async () => {
    const res = await request(app, {
      method: 'GET',
      url: '/api/map/boundaries',
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.type, 'FeatureCollection');
    assert.ok(res.body.metadata);
    assert.equal(res.body.metadata.totalFeatures, 641);
    assert.equal(res.body.metadata.mappedPolygonCount, 638);
    assert.equal(res.body.metadata.unmappedPolygonCount, 3);
    assert.equal(res.body.metadata.totalRegisteredLgdDistricts, 790);
    assert.ok(Array.isArray(res.body.metadata.bbox));
    assert.equal(res.body.metadata.bbox.length, 4);
    assert.ok(Array.isArray(res.body.stateLines) && res.body.stateLines.length > 0);
    assert.equal(res.body.features.length, 641);

    const dibrugarh = res.body.features.find(
      (f) => f.properties?.district_lgd_code === '286'
    );
    assert.ok(dibrugarh, 'Expected Dibrugarh polygon feature');
    assert.equal(dibrugarh.properties.district_name, 'Dibrugarh');
    assert.equal(dibrugarh.properties.state_name, 'Assam');
    assert.equal(dibrugarh.properties.state_code, '18');
    assert.equal(dibrugarh.properties.hasLgdMapping, true);
    assert.equal(dibrugarh.properties.hasBoundary, true);
    assert.ok(Array.isArray(dibrugarh.properties.bbox) && dibrugarh.properties.bbox.length === 4);

    // Unmapped GeoJSON features retain geometry without fabricated LGD codes
    const unmapped = res.body.features.filter((f) => !f.properties?.hasLgdMapping);
    assert.equal(unmapped.length, 3);
    for (const u of unmapped) {
      assert.equal(u.properties.district_lgd_code, null);
      assert.equal(u.properties.hasBoundary, true);
    }
  });

  test('preserves GET /api/map/layers public FeatureCollection behavior', async () => {
    const res = await request(app, {
      method: 'GET',
      url: '/api/map/layers',
    });

    assert.equal(res.status, 200);
    assert.equal(res.body.type, 'FeatureCollection');
    assert.ok(Array.isArray(res.body.features));
  });
});
