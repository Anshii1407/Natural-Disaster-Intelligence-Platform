import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import app from '../src/app.js';
import { request } from './helpers/mockRequest.js';
import { generateToken } from '../src/utils/jwt.js';
import { __authControllerTestDeps } from '../src/controllers/auth.controller.js';
import { __authMiddlewareTestDeps } from '../src/middleware/auth.js';
import { createAuthLimiter } from '../src/middleware/rateLimiter.js';
import { sendPasswordResetEmail, isEmailDeliveryConfigured } from '../src/services/emailService.js';

function makeObjectId(hexSuffix) {
  return new mongoose.Types.ObjectId(hexSuffix.padStart(24, '0'));
}

function createInMemoryAuthUserStore(initialUsers = []) {
  const users = [...initialUsers];

  const wrapUser = (raw) => {
    if (!raw) return null;
    raw.matchPassword = async function matchPassword(candidate) {
      return bcrypt.compare(candidate, this.password);
    };
    raw.save = async function save() {
      // Simulate User pre('save') password hashing when raw password isn't a bcrypt hash
      if (this.password && !this.password.startsWith('$2')) {
        const salt = await bcrypt.genSalt(10);
        this.password = await bcrypt.hash(this.password, salt);
      }
      this.updatedAt = new Date();
      return this;
    };
    return raw;
  };

  const withSelect = (doc) => {
    const wrapped = wrapUser(doc);
    const promise = Promise.resolve(wrapped);
    promise.select = async () => wrapped;
    return promise;
  };

  return {
    users,
    findOne: (filter = {}) => {
      const match = users.find((u) => {
        if (filter.email && u.email !== filter.email) return false;
        if (
          filter.resetPasswordTokenHash &&
          u.resetPasswordTokenHash !== filter.resetPasswordTokenHash
        ) {
          return false;
        }
        if (
          filter.resetPasswordExpiresAt?.$gt &&
          !(
            u.resetPasswordExpiresAt &&
            new Date(u.resetPasswordExpiresAt) > filter.resetPasswordExpiresAt.$gt
          )
        ) {
          return false;
        }
        if (filter.isActive !== undefined && u.isActive !== filter.isActive) return false;
        return true;
      });
      return withSelect(match || null);
    },
    findById: (id) => {
      const match = users.find((u) => String(u._id) === String(id));
      return withSelect(match || null);
    },
    findOneAndUpdate: async (filter = {}, update = {}) => {
      const match = users.find((u) => {
        if (
          filter.resetPasswordTokenHash &&
          u.resetPasswordTokenHash !== filter.resetPasswordTokenHash
        ) {
          return false;
        }
        if (
          filter.resetPasswordExpiresAt?.$gt &&
          !(
            u.resetPasswordExpiresAt &&
            new Date(u.resetPasswordExpiresAt) > filter.resetPasswordExpiresAt.$gt
          )
        ) {
          return false;
        }
        return true;
      });
      if (!match) return null;
      if (update.$set) {
        Object.assign(match, update.$set);
      }
      return wrapUser(match);
    },
  };
}

