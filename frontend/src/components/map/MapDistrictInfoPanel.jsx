import React from 'react';
import { Link } from 'react-router-dom';
import {
  MapPin,
  ArrowRight,
  Crosshair,
  CloudRain,
  Loader2,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Info,
} from 'lucide-react';
import StatusBadge from '../common/StatusBadge';
import { RAINFALL_AVAILABILITY_LABELS } from '../../data/assessmentOverviewData';
import { buildRiskAssessmentUrl } from '../../utils/mapProjection';

function formatMm(val) {
  if (val === null || val === undefined || !Number.isFinite(val)) return 'Unavailable';
  return `${val.toFixed(1)} mm`;
}

export default function MapDistrictInfoPanel({
  selectedSelection,
  rainfallState,
  onRetryRainfall,
  onFocusDistrict,
}) {
  if (!selectedSelection) {
    return (
      <aside
        aria-labelledby="district-info-heading"
        className="bg-navy-surface border border-navy-border rounded-xl p-6 shadow-lg flex flex-col justify-between gap-4 min-h-[380px]"
      >
        <div className="border-b border-navy-border pb-4">
          <span className="text-xs font-semibold text-electric uppercase tracking-wider">
            District Information
          </span>
          <h2 id="district-info-heading" className="text-lg font-semibold text-cool-white mt-1">
            No District Selected
          </h2>
        </div>

        <div className="my-auto py-8 text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-navy-base border border-navy-border flex items-center justify-center mx-auto text-cool-faint">
            <MapPin className="w-6 h-6" aria-hidden="true" />
          </div>
          <p className="text-sm font-medium text-cool-white">Click Any District on the Map</p>
          <p className="text-xs text-cool-muted max-w-xs mx-auto leading-relaxed">
            Select a district polygon on the India map or choose a State and District from the filter
            above to inspect its LGD identifier, boundary readiness, and live rainfall status.
          </p>
        </div>

        <div className="pt-3 border-t border-navy-border text-[11px] text-cool-faint">
          Post-2011 districts without 2011 boundary polygons can still be inspected via the State
          and District selector.
        </div>
      </aside>
    );
  }

  const {
    district_name: districtName,
    state_name: stateName,
    district_lgd_code: districtLgdCode,
    state_code: stateCode,
    hasBoundary,
    hasLgdMapping,
    bbox,
  } = selectedSelection;

  const canOpenAssessment = Boolean(stateCode && districtLgdCode);
  const assessmentUrl = buildRiskAssessmentUrl({
    state_code: stateCode,
    district_lgd_code: districtLgdCode,
  });

  const summary = rainfallState?.summary;

  return (
    <aside
      aria-labelledby="district-info-heading"
      className="bg-navy-surface border border-navy-border rounded-xl p-6 shadow-lg flex flex-col justify-between gap-5"
    >
      <div className="space-y-4">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-navy-border pb-4">
          <div>
            <span className="text-xs font-semibold text-electric uppercase tracking-wider">
              Selected District
            </span>
            <h2 id="district-info-heading" className="text-xl font-bold text-cool-white mt-1">
              {districtName}
            </h2>
            <p className="text-sm text-cool-muted">{stateName}</p>
          </div>

          <StatusBadge variant={hasBoundary && hasLgdMapping ? 'verified' : 'pending'} showDot={false}>
            {hasBoundary && hasLgdMapping
              ? 'Boundary Available'
              : hasBoundary
                ? 'Unmapped Polygon'
                : 'Boundary Unavailable'}
          </StatusBadge>
        </div>

        {/* Administrative & Boundary Metadata */}
        <div className="grid grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-lg bg-navy-base border border-navy-border">
            <span className="text-cool-faint block">LGD District Code</span>
            <span className="text-sm font-semibold text-cool-white mt-0.5 block">
              {districtLgdCode || 'Unavailable'}
            </span>
          </div>

          <div className="p-3 rounded-lg bg-navy-base border border-navy-border">
            <span className="text-cool-faint block">Boundary Dataset</span>
            <span className="text-sm font-semibold text-cool-white mt-0.5 block">
              {hasBoundary ? '2011 Polygon' : 'Post-2011 (Missing)'}
            </span>
          </div>
        </div>

        {/* Boundary Readiness Note */}
        <div
          className={`p-3 rounded-lg border text-xs flex items-start gap-2 leading-relaxed ${
            hasBoundary && hasLgdMapping
              ? 'bg-emerald-500/5 border-emerald-500/25 text-cool-muted'
              : 'bg-amber-accent/10 border-amber-accent/30 text-amber-100/90'
          }`}
        >
          {hasBoundary && hasLgdMapping ? (
            <>
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Verified district boundary matched to India LGD directory. Eligible for gridded
                rainfall retrieval and Risk Assessment checks.
              </span>
            </>
          ) : (
            <>
              <Info className="w-4 h-4 text-amber-accent shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {!hasBoundary
                  ? `${districtName} was formed after Census 2011 and has no polygon in the 2011 boundary dataset. No synthetic boundary or neighbor rainfall is substituted.`
                  : 'This 2011 geographic polygon does not match an official active LGD district entry, so automated district rainfall lookup is unavailable.'}
              </span>
            </>
          )}
        </div>

        {/* Rainfall Data Status Block */}
        <div className="p-4 rounded-xl bg-navy-base border border-navy-border space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-cool-white">
              <CloudRain className="w-4 h-4 text-electric" aria-hidden="true" />
              <span>Rainfall Data Status</span>
            </div>

            {!hasLgdMapping ? (
              <StatusBadge variant="offline" showDot={false}>
                {RAINFALL_AVAILABILITY_LABELS.UNAVAILABLE}
              </StatusBadge>
            ) : rainfallState.status === 'loading' ? (
              <StatusBadge variant="info" showDot={false}>
                Checking...
              </StatusBadge>
            ) : rainfallState.status === 'error' ? (
              <StatusBadge variant="offline" showDot={false}>
                {RAINFALL_AVAILABILITY_LABELS.UNAVAILABLE}
              </StatusBadge>
            ) : summary ? (
              <StatusBadge variant={summary.availabilityBadgeVariant} showDot={false}>
                {summary.availabilityStatus}
              </StatusBadge>
            ) : null}
          </div>

          {!hasLgdMapping || !hasBoundary ? (
            <p className="text-xs text-cool-muted">
              Rainfall retrieval is unavailable because{' '}
              {!hasBoundary
                ? 'no 2011 polygon boundary exists for this post-2011 district.'
                : 'no LGD district code is mapped to this polygon.'}
            </p>
          ) : rainfallState.status === 'loading' ? (
            <div className="flex items-center gap-2 text-xs text-cool-muted py-1">
              <Loader2 className="w-4 h-4 text-electric animate-spin" aria-hidden="true" />
              <span>Checking district rainfall availability...</span>
            </div>
          ) : rainfallState.status === 'error' ? (
            <div className="space-y-2">
              <div className="flex items-start gap-2 text-xs text-cool-muted">
                <AlertCircle className="w-4 h-4 text-amber-accent shrink-0 mt-0.5" aria-hidden="true" />
                <span>{rainfallState.error}</span>
              </div>
              <button
                type="button"
                onClick={onRetryRainfall}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-navy-surface hover:bg-navy-elevated border border-navy-border text-xs font-medium text-cool-white transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3 h-3 text-electric" aria-hidden="true" />
                <span>Retry</span>
              </button>
            </div>
          ) : summary && summary.availabilityStatus !== RAINFALL_AVAILABILITY_LABELS.UNAVAILABLE ? (
            <div className="space-y-2 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div className="p-2 rounded bg-navy-surface border border-navy-border/80">
                  <span className="text-[11px] text-cool-faint block">
                    Latest Day ({summary.latestObservationDate || 'N/A'})
                  </span>
                  <span className="text-sm font-bold text-cool-white">
                    {formatMm(summary.latestDailyMm)}
                  </span>
                </div>
                <div className="p-2 rounded bg-navy-surface border border-navy-border/80">
                  <span className="text-[11px] text-cool-faint block">10-Day Total</span>
                  <span className="text-sm font-bold text-cool-white">
                    {formatMm(summary.cumulative10dMm)}
                  </span>
                </div>
              </div>
              <div className="text-[11px] text-cool-muted leading-snug">
                Source: {summary.sourceName} · {summary.freshnessLabel}
              </div>
            </div>
          ) : (
            <p className="text-xs text-cool-muted">
              {summary?.warnings?.[0] || 'Rainfall data is currently unavailable for this district.'}
            </p>
          )}
        </div>
      </div>

      {/* Actions */}
      <div className="space-y-2.5 pt-2 border-t border-navy-border">
        {hasBoundary && bbox && (
          <button
            type="button"
            onClick={() => onFocusDistrict(bbox)}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-navy-base hover:bg-navy-elevated border border-navy-border text-xs font-semibold text-cool-white transition-colors cursor-pointer"
          >
            <Crosshair className="w-4 h-4 text-electric" aria-hidden="true" />
            <span>Zoom to District on Map</span>
          </button>
        )}

        {canOpenAssessment ? (
          <Link
            to={assessmentUrl}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-electric hover:bg-electric-hover text-sm font-semibold text-navy-base transition-colors"
          >
            <span>Open in Risk Assessment</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        ) : (
          <button
            type="button"
            disabled
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-navy-elevated border border-navy-border text-sm font-semibold text-cool-faint cursor-not-allowed"
          >
            <span>Risk Assessment Unavailable (No LGD Code)</span>
          </button>
        )}
      </div>
    </aside>
  );
}
