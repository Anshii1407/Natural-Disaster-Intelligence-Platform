/**
 * HTTP client for the NDIP FastAPI Flood Prediction service.
 *
 * Uses configurable environment variables:
 *   - AI_SERVICE_URL (default: http://localhost:8000)
 *   - AI_SERVICE_TIMEOUT_MS (default: 5000)
 */

const DEFAULT_AI_SERVICE_URL = 'http://localhost:8000';
const DEFAULT_AI_SERVICE_TIMEOUT_MS = 5000;

export class AiServiceError extends Error {
  constructor(message, { statusCode = 502, errorCode = 'AI_SERVICE_ERROR' } = {}) {
    super(message);
    this.name = 'AiServiceError';
    this.statusCode = statusCode;
    this.errorCode = errorCode;
  }
}

export const getAiServiceConfig = () => {
  const rawUrl = (process.env.AI_SERVICE_URL || DEFAULT_AI_SERVICE_URL).trim();
  let parsedUrl;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw new AiServiceError('Flood prediction AI service configuration is invalid.', {
      statusCode: 500,
      errorCode: 'AI_SERVICE_MISCONFIGURED',
    });
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new AiServiceError('Flood prediction AI service configuration is invalid.', {
      statusCode: 500,
      errorCode: 'AI_SERVICE_MISCONFIGURED',
    });
  }

  const baseUrl = rawUrl.replace(/\/+$/, '');
  const rawTimeout = process.env.AI_SERVICE_TIMEOUT_MS;
  let timeoutMs = DEFAULT_AI_SERVICE_TIMEOUT_MS;
  if (rawTimeout !== undefined && String(rawTimeout).trim() !== '') {
    const parsedTimeout = Number(rawTimeout);
    if (!Number.isInteger(parsedTimeout) || parsedTimeout <= 0) {
      throw new AiServiceError('Flood prediction AI service timeout configuration is invalid.', {
        statusCode: 500,
        errorCode: 'AI_SERVICE_MISCONFIGURED',
      });
    }
    timeoutMs = parsedTimeout;
  }

  return { baseUrl, timeoutMs };
};

const validateAiResponsePayload = (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return false;
  }
  const {
    prediction,
    model_score: modelScore,
    prediction_threshold: threshold,
    model_identifier: modelIdentifier,
    validation_status: validationStatus,
    risk_interpretation: riskInterpretation,
  } = data;

  if (typeof validationStatus !== 'string' || validationStatus.trim() === '') return false;
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold <= 0 || threshold >= 1) {
    return false;
  }
  if (typeof modelIdentifier !== 'string' || modelIdentifier.trim() === '') return false;
  if (typeof riskInterpretation !== 'string' || riskInterpretation.trim() === '') return false;

  if (validationStatus === 'OUT_OF_DISTRIBUTION') {
    if (prediction !== null && prediction !== undefined) return false;
    if (modelScore !== null && modelScore !== undefined) return false;
    return true;
  }

  if (prediction !== 0 && prediction !== 1) return false;
  if (typeof modelScore !== 'number' || !Number.isFinite(modelScore) || modelScore < 0 || modelScore > 1) {
    return false;
  }

  return true;
};

/**
 * Sends a validated 8-field district-day payload to FastAPI POST /api/v1/flood/predict.
 */
export const predictFloodWithAiService = async (payload, { fetchImpl = globalThis.fetch } = {}) => {
  if (typeof fetchImpl !== 'function') {
    throw new AiServiceError('HTTP fetch implementation is unavailable in the Node runtime.', {
      statusCode: 500,
      errorCode: 'AI_CLIENT_UNAVAILABLE',
    });
  }

  const { baseUrl, timeoutMs } = getAiServiceConfig();
  const endpoint = `${baseUrl}/api/v1/flood/predict`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    if (err && (err.name === 'AbortError' || err.code === 'ABORT_ERR')) {
      throw new AiServiceError('Flood prediction AI service timed out.', {
        statusCode: 504,
        errorCode: 'AI_SERVICE_TIMEOUT',
      });
    }
    throw new AiServiceError('Flood prediction AI service is currently unavailable.', {
      statusCode: 503,
      errorCode: 'AI_SERVICE_UNAVAILABLE',
    });
  } finally {
    clearTimeout(timer);
  }

  let body;
  try {
    body = await response.json();
  } catch {
    throw new AiServiceError('Received malformed non-JSON response from flood prediction AI service.', {
      statusCode: 502,
      errorCode: 'AI_MALFORMED_RESPONSE',
    });
  }

  if (!response.ok) {
    if (response.status === 503) {
      throw new AiServiceError('Flood prediction model is currently unavailable.', {
        statusCode: 503,
        errorCode: 'AI_MODEL_UNAVAILABLE',
      });
    }
    if (response.status === 400 || response.status === 422) {
      throw new AiServiceError('Flood prediction input rejected by AI validation.', {
        statusCode: 422,
        errorCode: 'AI_VALIDATION_ERROR',
      });
    }
    throw new AiServiceError('Flood prediction AI service returned an unexpected error.', {
      statusCode: 502,
      errorCode: 'AI_UPSTREAM_ERROR',
    });
  }

  if (!validateAiResponsePayload(body)) {
    throw new AiServiceError('Received malformed response schema from flood prediction AI service.', {
      statusCode: 502,
      errorCode: 'AI_MALFORMED_RESPONSE',
    });
  }

  return {
    prediction: body.prediction,
    model_score: body.model_score,
    prediction_threshold: body.prediction_threshold,
    model_identifier: body.model_identifier,
    validation_status: body.validation_status,
    risk_interpretation: body.risk_interpretation,
  };
};

