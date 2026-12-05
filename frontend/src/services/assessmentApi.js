/**
 * Risk Assessment Overview Frontend API Service
 *
 * Calls ONLY the Node.js backend gateway (`GET /api/assessment/rainfall`),
 * never calling Open-Meteo or the FastAPI AI service directly.
 */

const API_BASE = (import.meta.env?.VITE_BACKEND_URL || 'http://localhost:5000').replace(/\/+$/, '');
const DEFAULT_RAINFALL_TIMEOUT_MS = 18000;

function toFriendlyRainfallErrorMessage(status, rawMessage, errorCode = null) {
  if (status === 404) {
    if (errorCode === 'Endpoint Not Found') {
      return 'The automated rainfall endpoint is unavailable on the running backend server. Please restart the backend server so the latest routes are active.';
    }
    return 'The selected district could not be matched in our administrative directory.';
  }
  if (status === 400 || status === 422) {
    return 'Unable to retrieve rainfall for the selected district and date. Please check your selection.';
  }
  if (status === 502) {
    return 'The rainfall data service returned an incomplete response. Please try again shortly.';
  }
  if (status === 503) {
    return 'The rainfall data service is temporarily unavailable. Please try again in a few moments.';
  }
  if (status === 504) {
    return 'The rainfall data request took too long to respond. Please try again.';
  }
  if (rawMessage) {
    const cleaned = String(rawMessage)
      .replace(/district_lgd_code/g, 'District')
      .replace(/state_code/g, 'State')
      .replace(/assessment_date/g, 'Assessment Date');
    if (/traceback|syntaxerror|typeerror|econnrefused|127\.0\.0\.1|localhost:\d+|imd_api_key/i.test(cleaned)) {
      return 'Unable to retrieve rainfall data for this district right now. Please try again shortly.';
    }
    return cleaned;
  }
  return 'Unable to retrieve rainfall data for this district right now.';
}

/**
 * Fetches automatically retrieved district rainfall data via `GET /api/assessment/rainfall`.
 */
export async function fetchAssessmentDistrictRainfallApi(
  { district_lgd_code, state_code, assessment_date },
  {
    token = null,
    fetchImpl = globalThis.fetch,
    timeoutMs = DEFAULT_RAINFALL_TIMEOUT_MS,
    signal = null,
  } = {}
) {
  if (!district_lgd_code) {
    const err = new Error('Please select a district to retrieve rainfall data.');
    err.status = 400;
    throw err;
  }

  const params = new URLSearchParams();
  params.set('district_lgd_code', String(district_lgd_code));
  if (state_code) {
    params.set('state_code', String(state_code));
  }
  if (assessment_date) {
    params.set('assessment_date', String(assessment_date));
  }

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort();
  };

  if (signal) {
    if (signal.aborted) {
      const abortErr = new Error('Rainfall request was superseded.');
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
    const headers = { Accept: 'application/json' };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    response = await fetchImpl(`${API_BASE}/api/assessment/rainfall?${params.toString()}`, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
  } catch (err) {
    if (signal?.aborted) {
      const abortErr = new Error('Rainfall request was superseded.');
      abortErr.name = 'AbortError';
      abortErr.isCallerAbort = true;
      throw abortErr;
    }
    if (timedOut || (err && err.name === 'AbortError')) {
      const timeoutErr = new Error('The rainfall data request took too long to respond. Please try again.');
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    const netErr = new Error('Unable to reach the rainfall data service. Please verify your connection and retry.');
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
    // Non-JSON error response
  }

  if (!response.ok) {
    const err = new Error(
      toFriendlyRainfallErrorMessage(
        response.status,
        data?.message || data?.error || null,
        data?.error || null
      )
    );
    err.status = response.status;
    err.data = data;
    throw err;
  }

  if (!data?.success || !data?.data) {
    const malformedErr = new Error('Received an incomplete rainfall response from the service.');
    malformedErr.status = 502;
    throw malformedErr;
  }

  return data;
}
