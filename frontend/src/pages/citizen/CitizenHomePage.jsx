import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Home,
  Bell,
  PhoneCall,
  ClipboardList,
  Info,
  LifeBuoy,
  HandHeart,
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  Loader2,
  ArrowRight,
  MapPin,
  CloudRain,
  CheckCircle2,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import StatusBadge from '../../components/common/StatusBadge';
import { fetchMapLayersApi } from '../../services/mapApi';
import {
  fetchLatestAssessmentsApi,
  fetchPublicReportsApi,
} from '../../services/citizenApi';
import { formatDateTime } from '../../utils/districtLookup';

function mapSeverityToBadge(severity) {
  const s = String(severity || '').toLowerCase();
  if (s === 'emergency' || s === 'severe' || s === 'critical') return 'severe';
  if (s === 'warning' || s === 'high') return 'high';
  if (s === 'watch' || s === 'moderate') return 'moderate';
  return 'info';
}

export default function CitizenHomePage() {
  const { user, isAuthenticated } = useAuth();
  const [state, setState] = useState({
    status: 'loading',
    alerts: [],
    reports: [],
    latestFlood: null,
    latestHeatwave: null,
    error: null,
  });

  const [refreshNonce, setRefreshNonce] = useState(0);

  const handleRetry = () => {
    setState((prev) => ({ ...prev, status: 'loading', error: null }));
    setRefreshNonce((n) => n + 1);
  };

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    Promise.all([
      fetchMapLayersApi({ signal: controller.signal }).catch(() => ({ features: [] })),
      fetchLatestAssessmentsApi({ signal: controller.signal }).catch(() => ({ data: {} })),
      fetchPublicReportsApi({ limit: 4 }, { signal: controller.signal }).catch(() => ({ data: [] })),
    ])
      .then(([layersRes, latestRes, publicReportsRes]) => {
        if (!active) return;
        const alertFeatures = (layersRes?.features || []).filter(
          (f) => f?.properties?.layerType === 'government_alert'
        );
        setState({
          status: 'ready',
          alerts: alertFeatures,
          reports: Array.isArray(publicReportsRes?.data) ? publicReportsRes.data : [],
          latestFlood: latestRes?.data?.flood || null,
          latestHeatwave: latestRes?.data?.heatwave || null,
          error: null,
        });
      })
      .catch((err) => {
        if (!active || err?.isCallerAbort) return;
        setState((prev) => ({
          ...prev,
          status: 'error',
          error: err?.message || 'Unable to load public safety overview right now.',
        }));
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [refreshNonce]);

  return (
    <div className="space-y-6">
      {/* Welcome & Quick Actions */}
      <section className="bg-navy-surface border border-navy-border rounded-2xl p-6 shadow-lg flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-2 max-w-2xl">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-electric">
              <Home className="w-3.5 h-3.5" aria-hidden="true" />
              N-DIP Citizen Panel
            </span>
            <StatusBadge variant="info" showDot={false}>
              {isAuthenticated ? `Signed in as ${user?.name}` : 'Public Access Mode'}
            </StatusBadge>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-cool-white">
            Public Safety &amp; Disaster Overview
          </h1>
          <p className="text-sm text-cool-muted leading-relaxed">
            Check active government alerts, explore district rainfall and map information, report local
            hazards, or reach emergency services quickly.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Link
            to="/citizen/assistance"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-accent hover:bg-amber-400 text-navy-900 text-sm font-semibold shadow-sm transition-colors"
          >
            <HandHeart className="w-4 h-4" aria-hidden="true" />
            <span>Request Emergency Assistance</span>
          </Link>
          <Link
            to="/citizen/sos"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-sm font-semibold shadow-sm transition-colors"
          >
            <PhoneCall className="w-4 h-4" aria-hidden="true" />
            <span>Emergency SOS</span>
          </Link>
          <Link
            to="/report"
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-electric hover:bg-electric-hover text-white text-sm font-semibold shadow-sm transition-colors"
          >
            <ClipboardList className="w-4 h-4" aria-hidden="true" />
            <span>Report Incident</span>
          </Link>
        </div>
      </section>

      {/* Loading / Error Bar */}
      {state.status === 'loading' && (
        <div className="bg-navy-surface border border-navy-border rounded-xl p-6 flex items-center gap-3 text-sm text-cool-muted">
          <Loader2 className="w-5 h-5 text-electric animate-spin shrink-0" aria-hidden="true" />
          <span>Loading active alerts, verified reports, and latest assessments...</span>
        </div>
      )}

      {state.status === 'error' && (
        <div
          role="alert"
          className="bg-navy-surface border border-rose-500/40 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 text-sm text-rose-200">
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{state.error}</span>
          </div>
          <button
            type="button"
            onClick={handleRetry}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-navy-elevated hover:bg-navy-base border border-navy-border text-xs font-semibold text-cool-white cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Live Status Summary Cards */}
      <section aria-label="Live Safety Summary" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-navy-surface border border-navy-border rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-cool-muted">Active Official Alerts</span>
            <Bell className="w-4 h-4 text-amber-accent" aria-hidden="true" />
          </div>
          <div className="text-2xl font-bold text-cool-white">
            {state.status === 'loading' ? '—' : state.alerts.length}
          </div>
          <p className="text-xs text-cool-muted">
            {state.alerts.length > 0
              ? 'Active advisories & warnings issued by authorities'
              : 'No active official alerts reported right now'}
          </p>
        </div>

        <div className="bg-navy-surface border border-navy-border rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-cool-muted">Verified Field Reports</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          </div>
          <div className="text-2xl font-bold text-cool-white">
            {state.status === 'loading' ? '—' : state.reports.length}
          </div>
          <p className="text-xs text-cool-muted">
            Recent citizen reports confirmed by authorities
          </p>
        </div>

        <div className="bg-navy-surface border border-navy-border rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-cool-muted">Latest Flood Record</span>
            <CloudRain className="w-4 h-4 text-electric" aria-hidden="true" />
          </div>
          <div className="text-lg font-bold text-cool-white truncate">
            {state.latestFlood
              ? `${state.latestFlood.riskLevel} (${state.latestFlood.region})`
              : 'No Recent Record'}
          </div>
          <p className="text-xs text-cool-muted">
            {state.latestFlood
              ? `Updated ${formatDateTime(state.latestFlood.assessedAt)}`
              : 'Select a district in Disaster Information for live rainfall'}
          </p>
        </div>

        <div className="bg-navy-surface border border-navy-border rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-cool-muted">Emergency Helplines</span>
            <PhoneCall className="w-4 h-4 text-rose-400" aria-hidden="true" />
          </div>
          <div className="text-2xl font-bold text-cool-white">112 / 1078</div>
          <p className="text-xs text-cool-muted">
            24x7 National Emergency &amp; NDMA Disaster Helpline
          </p>
        </div>
      </section>

      {/* Main Content Grid: Official Alerts + Verified Community Reports */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Active Alerts Preview */}
        <section className="bg-navy-surface border border-navy-border rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-navy-border pb-3">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-amber-accent" aria-hidden="true" />
              <h2 className="text-base font-semibold text-cool-white">Recent Official Alerts</h2>
            </div>
            <Link
              to="/citizen/alerts"
              className="inline-flex items-center gap-1 text-xs font-medium text-electric hover:text-electric-hover"
            >
              <span>View all</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>

          {state.alerts.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <ShieldCheck className="w-8 h-8 text-emerald-400 mx-auto" aria-hidden="true" />
              <p className="text-sm font-medium text-cool-white">No Active Emergency Alerts</p>
              <p className="text-xs text-cool-muted max-w-sm mx-auto">
                There are currently no active government alerts in the database. Continue monitoring local weather updates.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {state.alerts.slice(0, 3).map((alert) => {
                const p = alert.properties || {};
                return (
                  <div
                    key={alert.id}
                    className="p-4 rounded-xl bg-navy-base border border-navy-border space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-cool-white">{p.title}</span>
                      <StatusBadge variant={mapSeverityToBadge(p.severity)}>
                        {p.severity}
                      </StatusBadge>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-cool-muted">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
                        {p.regionName || 'Unspecified Region'}
                      </span>
                      <span className="capitalize">Hazard: {p.disasterType}</span>
                      <span>Expires: {formatDateTime(p.expiresAt)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Verified Community Reports Preview */}
        <section className="bg-navy-surface border border-navy-border rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-navy-border pb-3">
            <div className="flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-electric" aria-hidden="true" />
              <h2 className="text-base font-semibold text-cool-white">Verified Local Reports</h2>
            </div>
            <Link
              to="/report"
              className="inline-flex items-center gap-1 text-xs font-medium text-electric hover:text-electric-hover"
            >
              <span>Submit report</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>

          {state.reports.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <Info className="w-8 h-8 text-cool-faint mx-auto" aria-hidden="true" />
              <p className="text-sm font-medium text-cool-white">No Verified Reports Yet</p>
              <p className="text-xs text-cool-muted max-w-sm mx-auto">
                Verified hazard observations submitted by citizens will appear here once reviewed by authorities.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {state.reports.map((rep) => (
                <div
                  key={rep._id}
                  className="p-4 rounded-xl bg-navy-base border border-navy-border space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-cool-white capitalize">
                      {String(rep.hazardType || 'hazard').replace('_', ' ')}
                    </span>
                    <StatusBadge variant="verified" showDot={false}>
                      Verified
                    </StatusBadge>
                  </div>
                  <p className="text-xs text-cool-muted line-clamp-2">{rep.description}</p>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-cool-faint pt-1">
                    <span>{rep.address || 'Location Coordinates Recorded'}</span>
                    <span>{formatDateTime(rep.createdAt)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Quick Module Shortcuts */}
      <section aria-label="Citizen Modules" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Link
          to="/assessment"
          className="bg-navy-surface hover:bg-navy-elevated/80 border border-navy-border rounded-xl p-5 space-y-2 transition-colors group"
        >
          <Info className="w-5 h-5 text-electric" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-cool-white group-hover:text-electric transition-colors">
            Disaster Information
          </h3>
          <p className="text-xs text-cool-muted">
            Check district rainfall levels, risk indicators, and the interactive India map.
          </p>
        </Link>

        <Link
          to="/citizen/alerts"
          className="bg-navy-surface hover:bg-navy-elevated/80 border border-navy-border rounded-xl p-5 space-y-2 transition-colors group"
        >
          <Bell className="w-5 h-5 text-amber-accent" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-cool-white group-hover:text-electric transition-colors">
            Alerts &amp; Notifications
          </h3>
          <p className="text-xs text-cool-muted">
            Read official advisories, affected zones, and safety instructions.
          </p>
        </Link>

        <Link
          to="/report"
          className="bg-navy-surface hover:bg-navy-elevated/80 border border-navy-border rounded-xl p-5 space-y-2 transition-colors group"
        >
          <ClipboardList className="w-5 h-5 text-teal-400" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-cool-white group-hover:text-electric transition-colors">
            Report an Incident
          </h3>
          <p className="text-xs text-cool-muted">
            Submit flooding, waterlogging, or infrastructure damage with location.
          </p>
        </Link>

        <Link
          to="/citizen/safety"
          className="bg-navy-surface hover:bg-navy-elevated/80 border border-navy-border rounded-xl p-5 space-y-2 transition-colors group"
        >
          <LifeBuoy className="w-5 h-5 text-emerald-400" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-cool-white group-hover:text-electric transition-colors">
            Safety &amp; Help
          </h3>
          <p className="text-xs text-cool-muted">
            Emergency kit checklist, disaster safety steps, and platform guide.
          </p>
        </Link>
      </section>
    </div>
  );
}
