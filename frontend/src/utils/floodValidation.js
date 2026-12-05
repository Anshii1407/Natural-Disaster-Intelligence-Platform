/**
 * Client-side validation matching backend `validateFloodPrediction.js`
 * and ai-service validation rules.
 *
 * Missing rainfall values are strictly rejected and never substituted with 0.
 */

export const RAINFALL_WINDOWS = [
  {
    key: 'pre_event_rainfall_prev_1d_mm',
    shortLabel: 'Last 1 Day',
    windowLabel: 'Past 24 Hours (mm)',
    description: 'Total rainfall recorded during the last 1 day before the assessment.',
  },
  {
    key: 'pre_event_rainfall_prev_3d_mm',
    shortLabel: 'Last 3 Days',
    windowLabel: 'Past 3 Days Total (mm)',
    description: 'Total rainfall over the last 3 days (includes Last 1 Day).',
  },
  {
    key: 'pre_event_rainfall_prev_5d_mm',
    shortLabel: 'Last 5 Days',
    windowLabel: 'Past 5 Days Total (mm)',
    description: 'Total rainfall over the last 5 days (includes Last 3 Days).',
  },
  {
    key: 'pre_event_rainfall_prev_7d_mm',
    shortLabel: 'Last 7 Days',
    windowLabel: 'Past 7 Days Total (mm)',
    description: 'Total rainfall over the last 7 days (includes Last 5 Days).',
  },
  {
    key: 'pre_event_rainfall_prev_10d_mm',
    shortLabel: 'Last 10 Days',
    windowLabel: 'Past 10 Days Total (mm)',
    description: 'Total rainfall over the last 10 days (includes Last 7 Days).',
  },
];

export const MONTH_OPTIONS = [
  { value: '1', label: 'January' },
  { value: '2', label: 'February' },
  { value: '3', label: 'March' },
  { value: '4', label: 'April' },
  { value: '5', label: 'May' },
  { value: '6', label: 'June' },
  { value: '7', label: 'July' },
  { value: '8', label: 'August' },
  { value: '9', label: 'September' },
  { value: '10', label: 'October' },
  { value: '11', label: 'November' },
  { value: '12', label: 'December' },
];

const CUMULATIVE_TOLERANCE_MM = 0.02;

function parseNonNegativeFinite(rawValue, label) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return {
      ok: false,
      error: `Please enter the ${label} rainfall amount (missing readings cannot be replaced with 0).`,
    };
  }
  if (typeof rawValue === 'boolean') {
    return { ok: false, error: `${label} rainfall must be entered as a number in mm.` };
  }
  const num = typeof rawValue === 'number' ? rawValue : Number(String(rawValue).trim());
  if (!Number.isFinite(num)) {
    return { ok: false, error: `Please enter a valid number for ${label} rainfall.` };
  }
  if (num < 0) {
    return { ok: false, error: `${label} rainfall cannot be less than 0 mm.` };
  }
  return { ok: true, value: num };
}

function parsePositiveIntString(rawValue, selectPrompt, invalidLabel, min = 1, max = null) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return { ok: false, error: selectPrompt };
  }
  const trimmed = String(rawValue).trim();
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: `Please select a valid ${invalidLabel}.` };
  }
  const parsed = Number.parseInt(trimmed, 10);
  if (parsed < min || (max !== null && parsed > max)) {
    const rangeText = max !== null ? `${min}–${max}` : `${min} or higher`;
    return { ok: false, error: `${invalidLabel} must be within ${rangeText}.` };
  }
  return { ok: true, value: String(parsed) };
}

/**
 * Validates the Flood Risk Assessment form state and builds the exact 8-field payload
 * expected by `POST /api/flood/predict`.
 */
export function validateFloodForm(formState) {
  const fieldErrors = {};
  const payload = {};
  let generalError = null;

  for (const win of RAINFALL_WINDOWS) {
    const res = parseNonNegativeFinite(formState?.[win.key], win.shortLabel);
    if (!res.ok) {
      fieldErrors[win.key] = res.error;
    } else {
      payload[win.key] = res.value;
    }
  }

  // Enforce cumulative window monotonicity (Last 1 Day <= Last 3 Days <= ... <= Last 10 Days)
  if (Object.keys(fieldErrors).length === 0) {
    for (let i = 0; i < RAINFALL_WINDOWS.length - 1; i += 1) {
      const prevWin = RAINFALL_WINDOWS[i];
      const nextWin = RAINFALL_WINDOWS[i + 1];
      if (payload[nextWin.key] + CUMULATIVE_TOLERANCE_MM < payload[prevWin.key]) {
        const msg = `${nextWin.shortLabel} (${payload[nextWin.key]} mm) must be at least as much as ${prevWin.shortLabel} (${payload[prevWin.key]} mm).`;
        fieldErrors[nextWin.key] = msg;
        if (!generalError) generalError = msg;
      }
    }
  }

  const monthRes = parsePositiveIntString(
    formState?.event_month,
    'Please select an Assessment Month.',
    'Assessment Month',
    1,
    12
  );
  if (!monthRes.ok) {
    fieldErrors.event_month = monthRes.error;
  } else {
    payload.event_month = Number.parseInt(monthRes.value, 10);
  }

  const stateRes = parsePositiveIntString(
    formState?.state_code,
    'Please select a State.',
    'State',
    1,
    null
  );
  if (!stateRes.ok) {
    fieldErrors.state_code = stateRes.error;
  } else {
    payload.state_code = stateRes.value;
  }

  const districtRes = parsePositiveIntString(
    formState?.district_lgd_code,
    'Please select a District.',
    'District',
    1,
    null
  );
  if (!districtRes.ok) {
    fieldErrors.district_lgd_code = districtRes.error;
  } else {
    payload.district_lgd_code = districtRes.value;
  }

  const isValid = Object.keys(fieldErrors).length === 0;
  if (!isValid && !generalError) {
    generalError = Object.values(fieldErrors)[0];
  }

  return {
    isValid,
    fieldErrors,
    generalError,
    payload: isValid ? payload : null,
  };
}

