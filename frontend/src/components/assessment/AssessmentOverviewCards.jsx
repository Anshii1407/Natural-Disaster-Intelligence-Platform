import React from 'react';
import { ShieldAlert, AlertTriangle, Eye, Layers } from 'lucide-react';
import StatusBadge from '../common/StatusBadge';

export default function AssessmentOverviewCards({ coverageStats, selectedDistrict }) {
  const cards = [
    {
      id: 'overall',
      title: 'Overall Risk Overview',
      value: selectedDistrict ? selectedDistrict.district_name : 'National Baseline',
      subtitle: selectedDistrict
        ? `${selectedDistrict.state_name} · Overview Mode`
        : 'Multi-hazard live scoring pending',
      badge: 'Demo Overview',
      badgeVariant: 'pending',
      icon: ShieldAlert,
      iconColor: 'text-electric',
    },
    {
      id: 'high-risk',
      title: 'High-Risk Areas',
      value: 'Not Connected',
      subtitle: 'Live district alert feed required for real high-risk counts',
      badge: 'Sample / Pending',
      badgeVariant: 'offline',
      icon: AlertTriangle,
      iconColor: 'text-amber-accent',
    },
    {
      id: 'monitoring',
      title: 'Areas Under Monitoring',
      value: `${coverageStats.totalStates} States / UTs`,
      subtitle: `${coverageStats.totalDistricts} official districts registered in NDIP`,
      badge: 'Verified Directory',
      badgeVariant: 'verified',
      icon: Eye,
      iconColor: 'text-emerald-400',
    },
    {
      id: 'coverage',
      title: 'Risk Assessment Coverage',
      value: `${coverageStats.coveragePercent}% Spatial`,
      subtitle: `${coverageStats.mappedBoundaryDistricts} of ${coverageStats.totalDistricts} districts boundary-ready`,
      badge: '1 AI Hazard Active',
      badgeVariant: 'info',
      icon: Layers,
      iconColor: 'text-electric',
    },
  ];

  return (
    <section aria-labelledby="overview-heading" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="overview-heading" className="text-sm font-semibold uppercase tracking-wider text-cool-muted">
          Risk Assessment Overview
        </h2>
        <span className="text-xs text-cool-faint">
          Verified platform figures shown alongside clearly labeled demonstration placeholders
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.id}
              className="bg-navy-surface border border-navy-border rounded-xl p-5 flex flex-col justify-between gap-3 shadow-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-medium text-cool-muted">{card.title}</span>
                <div className="p-2 rounded-lg bg-navy-base border border-navy-border shrink-0">
                  <Icon className={`w-4 h-4 ${card.iconColor}`} aria-hidden="true" />
                </div>
              </div>

              <div>
                <div className="text-xl font-bold text-cool-white tracking-tight">
                  {card.value}
                </div>
                <p className="text-xs text-cool-muted mt-1 leading-snug">{card.subtitle}</p>
              </div>

              <div className="pt-1">
                <StatusBadge variant={card.badgeVariant} showDot={false}>
                  {card.badge}
                </StatusBadge>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
