import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  Search,
  MapPin,
  Clock,
  RefreshCw,
  Loader2,
  AlertTriangle,
  ShieldCheck,
  CheckCircle2,
} from 'lucide-react';
import BackToCitizenReportingLink from '../../components/common/BackToCitizenReportingLink';
import StatusBadge from '../../components/common/StatusBadge';
import { fetchMapLayersApi } from '../../services/mapApi';
import { fetchAssessmentHistoryApi } from '../../services/citizenApi';
import { formatDateTime } from '../../utils/districtLookup';

function severityVariant(severity) {
  const s = String(severity || '').toLowerCase();
  if (s === 'emergency' || s === 'severe') return 'severe';
  if (s === 'warning' || s === 'high') return 'high';
  if (s === 'watch' || s === 'moderate') return 'moderate';
  return 'info';
}

export default function CitizenAlertsPage() {
  const [status, setStatus] = useState('loading');
  const [alerts, setAlerts] = useState([]);
  const [recentAssessments, setRecentAssessments] = useState([]);
  const [error, setError] = useState(null);

  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [disasterFilter, setDisasterFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [refreshNonce, setRefreshNonce] = useState(0);

  const handleRefresh = () => {
    setStatus('loading');
    setError(null);
    setRefreshNonce((n) => n + 1);
  };

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    Promise.all([
      fetchMapLayersApi({ signal: controller.signal }),
      fetchAssessmentHistoryApi({ limit: 8 }, { signal: controller.signal }).catch(() => ({ data: [] })),
    ])
      .then(([layersRes, historyRes]) => {
        if (!active) return;
        const alertFeatures = (layersRes?.features || []).filter(
          (f) => f?.properties?.layerType === 'government_alert'
        );
        setAlerts(alertFeatures);
        setRecentAssessments(Array.isArray(historyRes?.data) ? historyRes.data : []);
        setStatus('ready');
      })
      .catch((err) => {
        if (!active || err?.isCallerAbort) return;
        setError(err?.message || 'Unable to load alerts and advisories right now.');
        setStatus('error');
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [refreshNonce]);

  const filteredAlerts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return alerts.filter((item) => {
      const p = item.properties || {};
      if (severityFilter !== 'ALL' && p.severity !== severityFilter) return false;
      if (disasterFilter !== 'ALL' && p.disasterType !== disasterFilter) return false;
      if (
        q &&
        !String(p.title || '').toLowerCase().includes(q) &&
        !String(p.regionName || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [alerts, severityFilter, disasterFilter, searchQuery]);

  return (
    <div className="space-y-6">
      <BackToCitizenReportingLink />
      {/* Header */}
      <header className="border-b border-navy-border pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-electric flex items-center gap-1.5">
            <Bell className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Official Broadcasts</span>
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold text-cool-white tracking-tight mt-1">
            Alerts &amp; Notifications
          </h1>
          <p className="text-sm text-cool-muted mt-1 max-w-2xl">
            Live public warnings, advisories, and safety directives issued by government disaster management authorities.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefresh}
          disabled={status === 'loading'}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-navy-surface hover:bg-navy-elevated border border-navy-border text-xs font-semibold text-cool-white transition-colors cursor-pointer disabled:opacity-60 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-electric ${status === 'loading' ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh Alerts</span>
        </button>
      </header>

      {/* Filter Bar */}
      <div className="bg-navy-surface border border-navy-border rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-5">
          <label htmlFor="citizen-alert-search" className="block text-xs font-medium text-cool-white mb-1">
            Search Region or Alert Title
          </label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-cool-faint absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              id="citizen-alert-search"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="e.g., Assam, Guwahati, Flood..."
              className="w-full pl-8 pr-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white placeholder:text-cool-faint focus:outline-none focus:border-electric"
            />
          </div>
        </div>

        <div className="md:col-span-4">
          <label htmlFor="citizen-alert-severity" className="block text-xs font-medium text-cool-white mb-1">
            Severity Level
          </label>
          <select
            id="citizen-alert-severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            className="w-full px-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white focus:outline-none focus:border-electric"
          >
            <option value="ALL">All Severities</option>
            <option value="Emergency">Emergency</option>
            <option value="Warning">Warning</option>
            <option value="Watch">Watch</option>
            <option value="Advisory">Advisory</option>
          </select>
        </div>

        <div className="md:col-span-3">
          <label htmlFor="citizen-alert-type" className="block text-xs font-medium text-cool-white mb-1">
            Hazard Type
          </label>
          <select
            id="citizen-alert-type"
            value={disasterFilter}
            onChange={(e) => setDisasterFilter(e.target.value)}
            className="w-full px-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white focus:outline-none focus:border-electric"
          >
            <option value="ALL">All Hazards</option>
            <option value="flood">Flood</option>
            <option value="heatwave">Heatwave</option>
          </select>
        </div>
      </div>

      {/* Main Alert List */}
      {status === 'loading' ? (
        <div className="bg-navy-surface border border-navy-border rounded-xl p-10 flex flex-col items-center justify-center text-center space-y-3">
          <Loader2 className="w-7 h-7 text-electric animate-spin" aria-hidden="true" />
          <p className="text-sm text-cool-muted">Checking active official alerts...</p>
        </div>
      ) : status === 'error' ? (
        <div role="alert" className="bg-navy-surface border border-rose-500/40 rounded-xl p-8 text-center space-y-3">
          <AlertTriangle className="w-8 h-8 text-rose-400 mx-auto" aria-hidden="true" />
          <h2 className="text-base font-semibold text-cool-white">Unable to Load Alerts</h2>
          <p className="text-xs text-cool-muted max-w-md mx-auto">{error}</p>
          <button
            type="button"
            onClick={handleRefresh}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-electric hover:bg-electric-hover text-white text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      ) : filteredAlerts.length === 0 ? (
        <div className="bg-navy-surface border border-navy-border rounded-xl p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center mx-auto text-emerald-400">
            <ShieldCheck className="w-6 h-6" aria-hidden="true" />
          </div>
          <h2 className="text-base font-semibold text-cool-white">
            {alerts.length === 0 ? 'No Active Official Alerts' : 'No Matching Alerts'}
          </h2>
          <p className="text-xs text-cool-muted max-w-md mx-auto leading-relaxed">
            {alerts.length === 0
              ? 'Authorities have no active emergency broadcasts at this moment. Keep checking local advisories and report any hazards you observe.'
              : 'Try clearing your search text or changing the severity and hazard filters.'}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredAlerts.map((alert) => {
            const p = alert.properties || {};
            const directives = Array.isArray(p.actionDirectives) ? p.actionDirectives : [];
            return (
              <article
                key={alert.id}
                className="bg-navy-surface border border-navy-border rounded-xl p-5 sm:p-6 space-y-3 shadow-sm"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge variant={severityVariant(p.severity)}>
                        {p.severity}
                      </StatusBadge>
                      <span className="text-xs font-medium uppercase tracking-wider text-cool-muted">
                        {p.disasterType}
                      </span>
                    </div>
                    <h2 className="text-lg font-semibold text-cool-white">{p.title}</h2>
                  </div>

                  <div className="flex items-center gap-1.5 text-xs text-cool-muted">
                    <Clock className="w-3.5 h-3.5 text-cool-faint" aria-hidden="true" />
                    <span>Valid until {formatDateTime(p.expiresAt)}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs text-cool-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
                    <span>Affected Area: <strong className="text-cool-white">{p.regionName}</strong></span>
                  </span>
                  {p.radiusKm && <span>Coverage Radius: {p.radiusKm} km</span>}
                </div>

                {directives.length > 0 && (
                  <div className="bg-navy-base border border-navy-border rounded-xl p-3.5 space-y-1.5">
                    <div className="text-xs font-semibold text-cool-white">Recommended Safety Actions</div>
                    <ul className="space-y-1 text-xs text-cool-muted">
                      {directives.map((dir, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-teal-400 shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{dir}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Recent Regional Risk Advisories */}
      <section className="bg-navy-surface border border-navy-border rounded-xl p-6 space-y-4">
        <div className="border-b border-navy-border pb-3">
          <h2 className="text-base font-semibold text-cool-white">Recent Recorded Risk Assessments</h2>
          <p className="text-xs text-cool-muted mt-0.5">
            Recent regional hazard records for reference (not active emergency alerts).
          </p>
        </div>

        {recentAssessments.length === 0 ? (
          <p className="text-xs text-cool-muted py-3">
            No recent regional risk records are available right now.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {recentAssessments.map((item) => (
              <div
                key={item._id}
                className="p-3.5 rounded-xl bg-navy-base border border-navy-border flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-cool-white truncate">{item.region}</div>
                  <div className="text-xs text-cool-muted capitalize">
                    {item.disasterType} &middot; {formatDateTime(item.assessedAt)}
                  </div>
                </div>
                <StatusBadge variant={severityVariant(item.riskLevel)} showDot={false}>
                  {item.riskLevel}
                </StatusBadge>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