/**
 * Returns today's calendar date in India Standard Time (UTC+05:30) as YYYY-MM-DD.
 */
export function getLatestAssessmentDateIst(nowMs = Date.now()) {
  return new Date(nowMs + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * Validates the automated Phase 6 district flood severity assessment selection
 * (`state_code`, `district_lgd_code`, `assessment_date`).
 */
export function validateAssessmentSelection(selection, nowMs = Date.now()) {
  const fieldErrors = {};
  const cleaned = {};

  const stateRes = parsePositiveIntString(
    selection?.state_code,
    'Please select a State.',
    'State',
    1,
    null
  );
  if (!stateRes.ok) {
    fieldErrors.state_code = stateRes.error;
  } else {
    cleaned.state_code = stateRes.value;
  }

  const districtRes = parsePositiveIntString(
    selection?.district_lgd_code,
    'Please select a District.',
    'District',
    1,
    null
  );
  if (!districtRes.ok) {
    fieldErrors.district_lgd_code = districtRes.error;
  } else {
    cleaned.district_lgd_code = districtRes.value;
  }

  const rawDate = String(selection?.assessment_date || '').trim();
  const latestDate = getLatestAssessmentDateIst(nowMs);
  if (!rawDate) {
    fieldErrors.assessment_date = 'Please select an Assessment Date.';
  } else if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
    fieldErrors.assessment_date = 'Please enter a valid date (YYYY-MM-DD).';
  } else {
    const [yStr, mStr, dStr] = rawDate.split('-');
    const y = Number.parseInt(yStr, 10);
    const m = Number.parseInt(mStr, 10);
    const d = Number.parseInt(dStr, 10);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
      fieldErrors.assessment_date = 'Please enter a valid calendar date.';
    } else if (rawDate > latestDate) {
      fieldErrors.assessment_date = `Assessment Date cannot be later than today (${latestDate}).`;
    } else {
      cleaned.assessment_date = rawDate;
    }
  }

  const isValid = Object.keys(fieldErrors).length === 0;
  return {
    isValid,
    fieldErrors,
    generalError: isValid ? null : Object.values(fieldErrors)[0],
    selection: isValid ? cleaned : null,
  };
}

/**
 * Safely maps retrieved Phase 5/6 district rainfall response data into the exact
 * 8-field payload expected by `POST /api/flood/predict`.
 *
 * Refuses to proceed if `suitable_for_model` is false or any rainfall window is missing.
 */
export function prepareFloodModelInputFromRainfall(rainfallData, fallbackDistrict = null) {
  if (!rainfallData || typeof rainfallData !== 'object') {
    return {
      isReady: false,
      payload: null,
      reason: 'District rainfall data has not been retrieved yet.',
    };
  }

  if (!rainfallData.suitable_for_model) {
    let reason =
      'Complete 10-day pre-assessment rainfall data is required before running the AI flood severity model. Missing readings are never substituted with 0 mm.';
    if (rainfallData.coverage_status === 'UNMAPPED_BOUNDARY') {
      reason =
        'This district was formed after 2011 and lacks a boundary polygon in the GIS dataset, so automated gridded rainfall inputs cannot be generated for the AI model.';
    } else if (
      Array.isArray(rainfallData.missing_data_warnings) &&
      rainfallData.missing_data_warnings.length > 0
    ) {
      reason = rainfallData.missing_data_warnings[0];
    }
    return {
      isReady: false,
      payload: null,
      reason,
    };
  }

  const calc = rainfallData.calculated_features || {};
  const check = validateFloodForm({
    pre_event_rainfall_prev_1d_mm: calc.pre_event_rainfall_prev_1d_mm,
    pre_event_rainfall_prev_3d_mm: calc.pre_event_rainfall_prev_3d_mm,
    pre_event_rainfall_prev_5d_mm: calc.pre_event_rainfall_prev_5d_mm,
    pre_event_rainfall_prev_7d_mm: calc.pre_event_rainfall_prev_7d_mm,
    pre_event_rainfall_prev_10d_mm: calc.pre_event_rainfall_prev_10d_mm,
    event_month: calc.event_month,
    state_code: rainfallData.state_code || fallbackDistrict?.state_code,
    district_lgd_code: rainfallData.district_lgd_code || fallbackDistrict?.district_lgd_code,
  });

  if (!check.isValid) {
    return {
      isReady: false,
      payload: null,
      reason:
        check.generalError ||
        'Retrieved rainfall inputs did not pass model validation checks.',
    };
  }

  return {
    isReady: true,
    payload: check.payload,
    reason: null,
  };
}
