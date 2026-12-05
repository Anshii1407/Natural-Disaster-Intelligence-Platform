import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import app from '../src/app.js';
import { request } from './helpers/mockRequest.js';
import { generateToken } from '../src/utils/jwt.js';
import { getLgdDirectory, resolveStateAndDistrict } from '../src/services/lgdDirectoryService.js';
import DisasterResource, {
  RESOURCE_CATEGORIES,
  RESOURCE_STATUSES,
  RESOURCE_SOURCE_TYPES,
} from '../src/models/DisasterResource.js';

describe('Nationwide Resource Management API & Schema Tests', () => {
  const originalEnv = { ...process.env };

  before(() => {
    process.env.JWT_SECRET = 'unit-test-jwt-secret-very-secure-key-12345';
  });

  after(() => {
    process.env = originalEnv;
  });

  test('LGD directory covers all 36 States/UTs (28 States + 8 UTs) and validates state-district relationships', () => {
    const dir = getLgdDirectory();
    assert.equal(dir.states.length, 36);
    assert.equal(dir.districts.length, 790);

    // Valid Assam -> Dibrugarh relationship
    const valid = resolveStateAndDistrict('18', '286');
    assert.deepEqual(valid, {
      stateCode: '18',
      stateName: 'Assam',
      districtLgdCode: '286',
      districtName: 'Dibrugarh',
    });

    // Mismatched state/district relationship must fail closed
    assert.equal(resolveStateAndDistrict('27', '286'), null);
    assert.equal(resolveStateAndDistrict('18', '999999'), null);
  });

  test('DisasterResource schema enforces all 8 categories, 4 deployment statuses, and sample vs verified separation', () => {
    assert.deepEqual(RESOURCE_CATEGORIES, [
      'ndrf_sdrf_team',
      'ambulance_medical',
      'relief_camp_shelter',
      'food_water_supply',
      'rescue_boat',
      'emergency_pump_equipment',
      'fire_emergency_team',
      'other',
    ]);
    assert.deepEqual(RESOURCE_STATUSES, ['Available', 'Standby', 'Deployed', 'Unavailable']);
    assert.deepEqual(RESOURCE_SOURCE_TYPES, ['verified_operational', 'sample_demonstration']);

    const doc = new DisasterResource({
      name: 'NDRF Team Alpha',
      category: 'ndrf_sdrf_team',
      stateCode: '18',
      stateName: 'Assam',
      districtLgdCode: '286',
      districtName: 'Dibrugarh',
      quantity: 30,
      availableQuantity: 25,
      status: 'Available',
    });

    assert.equal(doc.validateSync(), undefined);
    assert.equal(doc.dataSourceType, 'verified_operational');
  });

  test('Resource endpoints enforce authentication (401) and ADMIN role (403)', async () => {
    const unauthRes = await request(app, {
      method: 'GET',
      url: '/api/dashboard/resources',
    });
    assert.equal(unauthRes.status, 401);

    const citizenToken = generateToken({ id: 'c1', role: 'CITIZEN', email: 'citizen@ndip.gov' });
    const citizenRes = await request(app, {
      method: 'GET',
      url: '/api/dashboard/resources/summary',
      headers: { authorization: `Bearer ${citizenToken}` },
    });
    assert.equal(citizenRes.status, 403);

    const citizenPostRes = await request(app, {
      method: 'POST',
      url: '/api/dashboard/resources',
      headers: { authorization: `Bearer ${citizenToken}` },
      body: {
        name: 'Rescue Boat 1',
        category: 'rescue_boat',
        stateCode: '18',
        districtLgdCode: '286',
        quantity: 4,
      },
    });
    assert.equal(citizenPostRes.status, 403);
  });

  test('ADMIN can query resources, summary, and validation checks for POST/PUT/PATCH/DELETE', async () => {
    const adminToken = generateToken({ id: 'a1', role: 'ADMIN', email: 'admin@ndip.gov' });

    const listRes = await request(app, {
      method: 'GET',
      url: '/api/dashboard/resources?stateCode=18&districtLgdCode=286',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.success, true);
    assert.ok(Array.isArray(listRes.body.data));

    const summaryRes = await request(app, {
      method: 'GET',
      url: '/api/dashboard/resources/summary?stateCode=18',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(summaryRes.status, 200);
    assert.equal(summaryRes.body.success, true);
    assert.equal(summaryRes.body.coverage.totalStates, 36);
    assert.equal(summaryRes.body.coverage.totalDistricts, 790);
    assert.ok(summaryRes.body.verifiedSummary);

    // Invalid ID on PUT/PATCH/DELETE never returns 404 Endpoint Not Found
    const putInvalidRes = await request(app, {
      method: 'PUT',
      url: '/api/dashboard/resources/not-an-id',
      headers: { authorization: `Bearer ${adminToken}` },
      body: { name: 'Updated Team' },
    });
    assert.ok([400, 503].includes(putInvalidRes.status));
    assert.notEqual(putInvalidRes.body?.error, 'Endpoint Not Found');

    const delInvalidRes = await request(app, {
      method: 'DELETE',
      url: '/api/dashboard/resources/not-an-id',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.ok([400, 503].includes(delInvalidRes.status));
    assert.notEqual(delInvalidRes.body?.error, 'Endpoint Not Found');
  });
});
