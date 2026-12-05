import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  Siren,
  BellRing,
  Boxes,
  Radar,
  HandHeart,
} from 'lucide-react';

const GOV_SUB_ITEMS = [
  { name: 'Overview', path: '/dashboard', icon: LayoutDashboard },
  { name: 'Incident Management', path: '/gov/incidents', icon: Siren },
  { name: 'Alert Management', path: '/gov/alerts', icon: BellRing },
  { name: 'Resource Management', path: '/gov/resources', icon: Boxes },
  { name: 'Assistance Requests', path: '/gov/assistance-requests', icon: HandHeart },
  { name: 'Monitoring', path: '/gov/monitoring', icon: Radar },
];

export default function GovSubNav() {
  return (
    <nav
      aria-label="Government Dashboard Sections"
      className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-xl bg-navy-surface border border-navy-border"
    >
      {GOV_SUB_ITEMS.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.path}
            to={item.path}
            className={({ isActive }) =>
              `inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                isActive
                  ? 'bg-electric text-white shadow-sm'
                  : 'text-cool-muted hover:text-cool-white hover:bg-navy-elevated'
              }`
            }
          >
            <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{item.name}</span>
          </NavLink>
        );
      })}
    </nav>
  );
}
