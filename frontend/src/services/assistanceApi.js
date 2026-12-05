/**
 * Citizen Emergency Assistance Requests & Government Allocation API Service
 */
import { notifySessionExpired } from '../utils/jwtClient';

const API_BASE = (import.meta.env?.VITE_BACKEND_URL || 'http://localhost:5000').replace(/\/+$/, '');

async function requestAssistanceJson(
  url,
  { method = 'GET', body = null, token = null, signal = null, timeoutMs = 15000 } = {}
) {
  if (!token) {
    const err = new Error('Please sign in to access emergency assistance requests.');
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
      const timeoutErr = new Error('The server took too long to respond. Please retry.');
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    const netErr = new Error('Unable to reach the backend server. Please verify connectivity.');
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
    if (response.status === 401) {
      notifySessionExpired();
    }
    const fallback =
      response.status === 401
        ? 'Your session has expired. Please sign in again.'
        : response.status === 403
          ? 'You are not authorized to perform this action.'
          : response.status === 404 && data?.error === 'Endpoint Not Found'
            ? 'The assistance request service endpoint is unavailable on the running backend server.'
            : 'Unable to complete the assistance request.';
    const err = new Error(
      response.status === 404 && data?.error === 'Endpoint Not Found'
        ? fallback
        : data?.message || data?.error || fallback
    );
    err.status = response.status;
    err.data = data;
    throw err;
  }

  return data;
}

// Citizen endpoints
export async function createAssistanceRequestApi(payload, token) {
  return requestAssistanceJson(`${API_BASE}/api/assistance-requests`, {
    method: 'POST',
    body: payload,
    token,
  });
}

export async function fetchMyAssistanceRequestsApi(
  { status = '', category = '', limit = 50, page = 1 } = {},
  token,
  options = {}
) {
  const params = new URLSearchParams();
  if (status) params.set('status', String(status));
  if (category) params.set('category', String(category));
  params.set('limit', String(limit));
  params.set('page', String(page));

  return requestAssistanceJson(`${API_BASE}/api/assistance-requests/my?${params.toString()}`, {
    token,
    ...options,
  });
}

export async function fetchMyAssistanceRequestByIdApi(requestId, token, options = {}) {
  return requestAssistanceJson(
    `${API_BASE}/api/assistance-requests/${encodeURIComponent(requestId)}`,
    { token, ...options }
  );
}

export async function cancelMyAssistanceRequestApi(requestId, { note = '' } = {}, token) {
  return requestAssistanceJson(
    `${API_BASE}/api/assistance-requests/${encodeURIComponent(requestId)}/cancel`,
    {
      method: 'PATCH',
      body: { note },
      token,
    }
  );
}

// Government Admin endpoints
export async function fetchGovAssistanceRequestsApi(
  {
    status = '',
    category = '',
    stateCode = '',
    districtLgdCode = '',
    search = '',
    page = 1,
    limit = 30,
  } = {},
  token,
  options = {}
) {
  const params = new URLSearchParams();
  if (status) params.set('status', String(status));
  if (category) params.set('category', String(category));
  if (stateCode) params.set('stateCode', String(stateCode));
  if (districtLgdCode) params.set('districtLgdCode', String(districtLgdCode));
  if (search) params.set('search', String(search));
  params.set('page', String(page));
  params.set('limit', String(limit));

  return requestAssistanceJson(
    `${API_BASE}/api/dashboard/assistance-requests?${params.toString()}`,
    { token, ...options }
  );
}

export async function fetchGovAssistanceSummaryApi(token, options = {}) {
  return requestAssistanceJson(`${API_BASE}/api/dashboard/assistance-requests/summary`, {
    token,
    ...options,
  });
}

export async function updateGovAssistanceStatusApi(requestId, { status, note = '' }, token) {
  return requestAssistanceJson(
    `${API_BASE}/api/dashboard/assistance-requests/${encodeURIComponent(requestId)}/status`,
    {
      method: 'PATCH',
      body: { status, note },
      token,
    }
  );
}

export async function allocateGovResourceToRequestApi(
  requestId,
  { resourceId, allocatedQuantity = null, nextStatus = 'resource_assigned', note = '' },
  token
) {
  return requestAssistanceJson(
    `${API_BASE}/api/dashboard/assistance-requests/${encodeURIComponent(requestId)}/allocate`,
    {
      method: 'PATCH',
      body: { resourceId, allocatedQuantity, nextStatus, note },
      token,
    }
  );
}
