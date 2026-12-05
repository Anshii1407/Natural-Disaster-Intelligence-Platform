import React from 'react';
import {
  CloudRain,
  RefreshCw,
  Loader2,
  AlertCircle,
  Clock,
  Database,
  Calendar,
  MapPin,
} from 'lucide-react';
import StatusBadge from '../common/StatusBadge';
import { RAINFALL_AVAILABILITY_LABELS } from '../../data/assessmentOverviewData';

function formatRainValue(val) {
  if (val === null || val === undefined || !Number.isFinite(val)) {
    return 'Unavailable';
  }
  return `${val.toFixed(1)} mm`;
}

function formatRetrievedTimestamp(isoUtc) {
  if (!isoUtc) return 'Unavailable';
  const parsed = new Date(isoUtc);
  if (Number.isNaN(parsed.getTime())) return String(isoUtc);
  return `${parsed.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  })} IST`;
}

export default function DistrictRainfallCard({
  selectedDistrict,
  rainfallState,
  onRetryRainfall,
}) {
  if (!selectedDistrict) {
    return (
      <div className="p-4 rounded-xl bg-navy-base border border-dashed border-navy-border space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-cool-white">
            <CloudRain className="w-4 h-4 text-electric" aria-hidden="true" />
            <span>District Rainfall Monitoring</span>
          </div>
          <StatusBadge variant="pending" showDot={false}>
            Select District
          </StatusBadge>
        </div>
        <p className="text-xs text-cool-muted leading-relaxed">
          Choose a State and District in Geographic Assessment above to automatically retrieve
          recent daily and cumulative rainfall estimates (most recent day, 3-day, 7-day, and
          10-day totals).
        </p>
      </div>
    );
  }

  const areaName = `${selectedDistrict.district_name}, ${selectedDistrict.state_name}`;

  if (rainfallState.status === 'loading') {
    return (
      <div className="p-4 rounded-xl bg-navy-base border border-electric/30 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-cool-white">
            <Loader2 className="w-4 h-4 text-electric animate-spin" aria-hidden="true" />
            <span>District Rainfall — {areaName}</span>
          </div>
          <StatusBadge variant="info" showDot={false}>
            Loading
          </StatusBadge>
        </div>
        <p className="text-xs text-cool-muted">
          Retrieving gridded daily precipitation records for {selectedDistrict.district_name}...
        </p>
      </div>
    );
  }

  if (rainfallState.status === 'error') {
    return (
      <div className="p-4 rounded-xl bg-navy-base border border-amber-accent/40 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-cool-white">
            <AlertCircle className="w-4 h-4 text-amber-accent shrink-0" aria-hidden="true" />
            <span>District Rainfall — {areaName}</span>
          </div>
          <StatusBadge variant="offline" showDot={false}>
            {RAINFALL_AVAILABILITY_LABELS.UNAVAILABLE}
          </StatusBadge>
        </div>

        <p className="text-xs text-cool-muted leading-relaxed">
          {rainfallState.error ||
            'Unable to retrieve district rainfall data right now. Missing rainfall values are never replaced with zero.'}
        </p>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onRetryRainfall}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-navy-surface hover:bg-navy-elevated border border-navy-border text-xs font-medium text-cool-white transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      </div>
    );
  }

  const summary = rainfallState.summary;
  const isUnavailable =
    !summary || summary.availabilityStatus === RAINFALL_AVAILABILITY_LABELS.UNAVAILABLE;

  if (isUnavailable) {
    const unavailableReason =
      summary?.warnings?.[0] ||
      'No verified rainfall records are available for this district and window. Missing values are never converted to 0 mm.';
    const isUnmappedBoundary = summary?.coverageStatus === 'UNMAPPED_BOUNDARY';

    return (
      <div className="p-4 rounded-xl bg-navy-base border border-navy-border space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-cool-white">
            <MapPin className="w-4 h-4 text-amber-accent shrink-0" aria-hidden="true" />
            <span>District Rainfall — {areaName}</span>
          </div>
          <StatusBadge variant="offline" showDot={false}>
            {RAINFALL_AVAILABILITY_LABELS.UNAVAILABLE}
          </StatusBadge>
        </div>

        <p className="text-xs text-cool-muted leading-relaxed">{unavailableReason}</p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-cool-faint pt-1 border-t border-navy-border/70">
          <span>
            <strong className="text-cool-muted">Data Source:</strong> {summary?.sourceName || 'Unavailable'}
          </span>
          <span>
            <strong className="text-cool-muted">Freshness:</strong> {summary?.freshnessLabel || 'Unavailable'}
          </span>
        </div>

        {!isUnmappedBoundary && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onRetryRainfall}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-navy-surface hover:bg-navy-elevated border border-navy-border text-xs font-medium text-cool-white transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  const metrics = [
    {
      id: 'latest-1d',
      label: summary.latestObservationDate
        ? `1-Day (${summary.latestObservationDate.slice(5)})`
        : 'Last 1 Day',
      value: formatRainValue(summary.latestDailyMm),
    },
    {
      id: 'cum-3d',
      label: '3-Day Total',
      value: formatRainValue(summary.cumulative3dMm),
    },
    {
      id: 'cum-5d',
      label: '5-Day Total',
      value: formatRainValue(summary.cumulative5dMm),
    },
    {
      id: 'cum-7d',
      label: '7-Day Total',
      value: formatRainValue(summary.cumulative7dMm),
    },
    {
      id: 'cum-10d',
      label: '10-Day Total',
      value: formatRainValue(summary.cumulative10dMm),
    },
  ];

  return (
    <div className="p-4 rounded-xl bg-navy-base border border-electric/30 space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-cool-white">
            <CloudRain className="w-4 h-4 text-electric shrink-0" aria-hidden="true" />
            <span>District Rainfall — {areaName}</span>
          </div>
          <p className="text-[11px] text-cool-faint mt-0.5">
            {summary.isDirectGaugeObservation
              ? 'Direct surface rain-gauge station measurements.'
              : 'Gridded weather-model / reanalysis precipitation estimate (not direct rain-gauge telemetry).'}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <StatusBadge variant={summary.availabilityBadgeVariant} showDot={false}>
            {summary.availabilityStatus}
          </StatusBadge>
          <button
            type="button"
            onClick={onRetryRainfall}
            title="Refresh district rainfall data"
            aria-label="Refresh district rainfall data"
            className="p-1.5 rounded-lg bg-navy-surface hover:bg-navy-elevated border border-navy-border text-cool-muted hover:text-cool-white transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Cumulative & Latest Daily Measurements */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        {metrics.map((m) => (
          <div
            key={m.id}
            className="p-2.5 rounded-lg bg-navy-surface border border-navy-border/80"
          >
            <div className="text-[11px] text-cool-muted">{m.label}</div>
            <div className="text-sm font-bold text-cool-white mt-0.5">{m.value}</div>
          </div>
        ))}
      </div>

      {/* Metadata: Source, Observation Date/Window, Freshness, Timestamp */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-navy-border/70 text-[11px] text-cool-muted">
        <div className="flex items-start gap-1.5">
          <Database className="w-3.5 h-3.5 text-electric shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            <strong className="text-cool-white">Source:</strong> {summary.sourceName}
          </span>
        </div>
        <div className="flex items-start gap-1.5">
          <Clock className="w-3.5 h-3.5 text-electric shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            <strong className="text-cool-white">Freshness:</strong> {summary.freshnessLabel}
          </span>
        </div>
        <div className="flex items-start gap-1.5">
          <Calendar className="w-3.5 h-3.5 text-electric shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            <strong className="text-cool-white">Window:</strong>{' '}
            {summary.windowStartDate && summary.windowEndDate
              ? `${summary.windowStartDate} to ${summary.windowEndDate}`
              : 'Unavailable'}
          </span>
        </div>
        <div className="flex items-start gap-1.5">
          <Clock className="w-3.5 h-3.5 text-cool-faint shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            <strong className="text-cool-white">Retrieved:</strong>{' '}
            {formatRetrievedTimestamp(summary.retrievedAtUtc)}
          </span>
        </div>
      </div>

      {Array.isArray(summary.warnings) && summary.warnings.length > 0 && (
        <div
          className={`p-2.5 rounded-lg border text-[11px] leading-relaxed ${
            summary.coverageStatus === 'INCOMPLETE' || summary.coverageStatus === 'PARTIAL_COVERAGE'
              ? 'bg-amber-accent/10 border-amber-accent/30 text-amber-100/90'
              : 'bg-navy-surface border-navy-border text-cool-muted'
          }`}
        >
          <ul className="list-disc list-inside space-y-0.5">
            {summary.warnings.map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      <p className="text-[11px] text-cool-faint leading-relaxed">
        Rainfall metrics summarize recent district precipitation only and do not represent a flood
        forecast or flood probability.
      </p>
    </div>
  );
}
