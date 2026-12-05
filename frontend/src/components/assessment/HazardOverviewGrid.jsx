import React from 'react';
import { Droplets, Flame, Mountain, Wind } from 'lucide-react';
import StatusBadge from '../common/StatusBadge';

const ICON_MAP = {
  flood: { Icon: Droplets, style: 'bg-electric/15 border-electric/30 text-electric' },
  heatwave: { Icon: Flame, style: 'bg-amber-accent/15 border-amber-accent/30 text-amber-accent' },
  landslide: { Icon: Mountain, style: 'bg-teal-500/15 border-teal-500/30 text-teal-300' },
  cyclone: { Icon: Wind, style: 'bg-navy-elevated border-navy-border text-cool-muted' },
};

export default function HazardOverviewGrid({ hazards }) {
  return (
    <section aria-labelledby="hazard-overview-heading" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="hazard-overview-heading" className="text-sm font-semibold uppercase tracking-wider text-cool-muted">
          Multi-Hazard Assessment Overview
        </h2>
        <span className="text-xs text-cool-faint">
          Displays actual operational readiness per hazard without overstated model claims
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {hazards.map((hazard) => {
          const iconEntry = ICON_MAP[hazard.iconKey] || ICON_MAP.flood;
          const Icon = iconEntry.Icon;

          return (
            <div
              key={hazard.id}
              className="bg-navy-surface border border-navy-border rounded-xl p-5 flex flex-col justify-between gap-4 shadow-sm"
            >
              <div className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className={`w-9 h-9 rounded-lg border flex items-center justify-center ${iconEntry.style}`}>
                      <Icon className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <div>
                      <h3 className="text-base font-semibold text-cool-white">{hazard.name}</h3>
                      <span className="text-[11px] text-cool-faint block">{hazard.modelType}</span>
                    </div>
                  </div>
                  <StatusBadge variant={hazard.badgeVariant} showDot={false}>
                    {hazard.statusLabel}
                  </StatusBadge>
                </div>

                <p className="text-xs text-cool-muted leading-relaxed">{hazard.description}</p>
              </div>

              <div className="pt-3 border-t border-navy-border flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-cool-faint">{hazard.availableInputs}</span>
                {hazard.id === 'flood' && (
                  <span className="text-[11px] font-medium text-electric">
                    Available inline above for selected district
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
