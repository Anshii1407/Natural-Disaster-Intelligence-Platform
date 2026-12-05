import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  isJwtTokenValidAndUnexpired,
  getJwtRemainingMs,
  resolvePostLoginDestination,
} from '../src/utils/jwtClient.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_ROOT = path.resolve(__dirname, '..');

test('Primary navigation restores exact four core modules in order', () => {
  const navItemsSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/layout/navItems.js'),
    'utf8'
  );
  const navbarSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/common/Navbar.jsx'),
    'utf8'
  );
  const layoutSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/layout/AppLayout.jsx'),
    'utf8'
  );

  assert.ok(layoutSrc.includes('<Navbar />'));
  assert.ok(navbarSrc.includes('CORE_NAV_ITEMS'));

  const coreSection = navItemsSrc.slice(
    navItemsSrc.indexOf('export const CORE_NAV_ITEMS'),
    navItemsSrc.indexOf('export const CITIZEN_NAV_ITEMS')
  );

  const expectedCoreModules = [
    { name: 'Risk Assessment', path: '/assessment' },
    { name: 'Disaster Map', path: '/map' },
    { name: 'Citizen Reporting', path: '/report' },
    { name: 'Government Dashboard', path: '/dashboard' },
  ];

  let prevIdx = -1;
  for (const mod of expectedCoreModules) {
    const idx = coreSection.indexOf(`name: '${mod.name}'`);
    assert.ok(idx > prevIdx, `Missing or out-of-order core module: ${mod.name}`);
    assert.ok(coreSection.includes(`path: '${mod.path}'`), `Missing route ${mod.path}`);
    prevIdx = idx;
  }
  assert.equal((coreSection.match(/name:\s*'/g) || []).length, 4);
});

test('All Government Dashboard routes require ADMIN and Citizen/Core routes require authenticated ProtectedRoute', () => {
  const appSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/App.jsx'), 'utf8');

  assert.match(appSrc, /<Route index element=\{<Navigate to="\/assessment" replace \/>\} \/>/);

  const authenticatedRoutes = [
    'assessment',
    'map',
    'report',
    'citizen/home',
    'citizen/alerts',
    'citizen/sos',
    'citizen/safety',
    'citizen/assistance',
    'citizen/requests',
  ];

  for (const routePath of authenticatedRoutes) {
    const pattern = new RegExp(
      `path="${routePath}"[\\s\\S]{0,140}<ProtectedRoute allowedRoles=\\{\\['CITIZEN', 'ADMIN'\\]\\}>`,
      'm'
    );
    assert.match(appSrc, pattern, `Route ${routePath} must require authentication via ProtectedRoute`);
  }

  const adminRoutes = [
    'dashboard',
    'gov/monitoring',
    'flood-prediction',
    'gov/alerts',
    'gov/incidents',
    'gov/resources',
    'gov/assistance-requests',
  ];

  for (const routePath of adminRoutes) {
    const pattern = new RegExp(
      `path="${routePath}"[\\s\\S]{0,140}<ProtectedRoute requiredRole="ADMIN">`,
      'm'
    );
    assert.match(appSrc, pattern, `Route ${routePath} must require ADMIN role`);
  }
});

test('Citizen and Government pages connect to existing backend endpoints and label sample resource data', () => {
  const citizenApiSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/services/citizenApi.js'),
    'utf8'
  );
  const govApiSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/services/governmentApi.js'),
    'utf8'
  );
  const resourcesSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/pages/government/GovResourcesPage.jsx'),
    'utf8'
  );
  const resourceCatalogSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/data/resourceCatalog.js'),
    'utf8'
  );
  const footerSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/common/Footer.jsx'),
    'utf8'
  );

  assert.match(citizenApiSrc, /\/api\/reports/);
  assert.match(citizenApiSrc, /\/api\/reports\/public/);
  assert.match(citizenApiSrc, /\/api\/assessment\/latest/);
  assert.match(citizenApiSrc, /\/api\/assessment\/history/);
  assert.match(citizenApiSrc, /\/api\/map\/nearby/);

  assert.match(govApiSrc, /\/api\/dashboard\/summary/);
  assert.match(govApiSrc, /\/api\/dashboard\/reports/);
  assert.match(govApiSrc, /\/api\/dashboard\/alerts/);
  assert.match(govApiSrc, /\/api\/dashboard\/resources/);
  assert.match(govApiSrc, /\/api\/dashboard\/resources\/summary/);
  assert.match(govApiSrc, /\/cancel/);

  assert.match(resourcesSrc, /No verified resources registered yet\./);
  assert.doesNotMatch(
    resourcesSrc,
    /Sample Demonstration Data|SAMPLE_DEMONSTRATION_RESOURCES|Verified Operational Records \(|Sample demonstration data is kept strictly separate/i
  );
  assert.doesNotMatch(resourceCatalogSrc, /SAMPLE_DEMONSTRATION_RESOURCES|sample_demonstration/);
  assert.match(resourcesSrc, /fetchGovResourcesApi/);
  assert.match(resourcesSrc, /fetchGovResourceSummaryApi/);
  assert.match(resourcesSrc, /createGovResourceApi/);
  assert.match(resourcesSrc, /updateGovResourceApi/);
  assert.match(resourcesSrc, /deleteGovResourceApi/);
  assert.match(resourcesSrc, /fetchGovDashboardSummaryApi/);

  for (const cat of [
    'ndrf_sdrf_team',
    'ambulance_medical',
    'relief_camp_shelter',
    'food_water_supply',
    'rescue_boat',
    'emergency_pump_equipment',
    'fire_emergency_team',
    'other',
  ]) {
    assert.ok(resourceCatalogSrc.includes(cat), `Missing resource category ${cat}`);
  }

  assert.doesNotMatch(footerSrc, /FastAPI|Port 5000|Port 8000|React 19|Node\/Express/);
});

