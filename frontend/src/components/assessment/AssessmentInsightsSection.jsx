import React from 'react';
import { ClipboardCheck, ListChecks, ShieldAlert, Info } from 'lucide-react';
import StatusBadge from '../common/StatusBadge';

export default function AssessmentInsightsSection({ insights }) {
  return (
    <section
      aria-labelledby="assessment-insights-heading"
      className="bg-navy-surface border border-navy-border rounded-xl p-6 shadow-lg flex flex-col justify-between gap-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-navy-border pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-electric uppercase tracking-wider">
            <ClipboardCheck className="w-4 h-4" />
            <span>Assessment Insights</span>
          </div>
          <h2 id="assessment-insights-heading" className="text-base font-semibold text-cool-white mt-1">
            Summary &amp; Preparedness Guidance ({insights.areaLabel})
          </h2>
        </div>

        <StatusBadge variant="info" showDot={false}>
          Reference Guidance (Not AI-Generated)
        </StatusBadge>
      </div>

      <div className="space-y-4">
        {/* Risk Summary */}
        <div className="p-3.5 rounded-lg bg-navy-base border border-navy-border space-y-1.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-electric">
            Risk Summary
          </h3>
          <p className="text-xs text-cool-white leading-relaxed">{insights.riskSummary}</p>
        </div>

        {/* Major Contributing Factors */}
        <div className="p-3.5 rounded-lg bg-navy-base border border-navy-border space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-electric flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5" />
            <span>Major Contributing Factors</span>
          </h3>
          <ul className="list-disc list-inside space-y-1 text-xs text-cool-muted">
            {insights.contributingFactors.map((item, idx) => (
              <li key={idx} className="leading-relaxed">
                {item}
              </li>
            ))}
          </ul>
        </div>

        {/* Suggested Preparedness Actions */}
        <div className="p-3.5 rounded-lg bg-navy-base border border-navy-border space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
            <ListChecks className="w-3.5 h-3.5" />
            <span>Suggested Preparedness Actions</span>
          </h3>
          <ul className="list-disc list-inside space-y-1 text-xs text-cool-muted">
            {insights.preparednessActions.map((action, idx) => (
              <li key={idx} className="leading-relaxed">
                {action}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="p-3 rounded-lg bg-amber-accent/10 border border-amber-accent/30 text-xs text-amber-100/90 flex items-start gap-2 leading-relaxed">
        <ShieldAlert className="w-4 h-4 text-amber-accent shrink-0 mt-0.5" />
        <span>
          Guidance above is rule-based reference material rather than live AI output or an official
          disaster warning. Always follow IMD, CWC, NDMA, and SDMA bulletins.
        </span>
      </div>
    </section>
  );
}
