import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ClipboardList,
  Plus,
  RefreshCw,
  Loader2,
  AlertTriangle,
  MapPin,
  Users,
  Clock,
  Truck,
  Phone,
  LogIn,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import BackToCitizenReportingLink from '../../components/common/BackToCitizenReportingLink';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import StatusBadge from '../../components/common/StatusBadge';
import {
  ASSISTANCE_CATEGORY_LABELS,
  ASSISTANCE_STATUS_META,
} from '../../data/assistanceCatalog';
import {
  fetchMyAssistanceRequestsApi,
  cancelMyAssistanceRequestApi,
} from '../../services/assistanceApi';
import { formatDateTime } from '../../utils/districtLookup';

export default function CitizenRequestsPage() {
  const { isAuthenticated, token } = useAuth();
  const location = useLocation();

  const [statusFilter, setStatusFilter] = useState('');
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [isCancelling, setIsCancelling] = useState(false);
  const [actionMsg, setActionMsg] = useState('');
  const [actionErr, setActionErr] = useState('');
  const [state, setState] = useState({
    status: 'loading',
    items: [],
    total: 0,
    error: null,
  });

  useEffect(() => {
    if (!isAuthenticated || !token) return undefined;

    const controller = new AbortController();
    let active = true;

    fetchMyAssistanceRequestsApi({ status: statusFilter, limit: 50 }, token, {
      signal: controller.signal,
    })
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
          error: err?.message || 'Unable to load your assistance requests.',
        });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [isAuthenticated, token, statusFilter, refreshNonce]);

  const handleRefresh = () => {
    setState((p) => ({ ...p, status: 'loading', error: null }));
    setRefreshNonce((n) => n + 1);
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    setActionMsg('');
    setActionErr('');
    setIsCancelling(true);
    try {
      const res = await cancelMyAssistanceRequestApi(
        cancelTarget._id,
        { note: 'Cancelled by citizen from My Requests.' },
        token
      );
      const updated = res?.data;
      if (updated) {
        setState((prev) => ({
          ...prev,
          items: prev.items.map((item) => (item._id === cancelTarget._id ? updated : item)),
        }));
      }
      setActionMsg(`Request ${cancelTarget.requestCode} has been cancelled.`);
      setCancelTarget(null);
    } catch (err) {
      setActionErr(err?.message || 'Unable to cancel this assistance request.');
      setCancelTarget(null);
    } finally {
      setIsCancelling(false);
    }
  };

  return (
    <div className="space-y-6">
      <BackToCitizenReportingLink />
      <header className="border-b border-navy-border pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <span className="text-xs font-mono font-semibold uppercase tracking-wider text-electric flex items-center gap-1.5">
            <ClipboardList className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Citizen Assistance Tracking</span>
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-cool-white mt-1">
            My Assistance Requests
          </h1>
          <p className="text-sm text-cool-muted mt-1 max-w-2xl">
            View your submitted emergency assistance requests, status timeline, and assigned government resources.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isAuthenticated && (
            <button
              type="button"
              onClick={handleRefresh}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-navy-surface hover:bg-navy-elevated border border-navy-border text-xs font-semibold text-cool-white cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-electric ${state.status === 'loading' ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </button>
          )}
          <Link
            to="/citizen/assistance"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-electric hover:bg-electric-hover text-white text-xs sm:text-sm font-semibold transition-colors"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Request Emergency Assistance</span>
          </Link>
        </div>
      </header>

      {!isAuthenticated ? (
        <section className="bg-navy-surface border border-navy-border rounded-2xl p-8 text-center space-y-4 max-w-xl mx-auto">
          <h2 className="text-lg font-semibold text-cool-white">Sign In to View Your Requests</h2>
          <p className="text-xs sm:text-sm text-cool-muted">
            Citizens can only access their own assistance requests after signing in.
          </p>
          <Link
            to="/login"
            state={{ from: location }}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-electric hover:bg-electric-hover text-white text-sm font-semibold"
          >
            <LogIn className="w-4 h-4" aria-hidden="true" />
            <span>Sign In</span>
          </Link>
        </section>
      ) : (
        <>
          <div className="bg-navy-surface border border-navy-border rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <label htmlFor="my-req-status" className="text-xs font-medium text-cool-white">
                Filter by Status:
              </label>
              <select
                id="my-req-status"
                value={statusFilter}
                onChange={(e) => {
                  setState((p) => ({ ...p, status: 'loading', error: null }));
                  setStatusFilter(e.target.value);
                }}
                className="px-3 py-1.5 rounded-lg bg-navy-base border border-navy-border text-xs text-cool-white"
              >
                <option value="">All Statuses</option>
                {Object.entries(ASSISTANCE_STATUS_META).map(([val, meta]) => (
                  <option key={val} value={val}>
                    {meta.label}
                  </option>
                ))}
              </select>
            </div>
            <span className="text-xs text-cool-muted">
              Showing <strong className="text-cool-white">{state.items.length}</strong> of {state.total} requests
            </span>
          </div>

          {actionMsg && (
            <div role="status" className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200">
              {actionMsg}
            </div>
          )}
          {actionErr && (
            <div role="alert" className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
              {actionErr}
            </div>
          )}

          {state.status === 'loading' ? (
            <div className="bg-navy-surface border border-navy-border rounded-xl p-10 flex flex-col items-center justify-center space-y-3">
              <Loader2 className="w-7 h-7 text-electric animate-spin" aria-hidden="true" />
              <p className="text-sm text-cool-muted">Loading your assistance requests...</p>
            </div>
          ) : state.status === 'error' ? (
            <div role="alert" className="bg-navy-surface border border-rose-500/40 rounded-xl p-8 text-center space-y-3">
              <AlertTriangle className="w-7 h-7 text-rose-400 mx-auto" aria-hidden="true" />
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
          ) : state.items.length === 0 ? (
            <div className="bg-navy-surface border border-navy-border rounded-xl p-10 text-center space-y-3">
              <ClipboardList className="w-8 h-8 text-cool-faint mx-auto" aria-hidden="true" />
              <h2 className="text-base font-semibold text-cool-white">No Assistance Requests Yet</h2>
              <p className="text-xs text-cool-muted max-w-md mx-auto">
                You have not submitted any emergency assistance requests matching this filter.
              </p>
              <Link
                to="/citizen/assistance"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-electric hover:bg-electric-hover text-white text-xs font-semibold"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Request Emergency Assistance</span>
              </Link>
            </div>
          ) : (
            <div className="space-y-4">
              {state.items.map((req) => {
                const statusMeta = ASSISTANCE_STATUS_META[req.status] || {
                  label: req.status,
                  variant: 'info',
                };
                const history = Array.isArray(req.statusHistory) ? req.statusHistory : [];

                return (
                  <article
                    key={req._id}
                    className="bg-navy-surface border border-navy-border rounded-2xl p-6 space-y-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-navy-border pb-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-electric bg-electric/10 border border-electric/30 px-2.5 py-0.5 rounded-md">
                            {req.requestCode}
                          </span>
                          <StatusBadge variant={statusMeta.variant} showDot={false}>
                            {statusMeta.label}
                          </StatusBadge>
                        </div>
                        <h2 className="text-base font-semibold text-cool-white">
                          {ASSISTANCE_CATEGORY_LABELS[req.category] || req.category}
                        </h2>
                      </div>

                      <div className="flex flex-wrap items-center gap-3">
                        <div className="text-xs text-cool-muted flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Submitted {formatDateTime(req.createdAt)}</span>
                        </div>
                        {(req.status === 'pending' || req.status === 'under_review') && (
                          <button
                            type="button"
                            onClick={() => setCancelTarget(req)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/35 text-xs font-medium text-rose-200 transition-colors cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Cancel Request</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <p className="text-sm text-cool-white leading-relaxed">{req.description}</p>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-cool-muted">
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
                        <span>
                          {req.address}
                          {req.landmark ? ` (${req.landmark})` : ''} &middot; {req.districtName}, {req.stateName}
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-teal-400" aria-hidden="true" />
                        <span>{req.peopleCount} people</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Phone className="w-3.5 h-3.5 text-cool-faint" aria-hidden="true" />
                        <span>{req.contactNumber}</span>
                      </span>
                    </div>

                    {req.photoAttachment && (
                      <div>
                        <img
                          src={req.photoAttachment}
                          alt={`Attachment for request ${req.requestCode}`}
                          className="max-h-40 rounded-xl border border-navy-border object-cover"
                        />
                      </div>
                    )}

                    {/* Assigned Resource Information */}
                    {req.assignedResource && (
                      <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-1.5">
                        <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                          <Truck className="w-4 h-4" aria-hidden="true" />
                          <span>Assigned Government Resource</span>
                        </div>
                        <div className="text-sm font-semibold text-cool-white">
                          {req.assignedResource.resourceName}
                        </div>
                        <div className="text-xs text-cool-muted flex flex-wrap gap-4">
                          <span>
                            Location: {req.assignedResource.districtName}, {req.assignedResource.stateName}
                          </span>
                          {req.assignedResource.allocatedQuantity && (
                            <span>
                              Allocated: {req.assignedResource.allocatedQuantity}{' '}
                              {req.assignedResource.unit || 'units'}
                            </span>
                          )}
                          {req.assignedResource.contactPhone && (
                            <span>Contact: {req.assignedResource.contactPhone}</span>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Status History Timeline */}
                    {history.length > 0 && (
                      <div className="p-4 rounded-xl bg-navy-base border border-navy-border space-y-2">
                        <div className="text-xs font-semibold text-cool-white">Status Updates</div>
                        <ul className="space-y-2">
                          {history.map((entry, idx) => {
                            const entryMeta = ASSISTANCE_STATUS_META[entry.status] || {
                              label: entry.status,
                            };
                            return (
                              <li key={idx} className="flex items-start gap-2 text-xs text-cool-muted">
                                <CheckCircle2 className="w-3.5 h-3.5 text-electric shrink-0 mt-0.5" aria-hidden="true" />
                                <div className="flex-1">
                                  <span className="font-semibold text-cool-white">{entryMeta.label}</span>
                                  {entry.note ? ` — ${entry.note}` : ''}
                                  <span className="text-[11px] text-cool-faint block">
                                    {formatDateTime(entry.updatedAt)} &middot; {entry.updatedBy}
                                  </span>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}

          <ConfirmDialog
            isOpen={Boolean(cancelTarget)}
            title="Cancel Assistance Request?"
            message={
              cancelTarget
                ? `Are you sure you want to cancel request ${cancelTarget.requestCode}? Cancelled requests will no longer be queued for emergency dispatch.`
                : ''
            }
            confirmLabel="Yes, Cancel Request"
            cancelLabel="Keep Request"
            variant="danger"
            isBusy={isCancelling}
            onConfirm={handleConfirmCancel}
            onCancel={() => {
              if (!isCancelling) setCancelTarget(null);
            }}
          />
        </>
      )}
    </div>
  );
}
