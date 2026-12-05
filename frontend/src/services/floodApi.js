/**
 * Flood Risk Assessment Frontend API Service
 *
 * Calls ONLY the Node.js backend gateway (`POST /api/flood/predict`),
 * never calling the AI service directly.
 */

const API_BASE = (import.meta.env?.VITE_BACKEND_URL || 'http://localhost:5000').replace(/\/+$/, '');
const DEFAULT_CLIENT_TIMEOUT_MS = 10000;

function toUserFriendlyErrorMessage(status, rawMessage, errorCode = null) {
  if (status === 401) {
    return 'Your session has expired or you are not signed in. Please sign in again to continue.';
  }
  if (status === 403) {
    return 'Access restricted. Please sign in with an authorized official account to run flood assessments.';
  }
  if (status === 404) {
    if (errorCode === 'Endpoint Not Found') {
      return 'The requested flood assessment endpoint is unavailable on the running backend server. Please restart the backend server so the latest routes are active.';
    }
    return 'The selected district could not be matched in our administrative directory. Please choose a valid district.';
  }
  if (status === 502) {
    return 'The flood assessment service returned an incomplete response. Please try again in a few moments.';
  }
  if (status === 503) {
    return 'The flood assessment or rainfall data service is temporarily unavailable. Please try again in a few moments.';
  }
  if (status === 504) {
    return 'The flood assessment took too long to respond. Please try again.';
  }
  if (rawMessage) {
    const cleaned = String(rawMessage)
      .replace(/pre_event_rainfall_prev_1d_mm/g, 'Last 1 Day rainfall')
      .replace(/pre_event_rainfall_prev_3d_mm/g, 'Last 3 Days rainfall')
      .replace(/pre_event_rainfall_prev_5d_mm/g, 'Last 5 Days rainfall')
      .replace(/pre_event_rainfall_prev_7d_mm/g, 'Last 7 Days rainfall')
      .replace(/pre_event_rainfall_prev_10d_mm/g, 'Last 10 Days rainfall')
      .replace(/assessment_date/g, 'Assessment Date')
      .replace(/event_month/g, 'Assessment Month')
      .replace(/state_code/g, 'State')
      .replace(/district_lgd_code/g, 'District');
    if (/traceback|syntaxerror|typeerror|econnrefused|127\.0\.0\.1|localhost:\d+/i.test(cleaned)) {
      return 'Unable to complete the flood risk assessment right now. Please try again shortly.';
    }
    return cleaned;
  }
  return 'Unable to complete the flood risk assessment right now. Please review your entries and try again.';
}

/**
 * Calls `POST /api/flood/predict` with Bearer JWT authentication.
 *
 * @param {Object} payload - Validated 8-field flood input object
 * @param {string} token - JWT Bearer token from AuthContext
 * @param {Object} [options] - Optional { fetchImpl, timeoutMs }
 * @returns {Promise<{ success: boolean, data: Object, input: Object }>}
 */
