import React, { useEffect, useMemo, useState } from 'react';
import {
  Siren,
  CheckCircle2,
  XCircle,
  ShieldCheck,
  RefreshCw,
  Loader2,
  MapPin,
  Clock,
  AlertTriangle,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import StatusBadge from '../../components/common/StatusBadge';
import GovSubNav from '../../components/layout/GovSubNav';
import {
  fetchGovReportsApi,
  updateGovReportStatusApi,
} from '../../services/governmentApi';
import { formatDateTime } from '../../utils/districtLookup';

function statusBadgeVariant(status) {
  if (status === 'verified' || status === 'resolved') return 'verified';
  if (status === 'rejected') return 'alert';
  return 'pending';
}

function severityVariant(sev) {
  if (sev === 'critical') return 'severe';
  if (sev === 'high') return 'high';
  if (sev === 'medium') return 'moderate';
  return 'low';
}

export default function GovIncidentsPage() {
  const { token } = useAuth();

  const [state, setState] = useState({ status: 'loading', items: [], total: 0, error: null });
  const [statusFilter, setStatusFilter] = useState('');
  const [hazardFilter, setHazardFilter] = useState('');
  const [sosOnly, setSosOnly] = useState(false);
  const [updatingId, setUpdatingId] = useState(null);
  const [actionError, setActionError] = useState('');

  const [refreshNonce, setRefreshNonce] = useState(0);

  const handleRefresh = () => {
    setState((prev) => ({ ...prev, status: 'loading', error: null }));
    setRefreshNonce((n) => n + 1);
  };

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    fetchGovReportsApi(
      { status: statusFilter, hazardType: hazardFilter, limit: 50 },
      token,
      { signal: controller.signal }
    )
      .then((res) => {
        if (!active) return;
        setState({
          status: 'ready',
          items: Array.isArray(res?.data) ? res.data : [],
          total: res?.total || 0,
          error: null,
        });
      })
      .catch((err) => {
        if (!active || err?.isCallerAbort) return;
        setState({
          status: 'error',
          items: [],
          total: 0,
          error: err?.message || 'Unable to load citizen incident queue.',
        });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [statusFilter, hazardFilter, token, refreshNonce]);

  const displayedItems = useMemo(() => {
    const list = sosOnly
      ? state.items.filter(
          (item) =>
            item.severitySelfReported === 'critical' ||
            String(item.description || '').startsWith('[EMERGENCY SOS]')
        )
      : state.items;

    // Surface pending SOS / critical items first
    return [...list].sort((a, b) => {
      const aSos = a.status === 'pending' && (a.severitySelfReported === 'critical' || String(a.description || '').startsWith('[EMERGENCY SOS]'));
      const bSos = b.status === 'pending' && (b.severitySelfReported === 'critical' || String(b.description || '').startsWith('[EMERGENCY SOS]'));
      if (aSos !== bSos) return aSos ? -1 : 1;
      return new Date(b.createdAt) - new Date(a.createdAt);
    });
  }, [state.items, sosOnly]);

  const handleStatusChange = async (reportId, nextStatus) => {
    setActionError('');
    setUpdatingId(reportId);
    try {
      const res = await updateGovReportStatusApi(reportId, nextStatus, token);
      const updated = res?.data;
      setState((prev) => ({
        ...prev,
        items: prev.items.map((item) => (item._id === reportId && updated ? updated : item)),
      }));
    } catch (err) {
      setActionError(err?.message || 'Unable to update report status.');
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <header className="border-b border-navy-border pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-rose-300 flex items-center gap-1.5">
            <Siren className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Field Triage &amp; Dispatch</span>
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-cool-white mt-1">
            Rescue &amp; Incident Management
          </h1>
          <p className="text-sm text-cool-muted mt-1 max-w-2xl">
            Review incoming citizen hazard reports and Emergency SOS requests, verify eyewitness locations, and mark incidents resolved.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefresh}
          disabled={state.status === 'loading'}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-navy-surface hover:bg-navy-elevated border border-navy-border text-xs font-semibold text-cool-white cursor-pointer disabled:opacity-60 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-electric ${state.status === 'loading' ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh Queue</span>
        </button>
      </header>

      <GovSubNav />

      {/* Filters */}
      <div className="bg-navy-surface border border-navy-border rounded-xl p-4 flex flex-wrap items-end gap-4">
        <div className="w-full sm:w-48">
          <label htmlFor="gov-incident-status" className="block text-xs font-medium text-cool-white mb-1">
            Status
          </label>
          <select
            id="gov-incident-status"
            value={statusFilter}
            onChange={(e) => {
              setState((prev) => ({ ...prev, status: 'loading', error: null }));
              setStatusFilter(e.target.value);
            }}
            className="w-full px-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white"
          >
            <option value="">All Statuses</option>
            <option value="pending">Pending Review</option>
            <option value="verified">Verified</option>
            <option value="resolved">Resolved</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>

        <div className="w-full sm:w-52">
          <label htmlFor="gov-incident-hazard" className="block text-xs font-medium text-cool-white mb-1">
            Hazard Type
          </label>
          <select
            id="gov-incident-hazard"
            value={hazardFilter}
            onChange={(e) => {
              setState((prev) => ({ ...prev, status: 'loading', error: null }));
              setHazardFilter(e.target.value);
            }}
            className="w-full px-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white"
          >
            <option value="">All Hazards</option>
            <option value="flood">Flood</option>
            <option value="waterlogging">Waterlogging</option>
            <option value="heatwave">Heatwave</option>
            <option value="infrastructure_damage">Infrastructure Damage</option>
            <option value="other">Other</option>
          </select>
        </div>

        <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-navy-base border border-navy-border text-xs font-medium text-cool-white cursor-pointer select-none">
          <input
            type="checkbox"
            checked={sosOnly}
            onChange={(e) => setSosOnly(e.target.checked)}
            className="rounded accent-rose-500"
          />
          <span>SOS &amp; Critical Only</span>
        </label>

        <div className="ml-auto text-xs text-cool-muted">
          Showing <strong className="text-cool-white">{displayedItems.length}</strong> of {state.total} reports
        </div>
      </div>

      {actionError && (
        <div role="alert" className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs sm:text-sm text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" aria-hidden="true" />
          <span>{actionError}</span>
        </div>
      )}

      {/* Incident List */}
      {state.status === 'loading' ? (
        <div className="bg-navy-surface border border-navy-border rounded-xl p-10 flex flex-col items-center justify-center space-y-3">
          <Loader2 className="w-7 h-7 text-electric animate-spin" aria-hidden="true" />
          <p className="text-sm text-cool-muted">Loading incident triage queue...</p>
        </div>
      ) : state.status === 'error' ? (
        <div role="alert" className="bg-navy-surface border border-rose-500/40 rounded-xl p-8 text-center space-y-3">
          <p className="text-sm text-rose-200">{state.error}</p>
          <button
            type="button"
            onClick={handleRefresh}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-electric text-white text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      ) : displayedItems.length === 0 ? (
        <div className="bg-navy-surface border border-navy-border rounded-xl p-10 text-center space-y-2">
          <ShieldCheck className="w-8 h-8 text-emerald-400 mx-auto" aria-hidden="true" />
          <h2 className="text-base font-semibold text-cool-white">No Matching Incidents</h2>
          <p className="text-xs text-cool-muted">
            No citizen reports or SOS entries match the selected filters right now.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {displayedItems.map((rep) => {
            const isSos = String(rep.description || '').startsWith('[EMERGENCY SOS]');
            const coords = rep.location?.coordinates;
            const isBusy = updatingId === rep._id;

            return (
              <article
                key={rep._id}
                className={`bg-navy-surface border rounded-xl p-5 space-y-4 ${
                  isSos ? 'border-rose-500/50' : 'border-navy-border'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="space-y-2 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {isSos && <StatusBadge variant="severe">EMERGENCY SOS</StatusBadge>}
                      <span className="text-sm font-semibold text-cool-white capitalize">
                        {String(rep.hazardType || '').replace('_', ' ')}
                      </span>
                      <StatusBadge variant={severityVariant(rep.severitySelfReported)} showDot={false}>
                        Severity: {rep.severitySelfReported}
                      </StatusBadge>
                      <StatusBadge variant={statusBadgeVariant(rep.status)} showDot={false}>
                        {rep.status}
                      </StatusBadge>
                    </div>

                    <p className="text-sm text-cool-white leading-relaxed">{rep.description}</p>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-cool-muted">
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
                        <span>{rep.address || 'No street address provided'}</span>
                      </span>
                      {Array.isArray(coords) && coords.length === 2 && (
                        <span className="font-mono text-[11px] text-cool-faint">
                          Lat {coords[1]}, Lng {coords[0]}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{formatDateTime(rep.createdAt)}</span>
                      </span>
                    </div>

                    {rep.verifiedBy && (
                      <div className="text-[11px] text-cool-faint">
                        Reviewed by {rep.verifiedBy} {rep.verifiedAt ? `on ${formatDateTime(rep.verifiedAt)}` : ''}
                      </div>
                    )}
                  </div>

                  {/* Triage Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy || rep.status === 'verified'}
                      onClick={() => handleStatusChange(rep._id, 'verified')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-xs font-semibold text-emerald-200 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Verify</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy || rep.status === 'resolved'}
                      onClick={() => handleStatusChange(rep._id, 'resolved')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-electric/15 hover:bg-electric/25 border border-electric/35 text-xs font-semibold text-electric disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Resolve</span>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy || rep.status === 'rejected'}
                      onClick={() => handleStatusChange(rep._id, 'rejected')}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-xs font-semibold text-rose-200 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Reject</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
