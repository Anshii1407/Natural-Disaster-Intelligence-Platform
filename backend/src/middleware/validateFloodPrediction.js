/**
 * Strict request validation middleware for POST /api/flood/predict.
 *
 * Enforces exact 8-field schema matching ai-service `FloodRiskPredictor`,
 * rejecting missing, non-finite, negative, or non-monotonic rainfall values,
 * invalid event_month / state_code / district_lgd_code, and unknown extra fields.
 */

export const RAINFALL_FIELDS = [
  'pre_event_rainfall_prev_1d_mm',
  'pre_event_rainfall_prev_3d_mm',
  'pre_event_rainfall_prev_5d_mm',
  'pre_event_rainfall_prev_7d_mm',
  'pre_event_rainfall_prev_10d_mm',
];

export const CATEGORICAL_FIELDS = [
  'event_month',
  'state_code',
  'district_lgd_code',
];

export const EXPECTED_FLOOD_INPUT_FIELDS = [...RAINFALL_FIELDS, ...CATEGORICAL_FIELDS];
const EXPECTED_FIELD_SET = new Set(EXPECTED_FLOOD_INPUT_FIELDS);
const CUMULATIVE_MONOTONICITY_TOLERANCE_MM = 0.02;

const isMissing = (val) => {
  if (val === undefined || val === null) return true;
  if (typeof val === 'string' && val.trim() === '') return true;
  return false;
};

const parseRainfallValue = (val, fieldName, errors) => {
  if (isMissing(val)) {
    errors.push(`Missing rainfall value for '${fieldName}'. Missing rainfall is never replaced with zero.`);
    return null;
  }
  if (typeof val === 'boolean' || typeof val === 'object') {
    errors.push(`Invalid type for '${fieldName}'; expected a finite non-negative number.`);
    return null;
  }
  const num = typeof val === 'number' ? val : Number(String(val).trim());
  if (!Number.isFinite(num)) {
    errors.push(`Invalid non-finite rainfall value for '${fieldName}'.`);
    return null;
  }
  if (num < 0) {
    errors.push(`Negative rainfall value for '${fieldName}': ${num}.`);
    return null;
  }
  return num;
};

const parsePositiveIntCode = (val, fieldName, { min = 1, max = null } = {}, errors) => {
  if (isMissing(val)) {
    errors.push(`Missing required identifier '${fieldName}'.`);
    return null;
  }
  if (typeof val === 'boolean' || typeof val === 'object') {
    errors.push(`Invalid type for '${fieldName}'; expected a positive integer.`);
    return null;
  }

  let intVal;
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || !Number.isInteger(val)) {
      errors.push(`Identifier '${fieldName}' must be an integer.`);
      return null;
    }
    intVal = val;
  } else if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!/^\d+$/.test(trimmed)) {
      errors.push(`Identifier '${fieldName}' must be a positive integer string.`);
      return null;
    }
    intVal = Number.parseInt(trimmed, 10);
  } else {
    errors.push(`Unsupported type for '${fieldName}'.`);
    return null;
  }

  if (intVal < min || (max !== null && intVal > max)) {
    const bounds = max !== null ? `[${min}, ${max}]` : `>= ${min}`;
    errors.push(`Value ${intVal} for '${fieldName}' is outside valid range ${bounds}.`);
    return null;
  }

  return String(intVal);
};

