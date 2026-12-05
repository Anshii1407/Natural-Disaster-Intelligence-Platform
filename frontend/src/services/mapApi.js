/**
 * Interactive Disaster Map Frontend API Service
 *
 * Fetches simplified India district boundary GeoJSON (`GET /api/map/boundaries`)
 * and optional verified live overlay layers (`GET /api/map/layers`) from the Node gateway.
 */

const API_BASE = (import.meta.env?.VITE_BACKEND_URL || 'http://localhost:5000').replace(/\/+$/, '');

async function fetchJsonWithAbort(url, { fetchImpl = globalThis.fetch, timeoutMs = 20000, signal = null } = {}) {
  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      const abortErr = new Error('Map request was cancelled.');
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

  let response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
  } catch (err) {
    if (signal?.aborted) {
      const abortErr = new Error('Map request was cancelled.');
      abortErr.name = 'AbortError';
      abortErr.isCallerAbort = true;
      throw abortErr;
    }
    if (timedOut || (err && err.name === 'AbortError')) {
      const timeoutErr = new Error('The map service took too long to respond. Please retry.');
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    const netErr = new Error('Unable to reach the map service right now. Please check your connection and retry.');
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
    // Non-JSON body
  }

  if (!response.ok) {
    const message =
      response.status === 404
        ? 'The map boundaries endpoint is unavailable on the running backend server. Please restart the backend server.'
        : 'Unable to load district map boundaries right now. Please try again shortly.';
    const err = new Error(message);
    err.status = response.status;
    err.data = data;
    throw err;
  }

  return data;
}

/**
 * Fetches simplified India district GeoJSON features, LGD metadata, and state borders.
 */
export async function fetchMapBoundariesApi(options = {}) {
  const data = await fetchJsonWithAbort(`${API_BASE}/api/map/boundaries`, {
    timeoutMs: 25000,
    ...options,
  });

  if (data?.type !== 'FeatureCollection' || !Array.isArray(data?.features)) {
    const err = new Error('Received invalid district boundary data from the map service.');
    err.status = 502;
    throw err;
  }

  return data;
}

/**
 * Fetches optional live verified map overlays (`CitizenReport`, `GovernmentAlert`, `RiskAssessment`).
 */
export async function fetchMapLayersApi(options = {}) {
  const data = await fetchJsonWithAbort(`${API_BASE}/api/map/layers`, {
    timeoutMs: 10000,
    ...options,
  });

  if (data?.type !== 'FeatureCollection' || !Array.isArray(data?.features)) {
    return { type: 'FeatureCollection', metadata: { totalFeatures: 0 }, features: [] };
  }

  return data;
}
