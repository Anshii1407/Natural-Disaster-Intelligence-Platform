import React from 'react';
import { BarChart3 } from 'lucide-react';
import StatusBadge from '../common/StatusBadge';
import DistrictRainfallCard from './DistrictRainfallCard';
import { RAINFALL_AVAILABILITY_LABELS } from '../../data/assessmentOverviewData';

export default function RiskIndicatorsSection({
  indicators,
  selectedDistrict = null,
  rainfallState = { status: 'idle', summary: null, error: null },
  onRetryRainfall = () => {},
}) {
  const hasLiveRainfall =
    selectedDistrict &&
    rainfallState?.status === 'ready' &&
    rainfallState?.summary?.availabilityStatus &&
    rainfallState.summary.availabilityStatus !== RAINFALL_AVAILABILITY_LABELS.UNAVAILABLE;

  return (
    <section
      aria-labelledby="risk-indicators-heading"
      className="bg-navy-surface border border-navy-border rounded-xl p-6 shadow-lg flex flex-col justify-between gap-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-navy-border pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-electric uppercase tracking-wider">
            <BarChart3 className="w-4 h-4" />
            <span>Risk Indicators &amp; Rainfall</span>
          </div>
          <h2 id="risk-indicators-heading" className="text-base font-semibold text-cool-white mt-1">
            Environmental &amp; Exposure Factors
          </h2>
        </div>

        <StatusBadge variant={hasLiveRainfall ? 'info' : 'pending'} showDot={false}>
          {hasLiveRainfall ? 'Mixed Live & Baseline' : 'Includes Demonstration Baselines'}
        </StatusBadge>
      </div>

      <div className="space-y-4">
        {/* Live / Estimated District Rainfall Telemetry Panel */}
        <DistrictRainfallCard
          selectedDistrict={selectedDistrict}
          rainfallState={rainfallState}
          onRetryRainfall={onRetryRainfall}
        />

        {/* Indicator Bars */}
        {indicators.map((ind) => (
          <div key={ind.id} className="p-3.5 rounded-lg bg-navy-base border border-navy-border space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-cool-white">{ind.label}</span>
              <span
                className={`text-[11px] font-medium px-2 py-0.5 rounded-full border ${
                  ind.isRealData
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-amber-accent/10 border-amber-accent/30 text-amber-accent'
                }`}
              >
                {ind.dataTag}
              </span>
            </div>

            <div className="h-2 w-full rounded-full bg-navy-surface overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${ind.barClass}`}
                style={{ width: `${ind.percent}%` }}
              />
            </div>

            <p className="text-xs text-cool-muted leading-snug">{ind.statusText}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
