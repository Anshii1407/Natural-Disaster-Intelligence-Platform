/**
 * Government Authority Operations API Service
 *
 * Connects Government Dashboard modules to existing ADMIN-protected endpoints:
 * - GET /api/dashboard/summary
 * - GET /api/dashboard/reports
 * - PATCH /api/dashboard/reports/:id/status
 * - GET /api/dashboard/alerts
 * - POST /api/dashboard/alerts
 * - PATCH /api/dashboard/alerts/:id/cancel
 */

import { notifySessionExpired } from '../utils/jwtClient';

const API_BASE = (import.meta.env?.VITE_BACKEND_URL || 'http://localhost:5000').replace(/\/+$/, '');

async function requestGovJson(
  url,
  { method = 'GET', body = null, token = null, signal = null, timeoutMs = 15000 } = {}
) {
  if (!token) {
    const err = new Error('Government Administrator sign-in is required.');
    err.status = 401;
    throw err;
  }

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

  const headers = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
  };
  if (body !== null) {
    headers['Content-Type'] = 'application/json';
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
      const timeoutErr = new Error('The government service took too long to respond. Please retry.');
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    const netErr = new Error('Unable to reach the backend server. Please verify connectivity and retry.');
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
    let fallbackMessage = 'Unable to complete the request.';
    if (response.status === 401) {
      notifySessionExpired();
      fallbackMessage = 'Your session has expired. Please sign in again.';
    } else if (response.status === 403) {
      fallbackMessage = 'Administrator privileges are required for this operation.';
    } else if (response.status === 404 && data?.error === 'Endpoint Not Found') {
      fallbackMessage =
        'The requested government service endpoint is unavailable on the running backend server. Please restart the backend server.';
    }
    const err = new Error(
      response.status === 404 && data?.error === 'Endpoint Not Found'
        ? fallbackMessage
        : data?.message || data?.error || fallbackMessage
    );
    err.status = response.status;
    err.data = data;
    throw err;
  }

  return data;
}

export async function fetchGovDashboardSummaryApi(token, options = {}) {
  return requestGovJson(`${API_BASE}/api/dashboard/summary`, { token, ...options });
}

export async function fetchGovReportsApi(
  { status = '', hazardType = '', limit = 50, page = 1 } = {},
  token,
  options = {}
) {
  const params = new URLSearchParams();
  if (status) params.set('status', status);
  if (hazardType) params.set('hazardType', hazardType);
  params.set('limit', String(limit));
  params.set('page', String(page));
  return requestGovJson(`${API_BASE}/api/dashboard/reports?${params.toString()}`, {
    token,
    ...options,
  });
}

export async function updateGovReportStatusApi(reportId, status, token) {
  return requestGovJson(`${API_BASE}/api/dashboard/reports/${encodeURIComponent(reportId)}/status`, {
    method: 'PATCH',
    body: { status },
    token,
  });
}

export async function fetchGovActiveAlertsApi(token, options = {}) {
  return requestGovJson(`${API_BASE}/api/dashboard/alerts`, { token, ...options });
}

export async function createGovAlertApi(payload, token) {
  return requestGovJson(`${API_BASE}/api/dashboard/alerts`, {
    method: 'POST',
    body: payload,
    token,
  });
}

export async function cancelGovAlertApi(alertId, token) {
  return requestGovJson(`${API_BASE}/api/dashboard/alerts/${encodeURIComponent(alertId)}/cancel`, {
    method: 'PATCH',
    token,
  });
}

export async function fetchGovResourcesApi(
  {
    stateCode = '',
    districtLgdCode = '',
    category = '',
    status = '',
    availability = '',
    dataSourceType = 'verified_operational',
    search = '',
    page = 1,
    limit = 25,
  } = {},
  token,
  options = {}
) {
  const params = new URLSearchParams();
  if (stateCode) params.set('stateCode', String(stateCode));
  if (districtLgdCode) params.set('districtLgdCode', String(districtLgdCode));
  if (category) params.set('category', String(category));
  if (status) params.set('status', String(status));
  if (availability) params.set('availability', String(availability));
  if (dataSourceType) params.set('dataSourceType', String(dataSourceType));
  if (search) params.set('search', String(search));
  params.set('page', String(page));
  params.set('limit', String(limit));

  return requestGovJson(`${API_BASE}/api/dashboard/resources?${params.toString()}`, {
    token,
    ...options,
  });
}

export async function fetchGovResourceSummaryApi(
  { stateCode = '', districtLgdCode = '' } = {},
  token,
  options = {}
) {
  const params = new URLSearchParams();
  if (stateCode) params.set('stateCode', String(stateCode));
  if (districtLgdCode) params.set('districtLgdCode', String(districtLgdCode));
  const qs = params.toString();
  return requestGovJson(`${API_BASE}/api/dashboard/resources/summary${qs ? `?${qs}` : ''}`, {
    token,
    ...options,
  });
}

export async function createGovResourceApi(payload, token) {
  return requestGovJson(`${API_BASE}/api/dashboard/resources`, {
    method: 'POST',
    body: payload,
    token,
  });
}

export async function updateGovResourceApi(resourceId, payload, token) {
  return requestGovJson(`${API_BASE}/api/dashboard/resources/${encodeURIComponent(resourceId)}`, {
    method: 'PUT',
    body: payload,
    token,
  });
}

export async function updateGovResourceStatusApi(resourceId, payload, token) {
  return requestGovJson(
    `${API_BASE}/api/dashboard/resources/${encodeURIComponent(resourceId)}/status`,
    {
      method: 'PATCH',
      body: payload,
      token,
    }
  );
}

export async function deleteGovResourceApi(resourceId, token) {
  return requestGovJson(`${API_BASE}/api/dashboard/resources/${encodeURIComponent(resourceId)}`, {
    method: 'DELETE',
    token,
  });
}
