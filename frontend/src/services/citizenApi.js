/**
 * Citizen & Public Data API Service
 *
 * Connects Citizen Dashboard modules to existing Node.js backend endpoints:
 * - POST /api/reports
 * - GET /api/reports/public
 * - GET /api/reports/:id
 * - GET /api/assessment/latest
 * - GET /api/assessment/history
 * - GET /api/map/nearby
 */

const API_BASE = (import.meta.env?.VITE_BACKEND_URL || 'http://localhost:5000').replace(/\/+$/, '');

async function requestJson(url, { method = 'GET', body = null, token = null, signal = null, timeoutMs = 15000 } = {}) {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      const abortErr = new Error('Request cancelled.');
      abortErr.name = 'AbortError';
      abortErr.isCallerAbort = true;
      throw abortErr;
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const headers = { Accept: 'application/json' };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response;
  try {
    response = await fetch(url, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (err) {
    if (signal?.aborted) {
      const abortErr = new Error('Request cancelled.');
      abortErr.name = 'AbortError';
      abortErr.isCallerAbort = true;
      throw abortErr;
    }
    if (timedOut || err?.name === 'AbortError') {
      const timeoutErr = new Error('The server took too long to respond. Please try again.');
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    const netErr = new Error('Unable to connect to the backend service. Please verify it is running and retry.');
    netErr.status = 0;
    throw netErr;
  } finally {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', onExternalAbort);
    }
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    // Non-JSON response
  }

  if (!response.ok) {
    const err = new Error(data?.message || data?.error || 'Request could not be completed.');
    err.status = response.status;
    err.data = data;
    throw err;
  }

  return data;
}

export async function submitCitizenReportApi(payload, token = null) {
  return requestJson(`${API_BASE}/api/reports`, {
    method: 'POST',
    body: payload,
    token,
  });
}

export async function fetchPublicReportsApi({ hazardType = '', limit = 20, page = 1 } = {}, options = {}) {
  const params = new URLSearchParams();
  if (hazardType) params.set('hazardType', hazardType);
  params.set('limit', String(limit));
  params.set('page', String(page));
  return requestJson(`${API_BASE}/api/reports/public?${params.toString()}`, options);
}

export async function fetchReportByIdApi(reportId, options = {}) {
  return requestJson(`${API_BASE}/api/reports/${encodeURIComponent(reportId)}`, options);
}

export async function fetchLatestAssessmentsApi(options = {}) {
  return requestJson(`${API_BASE}/api/assessment/latest`, options);
}

export async function fetchAssessmentHistoryApi(
  { disasterType = '', region = '', riskLevel = '', limit = 20, page = 1 } = {},
  options = {}
) {
  const params = new URLSearchParams();
  if (disasterType) params.set('disasterType', disasterType);
  if (region) params.set('region', region);
  if (riskLevel) params.set('riskLevel', riskLevel);
  params.set('limit', String(limit));
  params.set('page', String(page));
  return requestJson(`${API_BASE}/api/assessment/history?${params.toString()}`, options);
}

export async function fetchNearbyHazardsApi({ lng, lat, radiusKm = 25 }, options = {}) {
  const params = new URLSearchParams({
    lng: String(lng),
    lat: String(lat),
    radiusKm: String(radiusKm),
  });
  return requestJson(`${API_BASE}/api/map/nearby?${params.toString()}`, options);
}

/**
 * Local tracker for citizen-submitted report IDs in this browser so users can check live status.
 */
const REPORT_HISTORY_PREFIX = 'ndip_my_reports_';

export function getSavedReportIds(userId = null) {
  try {
    const key = `${REPORT_HISTORY_PREFIX}${userId || 'guest'}`;
    const raw = localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSubmittedReportId(reportId, userId = null) {
  if (!reportId) return;
  try {
    const key = `${REPORT_HISTORY_PREFIX}${userId || 'guest'}`;
    const existing = getSavedReportIds(userId);
    const next = [reportId, ...existing.filter((id) => id !== reportId)].slice(0, 12);
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    // Ignore storage quota issues
  }
}