const validateAiRainfallPayload = (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return false;
  }
  if (typeof data.district_name !== 'string' || typeof data.state_name !== 'string') {
    return false;
  }
  if (typeof data.assessment_date !== 'string' || typeof data.coverage_status !== 'string') {
    return false;
  }
  if (typeof data.suitable_for_model !== 'boolean') {
    return false;
  }
  if (!data.calculated_features || typeof data.calculated_features !== 'object') {
    return false;
  }
  if (!data.data_source || typeof data.data_source !== 'object') {
    return false;
  }
  return true;
};

/**
 * Fetches automatically extracted district rainfall observations & pre-event features
 * from FastAPI GET /api/v1/rainfall/district.
 */
export const fetchDistrictRainfallWithAiService = async (
  query,
  { fetchImpl = globalThis.fetch } = {}
) => {
  if (typeof fetchImpl !== 'function') {
    throw new AiServiceError('HTTP fetch implementation is unavailable in the Node runtime.', {
      statusCode: 500,
      errorCode: 'AI_CLIENT_UNAVAILABLE',
    });
  }

  const { baseUrl, timeoutMs } = getAiServiceConfig();
  const effectiveTimeoutMs = Math.max(timeoutMs, 15000);
  const searchParams = new URLSearchParams();
  searchParams.set('district_lgd_code', String(query.district_lgd_code));
  if (query.state_code) {
    searchParams.set('state_code', String(query.state_code));
  }
  if (query.assessment_date) {
    searchParams.set('assessment_date', String(query.assessment_date));
  }
  if (query.source) {
    searchParams.set('source', String(query.source));
  }

  const endpoint = `${baseUrl}/api/v1/rainfall/district?${searchParams.toString()}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs);

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
  } catch (err) {
    if (err && (err.name === 'AbortError' || err.code === 'ABORT_ERR')) {
      throw new AiServiceError('Automated rainfall retrieval timed out.', {
        statusCode: 504,
        errorCode: 'AI_SERVICE_TIMEOUT',
      });
    }
    throw new AiServiceError('Rainfall data service is currently unavailable.', {
      statusCode: 503,
      errorCode: 'AI_SERVICE_UNAVAILABLE',
    });
  } finally {
    clearTimeout(timer);
  }

  let body;
  try {
    body = await response.json();
  } catch {
    throw new AiServiceError('Received malformed non-JSON response from rainfall data service.', {
      statusCode: 502,
      errorCode: 'AI_MALFORMED_RESPONSE',
    });
  }

  if (!response.ok) {
    if (response.status === 404) {
      if (body?.detail === 'Not Found') {
        throw new AiServiceError(
          'The automated rainfall retrieval endpoint is unavailable on the AI service. Restart the AI service so the latest endpoints are active.',
          { statusCode: 502, errorCode: 'AI_ENDPOINT_UNAVAILABLE' }
        );
      }
      throw new AiServiceError(
        'Selected district could not be matched in verified administrative records.',
        { statusCode: 404, errorCode: 'DISTRICT_NOT_FOUND' }
      );
    }
    if (response.status === 400 || response.status === 422) {
      throw new AiServiceError(
        'Invalid district or assessment date selection. Please check the selected district and date.',
        { statusCode: 422, errorCode: 'AI_VALIDATION_ERROR' }
      );
    }
    if (response.status === 503) {
      throw new AiServiceError(
        'The external rainfall data source is temporarily unavailable. Please try again shortly.',
        { statusCode: 503, errorCode: 'RAINFALL_SOURCE_UNAVAILABLE' }
      );
    }
    throw new AiServiceError('Rainfall data service returned an unexpected error.', {
      statusCode: 502,
      errorCode: 'AI_UPSTREAM_ERROR',
    });
  }

  if (!validateAiRainfallPayload(body)) {
    throw new AiServiceError('Received malformed rainfall response schema from AI service.', {
      statusCode: 502,
      errorCode: 'AI_MALFORMED_RESPONSE',
    });
  }

  return body;
};

const validateAssam48hResponsePayload = (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (typeof data.district_lgd_code !== 'string' || typeof data.district_name !== 'string') return false;
  if (typeof data.prediction_status !== 'string' || typeof data.alert_category !== 'string') return false;
  if (typeof data.prediction_timestamp !== 'string' || typeof data.model_version !== 'string') return false;
  if (!data.forecast_window || typeof data.forecast_window !== 'object') return false;
  if (typeof data.resolution_disclaimer !== 'string' || data.resolution_disclaimer.trim() === '') return false;
  if (
    typeof data.alert_threshold !== 'number' ||
    !Number.isFinite(data.alert_threshold) ||
    data.alert_threshold <= 0 ||
    data.alert_threshold >= 1
  ) {
    return false;
  }
  if (!Array.isArray(data.missing_data_warnings)) return false;

  if (data.prediction_status === 'VALID') {
    if (
      typeof data.flood_risk_score !== 'number' ||
      !Number.isFinite(data.flood_risk_score) ||
      data.flood_risk_score < 0 ||
      data.flood_risk_score > 1
    ) {
      return false;
    }
    return data.alert_category === 'FLOOD_WARNING' || data.alert_category === 'LOW_RISK';
  }

  return data.flood_risk_score === null && data.alert_category === 'UNAVAILABLE';
};

const callAssam48hAiEndpoint = async (
  path,
  { method = 'POST', payload = null, minTimeoutMs = 5000, fetchImpl = globalThis.fetch } = {}
) => {
  if (typeof fetchImpl !== 'function') {
    throw new AiServiceError('HTTP fetch implementation is unavailable in the Node runtime.', {
      statusCode: 500,
      errorCode: 'AI_CLIENT_UNAVAILABLE',
    });
  }

  const { baseUrl, timeoutMs } = getAiServiceConfig();
  const effectiveTimeoutMs = Math.max(timeoutMs, minTimeoutMs);
  const endpoint = `${baseUrl}${path}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs);

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method,
      headers: {
        ...(payload ? { 'Content-Type': 'application/json' } : {}),
        Accept: 'application/json',
      },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
      signal: controller.signal,
    });
  } catch (err) {
    if (err && (err.name === 'AbortError' || err.code === 'ABORT_ERR')) {
      throw new AiServiceError('Assam 48-hour flood early-warning AI service timed out.', {
        statusCode: 504,
        errorCode: 'AI_SERVICE_TIMEOUT',
      });
    }
    throw new AiServiceError('Assam 48-hour flood early-warning AI service is currently unavailable.', {
      statusCode: 503,
      errorCode: 'AI_SERVICE_UNAVAILABLE',
    });
  } finally {
    clearTimeout(timer);
  }

  let body;
  try {
    body = await response.json();
  } catch {
    throw new AiServiceError('Received malformed non-JSON response from Assam 48-hour AI service.', {
      statusCode: 502,
      errorCode: 'AI_MALFORMED_RESPONSE',
    });
  }

  if (!response.ok) {
    if (response.status === 503) {
      throw new AiServiceError('Assam 48-hour flood early-warning model or upstream source is currently unavailable.', {
        statusCode: 503,
        errorCode: 'AI_MODEL_UNAVAILABLE',
      });
    }
    if (response.status === 400 || response.status === 422) {
      throw new AiServiceError('Assam 48-hour prediction input rejected by AI validation.', {
        statusCode: 422,
        errorCode: 'AI_VALIDATION_ERROR',
      });
    }
    throw new AiServiceError('Assam 48-hour flood AI service returned an unexpected error.', {
      statusCode: 502,
      errorCode: 'AI_UPSTREAM_ERROR',
    });
  }

  return body;
};