export const validateFloodPredictionRequest = (req, res, next) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({
      success: false,
      error: 'Validation Error',
      message: 'Request body must be a JSON object containing the 8 required flood prediction fields.',
    });
  }

  const extraFields = Object.keys(body).filter((k) => !EXPECTED_FIELD_SET.has(k));
  if (extraFields.length > 0) {
    return res.status(400).json({
      success: false,
      error: 'Validation Error',
      message: `Unexpected field(s) in request body: ${extraFields.join(', ')}.`,
      unexpectedFields: extraFields,
    });
  }

  const errors = [];
  const sanitized = {};

  for (const field of RAINFALL_FIELDS) {
    const parsed = parseRainfallValue(body[field], field, errors);
    if (parsed !== null) {
      sanitized[field] = parsed;
    }
  }

  // Enforce cumulative window monotonicity once all 5 rainfall fields are valid numbers
  if (errors.length === 0) {
    for (let i = 0; i < RAINFALL_FIELDS.length - 1; i += 1) {
      const prevField = RAINFALL_FIELDS[i];
      const nextField = RAINFALL_FIELDS[i + 1];
      if (sanitized[nextField] + CUMULATIVE_MONOTONICITY_TOLERANCE_MM < sanitized[prevField]) {
        errors.push(
          `Inconsistent cumulative rainfall windows: '${nextField}' (${sanitized[nextField]}) < '${prevField}' (${sanitized[prevField]}).`
        );
      }
    }
  }

  const parsedMonth = parsePositiveIntCode(body.event_month, 'event_month', { min: 1, max: 12 }, errors);
  if (parsedMonth !== null) sanitized.event_month = parsedMonth;

  const parsedState = parsePositiveIntCode(body.state_code, 'state_code', { min: 1 }, errors);
  if (parsedState !== null) sanitized.state_code = parsedState;

  const parsedDistrict = parsePositiveIntCode(body.district_lgd_code, 'district_lgd_code', { min: 1 }, errors);
  if (parsedDistrict !== null) sanitized.district_lgd_code = parsedDistrict;

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      error: 'Validation Error',
      message: errors[0],
      details: errors,
    });
  }

  req.validatedFloodInput = sanitized;
  return next();
};

const VALID_RAINFALL_SOURCES = new Set(['auto', 'open_meteo', 'imd_api', 'imd_netcdf']);

/**
 * Validates query parameters for GET /api/flood/rainfall.
 */
export const validateDistrictRainfallQuery = (req, res, next) => {
  const query = req.query || {};
  const errors = [];
  const sanitized = {};

  const parsedDistrict = parsePositiveIntCode(
    query.district_lgd_code,
    'district_lgd_code',
    { min: 1 },
    errors
  );
  if (parsedDistrict !== null) {
    sanitized.district_lgd_code = parsedDistrict;
  }

  if (query.state_code !== undefined && String(query.state_code).trim() !== '') {
    const parsedState = parsePositiveIntCode(
      query.state_code,
      'state_code',
      { min: 1 },
      errors
    );
    if (parsedState !== null) {
      sanitized.state_code = parsedState;
    }
  }

  if (query.assessment_date !== undefined && String(query.assessment_date).trim() !== '') {
    const rawDate = String(query.assessment_date).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
      errors.push("Invalid 'assessment_date'. Expected YYYY-MM-DD format.");
    } else {
      const [yStr, mStr, dStr] = rawDate.split('-');
      const y = Number.parseInt(yStr, 10);
      const m = Number.parseInt(mStr, 10);
      const d = Number.parseInt(dStr, 10);
      const dt = new Date(Date.UTC(y, m - 1, d));
      if (
        dt.getUTCFullYear() !== y ||
        dt.getUTCMonth() + 1 !== m ||
        dt.getUTCDate() !== d
      ) {
        errors.push(`Invalid calendar date '${rawDate}' for 'assessment_date'.`);
      } else {
        // Compute current IST calendar date (UTC+05:30)
        const istTodayStr = new Date(Date.now() + 5.5 * 3600 * 1000)
          .toISOString()
          .slice(0, 10);
        if (rawDate > istTodayStr) {
          errors.push(`assessment_date '${rawDate}' cannot be in the future (IST today: ${istTodayStr}).`);
        } else {
          sanitized.assessment_date = rawDate;
        }
      }
    }
  }

  if (query.source !== undefined && String(query.source).trim() !== '') {
    const src = String(query.source).trim().toLowerCase();
    if (!VALID_RAINFALL_SOURCES.has(src)) {
      errors.push(`Unsupported rainfall source '${src}'.`);
    } else {
      sanitized.source = src;
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      error: 'Validation Error',
      message: errors[0],
      details: errors,
    });
  }

  req.validatedRainfallQuery = sanitized;
  return next();
};

const ASSAM_48H_RAINFALL_FIELDS = [
  'rainfall_prev_1d_mm',
  'rainfall_prev_3d_mm',
  'rainfall_prev_5d_mm',
  'rainfall_prev_7d_mm',
];

