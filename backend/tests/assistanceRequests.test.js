import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import mongoose from 'mongoose';
import app from '../src/app.js';
import { request } from './helpers/mockRequest.js';
import { generateToken } from '../src/utils/jwt.js';
import AssistanceRequest, {
  ASSISTANCE_CATEGORIES,
  ASSISTANCE_STATUSES,
} from '../src/models/AssistanceRequest.js';
import DisasterResource from '../src/models/DisasterResource.js';
import { __assistanceTestDeps } from '../src/controllers/assistanceRequest.controller.js';
import { __govTestDeps } from '../src/controllers/government.controller.js';

function makeObjectId(hexSuffix) {
  return new mongoose.Types.ObjectId(hexSuffix.padStart(24, '0'));
}

function createStatefulAssistanceStore() {
  const requests = [];
  const resources = [];

  const attachSave = (doc) => {
    if (!doc) return null;
    doc.save = async function save() {
      this.updatedAt = new Date();
      const idx = requests.findIndex((r) => String(r._id) === String(this._id));
      if (idx >= 0) {
        requests[idx] = this;
      } else {
        requests.push(this);
      }
      return this;
    };
    return doc;
  };

  const FakeAssistanceRequest = {
    create: async (payload) => {
      const doc = attachSave({
        ...payload,
        _id: makeObjectId((requests.length + 1).toString(16)),
        allocationHistory: payload.allocationHistory || [],
        statusHistory: [...(payload.statusHistory || [])],
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      requests.push(doc);
      return doc;
    },
    findById: async (id) => {
      const found = requests.find((r) => String(r._id) === String(id));
      return attachSave(found || null);
    },
    find: (filter = {}) => {
      let list = requests.filter((r) => {
        if (filter.requestedBy && String(r.requestedBy) !== String(filter.requestedBy)) return false;
        if (filter.status && r.status !== filter.status) return false;
        if (filter.category && r.category !== filter.category) return false;
        if (filter.stateCode && r.stateCode !== filter.stateCode) return false;
        if (filter.districtLgdCode && r.districtLgdCode !== filter.districtLgdCode) return false;
        return true;
      });
      list = [...list].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      return {
        sort() {
          return this;
        },
        skip(n) {
          list = list.slice(n);
          return this;
        },
        limit: async (n) => list.slice(0, n),
      };
    },
    countDocuments: async (filter = {}) =>
      requests.filter((r) => {
        if (filter.requestedBy && String(r.requestedBy) !== String(filter.requestedBy)) return false;
        if (filter.status && r.status !== filter.status) return false;
        return true;
      }).length,
    aggregate: async () => {
      const map = new Map();
      for (const r of requests) {
        map.set(r.status, (map.get(r.status) || 0) + 1);
      }
      return Array.from(map.entries()).map(([_id, count]) => ({ _id, count }));
    },
  };

  const FakeDisasterResource = {
    seed: (doc) => {
      const record = {
        _id: makeObjectId((resources.length + 100).toString(16)),
        dataSourceType: 'verified_operational',
        status: 'Available',
        unit: 'units',
        deployedLocation: '',
        allocationHistory: [],
        ...doc,
      };
      resources.push(record);
      return record;
    },
    findOne: async (query) => {
      return (
        resources.find((res) => {
          if (query._id && String(res._id) !== String(query._id)) return false;
          if (query.dataSourceType && res.dataSourceType !== query.dataSourceType) return false;
          return true;
        }) || null
      );
    },
    findOneAndUpdate: async (query, update) => {
      const doc = resources.find((res) => {
        if (query._id && String(res._id) !== String(query._id)) return false;
        if (query.dataSourceType && res.dataSourceType !== query.dataSourceType) return false;
        if (query.status?.$ne && res.status === query.status.$ne) return false;
        if (typeof query.availableQuantity === 'number' && res.availableQuantity !== query.availableQuantity) {
          return false;
        }
        if (query.availableQuantity?.$gt !== undefined && !(res.availableQuantity > query.availableQuantity.$gt)) {
          return false;
        }
        return true;
      });
      if (!doc) return null;

      if (update.$inc) {
        for (const [k, delta] of Object.entries(update.$inc)) {
          doc[k] = Number(doc[k] || 0) + delta;
        }
      }
      if (update.$set) {
        Object.assign(doc, update.$set);
      }
      if (update.$push) {
        for (const [k, entry] of Object.entries(update.$push)) {
          if (!Array.isArray(doc[k])) doc[k] = [];
          doc[k].push(entry);
        }
      }
      doc.updatedAt = new Date();
      return { ...doc };
    },
  };

  return { requests, resources, FakeAssistanceRequest, FakeDisasterResource };
}

async function dispatchRealHttpJson(method, url, headers, rawJson) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const { port } = server.address();
    const res = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...headers,
      },
      body: rawJson,
    });
    const body = await res.json().catch(() => null);
    return { status: res.status, body };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe('Citizen Assistance Request API & Workflow Tests', () => {
  const originalEnv = { ...process.env };
  const origAssistanceDeps = { ...__assistanceTestDeps };
  const origGovDeps = { ...__govTestDeps };

  before(() => {
    process.env.JWT_SECRET = 'unit-test-jwt-secret-very-secure-key-12345';
  });

  after(() => {
    Object.assign(__assistanceTestDeps, origAssistanceDeps);
    Object.assign(__govTestDeps, origGovDeps);
    process.env = originalEnv;
  });

  test('AssistanceRequest & DisasterResource schemas validate categories, statuses, and allocationHistory', () => {
    assert.deepEqual(ASSISTANCE_CATEGORIES, [
      'rescue_evacuation',
      'ambulance_medical',
      'emergency_shelter',
      'food_water',
      'emergency_supplies',
      'other',
    ]);
    assert.ok(ASSISTANCE_STATUSES.includes('resource_assigned'));
    assert.ok(ASSISTANCE_STATUSES.includes('dispatched'));
    assert.ok(ASSISTANCE_STATUSES.includes('fulfilled'));
    assert.ok(ASSISTANCE_STATUSES.includes('cancelled'));

    const reqDoc = new AssistanceRequest({
      requestCode: 'AST-20261206-1A2B3C',
      requestedBy: '64a1b2c3d4e5f6a7b8c9d0e1',
      requesterName: 'Citizen User',
      category: 'rescue_evacuation',
      stateCode: '18',
      stateName: 'Assam',
      districtLgdCode: '286',
      districtName: 'Dibrugarh',
      address: 'Ward 4 Riverbank Road',
      landmark: 'Near Ferry Ghat',
      peopleCount: 5,
      description: 'Water entered ground floor, family stranded.',
      contactNumber: '+91 9876543210',
      status: 'pending',
      statusHistory: [{ status: 'pending', note: 'Submitted', updatedBy: 'Citizen User' }],
    });
    assert.equal(reqDoc.validateSync(), undefined);

    const resDoc = new DisasterResource({
      name: 'NDRF Boat Unit',
      category: 'rescue_boat',
      stateCode: '18',
      stateName: 'Assam',
      districtLgdCode: '286',
      districtName: 'Dibrugarh',
      quantity: 4,
      availableQuantity: 2,
      status: 'Available',
      allocationHistory: [
        {
          requestId: makeObjectId('abc1'),
          requestCode: 'AST-20261206-1A2B3C',
          allocatedQuantity: 2,
          previousAvailableQuantity: 4,
          remainingAvailableQuantity: 2,
          allocatedToLocation: 'Dibrugarh, Assam',
          allocatedBy: 'Admin (admin@ndip.gov)',
        },
      ],
    });
    assert.equal(resDoc.validateSync(), undefined);
    assert.equal(resDoc.allocationHistory.length, 1);
  });

  test('Citizen /api/assistance-requests/* endpoints require authentication (401) and block CITIZEN from /api/dashboard/* (403)', async () => {
    const postRes = await request(app, {
      method: 'POST',
      url: '/api/assistance-requests',
      body: { category: 'food_water' },
    });
    assert.equal(postRes.status, 401);

    const myRes = await request(app, {
      method: 'GET',
      url: '/api/assistance-requests/my',
    });
    assert.equal(myRes.status, 401);

    const citizenToken = generateToken({ id: 'c1', role: 'CITIZEN', email: 'citizen@ndip.gov' });
    const govListRes = await request(app, {
      method: 'GET',
      url: '/api/dashboard/assistance-requests',
      headers: { authorization: `Bearer ${citizenToken}` },
    });
    assert.equal(govListRes.status, 403);
  });

  test('Full workflow: submission, >100KB photo upload, DB persistence, ownership checks, admin status+note, inventory sync, insufficient rejection, and overview count', async () => {
    const store = createStatefulAssistanceStore();
    __assistanceTestDeps.getDatabaseStatus = () => ({ isConnected: true });
    __assistanceTestDeps.AssistanceRequest = store.FakeAssistanceRequest;
    __assistanceTestDeps.DisasterResource = store.FakeDisasterResource;

    __govTestDeps.getDatabaseStatus = () => ({ isConnected: true });
    __govTestDeps.GovernmentAlert = { countDocuments: async () => 2 };
    __govTestDeps.CitizenReport = { countDocuments: async () => 1 };
    __govTestDeps.RiskAssessment = { countDocuments: async () => 3 };
    __govTestDeps.AssistanceRequest = store.FakeAssistanceRequest;

    const citizen1Id = makeObjectId('1111').toString();
    const citizen2Id = makeObjectId('2222').toString();
    const citizen1Token = generateToken({
      id: citizen1Id,
      role: 'CITIZEN',
      name: 'Asha Devi',
      email: 'asha@ndip.gov',
    });
    const citizen2Token = generateToken({
      id: citizen2Id,
      role: 'CITIZEN',
      name: 'Ravi Kumar',
      email: 'ravi@ndip.gov',
    });
    const adminToken = generateToken({
      id: makeObjectId('9999').toString(),
      role: 'ADMIN',
      name: 'District Coordinator',
      email: 'admin@ndip.gov',
    });

    // Seed verified DisasterResource inventory
    const boatResource = store.FakeDisasterResource.seed({
      name: 'SDRF Rescue Boat Squad',
      category: 'rescue_boat',
      stateCode: '18',
      stateName: 'Assam',
      districtLgdCode: '286',
      districtName: 'Dibrugarh',
      quantity: 3,
      availableQuantity: 3,
      unit: 'boats',
      status: 'Available',
      contactPhone: '+91 373-2320100',
    });

    // 1. Submit via real Express JSON parser with >100 KB base64 photo attachment (within 1 MB limit)
    const largeValidPhoto = `data:image/png;base64,${'A'.repeat(180000)}`;
    const submitStreamRes = await dispatchRealHttpJson(
      'POST',
      '/api/assistance-requests',
      { authorization: `Bearer ${citizen1Token}` },
      JSON.stringify({
        category: 'rescue_evacuation',
        stateCode: '18',
        districtLgdCode: '286',
        address: 'Bogibeel Colony, Lane 3',
        landmark: 'Near Primary School',
        coordinates: [94.8211, 27.4312],
        peopleCount: 6,
        contactNumber: '+91 9876500001',
        description: 'River overflow marooned 6 residents on first floor.',
        photoAttachment: largeValidPhoto,
      })
    );
    assert.equal(submitStreamRes.status, 201);
    assert.equal(submitStreamRes.body.success, true);
    const createdReq = submitStreamRes.body.data;
    assert.match(createdReq.requestCode, /^AST-\d{8}-[A-F0-9]{6}$/);
    assert.equal(createdReq.status, 'pending');
    assert.equal(createdReq.statusHistory.length, 1);
    assert.equal(store.requests.length, 1);

    // Reject payload exceeding 1 MB limit cleanly with 413
    const oversizedPayload = JSON.stringify({
      category: 'other',
      photoAttachment: `data:image/png;base64,${'A'.repeat(1200000)}`,
    });
    const tooLargeRes = await dispatchRealHttpJson(
      'POST',
      '/api/assistance-requests',
      { authorization: `Bearer ${citizen1Token}` },
      oversizedPayload
    );
    assert.equal(tooLargeRes.status, 413);

    // 2. Ownership enforcement: Citizen 2 cannot see Citizen 1's requests or cancel them
    const c1MyRes = await request(app, {
      method: 'GET',
      url: '/api/assistance-requests/my',
      headers: { authorization: `Bearer ${citizen1Token}` },
    });
    assert.equal(c1MyRes.status, 200);
    assert.equal(c1MyRes.body.total, 1);

    const c2MyRes = await request(app, {
      method: 'GET',
      url: '/api/assistance-requests/my',
      headers: { authorization: `Bearer ${citizen2Token}` },
    });
    assert.equal(c2MyRes.status, 200);
    assert.equal(c2MyRes.body.total, 0);

    const c2DetailRes = await request(app, {
      method: 'GET',
      url: `/api/assistance-requests/${createdReq._id}`,
      headers: { authorization: `Bearer ${citizen2Token}` },
    });
    assert.equal(c2DetailRes.status, 403);

    const c2CancelRes = await request(app, {
      method: 'PATCH',
      url: `/api/assistance-requests/${createdReq._id}/cancel`,
      headers: { authorization: `Bearer ${citizen2Token}` },
    });
    assert.equal(c2CancelRes.status, 403);

    // 3. Government Overview includes pending assistance request count
    const govOverviewRes = await request(app, {
      method: 'GET',
      url: '/api/dashboard/summary',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    assert.equal(govOverviewRes.status, 200);
    assert.equal(govOverviewRes.body.summary.pendingAssistanceRequestsCount, 1);

    // 4. Admin updates status with optional note recorded in statusHistory
    const statusRes = await request(app, {
      method: 'PATCH',
      url: `/api/dashboard/assistance-requests/${createdReq._id}/status`,
      headers: { authorization: `Bearer ${adminToken}` },
      body: {
        status: 'under_review',
        note: 'Verified locality with district control room.',
      },
    });
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.data.status, 'under_review');
    assert.equal(statusRes.body.data.statusHistory.length, 2);
    assert.equal(
      statusRes.body.data.statusHistory[1].note,
      'Verified locality with district control room.'
    );

    // 5. Insufficient inventory is rejected atomically without deducting inventory
    const overAllocRes = await request(app, {
      method: 'PATCH',
      url: `/api/dashboard/assistance-requests/${createdReq._id}/allocate`,
      headers: { authorization: `Bearer ${adminToken}` },
      body: {
        resourceId: String(boatResource._id),
        allocatedQuantity: 5,
        nextStatus: 'resource_assigned',
      },
    });
    assert.equal(overAllocRes.status, 400);
    assert.equal(overAllocRes.body.error, 'Insufficient Inventory');
    assert.equal(boatResource.availableQuantity, 3);
    assert.equal(boatResource.status, 'Available');

    // 6. Partial allocation (2 of 3 boats) deducts inventory, preserves Available status, and records history
    const partialAllocRes = await request(app, {
      method: 'PATCH',
      url: `/api/dashboard/assistance-requests/${createdReq._id}/allocate`,
      headers: { authorization: `Bearer ${adminToken}` },
      body: {
        resourceId: String(boatResource._id),
        allocatedQuantity: 2,
        nextStatus: 'dispatched',
        note: '2 boats dispatched via Bogibeel ghat.',
      },
    });
    assert.equal(partialAllocRes.status, 200);
    assert.equal(boatResource.availableQuantity, 1);
    assert.equal(boatResource.status, 'Available');
    assert.equal(boatResource.allocationHistory.length, 1);
    assert.equal(boatResource.allocationHistory[0].previousAvailableQuantity, 3);
    assert.equal(boatResource.allocationHistory[0].remainingAvailableQuantity, 1);
    assert.equal(partialAllocRes.body.data.status, 'dispatched');
    assert.equal(partialAllocRes.body.data.assignedResource.allocatedQuantity, 2);
    assert.equal(partialAllocRes.body.data.allocationHistory.length, 1);
    assert.equal(partialAllocRes.body.data.statusHistory.length, 3);

    // 7. Citizen cannot cancel after resources have been dispatched
    const lateCancelRes = await request(app, {
      method: 'PATCH',
      url: `/api/assistance-requests/${createdReq._id}/cancel`,
      headers: { authorization: `Bearer ${citizen1Token}` },
      body: { note: 'No longer needed' },
    });
    assert.equal(lateCancelRes.status, 400);
    assert.equal(lateCancelRes.body.error, 'Cannot Cancel Request');

    // 8. Second citizen submits a request; allocating remaining 1 boat depletes inventory -> 'Deployed'
    const c2SubmitRes = await request(app, {
      method: 'POST',
      url: '/api/assistance-requests',
      headers: { authorization: `Bearer ${citizen2Token}` },
      body: {
        category: 'rescue_evacuation',
        stateCode: '18',
        districtLgdCode: '286',
        address: 'Maijan Ghat Road',
        peopleCount: 3,
        contactNumber: '+91 9876500002',
        description: 'Need boat rescue near embankment.',
      },
    });
    assert.equal(c2SubmitRes.status, 201);
    const req2 = c2SubmitRes.body.data;

    // Concurrent allocations racing for last 1 unit: one succeeds -> Deployed, one rejected
    const [raceA, raceB] = await Promise.all([
      request(app, {
        method: 'PATCH',
        url: `/api/dashboard/assistance-requests/${req2._id}/allocate`,
        headers: { authorization: `Bearer ${adminToken}` },
        body: { resourceId: String(boatResource._id), allocatedQuantity: 1 },
      }),
      request(app, {
        method: 'PATCH',
        url: `/api/dashboard/assistance-requests/${req2._id}/allocate`,
        headers: { authorization: `Bearer ${adminToken}` },
        body: { resourceId: String(boatResource._id), allocatedQuantity: 1 },
      }),
    ]);
    const statuses = [raceA.status, raceB.status].sort();
    assert.deepEqual(statuses, [200, 400]);
    assert.equal(boatResource.availableQuantity, 0);
    assert.equal(boatResource.status, 'Deployed');
    assert.equal(boatResource.allocationHistory.length, 2);

    // 9. Citizen cancellation rules: allowed while 'pending' or 'under_review', recorded in statusHistory
    const c1PendingRes = await request(app, {
      method: 'POST',
      url: '/api/assistance-requests',
      headers: { authorization: `Bearer ${citizen1Token}` },
      body: {
        category: 'food_water',
        stateCode: '18',
        districtLgdCode: '286',
        address: 'Ward 9 Relief Camp Gate',
        peopleCount: 2,
        contactNumber: '+91 9876500001',
        description: 'Need drinking water packets.',
      },
    });
    assert.equal(c1PendingRes.status, 201);
    const req3 = c1PendingRes.body.data;

    const cancelOkRes = await request(app, {
      method: 'PATCH',
      url: `/api/assistance-requests/${req3._id}/cancel`,
      headers: { authorization: `Bearer ${citizen1Token}` },
      body: { note: 'Received supplies from local shelter.' },
    });
    assert.equal(cancelOkRes.status, 200);
    assert.equal(cancelOkRes.body.data.status, 'cancelled');
    assert.equal(cancelOkRes.body.data.statusHistory.length, 2);
    assert.equal(cancelOkRes.body.data.statusHistory[1].status, 'cancelled');
    assert.equal(
      cancelOkRes.body.data.statusHistory[1].note,
      'Received supplies from local shelter.'
    );
  });
});
