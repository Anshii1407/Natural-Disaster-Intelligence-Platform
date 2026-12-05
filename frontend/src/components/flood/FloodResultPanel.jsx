import React from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
  Loader2,
  MapPin,
  Calendar,
  CloudRain,
  Gauge,
} from 'lucide-react';
import StatusBadge from '../common/StatusBadge';
import { MONTH_OPTIONS, RAINFALL_WINDOWS } from '../../utils/floodValidation';

function formatFreshnessAndBasis(freshness, dataSource) {
  const basis = dataSource?.observation_basis;
  const isGauge = dataSource?.is_direct_gauge_observation;

  if (basis === 'nwp_model_analysis') {
    return 'Near Real-Time Weather-Model Estimate (Not direct gauge telemetry)';
  }
  if (basis === 'historical_reanalysis') {
    return 'Historical Reanalysis Archive (Not direct gauge telemetry)';
  }
  if (basis === 'gauge_calibrated_grid') {
    return 'Historical Official IMD Gridded Archive';
  }
  if (basis === 'station_gauge_api' || isGauge) {
    return 'Official IMD Station Observation';
  }
  if (freshness === 'near_real_time') {
    return 'Near Real-Time Estimate (Model-derived, not direct gauge)';
  }
  if (freshness === 'historical') return 'Historical Archive';
  if (freshness === 'delayed') return 'Delayed';
  return 'Unavailable';
}

function formatRetrievedTimestamp(isoUtc) {
  if (!isoUtc) return 'Not available';
  try {
    const dt = new Date(isoUtc);
    if (Number.isNaN(dt.getTime())) return 'Not available';
    return `${new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Kolkata',
    }).format(dt)} IST`;
  } catch {
    return 'Not available';
  }
}

function formatCoverageLabel(status) {
  if (status === 'VALID') return { text: 'Complete Coverage', variant: 'verified' };
  if (status === 'PARTIAL_COVERAGE') return { text: 'Partial Grid Coverage', variant: 'info' };
  if (status === 'INCOMPLETE') return { text: 'Incomplete Rainfall Data', variant: 'alert' };
  if (status === 'UNMAPPED_BOUNDARY') return { text: 'District Boundary Unavailable', variant: 'alert' };
  return { text: 'Rainfall Data Unavailable', variant: 'severe' };
}

function parseFactorLabels(riskInterpretation) {
  if (!riskInterpretation || typeof riskInterpretation !== 'string') return [];

  const activeMarker = 'Active input contributions:';
  const legacyMarker = 'Top global model weights:';
  const hasActive = riskInterpretation.includes(activeMarker);
  const idx = hasActive
    ? riskInterpretation.indexOf(activeMarker) + activeMarker.length
    : riskInterpretation.includes(legacyMarker)
      ? riskInterpretation.indexOf(legacyMarker) + legacyMarker.length
      : -1;
  if (idx === -1) return [];

  const rawPart = riskInterpretation.slice(idx).trim().replace(/\.$/, '');
  if (!rawPart) return [];

  const labelMap = {
    num__pre_event_rainfall_prev_1d_mm: 'Last 1 Day rainfall',
    num__pre_event_rainfall_prev_3d_mm: 'Last 3 Days rainfall',
    num__pre_event_rainfall_prev_5d_mm: 'Last 5 Days rainfall',
    num__pre_event_rainfall_prev_7d_mm: 'Last 7 Days rainfall',
    num__pre_event_rainfall_prev_10d_mm: 'Last 10 Days rainfall',
  };

  return rawPart.split(',').map((item) => {
    const trimmed = item.trim();
    const match = trimmed.match(/^([a-zA-Z0-9_]+)(?:=([^\s(]+))?\s*\(([^)]+)\)$/);
    if (!match) return { label: trimmed, impact: '' };

    const rawKey = match[1];
    const inputStr = match[2];
    const weightStr = match[3];
    let friendlyLabel = labelMap[rawKey];
    if (friendlyLabel && inputStr) {
      friendlyLabel = `${friendlyLabel} (${inputStr.replace(/mm$/i, ' mm')})`;
    } else if (!friendlyLabel && rawKey.startsWith('cat__event_month_')) {
      const mNum = rawKey.replace('cat__event_month_', '');
      const mObj = MONTH_OPTIONS.find((m) => m.value === mNum);
      friendlyLabel = `Assessment month (${mObj ? mObj.label : `Month ${mNum}`})`;
    }
    if (!friendlyLabel) friendlyLabel = rawKey;

    const numVal = Number.parseFloat(weightStr);
    const direction = rawKey.startsWith('cat__event_month_')
      ? Number.isFinite(numVal) && numVal >= 0
        ? 'Seasonal Severe Flood adjustment'
        : 'Seasonal Flood baseline adjustment'
      : Number.isFinite(numVal) && numVal >= 0
        ? 'Increases Severe Flood score'
        : 'Reduces Severe Flood score';

    const metricKind = hasActive ? 'contribution' : 'weight';
    return {
      label: friendlyLabel,
      impact: Number.isFinite(numVal) ? `${direction} (${metricKind} ${weightStr})` : weightStr,
    };
  });
}

