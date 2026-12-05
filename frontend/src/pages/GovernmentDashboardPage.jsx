import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  LayoutDashboard,
  BellRing,
  Siren,
  CheckCircle2,
  AlertTriangle,
  Radar,
  Boxes,
  RefreshCw,
  Loader2,
  ArrowRight,
  Clock,
  Shield,
  HandHeart,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import StatusBadge from '../components/common/StatusBadge';
import GovSubNav from '../components/layout/GovSubNav';
import {
  fetchGovDashboardSummaryApi,
  fetchGovReportsApi,
  fetchGovActiveAlertsApi,
} from '../services/governmentApi';
import { fetchLatestAssessmentsApi } from '../services/citizenApi';
import { formatDateTime } from '../utils/districtLookup';

function reportStatusVariant(status) {
  if (status === 'verified' || status === 'resolved') return 'verified';
  if (status === 'rejected') return 'alert';
  return 'pending';
}

function severityVariant(severity) {
  const s = String(severity || '').toLowerCase();
  if (s === 'emergency' || s === 'critical') return 'severe';
  if (s === 'warning' || s === 'high') return 'high';
  if (s === 'watch' || s === 'medium') return 'moderate';
  return 'info';
}

export default function GovernmentDashboardPage() {
  const { user, token } = useAuth();
  const [state, setState] = useState({
    status: 'loading',
    summary: null,
    recentReports: [],
    activeAlerts: [],
    latestFlood: null,
    error: null,
  });

  const [refreshNonce, setRefreshNonce] = useState(0);

  const handleRefresh = () => {
    setState((prev) => ({ ...prev, status: 'loading', error: null }));
    setRefreshNonce((n) => n + 1);
  };

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    Promise.all([
      fetchGovDashboardSummaryApi(token, { signal: controller.signal }),
      fetchGovReportsApi({ limit: 5 }, token, { signal: controller.signal }),
      fetchGovActiveAlertsApi(token, { signal: controller.signal }),
      fetchLatestAssessmentsApi({ signal: controller.signal }).catch(() => ({ data: {} })),
    ])
      .then(([summaryRes, reportsRes, alertsRes, latestRes]) => {
        if (!active) return;
        setState({
          status: 'ready',
          summary: summaryRes?.summary || null,
          recentReports: Array.isArray(reportsRes?.data) ? reportsRes.data : [],
          activeAlerts: Array.isArray(alertsRes?.data) ? alertsRes.data : [],
          latestFlood: latestRes?.data?.flood || null,
          error: null,
        });
      })
      .catch((err) => {
        if (!active || err?.isCallerAbort) return;
        setState((prev) => ({
          ...prev,
          status: 'error',
          error: err?.message || 'Unable to load government dashboard overview.',
        }));
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [token, refreshNonce]);

  const summary = state.summary || {
    activeAlertsCount: 0,
    pendingReportsCount: 0,
    verifiedReportsCount: 0,
    criticalRiskZonesCount: 0,
    pendingAssistanceRequestsCount: 0,
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="border-b border-navy-border pb-5 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className="text-xs font-mono font-semibold uppercase tracking-wider text-amber-accent flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Module 4 &middot; Authority Operations</span>
            </span>
            <StatusBadge variant="verified" showDot={false}>
              Official: {user?.name || user?.email}
            </StatusBadge>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-cool-white flex items-center gap-2.5">
            <LayoutDashboard className="w-7 h-7 text-electric shrink-0" aria-hidden="true" />
            <span>Government Dashboard</span>
          </h1>
          <p className="text-sm text-cool-muted mt-1 max-w-3xl">
            Manage incoming incident reports, emergency alerts, operational resources, disaster monitoring, and flood prediction.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefresh}
          disabled={state.status === 'loading'}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-navy-surface hover:bg-navy-elevated border border-navy-border text-xs font-semibold text-cool-white cursor-pointer disabled:opacity-60 self-start lg:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-electric ${state.status === 'loading' ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh Overview</span>
        </button>
      </header>

      <GovSubNav />

      {state.status === 'loading' && (
        <div className="bg-navy-surface border border-navy-border rounded-xl p-6 flex items-center gap-3 text-sm text-cool-muted">
          <Loader2 className="w-5 h-5 text-electric animate-spin shrink-0" aria-hidden="true" />
          <span>Loading live authority summary...</span>
        </div>
      )}

      {state.status === 'error' && (
        <div role="alert" className="bg-navy-surface border border-rose-500/40 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-sm text-rose-200">
            <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{state.error}</span>
          </div>
          <button
            type="button"
            onClick={handleRefresh}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-navy-elevated border border-navy-border text-xs font-semibold text-cool-white cursor-pointer shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* KPI Summary Cards */}
      <section aria-label="Operational Summary" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
        <div className="bg-navy-surface border border-navy-border rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-cool-muted">Active Alerts</span>
            <BellRing className="w-4 h-4 text-amber-accent" aria-hidden="true" />
          </div>
          <div className="text-2xl font-bold text-cool-white">{summary.activeAlertsCount}</div>
          <p className="text-xs text-cool-muted">Currently live official broadcasts</p>
        </div>

        <div className="bg-navy-surface border border-navy-border rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-cool-muted">Pending Incident Triage</span>
            <Siren className="w-4 h-4 text-rose-400" aria-hidden="true" />
          </div>
          <div className="text-2xl font-bold text-cool-white">{summary.pendingReportsCount}</div>
          <p className="text-xs text-cool-muted">Citizen &amp; SOS reports awaiting review</p>
        </div>

        <div className="bg-navy-surface border border-navy-border rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-cool-muted">Pending Assistance Requests</span>
            <HandHeart className="w-4 h-4 text-electric" aria-hidden="true" />
          </div>
          <div className="text-2xl font-bold text-cool-white">
            {summary.pendingAssistanceRequestsCount ?? 0}
          </div>
          <p className="text-xs text-cool-muted">
            <Link to="/gov/assistance-requests" className="text-electric hover:underline font-medium">
              Review citizen aid queue &rarr;
            </Link>
          </p>
        </div>

        <div className="bg-navy-surface border border-navy-border rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-cool-muted">Verified Incidents</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          </div>
          <div className="text-2xl font-bold text-cool-white">{summary.verifiedReportsCount}</div>
          <p className="text-xs text-cool-muted">Confirmed field observations</p>
        </div>

        <div className="bg-navy-surface border border-navy-border rounded-xl p-5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-cool-muted">High / Severe Risk Records</span>
            <AlertTriangle className="w-4 h-4 text-orange-400" aria-hidden="true" />
          </div>
          <div className="text-2xl font-bold text-cool-white">{summary.criticalRiskZonesCount}</div>
          <p className="text-xs text-cool-muted">
            {state.latestFlood
              ? `Latest flood: ${state.latestFlood.region} (${state.latestFlood.riskLevel})`
              : 'Logged high-risk assessments'}
          </p>
        </div>
      </section>

      {/* Recent Incident Queue + Active Broadcasts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Recent Reports */}
        <section className="bg-navy-surface border border-navy-border rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-navy-border pb-3">
            <div className="flex items-center gap-2">
              <Siren className="w-4 h-4 text-rose-400" aria-hidden="true" />
              <h2 className="text-base font-semibold text-cool-white">Recent Incident &amp; SOS Queue</h2>
            </div>
            <Link
              to="/gov/incidents"
              className="inline-flex items-center gap-1 text-xs font-medium text-electric hover:text-electric-hover"
            >
              <span>Manage all</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>

          {state.recentReports.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto" aria-hidden="true" />
              <p className="text-sm font-medium text-cool-white">No Incident Reports in Queue</p>
              <p className="text-xs text-cool-muted">
                Citizen reports and SOS requests will appear here as soon as they are submitted.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {state.recentReports.map((rep) => {
                const isSos = String(rep.description || '').startsWith('[EMERGENCY SOS]');
                return (
                  <div
                    key={rep._id}
                    className={`p-3.5 rounded-xl bg-navy-base border space-y-1.5 ${
                      isSos ? 'border-rose-500/40' : 'border-navy-border'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {isSos && <StatusBadge variant="severe" showDot={false}>SOS</StatusBadge>}
                        <span className="text-xs font-semibold text-cool-white capitalize">
                          {String(rep.hazardType || '').replace('_', ' ')}
                        </span>
                        <StatusBadge variant={severityVariant(rep.severitySelfReported)} showDot={false}>
                          {rep.severitySelfReported}
                        </StatusBadge>
                      </div>
                      <StatusBadge variant={reportStatusVariant(rep.status)} showDot={false}>
                        {rep.status}
                      </StatusBadge>
                    </div>
                    <p className="text-xs text-cool-muted line-clamp-2">{rep.description}</p>
                    <div className="text-[11px] text-cool-faint flex items-center justify-between">
                      <span>{rep.address || 'Coordinates recorded'}</span>
                      <span>{formatDateTime(rep.createdAt)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Active Official Alerts */}
        <section className="bg-navy-surface border border-navy-border rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-2 border-b border-navy-border pb-3">
            <div className="flex items-center gap-2">
              <BellRing className="w-4 h-4 text-amber-accent" aria-hidden="true" />
              <h2 className="text-base font-semibold text-cool-white">Active Official Alerts</h2>
            </div>
            <Link
              to="/gov/alerts"
              className="inline-flex items-center gap-1 text-xs font-medium text-electric hover:text-electric-hover"
            >
              <span>Manage alerts</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </Link>
          </div>

          {state.activeAlerts.length === 0 ? (
            <div className="py-8 text-center space-y-2">
              <BellRing className="w-8 h-8 text-cool-faint mx-auto" aria-hidden="true" />
              <p className="text-sm font-medium text-cool-white">No Active Broadcasts</p>
              <p className="text-xs text-cool-muted">
                Use Alert Management to issue regional warnings or advisories when needed.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {state.activeAlerts.slice(0, 4).map((alert) => (
                <div key={alert._id} className="p-3.5 rounded-xl bg-navy-base border border-navy-border space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-cool-white">{alert.title}</span>
                    <StatusBadge variant={severityVariant(alert.severity)} showDot={false}>
                      {alert.severity}
                    </StatusBadge>
                  </div>
                  <div className="text-xs text-cool-muted flex flex-wrap items-center gap-3">
                    <span>{alert.affectedArea?.regionName}</span>
                    <span className="inline-flex items-center gap-1 text-[11px] text-cool-faint">
                      <Clock className="w-3 h-3" aria-hidden="true" />
                      Expires {formatDateTime(alert.expiresAt)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Quick Action Shortcuts */}
      <section aria-label="Government Operations" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Link
          to="/gov/monitoring"
          className="bg-navy-surface hover:bg-navy-elevated/80 border border-navy-border rounded-xl p-5 space-y-2 transition-colors group"
        >
          <Radar className="w-5 h-5 text-electric" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-cool-white group-hover:text-electric transition-colors">
            Disaster Monitoring
          </h3>
          <p className="text-xs text-cool-muted">
            Inspect India district map, rainfall layers, and assessment history.
          </p>
        </Link>

        <Link
          to="/gov/incidents"
          className="bg-navy-surface hover:bg-navy-elevated/80 border border-navy-border rounded-xl p-5 space-y-2 transition-colors group"
        >
          <Siren className="w-5 h-5 text-rose-400" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-cool-white group-hover:text-electric transition-colors">
            Rescue &amp; Incident Management
          </h3>
          <p className="text-xs text-cool-muted">
            Triage citizen hazard reports, verify SOS alerts, and mark resolved.
          </p>
        </Link>

        <Link
          to="/gov/alerts"
          className="bg-navy-surface hover:bg-navy-elevated/80 border border-navy-border rounded-xl p-5 space-y-2 transition-colors group"
        >
          <BellRing className="w-5 h-5 text-amber-accent" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-cool-white group-hover:text-electric transition-colors">
            Alert Management
          </h3>
          <p className="text-xs text-cool-muted">
            Issue new public advisories or cancel active regional warnings.
          </p>
        </Link>

        <Link
          to="/gov/resources"
          className="bg-navy-surface hover:bg-navy-elevated/80 border border-navy-border rounded-xl p-5 space-y-2 transition-colors group"
        >
          <Boxes className="w-5 h-5 text-indigo-400" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-cool-white group-hover:text-electric transition-colors">
            Resource Management
          </h3>
          <p className="text-xs text-cool-muted">
            Review demand signals alongside sample rescue teams and shelter stock.
          </p>
        </Link>
      </section>
    </div>
  );
}
