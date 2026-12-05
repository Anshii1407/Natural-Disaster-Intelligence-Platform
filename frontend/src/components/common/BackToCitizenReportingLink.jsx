import React from 'react';
import { Link } from 'react-router-dom';

/**
 * Consistent top-left return navigation button for subpages opened from Citizen Reporting.
 */
export default function BackToCitizenReportingLink() {
  return (
    <div className="flex items-center">
      <Link
        to="/report"
        className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-navy-surface hover:bg-navy-elevated border border-navy-border text-xs sm:text-sm font-medium text-cool-white transition-colors"
      >
        ← Back to Citizen Reporting
      </Link>
    </div>
  );
}