/**
 * FloodResultPanel (Phase 6 Automated Result View)
 *
 * Displays retrieved district rainfall provenance, coverage status, 1–10 day totals,
 * conditional Flood / Severe Flood classification, uncalibrated model score,
 * plain-language explanation, and explicit conditional-scope limitation disclaimer.
 */
export default function FloodResultPanel({
  rainfallData,
  result,
  isLoading,
  loadingStage,
  apiError,
}) {
  if (isLoading) {
    return (
      <section
        aria-live="polite"
        className="bg-navy-surface border border-navy-border rounded-xl p-8 shadow-lg flex flex-col items-center justify-center min-h-[260px] text-center"
      >
        <Loader2 className="w-8 h-8 text-electric animate-spin mb-3" />
        <h3 className="text-base font-semibold text-cool-white">
          {loadingStage === 'rainfall'
            ? 'Retrieving District Rainfall Data...'
            : 'Running Flood Severity Classification...'}
        </h3>
        <p className="text-xs text-cool-muted mt-1.5 max-w-md">
          {loadingStage === 'rainfall'
            ? 'Gathering the preceding 10-day gridded rainfall totals for the selected district.'
            : 'Evaluating the retrieved 10-day rainfall profile against historical flood severity records.'}
        </p>
      </section>
    );
  }

  if (apiError) {
    return (
      <section
        role="alert"
        className="bg-navy-surface border border-red-500/40 rounded-xl p-6 shadow-lg"
      >
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-lg bg-red-500/15 border border-red-500/30 text-red-400 shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h3 className="text-base font-semibold text-red-200">
              Unable to Complete Assessment
            </h3>
            <p className="text-sm text-red-100/90">{apiError.message}</p>
            <p className="text-xs text-cool-muted">
              Please verify your selection or try again shortly. If the rainfall or AI service remains unavailable, contact your administrator.
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (!rainfallData) {
    return (
      <section className="bg-navy-surface border border-navy-border rounded-xl p-8 shadow-lg flex flex-col items-center justify-center min-h-[260px] text-center">
        <div className="p-3 rounded-xl bg-navy-elevated border border-navy-border text-electric mb-3">
          <Activity className="w-6 h-6" />
        </div>
        <h3 className="text-base font-semibold text-cool-white">
          Ready to Assess Flood Severity
        </h3>
        <p className="text-xs text-cool-muted mt-1.5 max-w-md leading-relaxed">
          Select a State, District, and Assessment Date above and click{' '}
          <strong className="text-cool-white">Assess Flood Severity</strong> to retrieve rainfall
          data and view the assessment.
        </p>
      </section>
    );
  }

  const coverageInfo = formatCoverageLabel(rainfallData.coverage_status);
  const freshnessLabel = formatFreshnessAndBasis(
    rainfallData.data_freshness,
    rainfallData.data_source
  );
  const retrievedTimeLabel = formatRetrievedTimestamp(rainfallData.retrieved_at_utc);
  const calc = rainfallData.calculated_features || {};
  const warnings = rainfallData.missing_data_warnings || [];

  // Unsuitable rainfall data state: model classification intentionally blocked
  if (!rainfallData.suitable_for_model || !result?.data) {
    return (
      <section
        aria-labelledby="flood-unsuitable-heading"
        aria-live="polite"
        className="bg-navy-surface border border-amber-accent/60 rounded-xl p-6 shadow-lg space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-navy-border pb-4">
          <div>
            <span className="text-xs font-semibold text-amber-accent uppercase tracking-wider">
              Rainfall Check · Classification Not Run
            </span>
            <h2 id="flood-unsuitable-heading" className="text-xl font-bold text-cool-white mt-1">
              Assessment Unavailable — Insufficient Rainfall Data
            </h2>
            <p className="text-xs text-cool-muted mt-1">
              Complete 10-day pre-assessment rainfall data is required. Missing readings are never replaced with 0 mm.
            </p>
          </div>
          <StatusBadge variant={coverageInfo.variant} showDot={false}>
            {coverageInfo.text}
          </StatusBadge>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="p-4 rounded-lg bg-navy-base border border-navy-border">
            <span className="text-cool-muted block">Selected Location</span>
            <span className="text-sm font-semibold text-cool-white mt-1 block">
              {rainfallData.district_name}, {rainfallData.state_name}
            </span>
          </div>
          <div className="p-4 rounded-lg bg-navy-base border border-navy-border">
            <span className="text-cool-muted block">Assessment Date &amp; Retrieved Time</span>
            <span className="text-sm font-semibold text-cool-white mt-1 block">
              {rainfallData.assessment_date}
            </span>
            <span className="text-[11px] text-cool-muted block mt-0.5">
              Retrieved: {retrievedTimeLabel}
            </span>
          </div>
          <div className="p-4 rounded-lg bg-navy-base border border-navy-border">
            <span className="text-cool-muted block">Rainfall Source &amp; Status</span>
            <span className="text-sm font-semibold text-cool-white mt-1 block">
              {rainfallData.data_source?.source_name}
            </span>
            <span className="text-[11px] text-cool-muted block mt-0.5">
              {freshnessLabel}
            </span>
          </div>
        </div>

        {warnings.length > 0 && (
          <div className="p-4 rounded-lg bg-amber-accent/10 border border-amber-accent/30 text-xs text-amber-100/90 space-y-1">
            <strong className="text-amber-accent block">Data Availability Details:</strong>
            <ul className="list-disc pl-4 space-y-1">
              {warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </div>
        )}
      </section>
    );
  }

  const {
    prediction,
    model_score: modelScore,
    prediction_threshold: threshold,
    validation_status: validationStatus,
    risk_interpretation: riskInterpretation,
  } = result.data;

  // Out-of-Distribution state: inputs valid but outside model's empirical training range
  if (
    validationStatus === 'OUT_OF_DISTRIBUTION' ||
    (prediction !== 0 && prediction !== 1)
  ) {
    return (
      <section
        aria-labelledby="flood-ood-heading"
        aria-live="polite"
        className="bg-navy-surface border border-amber-accent/60 rounded-xl p-6 shadow-lg space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-navy-border pb-4">
          <div>
            <span className="text-xs font-semibold text-amber-accent uppercase tracking-wider">
              Safety Gate · Out of Training Distribution
            </span>
            <h2 id="flood-ood-heading" className="text-xl font-bold text-cool-white mt-1">
              Assessment Unavailable — Conditions Outside Model Training Range
            </h2>
            <p className="text-xs text-cool-muted mt-1 max-w-2xl leading-relaxed">
              The observed rainfall profile falls outside the empirical range represented in the
              INDOFLOODS flood-event training data, so no Flood or Severe Flood classification is
              issued.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge variant={coverageInfo.variant} showDot={false}>
              {coverageInfo.text}
            </StatusBadge>
            <StatusBadge variant="pending" showDot={false}>
              Conditions Outside Training Range
            </StatusBadge>
          </div>
        </div>

        {/* Preserved Location, Source & Freshness Metadata */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="p-4 rounded-lg bg-navy-base border border-navy-border space-y-1">
            <span className="text-cool-muted block">State, District &amp; Date</span>
            <span className="text-sm font-semibold text-cool-white block">
              {rainfallData.district_name}, {rainfallData.state_name}
            </span>
            <span className="text-xs text-cool-muted block">
              Assessment Date: <strong className="text-cool-white">{rainfallData.assessment_date}</strong>
            </span>
          </div>

          <div className="p-4 rounded-lg bg-navy-base border border-navy-border space-y-1">
            <span className="text-cool-muted block">Rainfall Source &amp; Basis</span>
            <span className="text-sm font-semibold text-cool-white block">
              {rainfallData.data_source?.source_name}
            </span>
            <span className="text-xs text-cool-muted block">{freshnessLabel}</span>
          </div>

          <div className="p-4 rounded-lg bg-navy-base border border-navy-border space-y-1">
            <span className="text-cool-muted block">Retrieved Timestamp &amp; Status</span>
            <span className="text-sm font-semibold text-cool-white block">
              {retrievedTimeLabel}
            </span>
            <span className="text-xs text-amber-accent block">
              Status: OUT_OF_DISTRIBUTION
            </span>
          </div>
        </div>

        {/* Preserved 1, 3, 5, 7, 10-Day Rainfall Totals */}
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-cool-muted mb-2.5">
            Preserved Pre-Assessment Rainfall Observations ({rainfallData.assessment_date})
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {RAINFALL_WINDOWS.map((win) => {
              const val = calc[win.key];
              return (
                <div
                  key={win.key}
                  className="p-3 rounded-lg bg-navy-base border border-navy-border text-center"
                >
                  <span className="text-xs text-cool-muted block">{win.shortLabel}</span>
                  <span className="text-base font-bold text-cool-white mt-1 block">
                    {typeof val === 'number' ? `${val.toFixed(1)} mm` : 'Unavailable'}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Plain-Language OOD Reason */}
        <div className="p-4 rounded-lg bg-navy-base border border-navy-border space-y-1.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-accent">
            Why the Classification Was Withheld
          </h3>
          <p className="text-sm text-cool-white leading-relaxed">
            {riskInterpretation ||
              'Observed rainfall conditions fall outside the empirical range supported by the INDOFLOODS training dataset.'}
          </p>
        </div>

        {/* Conditional Severity Limitation */}
        <div className="p-4 rounded-lg bg-amber-accent/10 border border-amber-accent/30 text-xs text-amber-100/90 flex items-start gap-2.5 leading-relaxed">
          <ShieldAlert className="w-4 h-4 text-amber-accent shrink-0 mt-0.5" />
          <div>
            <strong className="text-amber-accent block mb-0.5">
              Important Limitation — Conditional Severity Only
            </strong>
            When supported, this model classifies expected severity (<strong>Flood</strong> vs.{' '}
            <strong>Severe Flood</strong>) <em>conditional on a flood event occurring</em>. It does{' '}
            <strong>not</strong> predict flood probability or whether a flood will occur, and does
            not replace official alerts from IMD, CWC, NDMA, or State Disaster Management Authorities.
          </div>
        </div>
      </section>
    );
  }

  const isSevere = Number(prediction) === 1;
  const numericScore = typeof modelScore === 'number' ? modelScore : Number(modelScore);
  const numericThreshold = typeof threshold === 'number' ? threshold : Number(threshold);
  const scorePct = Number.isFinite(numericScore)
    ? Math.min(100, Math.max(0, numericScore * 100))
    : 0;
  const thresholdPct = Number.isFinite(numericThreshold)
    ? Math.min(100, Math.max(0, numericThreshold * 100))
    : 50;
  const factors = parseFactorLabels(riskInterpretation);

  return (
    <section
      aria-labelledby="flood-result-heading"
      aria-live="polite"
      className={`bg-navy-surface border rounded-xl p-6 shadow-lg ${
        isSevere ? 'border-amber-accent/60' : 'border-emerald-500/40'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-navy-border pb-4 mb-5">
        <div>
          <span className="text-xs font-semibold text-electric uppercase tracking-wider">
            Step 2 · Conditional Flood Severity Result
          </span>
          <h2 id="flood-result-heading" className="text-xl font-bold text-cool-white mt-1">
            Assessment Available — Predicted Severity: {isSevere ? 'Severe Flood' : 'Flood'}
          </h2>
          <p className="text-xs text-cool-muted mt-1">
            Assessment completed using automated district rainfall data.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge variant={coverageInfo.variant} showDot={false}>
            {coverageInfo.text}
          </StatusBadge>
          <StatusBadge variant={isSevere ? 'alert' : 'verified'} pulse={isSevere}>
            {isSevere ? 'Severe Flood' : 'Flood'}
          </StatusBadge>
        </div>
      </div>

      {/* Primary Summary Cards: Location/Date, Source/Freshness, Classification & Score */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-5">
        <div className="p-4 rounded-lg bg-navy-base border border-navy-border space-y-2">
          <span className="text-xs text-cool-muted block">State, District &amp; Date</span>
          <div className="flex items-start gap-2">
            <MapPin className="w-4 h-4 text-electric shrink-0 mt-0.5" />
            <div>
              <span className="text-sm font-semibold text-cool-white block">
                {rainfallData.district_name}
              </span>
              <span className="text-xs text-cool-muted">{rainfallData.state_name}</span>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs text-cool-muted pt-1">
            <Calendar className="w-3.5 h-3.5 text-electric shrink-0" />
            <span>Assessment Date: <strong className="text-cool-white">{rainfallData.assessment_date}</strong></span>
          </div>
        </div>

        <div className="p-4 rounded-lg bg-navy-base border border-navy-border space-y-2">
          <span className="text-xs text-cool-muted block">Rainfall Source &amp; Retrieval Metadata</span>
          <div className="flex items-start gap-2">
            <CloudRain className="w-4 h-4 text-electric shrink-0 mt-0.5" />
            <div>
              <span className="text-sm font-semibold text-cool-white block">
                {rainfallData.data_source?.source_name}
              </span>
              <span className="text-xs text-cool-muted block mt-0.5">
                Basis: <strong className="text-cool-white">{freshnessLabel}</strong>
              </span>
            </div>
          </div>
          <div className="text-xs text-cool-muted pt-1 space-y-0.5">
            <div>
              Retrieved: <strong className="text-cool-white">{retrievedTimeLabel}</strong>
            </div>
            <div>
              Coverage: <strong className="text-cool-white">{coverageInfo.text}</strong>
            </div>
          </div>
        </div>

        <div className="p-4 rounded-lg bg-navy-base border border-navy-border space-y-1.5">
          <span className="text-xs text-cool-muted flex items-center gap-1.5">
            <Gauge className="w-3.5 h-3.5 text-electric" />
            <span>Conditional Severity &amp; Score</span>
          </span>
          <div className="flex items-center gap-2 mt-1">
            {isSevere ? (
              <ShieldAlert className="w-5 h-5 text-amber-accent shrink-0" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            )}
            <span className="text-lg font-bold text-cool-white">
              {isSevere ? 'Severe Flood' : 'Flood'}
            </span>
          </div>
          <div className="text-xs text-cool-muted">
            Model Score:{' '}
            <strong className="text-cool-white">
              {Number.isFinite(numericScore) ? numericScore.toFixed(2) : String(modelScore)}
            </strong>{' '}
            (Classification threshold:{' '}
            <strong className="text-cool-white">
              {Number.isFinite(numericThreshold) ? numericThreshold.toFixed(2) : threshold}
            </strong>)
          </div>
          <span className="text-[11px] text-amber-accent block font-medium">
            Uncalibrated score (not a probability); threshold is a classification cutoff, not a probability threshold
          </span>
        </div>
      </div>

      {/* Extracted 1, 3, 5, 7, 10-Day Rainfall Totals */}
      <div className="mb-5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-cool-muted mb-2.5">
          Retrieved Cumulative Rainfall Before {rainfallData.assessment_date}
        </h3>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {RAINFALL_WINDOWS.map((win) => {
            const val = calc[win.key];
            return (
              <div
                key={win.key}
                className="p-3 rounded-lg bg-navy-base border border-navy-border text-center"
              >
                <span className="text-xs text-cool-muted block">{win.shortLabel}</span>
                <span className="text-base font-bold text-cool-white mt-1 block">
                  {typeof val === 'number' ? `${val.toFixed(1)} mm` : 'Unavailable'}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Score Cutoff Bar */}
      <div className="p-4 rounded-lg bg-navy-elevated/50 border border-navy-border mb-5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-2">
          <span className="font-medium text-cool-white">
            Uncalibrated Model Score vs. Classification Threshold ({Number.isFinite(numericThreshold) ? numericThreshold.toFixed(2) : threshold})
          </span>
          <span className="text-cool-muted">
            {isSevere ? 'At or above classification threshold (Severe Flood)' : 'Below classification threshold (Flood)'}
          </span>
        </div>
        <div className="relative h-3 w-full rounded-full bg-navy-base border border-navy-border overflow-visible">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              isSevere ? 'bg-amber-accent' : 'bg-electric'
            }`}
            style={{ width: `${scorePct}%` }}
          />
          <div
            title={`Cutoff: ${threshold}`}
            className="absolute -top-1 -bottom-1 w-0.5 bg-cool-white shadow"
            style={{ left: `${thresholdPct}%` }}
          />
        </div>
      </div>

      {/* Understanding + Factors + Conditional Limitation */}
      <div className="space-y-4">
        <div className="p-4 rounded-lg bg-navy-base border border-navy-border space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-electric">
            Understanding the Assessment
          </h3>
          <p className="text-sm text-cool-white leading-relaxed">
            {isSevere
              ? `If a flood event occurs in ${rainfallData.district_name}, this rainfall profile and month resemble historical Indian river-gauge patterns classified as Severe Flood.`
              : `If a flood event occurs in ${rainfallData.district_name}, this rainfall profile and month stay below the severity threshold and resemble standard Flood patterns rather than Severe Flood.`}
          </p>
        </div>

        {factors.length > 0 && (
          <div className="p-4 rounded-lg bg-navy-base border border-navy-border space-y-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-electric">
                Factors Influencing This Assessment
              </h3>
              <p className="text-[11px] text-cool-faint mt-0.5">
                Per-assessment contributions computed from the actual rainfall amounts and month shown above.
              </p>
            </div>
            <ul className="space-y-1.5 text-xs text-cool-white">
              {factors.map((factor, idx) => (
                <li
                  key={idx}
                  className="flex flex-wrap items-center justify-between gap-2 py-1 border-b border-navy-border/50 last:border-b-0"
                >
                  <span className="font-medium">{factor.label}</span>
                  <span className="text-cool-muted">{factor.impact}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {isSevere &&
          typeof calc.pre_event_rainfall_prev_10d_mm === 'number' &&
          calc.pre_event_rainfall_prev_10d_mm <= 5 && (
            <div className="p-4 rounded-lg bg-amber-accent/10 border border-amber-accent/35 text-xs text-amber-100/90 flex items-start gap-2.5 leading-relaxed">
              <AlertTriangle className="w-4 h-4 text-amber-accent shrink-0 mt-0.5" />
              <div>
                <strong className="text-amber-accent block mb-0.5">
                  Dry / Low-Rainfall Out-of-Distribution Notice
                </strong>
                Retrieved 10-day rainfall is{' '}
                <strong>{calc.pre_event_rainfall_prev_10d_mm.toFixed(1)} mm</strong>. Because the
                INDOFLOODS severity model was trained exclusively on active historical flood events
                (typically much wetter monsoon conditions), dry or near-zero rainfall lies outside its
                training range and can produce an elevated decision score purely from linear
                extrapolation — it does <strong>not</strong> indicate an active severe flood hazard.
              </div>
            </div>
          )}

        <div className="p-4 rounded-lg bg-amber-accent/10 border border-amber-accent/30 text-xs text-amber-100/90 flex items-start gap-2.5 leading-relaxed">
          <ShieldAlert className="w-4 h-4 text-amber-accent shrink-0 mt-0.5" />
          <div>
            <strong className="text-amber-accent block mb-0.5">
              Important Limitation — Conditional Severity Only
            </strong>
            This model classifies expected severity (<strong>Flood</strong> vs.{' '}
            <strong>Severe Flood</strong>) <em>conditional on a flood event occurring</em>. It does{' '}
            <strong>not</strong> predict or forecast whether a flood will occur on a dry or normal
            day, and does not replace official alerts from IMD, CWC, NDMA, or State Disaster
            Management Authorities.
          </div>
        </div>
      </div>
    </section>
  );
}