const ASSAM_48H_NULLABLE_NUMERIC_FIELDS = [
  ...ASSAM_48H_RAINFALL_FIELDS,
  'latest_riverlevel_max_m',
  'latest_riverlevel_mean_m',
  'min_margin_to_warning_m',
  'min_margin_to_danger_m',
  'max_stage_prev_3d_margin_to_warning_m',
  'riverlevel_change_1d_m',
  'riverlevel_change_3d_m',
];

const ASSAM_48H_NULLABLE_INT_FIELDS = [
  'district_thresholded_station_count',
  'stations_reporting_at_cutoff',
  'latest_riverlevel_lag_days',
];

const ASSAM_48H_ALLOWED_PREDICT_FIELDS = new Set([
  'district_lgd_code',
  'state_code',
  'district_name',
  'state_name',
  'prediction_date',
  'prediction_month',
  'season',
  ...ASSAM_48H_NULLABLE_NUMERIC_FIELDS,
  ...ASSAM_48H_NULLABLE_INT_FIELDS,
  'rainfall_source',
  'river_source',
  'rainfall_freshness',
  'river_freshness',
]);

const ASSAM_48H_ALLOWED_ASSESS_FIELDS = new Set([
  'district_lgd_code',
  'state_code',
  'prediction_date',
  'source',
]);

const parseOptionalDateYmd = (rawDate, fieldName, errors) => {
  if (isMissing(rawDate)) return undefined;
  const trimmed = String(rawDate).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    errors.push(`Invalid '${fieldName}'. Expected YYYY-MM-DD format.`);
    return null;
  }
  const [yStr, mStr, dStr] = trimmed.split('-');
  const y = Number.parseInt(yStr, 10);
  const m = Number.parseInt(mStr, 10);
  const d = Number.parseInt(dStr, 10);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
    errors.push(`Invalid calendar date '${trimmed}' for '${fieldName}'.`);
    return null;
  }
  const istTodayStr = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  if (trimmed > istTodayStr) {
    errors.push(`${fieldName} '${trimmed}' cannot be in the future (IST today: ${istTodayStr}).`);
    return null;
  }
  return trimmed;
};

/**
 * Validates JSON body for POST /api/flood/assam-48h/predict.
 * Preserves null/missing observation fields as null (never zero-filled).
 */
