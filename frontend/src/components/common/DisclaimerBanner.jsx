import React from 'react';
import { AlertTriangle, Info } from 'lucide-react';

export default function DisclaimerBanner({ variant = 'amber' }) {
  const isAmber = variant === 'amber';

  return (
    <aside
      aria-label="Public Safety Notice"
      className={`border-b text-xs transition-colors ${
        isAmber
          ? 'bg-navy-surface/95 border-amber-accent/30 text-cool-muted'
          : 'bg-navy-surface/95 border-electric/30 text-cool-muted'
      }`}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2 flex items-center gap-2.5">
        <div className="shrink-0">
          {isAmber ? (
            <AlertTriangle className="w-4 h-4 text-amber-accent" aria-hidden="true" />
          ) : (
            <Info className="w-4 h-4 text-electric" aria-hidden="true" />
          )}
        </div>
        <p className="flex-1 leading-snug text-xs">
          <span
            className={`font-semibold uppercase tracking-wider text-[11px] mr-1.5 ${
              isAmber ? 'text-amber-accent' : 'text-electric'
            }`}
          >
            Advisory Notice:
          </span>
          Risk indicators and flood tools support disaster preparedness and planning. In an immediate
          life-threatening emergency, call <strong className="text-cool-white">112</strong> or{' '}
          <strong className="text-cool-white">1078</strong>.
        </p>
      </div>
    </aside>
  );
}
