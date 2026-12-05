import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { parseSeedArgs, provisionAdminAccount } from '../src/scripts/seedAdmin.js';
import app from '../src/app.js';
import { request } from './helpers/mockRequest.js';

function createInMemoryUserModel(initialDocs = []) {
  const store = [...initialDocs];
  let seq = 1;

  const wrapDoc = (doc) => ({
    ...doc,
    matchPassword: async (entered) => bcrypt.compare(entered, doc.password),
    save: async function () {
      const salt = await bcrypt.genSalt(10);
      this.password = await bcrypt.hash(this.password, salt);
      doc.name = this.name;
      doc.role = this.role;
      doc.isActive = this.isActive;
      doc.password = this.password;
      return this;
    },
  });

  return {
    store,
    findOne: async ({ email }) => {
      const found = store.find((u) => u.email === email);
      return found ? wrapDoc(found) : null;
    },
    create: async ({ name, email, password, role, isActive }) => {
      const salt = await bcrypt.genSalt(10);
      const hashedPassword = await bcrypt.hash(password, salt);
      const created = {
        _id: `usr_${seq++}`,
        name,
        email,
        password: hashedPassword,
        role,
        isActive,
      };
      store.push(created);
      return wrapDoc(created);
    },
    findById: (id) => ({
      select: async () => {
        const found = store.find((u) => u._id === id);
        return found ? wrapDoc(found) : null;
      },
    }),
  };
}

describe('Admin Seed Script & CORS Origin Handling', () => {
  test('parseSeedArgs handles standard args, leading "--", and env fallback', () => {
    const standard = parseSeedArgs(['Admin@NDIP.gov', 'StrongPass123!'], {});
    assert.equal(standard.email, 'admin@ndip.gov');
    assert.equal(standard.password, 'StrongPass123!');

    const withDashDash = parseSeedArgs(['--', 'Admin2@ndip.gov', 'PassWord99!'], {});
    assert.equal(withDashDash.email, 'admin2@ndip.gov');
    assert.equal(withDashDash.password, 'PassWord99!');

    const fromEnv = parseSeedArgs([], {
      SEED_ADMIN_EMAIL: 'EnvAdmin@ndip.gov ',
      SEED_ADMIN_PASSWORD: 'EnvPassword123',
      SEED_ADMIN_NAME: 'NDMA Admin',
    });
    assert.equal(fromEnv.email, 'envadmin@ndip.gov');
    assert.equal(fromEnv.password, 'EnvPassword123');
    assert.equal(fromEnv.name, 'NDMA Admin');
  });

  test('provisionAdminAccount creates, updates, and reactivates without duplicates', async () => {
    const MockUser = createInMemoryUserModel();

    const first = await provisionAdminAccount(
      { email: 'Gov.Admin@ndip.gov', password: 'FirstPassword123!' },
      MockUser
    );
    assert.equal(first.action, 'created');
    assert.equal(first.user.email, 'gov.admin@ndip.gov');
    assert.equal(first.user.role, 'ADMIN');
    assert.equal(first.user.isActive, true);
    assert.equal(MockUser.store.length, 1);

    // Simulate deactivated citizen promoted & updated via seed script
    MockUser.store[0].role = 'CITIZEN';
    MockUser.store[0].isActive = false;

    const second = await provisionAdminAccount(
      { email: 'gov.admin@ndip.gov', password: 'SecondPassword456!' },
      MockUser
    );
    assert.equal(second.action, 'promoted');
    assert.equal(second.user.role, 'ADMIN');
    assert.equal(second.user.isActive, true);
    assert.equal(MockUser.store.length, 1);

    const persisted = await MockUser.findById(second.user.id).select('+password');
    assert.equal(await persisted.matchPassword('SecondPassword456!'), true);
    assert.equal(await persisted.matchPassword('FirstPassword123!'), false);
  });

  test('app CORS accepts both 5173 and fallback 5174 dev origins cleanly', async () => {
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      const r5173 = await request(app, {
        method: 'GET',
        url: '/api/health',
        headers: { origin: 'http://localhost:5173' },
      });
      assert.equal(r5173.headers['access-control-allow-origin'], 'http://localhost:5173');

      const r5174 = await request(app, {
        method: 'GET',
        url: '/api/health',
        headers: { origin: 'http://localhost:5174' },
      });
      assert.equal(r5174.headers['access-control-allow-origin'], 'http://localhost:5174');
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }
  });
});