export const validateAssam48hPredictionRequest = (req, res, next) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({
      success: false,
      error: 'Validation Error',
      message: 'Request body must be a JSON object for Assam 48-hour flood prediction.',
    });
  }

  const extraFields = Object.keys(body).filter((k) => !ASSAM_48H_ALLOWED_PREDICT_FIELDS.has(k));
  if (extraFields.length > 0) {
    return res.status(400).json({
      success: false,
      error: 'Validation Error',
      message: `Unexpected field(s) in request body: ${extraFields.join(', ')}.`,
      unexpectedFields: extraFields,
    });
  }

  const errors = [];
  const sanitized = {};

  const parsedDistrict = parsePositiveIntCode(body.district_lgd_code, 'district_lgd_code', { min: 1 }, errors);
  if (parsedDistrict !== null) sanitized.district_lgd_code = parsedDistrict;

  if (!isMissing(body.state_code)) {
    const parsedState = parsePositiveIntCode(body.state_code, 'state_code', { min: 1 }, errors);
    if (parsedState !== null) sanitized.state_code = parsedState;
  }

  const parsedDate = parseOptionalDateYmd(body.prediction_date, 'prediction_date', errors);
  if (parsedDate) sanitized.prediction_date = parsedDate;

  if (body.prediction_month !== undefined && body.prediction_month !== null && body.prediction_month !== '') {
    const parsedMonth = parsePositiveIntCode(body.prediction_month, 'prediction_month', { min: 1, max: 12 }, errors);
    if (parsedMonth !== null) sanitized.prediction_month = Number.parseInt(parsedMonth, 10);
  }

  for (const field of ASSAM_48H_NULLABLE_NUMERIC_FIELDS) {
    const val = body[field];
    if (isMissing(val)) {
      sanitized[field] = null;
      continue;
    }
    if (typeof val === 'boolean' || typeof val === 'object') {
      errors.push(`Invalid type for '${field}'; expected a finite number or null.`);
      continue;
    }
    const num = typeof val === 'number' ? val : Number(String(val).trim());
    if (!Number.isFinite(num)) {
      errors.push(`Invalid non-finite value for '${field}'.`);
      continue;
    }
    if (ASSAM_48H_RAINFALL_FIELDS.includes(field) && num < 0) {
      errors.push(`Negative rainfall value for '${field}': ${num}.`);
      continue;
    }
    sanitized[field] = num;
  }

  for (const field of ASSAM_48H_NULLABLE_INT_FIELDS) {
    const val = body[field];
    if (isMissing(val)) {
      sanitized[field] = null;
      continue;
    }
    const parsed = parsePositiveIntCode(val, field, { min: 0 }, errors);
    if (parsed !== null) sanitized[field] = Number.parseInt(parsed, 10);
  }

  if (errors.length === 0) {
    const allRainPresent = ASSAM_48H_RAINFALL_FIELDS.every((f) => typeof sanitized[f] === 'number');
    if (allRainPresent) {
      for (let i = 0; i < ASSAM_48H_RAINFALL_FIELDS.length - 1; i += 1) {
        const prevF = ASSAM_48H_RAINFALL_FIELDS[i];
        const nextF = ASSAM_48H_RAINFALL_FIELDS[i + 1];
        if (sanitized[nextF] + CUMULATIVE_MONOTONICITY_TOLERANCE_MM < sanitized[prevF]) {
          errors.push(
            `Inconsistent cumulative rainfall windows: '${nextF}' (${sanitized[nextF]}) < '${prevF}' (${sanitized[prevF]}).`
          );
        }
      }
    }
  }

  for (const strField of ['district_name', 'state_name', 'season', 'rainfall_source', 'river_source', 'rainfall_freshness', 'river_freshness']) {
    if (body[strField] !== undefined && body[strField] !== null) {
      if (typeof body[strField] !== 'string') {
        errors.push(`Invalid type for '${strField}'; expected a string.`);
      } else if (body[strField].trim() !== '') {
        sanitized[strField] = body[strField].trim();
      }
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      error: 'Validation Error',
      message: errors[0],
      details: errors,
    });
  }

  req.validatedAssam48hInput = sanitized;
  return next();
};

/**
 * Validates JSON body for POST /api/flood/assam-48h/assess.
 */
export const validateAssam48hAssessRequest = (req, res, next) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({
      success: false,
      error: 'Validation Error',
      message: 'Request body must be a JSON object with district_lgd_code.',
    });
  }

  const extraFields = Object.keys(body).filter((k) => !ASSAM_48H_ALLOWED_ASSESS_FIELDS.has(k));
  if (extraFields.length > 0) {
    return res.status(400).json({
      success: false,
      error: 'Validation Error',
      message: `Unexpected field(s) in request body: ${extraFields.join(', ')}.`,
      unexpectedFields: extraFields,
    });
  }

  const errors = [];
  const sanitized = {};

  const parsedDistrict = parsePositiveIntCode(body.district_lgd_code, 'district_lgd_code', { min: 1 }, errors);
  if (parsedDistrict !== null) sanitized.district_lgd_code = parsedDistrict;

  if (!isMissing(body.state_code)) {
    const parsedState = parsePositiveIntCode(body.state_code, 'state_code', { min: 1 }, errors);
    if (parsedState !== null) sanitized.state_code = parsedState;
  }

  const parsedDate = parseOptionalDateYmd(body.prediction_date, 'prediction_date', errors);
  if (parsedDate) sanitized.prediction_date = parsedDate;

  if (!isMissing(body.source)) {
    const src = String(body.source).trim().toLowerCase();
    if (!VALID_RAINFALL_SOURCES.has(src)) {
      errors.push(`Unsupported rainfall source '${src}'.`);
    } else {
      sanitized.source = src;
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      error: 'Validation Error',
      message: errors[0],
      details: errors,
    });
  }

  req.validatedAssam48hAssessInput = sanitized;
  return next();
};
