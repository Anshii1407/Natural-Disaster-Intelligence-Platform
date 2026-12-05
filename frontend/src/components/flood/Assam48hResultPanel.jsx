import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Droplets,
  Loader2,
  ShieldAlert,
  Waves,
} from 'lucide-react';
import StatusBadge from '../common/StatusBadge';

/**
 * Displays results from `POST /api/flood/assam-48h/assess` (`assam_binary_48h_v1`).
 * Clearly labels output as a daily-resolution next-two-calendar-day estimate and
 * renders honest unavailable states when river/rainfall coverage is missing or stale.
 */
export default function Assam48hResultPanel({
  result,
  isLoading,
  apiError,
}) {
  if (isLoading) {
    return (
      <section
        aria-live="polite"
        className="bg-navy-surface border border-navy-border rounded-xl p-8 shadow-lg flex flex-col items-center justify-center min-h-[240px] text-center"
      >
        <Loader2 className="w-8 h-8 text-electric animate-spin mb-3" />
        <h3 className="text-base font-semibold text-cool-white">
          Running Assam 48-Hour Early-Warning Assessment...
        </h3>
        <p className="text-xs text-cool-muted mt-1.5 max-w-md">
          Checking pre-cutoff rainfall and CWC river gauge observations for the selected district and date.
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
          <div className="space-y-1">
            <h3 className="text-base font-semibold text-red-200">
              Unable to Complete Assam 48-Hour Early-Warning Check
            </h3>
            <p className="text-sm text-red-100/90">{apiError.message}</p>
          </div>
        </div>
      </section>
    );
  }

  if (!result?.data) {
    return (
      <section className="bg-navy-surface border border-navy-border rounded-xl p-8 shadow-lg flex flex-col items-center justify-center min-h-[240px] text-center">
        <div className="p-3 rounded-xl bg-navy-elevated border border-navy-border text-electric mb-3">
          <Waves className="w-6 h-6" />
        </div>
        <h3 className="text-base font-semibold text-cool-white">
          Assam 48-Hour Flood Early-Warning Model Ready
        </h3>
        <p className="text-xs text-cool-muted mt-1.5 max-w-lg leading-relaxed">
          Select one of the 19 monitored Assam districts and a cutoff date above to evaluate
          next-two-calendar-day flood onset risk using verified rainfall and CWC river observations.
        </p>
      </section>
    );
  }

  const d = result.data;
  const isValid = d.prediction_status === 'VALID' && typeof d.flood_risk_score === 'number';
  const isWarning = isValid && d.alert_category === 'FLOOD_WARNING';
  const warnings = Array.isArray(d.missing_data_warnings) ? d.missing_data_warnings : [];

  const borderClass = !isValid
    ? 'border-amber-accent/60'
    : isWarning
      ? 'border-red-500/60'
      : 'border-emerald-500/40';

  const badgeVariant = !isValid ? 'pending' : isWarning ? 'severe' : 'verified';
  const badgeText = !isValid
    ? 'Unavailable (Insufficient Data)'
    : isWarning
      ? 'Flood Warning'
      : 'Low Risk';

  const scorePct = isValid ? `${(d.flood_risk_score * 100).toFixed(2)}%` : 'Unavailable';
  const rfSrc = d.input_data_sources?.rainfall_source;
  const rvSrc = d.input_data_sources?.river_source;

  return (
    <section
      aria-live="polite"
      className={`bg-navy-surface border ${borderClass} rounded-xl p-6 shadow-lg space-y-5`}
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-navy-border pb-4">
        <div>
          <span className="text-xs font-semibold text-electric uppercase tracking-wider">
            Assam 48h Early Warning · {d.model_version}
          </span>
          <h2 className="text-xl font-bold text-cool-white mt-1 flex items-center gap-2">
            {!isValid ? (
              <AlertTriangle className="w-5 h-5 text-amber-accent shrink-0" />
            ) : isWarning ? (
              <ShieldAlert className="w-5 h-5 text-red-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            )}
            <span>
              {d.district_name} (LGD {d.district_lgd_code}) — {badgeText}
            </span>
          </h2>
          <p className="text-xs text-cool-muted mt-1">{d.resolution_disclaimer}</p>
        </div>

        <StatusBadge variant={badgeVariant} showDot={false}>
          {d.alert_category}
        </StatusBadge>
      </div>

      {/* Primary Metrics Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
        <div className="p-4 rounded-lg bg-navy-base border border-navy-border">
          <span className="text-cool-muted block">Flood Risk Score</span>
          <span className="text-lg font-bold text-cool-white mt-1 block">
            {isValid ? `${d.flood_risk_score.toFixed(4)} (${scorePct})` : 'Unavailable'}
          </span>
          <span className="text-[11px] text-cool-faint block mt-0.5">
            Alert Threshold: {d.alert_threshold}
          </span>
        </div>

        <div className="p-4 rounded-lg bg-navy-base border border-navy-border">
          <span className="text-cool-muted flex items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-electric" />
            <span>Prediction Timestamp</span>
          </span>
          <span className="text-sm font-semibold text-cool-white mt-1 block break-all">
            {d.prediction_timestamp}
          </span>
          <span className="text-[11px] text-cool-faint block mt-0.5">
            Model: {d.model_version}
          </span>
        </div>

        <div className="p-4 rounded-lg bg-navy-base border border-navy-border">
          <span className="text-cool-muted block">Forecast Window (Next 2 Calendar Days)</span>
          <span className="text-sm font-semibold text-cool-white mt-1 block">
            {d.forecast_window?.start_date} to {d.forecast_window?.end_date}
          </span>
          <span className="text-[11px] text-cool-faint block mt-0.5">
            Daily-resolution approximation (not exact hourly 48h)
          </span>
        </div>

        <div className="p-4 rounded-lg bg-navy-base border border-navy-border">
          <span className="text-cool-muted flex items-center gap-1">
            <Droplets className="w-3.5 h-3.5 text-electric" />
            <span>Sources &amp; Freshness</span>
          </span>
          <span className="text-[11px] text-cool-white mt-1 block">
            Rain: {typeof rfSrc === 'object' ? rfSrc?.source_name || rfSrc?.source_id : String(rfSrc || 'N/A')} ({d.data_freshness?.rainfall_freshness || 'unknown'})
          </span>
          <span className="text-[11px] text-cool-muted block mt-0.5">
            River: {typeof rvSrc === 'object' ? rvSrc?.source_name || rvSrc?.source_id : String(rvSrc || 'N/A')} ({d.data_freshness?.river_freshness || 'unknown'})
          </span>
        </div>
      </div>

      {/* Plain-language interpretation */}
      <div className="p-4 rounded-lg bg-navy-base border border-navy-border text-xs text-cool-white leading-relaxed">
        {d.risk_interpretation}
      </div>

      {/* Warnings */}
      {warnings.length > 0 && (
        <div className="p-4 rounded-lg bg-amber-accent/10 border border-amber-accent/30 text-xs text-amber-100/90 space-y-1">
          <strong className="text-amber-accent block">Data Coverage &amp; Freshness Warnings:</strong>
          <ul className="list-disc pl-4 space-y-1">
            {warnings.map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
