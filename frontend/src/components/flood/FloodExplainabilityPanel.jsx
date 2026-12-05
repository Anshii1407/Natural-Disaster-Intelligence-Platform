import React from 'react';
import {
  CloudRain,
  BarChart3,
  ShieldAlert,
  Info,
} from 'lucide-react';
import { RAINFALL_WINDOWS } from '../../utils/floodValidation';

/**
 * FloodExplainabilityPanel (Phase 6 Automated Rainfall Breakdown)
 *
 * Displays automatically retrieved cumulative rainfall totals and daily
 * observations for the preceding 10 days, preserving missing observations
 * without zero-filling and clarifying source limitations.
 */
export default function FloodExplainabilityPanel({
  rainfallData,
}) {
  const calc = rainfallData?.calculated_features || null;
  const dailyObs = rainfallData?.daily_observations || [];
  const warnings = rainfallData?.missing_data_warnings || [];

  const rainfallValues = calc
    ? RAINFALL_WINDOWS.map((win) => ({
        ...win,
        value: calc[win.key],
      }))
    : [];

  const maxRain = rainfallValues.reduce(
    (acc, item) => (typeof item.value === 'number' ? Math.max(acc, item.value) : acc),
    0
  );

  return (
    <section
      aria-labelledby="flood-explain-heading"
      className="bg-navy-surface border border-navy-border rounded-xl p-6 shadow-lg flex flex-col justify-between gap-5"
    >
      <div className="space-y-4">
        <div className="border-b border-navy-border pb-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-electric uppercase tracking-wider">
            <BarChart3 className="w-4 h-4" />
            <span>Automated Rainfall Breakdown</span>
          </div>
          <h2 id="flood-explain-heading" className="text-base font-semibold text-cool-white mt-1">
            Retrieved Daily &amp; Cumulative Rainfall
          </h2>
        </div>

        {!rainfallData ? (
          <div className="p-4 rounded-lg bg-navy-base border border-navy-border text-xs text-cool-muted leading-relaxed">
            Once you click <strong className="text-cool-white">Assess Flood Severity</strong>, the
            automatically fetched 1-day to 10-day rainfall totals and daily observations will appear
            here for review.
          </div>
        ) : (
          <>
            {/* Cumulative Window Bars */}
            <div className="p-4 rounded-lg bg-navy-base border border-navy-border space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-cool-white flex items-center gap-1.5">
                  <CloudRain className="w-3.5 h-3.5 text-electric" />
                  <span>Cumulative Windows Before {rainfallData.assessment_date}</span>
                </span>
                <span className="text-xs text-cool-muted">Millimetres (mm)</span>
              </div>

              <div className="space-y-2.5">
                {rainfallValues.map((item) => {
                  const hasVal = typeof item.value === 'number';
                  const barPct =
                    hasVal && maxRain > 0 ? Math.max(4, (item.value / maxRain) * 100) : 0;
                  return (
                    <div key={item.key} className="space-y-1">
                      <div className="flex justify-between text-xs">
                        <span className="text-cool-muted">{item.shortLabel}</span>
                        <span
                          className={`font-semibold ${
                            hasVal ? 'text-cool-white' : 'text-amber-accent'
                          }`}
                        >
                          {hasVal ? `${item.value.toFixed(1)} mm` : 'Unavailable'}
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-full bg-navy-surface overflow-hidden">
                        {hasVal && (
                          <div
                            className="h-full rounded-full bg-electric/85"
                            style={{ width: `${barPct}%` }}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Daily Observations List */}
            {dailyObs.length > 0 && (
              <div className="p-4 rounded-lg bg-navy-base border border-navy-border space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-cool-white">
                    Daily District Values ({rainfallData.observation_window?.start_date} to{' '}
                    {rainfallData.observation_window?.end_date})
                  </span>
                  <span className="text-[11px] text-cool-muted">
                    0.0 mm = dry day · Missing = no data (never set to 0)
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                  {dailyObs.map((obs) => (
                    <div
                      key={obs.date}
                      className="p-2 rounded bg-navy-surface border border-navy-border/80"
                    >
                      <span className="text-[11px] text-cool-muted block">{obs.date}</span>
                      <span
                        className={`font-semibold block mt-0.5 ${
                          typeof obs.rainfall_mm === 'number'
                            ? 'text-cool-white'
                            : 'text-amber-accent'
                        }`}
                      >
                        {typeof obs.rainfall_mm === 'number'
                          ? `${obs.rainfall_mm.toFixed(1)} mm`
                          : 'Missing'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {warnings.length > 0 && (
              <div className="p-3.5 rounded-lg bg-navy-elevated/60 border border-navy-border text-xs text-cool-muted flex items-start gap-2 leading-relaxed">
                <Info className="w-4 h-4 text-electric shrink-0 mt-0.5" />
                <div className="space-y-1">
                  {warnings.map((w, idx) => (
                    <p key={idx}>{w}</p>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Official Warning Distinction Notice */}
      <div className="p-3.5 rounded-lg bg-amber-accent/10 border border-amber-accent/30 text-xs text-amber-100/90 flex items-start gap-2.5 leading-relaxed">
        <ShieldAlert className="w-4 h-4 text-amber-accent shrink-0 mt-0.5" />
        <div>
          <strong className="text-amber-accent block mb-0.5">
            Decision-Support Only — Not an Official Warning
          </strong>
          Always follow official flood bulletins, danger-level advisories, and evacuation orders
          from IMD, CWC, NDMA, and State Disaster Management Authorities.
        </div>
      </div>
    </section>
  );
}