test('Flood prediction (24h and 48h) lives inside Risk Assessment and is removed from Government Dashboard navigation', () => {
  const govSubNavSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/layout/GovSubNav.jsx'),
    'utf8'
  );
  const govDashSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/pages/GovernmentDashboardPage.jsx'),
    'utf8'
  );
  const navItemsSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/layout/navItems.js'),
    'utf8'
  );
  const riskPageSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/pages/RiskAssessmentPage.jsx'),
    'utf8'
  );
  const floodSectionSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/assessment/AssessmentFloodPredictionSection.jsx'),
    'utf8'
  );

  assert.doesNotMatch(govSubNavSrc, /flood-prediction|Flood Prediction|AI Prediction/i);
  assert.doesNotMatch(govDashSrc, /flood-prediction|AI Prediction/i);
  assert.doesNotMatch(navItemsSrc, /flood-prediction|AI Prediction/i);

  assert.ok(riskPageSrc.includes('predictFloodApi'));
  assert.ok(riskPageSrc.includes('assessAssam48hApi'));
  assert.ok(floodSectionSrc.includes('FloodResultPanel'));
  assert.ok(floodSectionSrc.includes('Assam48hResultPanel'));
  assert.ok(floodSectionSrc.includes('24-Hour Flood Severity'));
  assert.ok(floodSectionSrc.includes('48-Hour Early Warning'));
});

test('Request Emergency Assistance is wired additively into Citizen Dashboard and Government Dashboard with ADMIN RBAC', () => {
  const appSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/App.jsx'), 'utf8');
  const citizenReportSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/pages/CitizenReportingPage.jsx'),
    'utf8'
  );
  const citizenHomeSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/pages/citizen/CitizenHomePage.jsx'),
    'utf8'
  );
  const govSubNavSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/layout/GovSubNav.jsx'),
    'utf8'
  );
  const assistanceApiSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/services/assistanceApi.js'),
    'utf8'
  );

  assert.match(
    appSrc,
    /path="citizen\/assistance"[\s\S]*?<ProtectedRoute allowedRoles=\{\['CITIZEN', 'ADMIN'\]\}>\s*<CitizenAssistancePage\s*\/>\s*<\/ProtectedRoute>/
  );
  assert.match(
    appSrc,
    /path="citizen\/requests"[\s\S]*?<ProtectedRoute allowedRoles=\{\['CITIZEN', 'ADMIN'\]\}>\s*<CitizenRequestsPage\s*\/>\s*<\/ProtectedRoute>/
  );
  assert.match(
    appSrc,
    /path="gov\/assistance-requests"[\s\S]*?<ProtectedRoute requiredRole="ADMIN">\s*<GovAssistanceRequestsPage\s*\/>\s*<\/ProtectedRoute>/
  );

  assert.ok(citizenReportSrc.includes('/citizen/assistance'));
  assert.ok(citizenReportSrc.includes('Request Emergency Assistance'));
  assert.ok(citizenReportSrc.includes('/citizen/requests'));
  assert.ok(citizenReportSrc.includes('My Requests'));

  assert.ok(citizenHomeSrc.includes('/citizen/assistance'));
  assert.ok(citizenHomeSrc.includes('Request Emergency Assistance'));

  assert.ok(govSubNavSrc.includes('/gov/assistance-requests'));
  assert.ok(govSubNavSrc.includes('Assistance Requests'));

  assert.match(assistanceApiSrc, /\/api\/assistance-requests/);
  assert.match(assistanceApiSrc, /\/api\/assistance-requests\/my/);
  assert.match(assistanceApiSrc, /\/api\/dashboard\/assistance-requests/);
  assert.match(assistanceApiSrc, /\/api\/dashboard\/assistance-requests\/summary/);
  assert.match(assistanceApiSrc, /\/status/);
  assert.match(assistanceApiSrc, /\/allocate/);
});