export async function predictFloodApi(
  payload,
  token,
  { fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_CLIENT_TIMEOUT_MS, signal = null } = {}
) {
  if (!token) {
    const authErr = new Error('Please sign in with an authorized official account to run a flood risk assessment.');
    authErr.status = 401;
    throw authErr;
  }

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort();
  };

  if (signal) {
    if (signal.aborted) {
      const abortErr = new Error('Flood assessment request was cancelled.');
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
    response = await fetchImpl(`${API_BASE}/api/flood/predict`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    if (signal?.aborted) {
      const abortErr = new Error('Flood assessment request was cancelled.');
      abortErr.name = 'AbortError';
      abortErr.isCallerAbort = true;
      throw abortErr;
    }
    if (timedOut || (err && err.name === 'AbortError')) {
      const timeoutErr = new Error('The flood assessment took too long to respond. Please try again.');
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    const netErr = new Error('Unable to reach the flood assessment service right now. Please check your connection and try again.');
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
    // Non-JSON error body
  }

  if (!response.ok) {
    const rawMsg = data?.message || data?.error || null;
    const message = toUserFriendlyErrorMessage(response.status, rawMsg, data?.error || null);

    const err = new Error(message);
    err.status = response.status;
    err.data = data;
    throw err;
  }

  if (!data?.success || !data?.data) {
    const malformedErr = new Error('Unable to read the assessment result due to an unexpected response from the service.');
    malformedErr.status = 502;
    throw malformedErr;
  }

  return data;
}

/**
 * Calls `GET /api/flood/rainfall` with Bearer JWT authentication to retrieve
 * district-level observations and strictly pre-event rainfall features.
 */
export async function fetchDistrictRainfallApi(
  { district_lgd_code, state_code, assessment_date },
  token,
  { fetchImpl = globalThis.fetch, timeoutMs = 18000 } = {}
) {
  if (!token) {
    const authErr = new Error('Please sign in with an authorized official account to retrieve rainfall data.');
    authErr.status = 401;
    throw authErr;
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
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetchImpl(`${API_BASE}/api/flood/rainfall?${params.toString()}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      signal: controller.signal,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      const timeoutErr = new Error('Automated rainfall retrieval took too long to respond. Please try again.');
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    const netErr = new Error('Unable to reach the rainfall service right now. Please check your connection and try again.');
    netErr.status = 0;
    throw netErr;
  } finally {
    clearTimeout(timer);
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    // Non-JSON error body
  }

  if (!response.ok) {
    const rawMsg = data?.message || data?.error || null;
    const message = toUserFriendlyErrorMessage(response.status, rawMsg, data?.error || null);

    const err = new Error(message);
    err.status = response.status;
    err.data = data;
    throw err;
  }

  if (!data?.success || !data?.data) {
    const malformedErr = new Error('Unable to read rainfall data due to an unexpected response from the service.');
    malformedErr.status = 502;
    throw malformedErr;
  }

  return data;
}

/**
 * Calls `POST /api/flood/assam-48h/assess` with Bearer JWT authentication to run
 * the `assam_binary_48h_v1` next-two-calendar-day flood early-warning assessment.
 */
export async function assessAssam48hApi(
  { district_lgd_code, state_code, prediction_date },
  token,
  { fetchImpl = globalThis.fetch, timeoutMs = 18000, signal = null } = {}
) {
  if (!token) {
    const authErr = new Error('Please sign in with an authorized official account to run Assam 48-hour early-warning assessments.');
    authErr.status = 401;
    throw authErr;
  }

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort();
  };

  if (signal) {
    if (signal.aborted) {
      const abortErr = new Error('Assam 48-hour assessment request was cancelled.');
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
    response = await fetchImpl(`${API_BASE}/api/flood/assam-48h/assess`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        district_lgd_code: String(district_lgd_code),
        ...(state_code ? { state_code: String(state_code) } : {}),
        ...(prediction_date ? { prediction_date: String(prediction_date) } : {}),
      }),
      signal: controller.signal,
    });
  } catch (err) {
    if (signal?.aborted) {
      const abortErr = new Error('Assam 48-hour assessment request was cancelled.');
      abortErr.name = 'AbortError';
      abortErr.isCallerAbort = true;
      throw abortErr;
    }
    if (timedOut || (err && err.name === 'AbortError')) {
      const timeoutErr = new Error('Assam 48-hour assessment took too long to respond. Please try again.');
      timeoutErr.status = 504;
      throw timeoutErr;
    }
    const netErr = new Error('Unable to reach the flood early-warning service right now. Please check your connection and try again.');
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
    // Non-JSON error body
  }

  if (!response.ok) {
    const rawMsg = data?.message || data?.error || null;
    const message = toUserFriendlyErrorMessage(response.status, rawMsg, data?.error || null);
    const err = new Error(message);
    err.status = response.status;
    err.data = data;
    throw err;
  }

  if (!data?.success || !data?.data) {
    const malformedErr = new Error('Unable to read Assam 48-hour assessment response.');
    malformedErr.status = 502;
    throw malformedErr;
  }

  return data;
}
