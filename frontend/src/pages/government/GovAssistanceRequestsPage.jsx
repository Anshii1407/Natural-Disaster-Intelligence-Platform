import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  HandHeart,
  Search,
  RefreshCw,
  Loader2,
  AlertTriangle,
  MapPin,
  Users,
  Phone,
  Clock,
  Truck,
  X,
  Navigation,
  CheckCircle2,
  Image as ImageIcon,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import StatusBadge from '../../components/common/StatusBadge';
import GovSubNav from '../../components/layout/GovSubNav';
import { LGD_STATES, LGD_DISTRICTS } from '../../data/assessmentOverviewData';
import {
  ASSISTANCE_CATEGORY_OPTIONS,
  ASSISTANCE_CATEGORY_LABELS,
  ASSISTANCE_STATUS_META,
  ASSISTANCE_ADMIN_STATUS_OPTIONS,
} from '../../data/assistanceCatalog';
import {
  fetchGovAssistanceRequestsApi,
  fetchGovAssistanceSummaryApi,
  updateGovAssistanceStatusApi,
  allocateGovResourceToRequestApi,
} from '../../services/assistanceApi';
import { fetchGovResourcesApi } from '../../services/governmentApi';
import { formatDateTime } from '../../utils/districtLookup';

function AllocateResourceDialog({
  requestItem,
  token,
  isSaving,
  error,
  onAllocate,
  onClose,
}) {
  const dialogRef = useRef(null);
  const titleId = useId();
  const [scopeAllIndia, setScopeAllIndia] = useState(false);
  const [resources, setResources] = useState([]);
  const [loadingResources, setLoadingResources] = useState(true);
  const [selectedResourceId, setSelectedResourceId] = useState('');
  const [allocatedQuantity, setAllocatedQuantity] = useState('1');
  const [nextStatus, setNextStatus] = useState('resource_assigned');
  const [note, setNote] = useState('');
  const [clientError, setClientError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (requestItem && !dialog.open) {
      dialog.showModal();
    } else if (!requestItem && dialog.open) {
      dialog.close();
    }
  }, [requestItem]);

  useEffect(() => {
    if (!requestItem || !token) return undefined;
    const controller = new AbortController();
    let active = true;

    fetchGovResourcesApi(
      {
        stateCode: scopeAllIndia ? '' : requestItem.stateCode,
        dataSourceType: 'verified_operational',
        limit: 50,
      },
      token,
      { signal: controller.signal }
    )
      .then((res) => {
        if (!active) return;
        const list = Array.isArray(res?.data) ? res.data : [];
        setResources(list);
        setLoadingResources(false);
      })
      .catch(() => {
        if (!active) return;
        setResources([]);
        setLoadingResources(false);
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [requestItem, scopeAllIndia, token]);

  const selectedResource = useMemo(
    () => resources.find((r) => r._id === selectedResourceId) || null,
    [resources, selectedResourceId]
  );

  const handleSubmit = (e) => {
    e.preventDefault();
    setClientError('');
    if (!selectedResource) {
      setClientError('Please select a verified operational resource.');
      return;
    }

    const parsedQty = Number(allocatedQuantity);
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      setClientError('Please enter an allocation quantity greater than 0.');
      return;
    }
    if (parsedQty > selectedResource.availableQuantity) {
      setClientError(
        `Insufficient inventory: only ${selectedResource.availableQuantity} ${selectedResource.unit || 'units'} available.`
      );
      return;
    }

    onAllocate?.({
      resourceId: selectedResourceId,
      allocatedQuantity: parsedQty,
      nextStatus,
      note: note.trim(),
    });
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      closedby={isSaving ? 'none' : 'any'}
      className="m-auto w-[min(36rem,calc(100vw-2rem))] rounded-2xl bg-navy-surface border border-navy-border text-cool-white p-0 shadow-2xl"
    >
      {requestItem && (
        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="flex items-start justify-between gap-3 border-b border-navy-border pb-3">
            <div>
              <h1 id={titleId} className="text-base font-semibold text-cool-white">
                Allocate Verified Resource
              </h1>
              <p className="text-xs text-cool-muted mt-0.5">
                Request {requestItem.requestCode} &middot; {requestItem.districtName}, {requestItem.stateName}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              aria-label="Close allocation modal"
              className="p-1.5 rounded-lg text-cool-muted hover:text-cool-white hover:bg-navy-elevated"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {(clientError || error) && (
            <div role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
              {clientError || error}
            </div>
          )}

          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-cool-muted">
              Showing verified resources in{' '}
              <strong className="text-cool-white">
                {scopeAllIndia ? 'All India' : requestItem.stateName}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => {
                setLoadingResources(true);
                setScopeAllIndia((s) => !s);
              }}
              className="text-electric hover:underline font-medium cursor-pointer"
            >
              {scopeAllIndia ? `Filter to ${requestItem.stateName}` : 'Search All India'}
            </button>
          </div>

          <div>
            <label htmlFor="alloc-res-select" className="block text-xs font-medium text-cool-white mb-1">
              Select Verified Resource *
            </label>
            {loadingResources ? (
              <div className="py-3 flex items-center gap-2 text-xs text-cool-muted">
                <Loader2 className="w-4 h-4 text-electric animate-spin" aria-hidden="true" />
                <span>Loading verified resources...</span>
              </div>
            ) : resources.length === 0 ? (
              <p className="text-xs text-amber-accent py-2">
                No verified operational resources found for this scope. Register a resource in Resource Management first or search All India.
              </p>
            ) : (
              <select
                id="alloc-res-select"
                value={selectedResourceId}
                onChange={(e) => {
                  setClientError('');
                  setSelectedResourceId(e.target.value);
                }}
                required
                className="w-full px-3 py-2 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
              >
                <option value="">Choose a verified resource...</option>
                {resources.map((res) => {
                  const isUnavailable = res.status === 'Unavailable' || res.availableQuantity <= 0;
                  return (
                    <option key={res._id} value={res._id} disabled={isUnavailable}>
                      {res.name} ({res.districtName}, {res.stateName} — {res.availableQuantity}/{res.quantity} {res.unit}, {res.status})
                    </option>
                  );
                })}
              </select>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="alloc-qty" className="block text-xs font-medium text-cool-white mb-1">
                Allocated Quantity *
              </label>
              <input
                id="alloc-qty"
                type="text"
                inputMode="numeric"
                value={allocatedQuantity}
                onChange={(e) => {
                  setClientError('');
                  setAllocatedQuantity(e.target.value);
                }}
                placeholder="e.g., 1"
                className="w-full px-3 py-2 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
              />
              {selectedResource && (
                <p className="text-[11px] text-cool-muted mt-1">
                  Available: {selectedResource.availableQuantity} {selectedResource.unit || 'units'}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="alloc-status" className="block text-xs font-medium text-cool-white mb-1">
                Target Status
              </label>
              <select
                id="alloc-status"
                value={nextStatus}
                onChange={(e) => setNextStatus(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
              >
                <option value="resource_assigned">Resource Assigned</option>
                <option value="dispatched">Dispatched</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="alloc-note" className="block text-xs font-medium text-cool-white mb-1">
              Dispatch / Allocation Note (Optional)
            </label>
            <textarea
              id="alloc-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Dispatch instructions or ETA for citizen..."
              className="w-full px-3 py-2 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-navy-border">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 rounded-xl bg-navy-base border border-navy-border text-xs font-medium text-cool-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving || !selectedResourceId}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-electric hover:bg-electric-hover text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
              <span>Confirm Allocation</span>
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

function RequestStatusControls({ req, isBusy, onUpdateStatus, onOpenAllocate }) {
  const [draftStatus, setDraftStatus] = useState(req.status);
  const [statusNote, setStatusNote] = useState('');
  const allocationDisabled = ['cancelled', 'rejected', 'fulfilled'].includes(req.status);

  const handleApplyStatus = (e) => {
    e.preventDefault();
    onUpdateStatus(req._id, draftStatus, statusNote.trim(), () => setStatusNote(''));
  };

  return (
    <div className="flex flex-col gap-2 lg:w-72 shrink-0">
      <form onSubmit={handleApplyStatus} className="space-y-2 p-3 rounded-xl bg-navy-base border border-navy-border">
        <div className="text-[11px] font-medium text-cool-muted">Update Status &amp; Note</div>
        <select
          aria-label={`Update status for ${req.requestCode}`}
          value={draftStatus}
          disabled={isBusy}
          onChange={(e) => setDraftStatus(e.target.value)}
          className="w-full px-2.5 py-1.5 rounded-lg bg-navy-surface border border-navy-border text-xs text-cool-white"
        >
          {ASSISTANCE_ADMIN_STATUS_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <input
          type="text"
          aria-label={`Optional admin note for ${req.requestCode}`}
          value={statusNote}
          disabled={isBusy}
          onChange={(e) => setStatusNote(e.target.value)}
          placeholder="Optional admin note..."
          maxLength={400}
          className="w-full px-2.5 py-1.5 rounded-lg bg-navy-surface border border-navy-border text-xs text-cool-white"
        />
        <button
          type="submit"
          disabled={isBusy || (draftStatus === req.status && !statusNote.trim())}
          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-navy-elevated hover:bg-navy-surface border border-navy-border text-xs font-semibold text-cool-white disabled:opacity-50 cursor-pointer"
        >
          {isBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : null}
          <span>Update Status</span>
        </button>
      </form>

      <button
        type="button"
        disabled={isBusy || allocationDisabled}
        onClick={() => onOpenAllocate(req)}
        className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-electric hover:bg-electric-hover text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
      >
        <Truck className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Allocate Resource</span>
      </button>
    </div>
  );
}

export default function GovAssistanceRequestsPage() {
  const { token } = useAuth();

  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [stateCode, setStateCode] = useState('');
  const [districtLgdCode, setDistrictLgdCode] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [listState, setListState] = useState({
    status: 'loading',
    items: [],
    total: 0,
    error: null,
  });
  const [summary, setSummary] = useState({
    total: 0,
    pending: 0,
    under_review: 0,
    resource_assigned: 0,
    dispatched: 0,
    fulfilled: 0,
  });

  const [busyId, setBusyId] = useState(null);
  const [actionMsg, setActionMsg] = useState('');
  const [actionErr, setActionErr] = useState('');
  const [allocateTarget, setAllocateTarget] = useState(null);
  const [isAllocating, setIsAllocating] = useState(false);
  const [allocateError, setAllocateError] = useState('');

  const sortedStates = useMemo(
    () => [...LGD_STATES].sort((a, b) => a.state_name.localeCompare(b.state_name)),
    []
  );
  const filteredDistricts = useMemo(() => {
    if (!stateCode) return [];
    return LGD_DISTRICTS.filter((d) => d.state_code === stateCode).sort((a, b) =>
      a.district_name.localeCompare(b.district_name)
    );
  }, [stateCode]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    Promise.all([
      fetchGovAssistanceRequestsApi(
        {
          status: statusFilter,
          category: categoryFilter,
          stateCode,
          districtLgdCode,
          search: searchQuery.trim(),
        },
        token,
        { signal: controller.signal }
      ),
      fetchGovAssistanceSummaryApi(token, { signal: controller.signal }).catch(() => ({
        summary: null,
      })),
    ])
      .then(([listRes, sumRes]) => {
        if (!active) return;
        setListState({
          status: 'ready',
          items: Array.isArray(listRes?.data) ? listRes.data : [],
          total: listRes?.total || 0,
          error: null,
        });
        if (sumRes?.summary) {
          setSummary(sumRes.summary);
        }
      })
      .catch((err) => {
        if (!active || err?.isCallerAbort) return;
        setListState({
          status: 'error',
          items: [],
          total: 0,
          error: err?.message || 'Unable to load citizen assistance requests.',
        });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [statusFilter, categoryFilter, stateCode, districtLgdCode, searchQuery, refreshNonce, token]);

  const handleRefresh = () => {
    setListState((p) => ({ ...p, status: 'loading', error: null }));
    setRefreshNonce((n) => n + 1);
  };

  const handleStatusUpdate = async (requestId, nextStatus, note = '', onSuccess = null) => {
    setActionMsg('');
    setActionErr('');
    setBusyId(requestId);
    try {
      const res = await updateGovAssistanceStatusApi(requestId, { status: nextStatus, note }, token);
      const updated = res?.data;
      if (updated) {
        setListState((prev) => ({
          ...prev,
          items: prev.items.map((item) => (item._id === requestId ? updated : item)),
        }));
      }
      setActionMsg(`Request status updated to ${nextStatus.replace('_', ' ')}.`);
      onSuccess?.();
      setRefreshNonce((n) => n + 1);
    } catch (err) {
      setActionErr(err?.message || 'Unable to update request status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmAllocate = async (payload) => {
    if (!allocateTarget) return;
    setAllocateError('');
    setActionMsg('');
    setIsAllocating(true);
    try {
      const res = await allocateGovResourceToRequestApi(allocateTarget._id, payload, token);
      const updated = res?.data;
      if (updated) {
        setListState((prev) => ({
          ...prev,
          items: prev.items.map((item) => (item._id === allocateTarget._id ? updated : item)),
        }));
      }
      setActionMsg(`Allocated verified resource to ${allocateTarget.requestCode}.`);
      setAllocateTarget(null);
      setRefreshNonce((n) => n + 1);
    } catch (err) {
      setAllocateError(err?.message || 'Unable to allocate resource.');
    } finally {
      setIsAllocating(false);
    }
  };

  return (
    <div className="space-y-6">
      <header className="border-b border-navy-border pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <span className="text-xs font-mono font-semibold uppercase tracking-wider text-electric flex items-center gap-1.5">
            <HandHeart className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Module 4 &middot; Citizen Relief Coordination</span>
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-cool-white mt-1">
            Citizen Assistance Requests
          </h1>
          <p className="text-sm text-cool-muted mt-1 max-w-3xl">
            Review citizen requests for rescue, medical aid, shelter, food, and supplies, update status, and allocate verified resources.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefresh}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-navy-surface hover:bg-navy-elevated border border-navy-border text-xs font-semibold text-cool-white cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 text-electric ${listState.status === 'loading' ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>
      </header>

      <GovSubNav />

      {/* Summary Cards */}
      <section aria-label="Assistance Request Summary" className="grid grid-cols-2 sm:grid-cols-4 gap-4">
        <div className="bg-navy-surface border border-navy-border rounded-xl p-4 space-y-1">
          <span className="text-xs text-cool-muted">Total Requests</span>
          <div className="text-2xl font-bold text-cool-white">{summary.total}</div>
        </div>
        <div className="bg-navy-surface border border-navy-border rounded-xl p-4 space-y-1">
          <span className="text-xs text-cool-muted">Pending Review</span>
          <div className="text-2xl font-bold text-amber-accent">{summary.pending}</div>
        </div>
        <div className="bg-navy-surface border border-navy-border rounded-xl p-4 space-y-1">
          <span className="text-xs text-cool-muted">Assigned / Dispatched</span>
          <div className="text-2xl font-bold text-electric">
            {(summary.resource_assigned || 0) + (summary.dispatched || 0)}
          </div>
        </div>
        <div className="bg-navy-surface border border-navy-border rounded-xl p-4 space-y-1">
          <span className="text-xs text-cool-muted">Fulfilled</span>
          <div className="text-2xl font-bold text-emerald-400">{summary.fulfilled}</div>
        </div>
      </section>

      {/* Filters */}
      <div className="bg-navy-surface border border-navy-border rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-3">
          <label htmlFor="gov-assist-search" className="block text-xs font-medium text-cool-white mb-1">
            Search Request ID or Location
          </label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-cool-faint absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              id="gov-assist-search"
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="AST-..., district, address..."
              className="w-full pl-8 pr-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white"
            />
          </div>
        </div>

        <div className="md:col-span-2">
          <label htmlFor="gov-assist-status" className="block text-xs font-medium text-cool-white mb-1">
            Status
          </label>
          <select
            id="gov-assist-status"
            value={statusFilter}
            onChange={(e) => {
              setListState((p) => ({ ...p, status: 'loading', error: null }));
              setStatusFilter(e.target.value);
            }}
            className="w-full px-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white"
          >
            <option value="">All Statuses</option>
            {ASSISTANCE_ADMIN_STATUS_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-3">
          <label htmlFor="gov-assist-cat" className="block text-xs font-medium text-cool-white mb-1">
            Category
          </label>
          <select
            id="gov-assist-cat"
            value={categoryFilter}
            onChange={(e) => {
              setListState((p) => ({ ...p, status: 'loading', error: null }));
              setCategoryFilter(e.target.value);
            }}
            className="w-full px-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white"
          >
            <option value="">All Categories</option>
            {ASSISTANCE_CATEGORY_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-2">
          <label htmlFor="gov-assist-state" className="block text-xs font-medium text-cool-white mb-1">
            State / UT
          </label>
          <select
            id="gov-assist-state"
            value={stateCode}
            onChange={(e) => {
              setStateCode(e.target.value);
              setDistrictLgdCode('');
            }}
            className="w-full px-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white"
          >
            <option value="">All States</option>
            {sortedStates.map((s) => (
              <option key={s.state_code} value={s.state_code}>
                {s.state_name}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-2">
          <label htmlFor="gov-assist-district" className="block text-xs font-medium text-cool-white mb-1">
            District
          </label>
          <select
            id="gov-assist-district"
            value={districtLgdCode}
            onChange={(e) => setDistrictLgdCode(e.target.value)}
            disabled={!stateCode}
            className="w-full px-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white disabled:opacity-50"
          >
            <option value="">{stateCode ? 'All Districts' : 'Select State'}</option>
            {filteredDistricts.map((d) => (
              <option key={d.district_lgd_code} value={d.district_lgd_code}>
                {d.district_name}
              </option>
            ))}
          </select>
        </div>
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

      {/* Request Queue */}
      {listState.status === 'loading' ? (
        <div className="bg-navy-surface border border-navy-border rounded-xl p-10 flex flex-col items-center justify-center space-y-3">
          <Loader2 className="w-7 h-7 text-electric animate-spin" aria-hidden="true" />
          <p className="text-sm text-cool-muted">Loading citizen assistance requests...</p>
        </div>
      ) : listState.status === 'error' ? (
        <div role="alert" className="bg-navy-surface border border-rose-500/40 rounded-xl p-8 text-center space-y-3">
          <AlertTriangle className="w-7 h-7 text-rose-400 mx-auto" aria-hidden="true" />
          <p className="text-sm text-rose-200">{listState.error}</p>
          <button
            type="button"
            onClick={handleRefresh}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-electric text-white text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      ) : listState.items.length === 0 ? (
        <div className="bg-navy-surface border border-navy-border rounded-xl p-10 text-center space-y-2">
          <HandHeart className="w-8 h-8 text-cool-faint mx-auto" aria-hidden="true" />
          <h2 className="text-base font-semibold text-cool-white">
            No Citizen Assistance Requests Found
          </h2>
          <p className="text-xs text-cool-muted">
            No submitted citizen assistance requests match your current filters.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {listState.items.map((req) => {
            const meta = ASSISTANCE_STATUS_META[req.status] || {
              label: req.status,
              variant: 'info',
            };
            const isBusy = busyId === req._id;

            return (
              <article
                key={req._id}
                className="bg-navy-surface border border-navy-border rounded-2xl p-5 space-y-3"
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="space-y-2 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-electric bg-electric/10 border border-electric/30 px-2 py-0.5 rounded">
                        {req.requestCode}
                      </span>
                      <span className="text-sm font-semibold text-cool-white">
                        {ASSISTANCE_CATEGORY_LABELS[req.category] || req.category}
                      </span>
                      <StatusBadge variant={meta.variant} showDot={false}>
                        {meta.label}
                      </StatusBadge>
                    </div>

                    <p className="text-sm text-cool-white leading-relaxed">{req.description}</p>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-cool-muted">
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
                        <span>
                          {req.address}
                          {req.landmark ? ` (${req.landmark})` : ''} &middot; {req.districtName}, {req.stateName}
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Users className="w-3.5 h-3.5 text-teal-400" aria-hidden="true" />
                        <span>{req.peopleCount} people</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Phone className="w-3.5 h-3.5 text-cool-faint" aria-hidden="true" />
                        <span>
                          {req.requesterName ? `${req.requesterName} · ` : ''}
                          {req.contactNumber}
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{formatDateTime(req.createdAt)}</span>
                      </span>
                      {Array.isArray(req.location?.coordinates) && req.location.coordinates.length === 2 && (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-teal-300 bg-teal-500/10 border border-teal-500/25 px-2 py-0.5 rounded">
                          <Navigation className="w-3 h-3" aria-hidden="true" />
                          <span>
                            GPS: {Number(req.location.coordinates[1]).toFixed(5)}, {Number(req.location.coordinates[0]).toFixed(5)}
                          </span>
                        </span>
                      )}
                    </div>

                    {req.photoAttachment && (
                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1.5 text-[11px] font-medium text-cool-muted">
                          <ImageIcon className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
                          <span>Uploaded Citizen Photo</span>
                        </div>
                        <img
                          src={req.photoAttachment}
                          alt={`Citizen attachment for ${req.requestCode}`}
                          className="max-h-48 rounded-xl border border-navy-border object-cover"
                        />
                      </div>
                    )}

                    {req.assignedResource && (
                      <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Truck className="w-4 h-4 shrink-0" aria-hidden="true" />
                          <span>
                            Assigned: <strong>{req.assignedResource.resourceName}</strong> (
                            {req.assignedResource.districtName}, {req.assignedResource.stateName}
                            {req.assignedResource.allocatedQuantity
                              ? ` · ${req.assignedResource.allocatedQuantity} ${req.assignedResource.unit}`
                              : ''}
                            )
                          </span>
                        </div>
                        {req.assignedResource.contactPhone && (
                          <div className="text-[11px] text-emerald-100/80 pl-6">
                            Resource Contact: {req.assignedResource.contactPhone}
                          </div>
                        )}
                      </div>
                    )}

                    {Array.isArray(req.statusHistory) && req.statusHistory.length > 0 && (
                      <div className="p-3 rounded-xl bg-navy-base border border-navy-border space-y-1.5">
                        <div className="text-[11px] font-semibold text-cool-white">Status History</div>
                        <ul className="space-y-1.5">
                          {req.statusHistory.map((entry, idx) => {
                            const entryMeta = ASSISTANCE_STATUS_META[entry.status] || {
                              label: entry.status,
                            };
                            return (
                              <li key={idx} className="flex items-start gap-2 text-xs text-cool-muted">
                                <CheckCircle2 className="w-3.5 h-3.5 text-electric shrink-0 mt-0.5" aria-hidden="true" />
                                <div>
                                  <span className="font-semibold text-cool-white">{entryMeta.label}</span>
                                  {entry.note ? ` — ${entry.note}` : ''}
                                  <span className="block text-[11px] text-cool-faint">
                                    {formatDateTime(entry.updatedAt)} &middot; {entry.updatedBy}
                                  </span>
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                  </div>

                  {/* Admin Triage & Resource Allocation Controls */}
                  <RequestStatusControls
                    key={`${req._id}-${req.status}-${req.updatedAt || ''}`}
                    req={req}
                    isBusy={isBusy}
                    onUpdateStatus={handleStatusUpdate}
                    onOpenAllocate={(target) => {
                      setAllocateError('');
                      setAllocateTarget(target);
                    }}
                  />
                </div>
              </article>
            );
          })}
        </div>
      )}

      <AllocateResourceDialog
        key={allocateTarget?._id || 'closed'}
        requestItem={allocateTarget}
        token={token}
        isSaving={isAllocating}
        error={allocateError}
        onAllocate={handleConfirmAllocate}
        onClose={() => {
          if (!isAllocating) setAllocateTarget(null);
        }}
      />
    </div>
  );
}
