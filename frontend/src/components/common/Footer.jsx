import React from 'react';
import { ShieldCheck, PhoneCall } from 'lucide-react';

export default function Footer() {
  const currentYear = new Date().getFullYear();

  return (
    <footer className="border-t border-navy-border bg-navy-surface text-cool-muted text-xs">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-5">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-start">
          {/* Column 1: Platform Identity */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 text-cool-white font-semibold text-sm">
              <ShieldCheck className="w-4 h-4 text-electric shrink-0" aria-hidden="true" />
              <span>Natural Disaster Intelligence Platform</span>
            </div>
            <p className="text-cool-muted leading-relaxed">
              Public disaster awareness, hazard reporting, and emergency coordination portal.
            </p>
          </div>

          {/* Column 2: Data & Advisory Policy */}
          <div className="space-y-1.5">
            <h4 className="text-cool-white font-semibold text-xs uppercase tracking-wider">
              Information &amp; Advisories
            </h4>
            <p className="text-cool-muted leading-relaxed">
              Risk indicators support preparedness and response planning. Sample planning items are clearly labeled
              where live feeds are not connected.
            </p>
          </div>

          {/* Column 3: National Emergency Contacts */}
          <div className="space-y-1.5">
            <h4 className="text-cool-white font-semibold text-xs uppercase tracking-wider flex items-center gap-1.5">
              <PhoneCall className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
              <span>24x7 Emergency Helplines</span>
            </h4>
            <div className="flex flex-wrap gap-2 text-[11px]">
              <a
                href="tel:112"
                className="px-2.5 py-1 rounded-lg bg-navy-base border border-navy-border text-cool-white hover:border-electric transition-colors"
              >
                National Emergency: <strong className="text-rose-300">112</strong>
              </a>
              <a
                href="tel:1078"
                className="px-2.5 py-1 rounded-lg bg-navy-base border border-navy-border text-cool-white hover:border-electric transition-colors"
              >
                NDMA Helpline: <strong className="text-amber-accent">1078</strong>
              </a>
              <a
                href="tel:108"
                className="px-2.5 py-1 rounded-lg bg-navy-base border border-navy-border text-cool-white hover:border-electric transition-colors"
              >
                Medical: <strong className="text-teal-300">108</strong>
              </a>
            </div>
          </div>
        </div>

        <div className="border-t border-navy-border/60 pt-4 flex flex-col sm:flex-row items-center justify-between gap-2 text-cool-faint text-[11px]">
          <p>&copy; {currentYear} Natural Disaster Intelligence Platform (N-DIP).</p>
          <span className="text-cool-muted">Preparedness &amp; Decision-Support Portal</span>
        </div>
      </div>
    </footer>
  );
}