test('All five Citizen Reporting subpages render a top-left Back to Citizen Reporting link to /report above the main heading', () => {
  const backLinkSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/components/common/BackToCitizenReportingLink.jsx'),
    'utf8'
  );
  assert.ok(backLinkSrc.includes('to="/report"'));
  assert.ok(backLinkSrc.includes('← Back to Citizen Reporting'));

  const subpages = [
    'src/pages/citizen/CitizenAssistancePage.jsx',
    'src/pages/citizen/CitizenRequestsPage.jsx',
    'src/pages/citizen/CitizenAlertsPage.jsx',
    'src/pages/citizen/CitizenSosPage.jsx',
    'src/pages/citizen/CitizenSafetyPage.jsx',
  ];

  for (const relPath of subpages) {
    const pageSrc = fs.readFileSync(path.join(FRONTEND_ROOT, relPath), 'utf8');
    const backIdx = pageSrc.indexOf('<BackToCitizenReportingLink />');
    const h1Idx = pageSrc.indexOf('<h1');
    assert.ok(backIdx !== -1, `Missing BackToCitizenReportingLink in ${relPath}`);
    assert.ok(h1Idx !== -1 && backIdx < h1Idx, `BackToCitizenReportingLink must appear above <h1> in ${relPath}`);
  }
});

test('Assistance workflow completion: citizen cancellation, admin request details/notes, inventory check, and overview count', () => {
  const assistanceApiSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/services/assistanceApi.js'),
    'utf8'
  );
  const myRequestsSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/pages/citizen/CitizenRequestsPage.jsx'),
    'utf8'
  );
  const govRequestsSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/pages/government/GovAssistanceRequestsPage.jsx'),
    'utf8'
  );
  const govDashSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/pages/GovernmentDashboardPage.jsx'),
    'utf8'
  );

  assert.ok(assistanceApiSrc.includes('cancelMyAssistanceRequestApi'));
  assert.match(assistanceApiSrc, /\/cancel/);

  assert.ok(myRequestsSrc.includes('Cancel Request'));
  assert.ok(myRequestsSrc.includes("req.status === 'pending' || req.status === 'under_review'"));
  assert.ok(myRequestsSrc.includes('cancelMyAssistanceRequestApi'));

  assert.ok(govRequestsSrc.includes('photoAttachment'));
  assert.ok(govRequestsSrc.includes('location?.coordinates'));
  assert.ok(govRequestsSrc.includes('Optional admin note'));
  assert.ok(govRequestsSrc.includes('statusHistory'));
  assert.ok(govRequestsSrc.includes('Insufficient inventory'));

  assert.ok(govDashSrc.includes('pendingAssistanceRequestsCount'));
  assert.ok(govDashSrc.includes('/gov/assistance-requests'));
});

function makeUnsignedTestJwt(payloadObj) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  return `${header}.${payload}.fakesignature`;
}

