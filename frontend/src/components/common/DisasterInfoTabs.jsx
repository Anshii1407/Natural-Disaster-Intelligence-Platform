import React from 'react';
import { NavLink } from 'react-router-dom';
import { Activity, Map } from 'lucide-react';

/**
 * Compact sub-navigation inside Citizen Module 2 (Disaster Information)
 * allowing seamless switching between District Risk & Rainfall (/assessment)
 * and Interactive India Map (/map) without duplicating pages or cluttering the sidebar.
 */
export default function DisasterInfoTabs() {
  return (
    <div
      role="navigation"
      aria-label="Disaster Information Views"
      className="inline-flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-navy-surface border border-navy-border"
    >
      <NavLink
        to="/assessment"
        className={({ isActive }) =>
          `inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
            isActive
              ? 'bg-electric text-white shadow-sm'
              : 'text-cool-muted hover:text-cool-white hover:bg-navy-elevated'
          }`
        }
      >
        <Activity className="w-4 h-4" aria-hidden="true" />
        <span>District Risk &amp; Rainfall</span>
      </NavLink>

      <NavLink
        to="/map"
        className={({ isActive }) =>
          `inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium transition-colors ${
            isActive
              ? 'bg-electric text-white shadow-sm'
              : 'text-cool-muted hover:text-cool-white hover:bg-navy-elevated'
          }`
        }
      >
        <Map className="w-4 h-4" aria-hidden="true" />
        <span>Interactive Hazard Map</span>
      </NavLink>
    </div>
  );
}