export const predictAssam48hWithAiService = async (payload, { fetchImpl = globalThis.fetch } = {}) => {
  const body = await callAssam48hAiEndpoint('/api/v1/flood/assam-48h/predict', {
    method: 'POST',
    payload,
    fetchImpl,
  });
  if (!validateAssam48hResponsePayload(body)) {
    throw new AiServiceError('Received malformed Assam 48-hour prediction response from AI service.', {
      statusCode: 502,
      errorCode: 'AI_MALFORMED_RESPONSE',
    });
  }
  return body;
};

export const assessAssam48hWithAiService = async (payload, { fetchImpl = globalThis.fetch } = {}) => {
  const body = await callAssam48hAiEndpoint('/api/v1/flood/assam-48h/assess', {
    method: 'POST',
    payload,
    minTimeoutMs: 15000,
    fetchImpl,
  });
  if (!validateAssam48hResponsePayload(body)) {
    throw new AiServiceError('Received malformed Assam 48-hour assessment response from AI service.', {
      statusCode: 502,
      errorCode: 'AI_MALFORMED_RESPONSE',
    });
  }
  return body;
};

export const fetchAssam48hModelInfoWithAiService = async ({ fetchImpl = globalThis.fetch } = {}) => {
  const body = await callAssam48hAiEndpoint('/api/v1/flood/assam-48h/model-info', {
    method: 'GET',
    fetchImpl,
  });
  if (!body || typeof body !== 'object' || typeof body.model_version !== 'string') {
    throw new AiServiceError('Received malformed Assam 48-hour model metadata from AI service.', {
      statusCode: 502,
      errorCode: 'AI_MALFORMED_RESPONSE',
    });
  }
  return body;
};