test('JWT validation rejects expired/malformed tokens and role-aware redirect guards admin destinations', () => {
  const now = Date.now();
  const validToken = makeUnsignedTestJwt({
    id: 'user-1',
    role: 'CITIZEN',
    exp: Math.floor(now / 1000) + 3600,
  });
  const expiredToken = makeUnsignedTestJwt({
    id: 'user-1',
    role: 'CITIZEN',
    exp: Math.floor(now / 1000) - 10,
  });
  const unknownRoleToken = makeUnsignedTestJwt({
    id: 'user-1',
    role: 'SUPERUSER',
    exp: Math.floor(now / 1000) + 3600,
  });

  assert.equal(isJwtTokenValidAndUnexpired(validToken, now), true);
  assert.ok(getJwtRemainingMs(validToken, now) > 0);
  assert.equal(isJwtTokenValidAndUnexpired(expiredToken, now), false);
  assert.equal(getJwtRemainingMs(expiredToken, now), 0);
  assert.equal(isJwtTokenValidAndUnexpired(unknownRoleToken, now), false);
  assert.equal(isJwtTokenValidAndUnexpired('not-a-jwt', now), false);
  assert.equal(isJwtTokenValidAndUnexpired('', now), false);

  const citizenUser = { role: 'CITIZEN' };
  const adminUser = { role: 'ADMIN' };

  // Redirect honors originally requested page + query string when allowed
  assert.equal(
    resolvePostLoginDestination({ pathname: '/assessment', search: '?state=18&district=286', hash: '' }, citizenUser),
    '/assessment?state=18&district=286'
  );
  assert.equal(
    resolvePostLoginDestination({ pathname: '/citizen/requests', search: '', hash: '' }, citizenUser),
    '/citizen/requests'
  );
  // Citizens cannot redirect back into ADMIN-only URLs after login
  assert.equal(
    resolvePostLoginDestination({ pathname: '/dashboard', search: '', hash: '' }, citizenUser),
    '/assessment'
  );
  assert.equal(
    resolvePostLoginDestination({ pathname: '/gov/assistance-requests', search: '', hash: '' }, citizenUser),
    '/assessment'
  );
  // Admins redirect cleanly to requested admin URLs or /dashboard default
  assert.equal(
    resolvePostLoginDestination({ pathname: '/gov/assistance-requests', search: '', hash: '' }, adminUser),
    '/gov/assistance-requests'
  );
  assert.equal(resolvePostLoginDestination(null, adminUser), '/dashboard');

  const authCtxSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/context/AuthContext.jsx'), 'utf8');
  const protectedSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/components/common/ProtectedRoute.jsx'), 'utf8');
  const navbarSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/components/common/Navbar.jsx'), 'utf8');

  assert.ok(authCtxSrc.includes('pageshow'));
  assert.ok(authCtxSrc.includes('popstate'));
  assert.ok(authCtxSrc.includes('SESSION_EXPIRED_EVENT'));
  assert.ok(protectedSrc.includes('isJwtTokenValidAndUnexpired'));
  assert.ok(navbarSrc.includes("navigate('/login', { replace: true })"));
});

test('Forgot Password and Reset Password pages & routes are wired safely without altering Login/Core UI', () => {
  const appSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/App.jsx'), 'utf8');
  const loginSrc = fs.readFileSync(path.join(FRONTEND_ROOT, 'src/pages/LoginPage.jsx'), 'utf8');
  const forgotSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/pages/ForgotPasswordPage.jsx'),
    'utf8'
  );
  const resetSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/pages/ResetPasswordPage.jsx'),
    'utf8'
  );
  const authApiSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, 'src/services/authApi.js'),
    'utf8'
  );

  assert.match(appSrc, /path="forgot-password" element=\{<ForgotPasswordPage \/>\}/);
  assert.match(appSrc, /path="reset-password" element=\{<ResetPasswordPage \/>\}/);

  assert.ok(loginSrc.includes('to="/forgot-password"'));
  assert.ok(loginSrc.includes('Forgot Password?'));

  assert.ok(authApiSrc.includes('/api/auth/forgot-password'));
  assert.ok(authApiSrc.includes('/api/auth/reset-password/validate'));
  assert.ok(authApiSrc.includes('/api/auth/reset-password'));

  assert.ok(forgotSrc.includes('forgotPasswordApi'));
  assert.ok(resetSrc.includes('validateResetTokenApi'));
  assert.ok(resetSrc.includes('resetPasswordApi'));
  assert.ok(resetSrc.includes('logout()'));
});