describe('Forgot Password & Reset Password Security Workflow Tests', () => {
  const originalEnv = { ...process.env };
  const origControllerDeps = { ...__authControllerTestDeps };
  const origMiddlewareDeps = { ...__authMiddlewareTestDeps };

  before(() => {
    process.env.JWT_SECRET = 'unit-test-jwt-secret-very-secure-key-12345';
    process.env.PASSWORD_RESET_TOKEN_EXPIRY_MINUTES = '20';
    process.env.RESET_PASSWORD_URL_BASE = 'http://localhost:5173/reset-password';
  });

  after(() => {
    Object.assign(__authControllerTestDeps, origControllerDeps);
    Object.assign(__authMiddlewareTestDeps, origMiddlewareDeps);
    process.env = originalEnv;
  });

  test('reports clearly when SMTP is not configured without throwing or pretending email was sent', async () => {
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;

    assert.equal(isEmailDeliveryConfigured(), false);
    const result = await sendPasswordResetEmail({
      to: 'citizen@ndip.gov',
      recipientName: 'Citizen User',
      resetUrl: 'http://localhost:5173/reset-password?token=abcdef',
      expiresMinutes: 20,
    });
    assert.equal(result.sent, false);
    assert.equal(result.configured, false);
    assert.equal(result.reason, 'SMTP_NOT_CONFIGURED');
  });

  test('validates email format, hides account existence, hashes token in DB, enforces strength, blocks expired/reused tokens, invalidates prior JWTs, and verifies old vs new password login', async () => {
    const oldPasswordHash = await bcrypt.hash('OldPass123!', 10);
    const seededUser = {
      _id: makeObjectId('aa11'),
      name: 'Citizen Tester',
      email: 'citizen.reset@ndip.gov',
      password: oldPasswordHash,
      role: 'CITIZEN',
      isActive: true,
      tokenVersion: 0,
      resetPasswordTokenHash: null,
      resetPasswordExpiresAt: null,
    };

    const mockUsers = createInMemoryAuthUserStore([seededUser]);
    const sentEmails = [];

    __authControllerTestDeps.getDatabaseStatus = () => ({ isConnected: true });
    __authControllerTestDeps.User = mockUsers;
    __authControllerTestDeps.isEmailDeliveryConfigured = () => false;

    __authMiddlewareTestDeps.getDatabaseStatus = () => ({ isConnected: true });
    __authMiddlewareTestDeps.User = mockUsers;

    try {
      // 0. When SMTP is not configured, forgot-password fails clearly with 503 for all emails (no enumeration)
      const unconfiguredRes = await request(app, {
        method: 'POST',
        url: '/api/auth/forgot-password',
        headers: { 'x-forwarded-for': '198.51.100.20' },
        body: { email: 'citizen.reset@ndip.gov' },
      });
      assert.equal(unconfiguredRes.status, 503);
      assert.equal(unconfiguredRes.body.error, 'Email Delivery Not Configured');

      // Enable mock SMTP delivery for full reset workflow verification
      __authControllerTestDeps.isEmailDeliveryConfigured = () => true;
      __authControllerTestDeps.sendPasswordResetEmail = async (opts) => {
        sentEmails.push(opts);
        return { sent: true, configured: true };
      };
      // 1. Login with old password succeeds and issues JWT (tokenVersion 0)
      const oldLoginRes = await request(app, {
        method: 'POST',
        url: '/api/auth/login',
        body: { email: 'citizen.reset@ndip.gov', password: 'OldPass123!' },
      });
      assert.equal(oldLoginRes.status, 200);
      const oldSessionJwt = oldLoginRes.body.token;
      assert.ok(oldSessionJwt);

      const meBeforeReset = await request(app, {
        method: 'GET',
        url: '/api/auth/me',
        headers: { authorization: `Bearer ${oldSessionJwt}` },
      });
      assert.equal(meBeforeReset.status, 200);

      // 2. Invalid email format rejected with 400
      const badEmailRes = await request(app, {
        method: 'POST',
        url: '/api/auth/forgot-password',
        headers: { 'x-forwarded-for': '198.51.100.1' },
        body: { email: 'not-an-email' },
      });
      assert.equal(badEmailRes.status, 400);

      // 3. Unregistered email returns exact generic response (no account enumeration, no token leak)
      const unknownRes = await request(app, {
        method: 'POST',
        url: '/api/auth/forgot-password',
        headers: { 'x-forwarded-for': '198.51.100.2' },
        body: { email: 'nobody@example.com' },
      });
      assert.equal(unknownRes.status, 200);
      assert.equal(unknownRes.body.token, undefined);
      assert.equal(unknownRes.body.resetUrl, undefined);
      assert.equal(sentEmails.length, 0);

      // 4. Registered email generates random token, stores only SHA-256 hash + 15-30m expiry, sends email
      const knownRes = await request(app, {
        method: 'POST',
        url: '/api/auth/forgot-password',
        headers: { 'x-forwarded-for': '198.51.100.3' },
        body: { email: 'citizen.reset@ndip.gov' },
      });
      assert.equal(knownRes.status, 200);
      assert.equal(knownRes.body.message, unknownRes.body.message);
      assert.equal(knownRes.body.token, undefined);
      assert.equal(sentEmails.length, 1);

      const emailedUrl = new URL(sentEmails[0].resetUrl);
      const rawResetToken = emailedUrl.searchParams.get('token');
      assert.ok(rawResetToken && rawResetToken.length >= 64);

      // DB stores ONLY hash, NOT raw token, with ~20 min expiry
      assert.ok(seededUser.resetPasswordTokenHash);
      assert.notEqual(seededUser.resetPasswordTokenHash, rawResetToken);
      assert.equal(
        seededUser.resetPasswordTokenHash,
        crypto.createHash('sha256').update(rawResetToken).digest('hex')
      );
      const ttlMinutes = (seededUser.resetPasswordExpiresAt.getTime() - Date.now()) / 60000;
      assert.ok(ttlMinutes >= 15 && ttlMinutes <= 30);

      // 5. Validate token endpoint confirms valid token (even on StrictMode double-call from same IP)
      const validateOkRes = await request(app, {
        method: 'GET',
        url: `/api/auth/reset-password/validate?token=${encodeURIComponent(rawResetToken)}`,
        headers: { 'x-forwarded-for': '198.51.100.3' },
      });
      assert.equal(validateOkRes.status, 200);
      assert.equal(validateOkRes.body.valid, true);

      const validateStrictRes = await request(app, {
        method: 'GET',
        url: `/api/auth/reset-password/validate?token=${encodeURIComponent(rawResetToken)}`,
        headers: { 'x-forwarded-for': '198.51.100.3' },
      });
      assert.equal(validateStrictRes.status, 200);

      // 6. Weak password rejected without burning token
      const weakPassRes = await request(app, {
        method: 'POST',
        url: '/api/auth/reset-password',
        headers: { 'x-forwarded-for': '198.51.100.5' },
        body: { token: rawResetToken, password: 'weak', confirmPassword: 'weak' },
      });
      assert.equal(weakPassRes.status, 400);
      assert.ok(seededUser.resetPasswordTokenHash);

      // 7. Expired token rejected
      const savedExpiry = seededUser.resetPasswordExpiresAt;
      seededUser.resetPasswordExpiresAt = new Date(Date.now() - 60000);
      const expiredTokenRes = await request(app, {
        method: 'POST',
        url: '/api/auth/reset-password',
        headers: { 'x-forwarded-for': '198.51.100.6' },
        body: { token: rawResetToken, password: 'NewStrongPass99!', confirmPassword: 'NewStrongPass99!' },
      });
      assert.equal(expiredTokenRes.status, 400);

      // Restore valid expiry and reset password successfully
      seededUser.resetPasswordExpiresAt = savedExpiry;
      const resetOkRes = await request(app, {
        method: 'POST',
        url: '/api/auth/reset-password',
        headers: { 'x-forwarded-for': '198.51.100.7' },
        body: { token: rawResetToken, password: 'NewStrongPass99!', confirmPassword: 'NewStrongPass99!' },
      });
      assert.equal(resetOkRes.status, 200);
      assert.equal(seededUser.resetPasswordTokenHash, null);
      assert.equal(seededUser.resetPasswordExpiresAt, null);
      assert.equal(seededUser.tokenVersion, 1);

      // 8. Reuse of consumed reset token is blocked
      const reuseRes = await request(app, {
        method: 'POST',
        url: '/api/auth/reset-password',
        headers: { 'x-forwarded-for': '198.51.100.8' },
        body: { token: rawResetToken, password: 'AnotherPass99!', confirmPassword: 'AnotherPass99!' },
      });
      assert.equal(reuseRes.status, 400);

      // 9. Prior JWT session is immediately invalidated after password reset
      const meAfterReset = await request(app, {
        method: 'GET',
        url: '/api/auth/me',
        headers: { authorization: `Bearer ${oldSessionJwt}` },
      });
      assert.equal(meAfterReset.status, 401);

      // 10. Login with OLD password fails (401); login with NEW password succeeds (200)
      const failOldLogin = await request(app, {
        method: 'POST',
        url: '/api/auth/login',
        body: { email: 'citizen.reset@ndip.gov', password: 'OldPass123!' },
      });
      assert.equal(failOldLogin.status, 401);

      const newLoginRes = await request(app, {
        method: 'POST',
        url: '/api/auth/login',
        body: { email: 'citizen.reset@ndip.gov', password: 'NewStrongPass99!' },
      });
      assert.equal(newLoginRes.status, 200);
      assert.ok(newLoginRes.body.token);

      const meWithNewSession = await request(app, {
        method: 'GET',
        url: '/api/auth/me',
        headers: { authorization: `Bearer ${newLoginRes.body.token}` },
      });
      assert.equal(meWithNewSession.status, 200);
      assert.equal(meWithNewSession.body.user.email, 'citizen.reset@ndip.gov');
    } finally {
      Object.assign(__authControllerTestDeps, origControllerDeps);
      Object.assign(__authMiddlewareTestDeps, origMiddlewareDeps);
    }
  });

  test('passwordResetLimiter blocks rapid repeated reset attempts with 429', async () => {
    const limiter = createAuthLimiter({ windowMs: 60000, limit: 2 });
    const req = {
      ip: '10.0.0.55',
      app: { get: () => false },
      headers: {},
    };

    const runLimiter = () =>
      new Promise((resolve) => {
        const res = {
          _headers: {},
          statusCode: 200,
          setHeader(k, v) {
            this._headers[k.toLowerCase()] = v;
          },
          getHeader(k) {
            return this._headers[k.toLowerCase()];
          },
          status(code) {
            this.statusCode = code;
            return this;
          },
          json(payload) {
            resolve({ status: this.statusCode, body: payload, passed: false });
            return this;
          },
        };
        limiter(req, res, () => resolve({ status: 200, passed: true }));
      });

    assert.equal((await runLimiter()).passed, true);
    assert.equal((await runLimiter()).passed, true);
    const blocked = await runLimiter();
    assert.equal(blocked.passed, false);
    assert.equal(blocked.status, 429);
  });

  test('password reset cannot escalate CITIZEN role or bypass ADMIN protections', async () => {
    const adminCheckToken = generateToken({
      id: makeObjectId('bb22').toString(),
      role: 'CITIZEN',
      email: 'citizen@ndip.gov',
    });
    const adminRouteRes = await request(app, {
      method: 'GET',
      url: '/api/dashboard/summary',
      headers: { authorization: `Bearer ${adminCheckToken}` },
    });
    assert.equal(adminRouteRes.status, 403);
  });
});
