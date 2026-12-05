import React, { useEffect, useMemo, useState } from 'react';
import {
  Boxes,
  Plus,
  Search,
  RefreshCw,
  Loader2,
  AlertTriangle,
  Pencil,
  Trash2,
  Phone,
  MapPin,
  Clock,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import StatusBadge from '../../components/common/StatusBadge';
import GovSubNav from '../../components/layout/GovSubNav';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import ResourceFormDialog from '../../components/government/ResourceFormDialog';
import { LGD_STATES, LGD_DISTRICTS } from '../../data/assessmentOverviewData';
import {
  RESOURCE_CATEGORY_OPTIONS,
  RESOURCE_CATEGORY_LABELS,
  RESOURCE_STATUS_OPTIONS,
} from '../../data/resourceCatalog';
import {
  fetchGovDashboardSummaryApi,
  fetchGovResourcesApi,
  fetchGovResourceSummaryApi,
  createGovResourceApi,
  updateGovResourceApi,
  updateGovResourceStatusApi,
  deleteGovResourceApi,
} from '../../services/governmentApi';
import { formatDateTime } from '../../utils/districtLookup';

function statusBadgeVariant(status) {
  if (status === 'Available') return 'verified';
  if (status === 'Deployed') return 'moderate';
  if (status === 'Standby') return 'info';
  return 'alert';
}

export default function GovResourcesPage() {
  const { token } = useAuth();

  // Cascading nationwide filters
  const [selectedStateCode, setSelectedStateCode] = useState('');
  const [selectedDistrictCode, setSelectedDistrictCode] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [availabilityFilter, setAvailabilityFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [refreshNonce, setRefreshNonce] = useState(0);

  // Verified operational resources state
  const [resourceState, setResourceState] = useState({
    status: 'loading',
    items: [],
    total: 0,
    totalPages: 0,
    dbConnected: true,
    error: null,
  });

  const [summaryState, setSummaryState] = useState({
    status: 'loading',
    coverage: {
      totalStates: LGD_STATES.length,
      totalDistricts: LGD_DISTRICTS.length,
      statesWithVerifiedResources: 0,
      districtsWithVerifiedResources: 0,
    },
    verifiedSummary: null,
    demand: null,
    error: null,
  });

  // Add/Edit/Delete dialogs
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingResource, setEditingResource] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const [formApiError, setFormApiError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [actionMessage, setActionMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const [busyStatusId, setBusyStatusId] = useState(null);

  const sortedStates = useMemo(
    () => [...LGD_STATES].sort((a, b) => a.state_name.localeCompare(b.state_name)),
    []
  );

  const filteredDistricts = useMemo(() => {
    if (!selectedStateCode) return [];
    return LGD_DISTRICTS.filter((d) => d.state_code === selectedStateCode).sort((a, b) =>
      a.district_name.localeCompare(b.district_name)
    );
  }, [selectedStateCode]);

  // Fetch verified operational resources list
  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    const statusParam =
      availabilityFilter === 'Standby' || availabilityFilter === 'Unavailable'
        ? availabilityFilter
        : '';
    const availParam =
      availabilityFilter === 'available' || availabilityFilter === 'deployed'
        ? availabilityFilter
        : '';

    fetchGovResourcesApi(
      {
        stateCode: selectedStateCode,
        districtLgdCode: selectedDistrictCode,
        category: categoryFilter,
        status: statusParam,
        availability: availParam,
        search: searchQuery.trim(),
        page,
        limit: 20,
      },
      token,
      { signal: controller.signal }
    )
      .then((res) => {
        if (!active) return;
        setResourceState({
          status: 'ready',
          items: Array.isArray(res?.data) ? res.data : [],
          total: res?.total || 0,
          totalPages: res?.totalPages || 0,
          dbConnected: res?.dbConnected !== false,
          error: null,
        });
      })
      .catch((err) => {
        if (!active || err?.isCallerAbort) return;
        setResourceState({
          status: 'error',
          items: [],
          total: 0,
          totalPages: 0,
          dbConnected: true,
          error: err?.message || 'Unable to load verified resource records.',
        });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [
    selectedStateCode,
    selectedDistrictCode,
    categoryFilter,
    availabilityFilter,
    searchQuery,
    page,
    refreshNonce,
    token,
  ]);

  // Fetch verified nationwide/state/district summary + live alert/incident demand
  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    Promise.all([
      fetchGovResourceSummaryApi(
        { stateCode: selectedStateCode, districtLgdCode: selectedDistrictCode },
        token,
        { signal: controller.signal }
      ),
      fetchGovDashboardSummaryApi(token, { signal: controller.signal }).catch(() => ({
        summary: null,
      })),
    ])
      .then(([resSummary, dashSummary]) => {
        if (!active) return;
        setSummaryState({
          status: 'ready',
          coverage: resSummary?.coverage || {
            totalStates: LGD_STATES.length,
            totalDistricts: LGD_DISTRICTS.length,
            statesWithVerifiedResources: 0,
            districtsWithVerifiedResources: 0,
          },
          verifiedSummary: resSummary?.verifiedSummary || null,
          demand: dashSummary?.summary || null,
          error: null,
        });
      })
      .catch((err) => {
        if (!active || err?.isCallerAbort) return;
        setSummaryState((prev) => ({
          ...prev,
          status: 'error',
          error: err?.message || 'Unable to load resource summary.',
        }));
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [selectedStateCode, selectedDistrictCode, refreshNonce, token]);

  const triggerReload = () => {
    setResourceState((p) => ({ ...p, status: 'loading', error: null }));
    setRefreshNonce((n) => n + 1);
  };

  const handleStateFilterChange = (nextState) => {
    setSelectedStateCode(nextState);
    setSelectedDistrictCode('');
    setPage(1);
    setResourceState((p) => ({ ...p, status: 'loading', error: null }));
  };

  const handleDistrictFilterChange = (nextDistrict) => {
    setSelectedDistrictCode(nextDistrict);
    setPage(1);
    setResourceState((p) => ({ ...p, status: 'loading', error: null }));
  };

  const handleResetFilters = () => {
    setSelectedStateCode('');
    setSelectedDistrictCode('');
    setCategoryFilter('');
    setAvailabilityFilter('');
    setSearchQuery('');
    setPage(1);
    setResourceState((p) => ({ ...p, status: 'loading', error: null }));
  };

  const openCreateForm = () => {
    setEditingResource(null);
    setFormApiError('');
    setIsFormOpen(true);
  };

  const openEditForm = (resource) => {
    setEditingResource(resource);
    setFormApiError('');
    setIsFormOpen(true);
  };

  const handleSaveResource = async (payload) => {
    setFormApiError('');
    setActionMessage('');
    setActionError('');
    setIsSaving(true);

    try {
      if (editingResource) {
        await updateGovResourceApi(editingResource._id, payload, token);
        setActionMessage('Verified resource record updated.');
      } else {
        await createGovResourceApi(payload, token);
        setActionMessage('New verified resource record registered.');
      }
      setIsFormOpen(false);
      setEditingResource(null);
      triggerReload();
    } catch (err) {
      setFormApiError(err?.message || 'Unable to save resource record.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleQuickStatusChange = async (resource, nextStatus) => {
    setActionMessage('');
    setActionError('');
    setBusyStatusId(resource._id);

    try {
      const res = await updateGovResourceStatusApi(resource._id, { status: nextStatus }, token);
      const updated = res?.data;
      if (updated) {
        setResourceState((prev) => ({
          ...prev,
          items: prev.items.map((item) => (item._id === resource._id ? updated : item)),
        }));
      }
      setRefreshNonce((n) => n + 1);
    } catch (err) {
      setActionError(err?.message || 'Unable to update deployment status.');
    } finally {
      setBusyStatusId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setActionMessage('');
    setActionError('');
    setIsDeleting(true);

    try {
      await deleteGovResourceApi(deleteTarget._id, token);
      setDeleteTarget(null);
      setActionMessage('Resource record deleted.');
      triggerReload();
    } catch (err) {
      setActionError(err?.message || 'Unable to delete resource record.');
      setDeleteTarget(null);
    } finally {
      setIsDeleting(false);
    }
  };

  const vSum = summaryState.verifiedSummary || {
    totalRecords: 0,
    totalQuantity: 0,
    totalAvailable: 0,
    byStatus: { Available: 0, Standby: 0, Deployed: 0, Unavailable: 0 },
    byState: [],
    byDistrict: [],
  };

  const selectedStateName =
    sortedStates.find((s) => s.state_code === selectedStateCode)?.state_name || '';

  const hasActiveFilters = Boolean(
    selectedStateCode || selectedDistrictCode || categoryFilter || availabilityFilter || searchQuery
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="border-b border-navy-border pb-5 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <span className="text-xs font-mono font-semibold uppercase tracking-wider text-electric flex items-center gap-1.5">
            <Boxes className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Module 4 &middot; Nationwide Logistics</span>
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-cool-white mt-1">
            Resource Management
          </h1>
          <p className="text-sm text-cool-muted mt-1 max-w-3xl">
            Manage verified disaster response teams, shelters, and relief supplies across all 28 States and 8 Union Territories.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={triggerReload}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-navy-surface hover:bg-navy-elevated border border-navy-border text-xs font-semibold text-cool-white cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-electric ${
                resourceState.status === 'loading' ? 'animate-spin' : ''
              }`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={openCreateForm}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-electric hover:bg-electric-hover text-white text-xs sm:text-sm font-semibold shadow-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add Resource</span>
          </button>
        </div>
      </header>

      <GovSubNav />

      {!resourceState.dbConnected && (
        <div role="alert" className="p-4 rounded-xl bg-amber-accent/10 border border-amber-accent/35 flex items-start gap-3 text-xs text-amber-100/90 leading-relaxed">
          <AlertTriangle className="w-4 h-4 text-amber-accent shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <strong className="text-cool-white">Database Disconnected:</strong> Live operational resource storage is
            currently offline. Records cannot be saved or queried until database connectivity is restored.
          </div>
        </div>
      )}

      {/* Verified Operational Summary Cards + Demand Context */}
      <section aria-label="Verified Operational Resource Summary" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-navy-surface border border-navy-border rounded-xl p-4 space-y-1">
          <span className="text-xs text-cool-muted">Nationwide Directory Coverage</span>
          <div className="text-xl font-bold text-cool-white">
            {summaryState.coverage.statesWithVerifiedResources} / {summaryState.coverage.totalStates} States &amp; UTs
          </div>
          <p className="text-[11px] text-cool-muted">
            {summaryState.coverage.districtsWithVerifiedResources} of {summaryState.coverage.totalDistricts} districts with verified records
          </p>
        </div>

        <div className="bg-navy-surface border border-navy-border rounded-xl p-4 space-y-1">
          <span className="text-xs text-cool-muted">
            Verified Resources {selectedStateName ? `(${selectedStateName})` : '(All India)'}
          </span>
          <div className="text-xl font-bold text-cool-white">{vSum.totalRecords} Records</div>
          <p className="text-[11px] text-cool-muted">
            {vSum.totalAvailable} available of {vSum.totalQuantity} total capacity
          </p>
        </div>

        <div className="bg-navy-surface border border-navy-border rounded-xl p-4 space-y-1">
          <span className="text-xs text-cool-muted">Verified Readiness</span>
          <div className="text-xl font-bold text-cool-white">
            {vSum.byStatus.Available} Available &middot; {vSum.byStatus.Deployed} Deployed
          </div>
          <p className="text-[11px] text-cool-muted">
            {vSum.byStatus.Standby} Standby &middot; {vSum.byStatus.Unavailable} Unavailable
          </p>
        </div>

        <div className="bg-navy-surface border border-navy-border rounded-xl p-4 space-y-1">
          <span className="text-xs text-cool-muted">Active Incident &amp; Alert Demand</span>
          <div className="text-xl font-bold text-cool-white">
            {summaryState.demand?.activeAlertsCount ?? 0} Alerts &middot; {summaryState.demand?.pendingReportsCount ?? 0} Pending
          </div>
          <p className="text-[11px] text-cool-muted">
            {summaryState.demand?.verifiedReportsCount ?? 0} verified field incidents active
          </p>
        </div>
      </section>

      {/* Cascading Nationwide Filters: Search + State/UT -> District + Category + Availability */}
      <section aria-label="Filter Nationwide Resources" className="bg-navy-surface border border-navy-border rounded-xl p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-3">
            <label htmlFor="res-search" className="block text-xs font-medium text-cool-white mb-1">
              Search State, District, or Resource
            </label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-cool-faint absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
              <input
                id="res-search"
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Search name, state, district..."
                className="w-full pl-8 pr-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white placeholder:text-cool-faint"
              />
            </div>
          </div>

          <div className="md:col-span-3">
            <label htmlFor="res-state-filter" className="block text-xs font-medium text-cool-white mb-1">
              State / UT ({sortedStates.length})
            </label>
            <select
              id="res-state-filter"
              value={selectedStateCode}
              onChange={(e) => handleStateFilterChange(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white"
            >
              <option value="">All India (28 States &amp; 8 UTs)</option>
              {sortedStates.map((st) => (
                <option key={st.state_code} value={st.state_code}>
                  {st.state_name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="res-district-filter" className="block text-xs font-medium text-cool-white mb-1">
              District {selectedStateCode ? `(${filteredDistricts.length})` : ''}
            </label>
            <select
              id="res-district-filter"
              value={selectedDistrictCode}
              onChange={(e) => handleDistrictFilterChange(e.target.value)}
              disabled={!selectedStateCode}
              className="w-full px-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white disabled:opacity-50"
            >
              <option value="">
                {selectedStateCode ? 'All Districts' : 'Select State first'}
              </option>
              {filteredDistricts.map((d) => (
                <option key={d.district_lgd_code} value={d.district_lgd_code}>
                  {d.district_name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label htmlFor="res-category-filter" className="block text-xs font-medium text-cool-white mb-1">
              Category
            </label>
            <select
              id="res-category-filter"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              className="w-full px-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white"
            >
              <option value="">All Categories</option>
              {RESOURCE_CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2 flex items-end gap-2">
            <div className="flex-1">
              <label htmlFor="res-avail-filter" className="block text-xs font-medium text-cool-white mb-1">
                Availability
              </label>
              <select
                id="res-avail-filter"
                value={availabilityFilter}
                onChange={(e) => {
                  setAvailabilityFilter(e.target.value);
                  setPage(1);
                }}
                className="w-full px-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white"
              >
                <option value="">All</option>
                <option value="available">Available Resources</option>
                <option value="deployed">Deployed Resources</option>
                <option value="Standby">Standby</option>
                <option value="Unavailable">Unavailable</option>
              </select>
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                title="Clear all filters"
                aria-label="Clear all filters"
                className="p-2 rounded-lg bg-navy-base hover:bg-navy-elevated border border-navy-border text-cool-muted hover:text-cool-white cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </section>

      {actionMessage && (
        <div role="status" className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200">
          {actionMessage}
        </div>
      )}
      {actionError && (
        <div role="alert" className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
          {actionError}
        </div>
      )}

      {/* Main Grid: Resource Records + State/District Summary Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Verified Operational Resource Directory */}
        <div className="lg:col-span-8 space-y-4">
          {resourceState.status === 'loading' ? (
            <div className="bg-navy-surface border border-navy-border rounded-xl p-10 flex flex-col items-center justify-center space-y-3">
              <Loader2 className="w-7 h-7 text-electric animate-spin" aria-hidden="true" />
              <p className="text-sm text-cool-muted">Loading verified operational resources...</p>
            </div>
          ) : resourceState.status === 'error' ? (
            <div role="alert" className="bg-navy-surface border border-rose-500/40 rounded-xl p-8 text-center space-y-3">
              <AlertTriangle className="w-7 h-7 text-rose-400 mx-auto" aria-hidden="true" />
              <p className="text-sm font-medium text-rose-200">{resourceState.error}</p>
              <button
                type="button"
                onClick={triggerReload}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-electric text-white text-xs font-semibold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Retry</span>
              </button>
            </div>
          ) : resourceState.items.length === 0 ? (
            <div className="bg-navy-surface border border-navy-border rounded-xl p-10 text-center space-y-3">
              <ShieldCheck className="w-8 h-8 text-cool-faint mx-auto" aria-hidden="true" />
              <h2 className="text-base font-semibold text-cool-white">
                {hasActiveFilters
                  ? 'No matching verified resources found.'
                  : 'No verified resources registered yet.'}
              </h2>
              <p className="text-xs text-cool-muted max-w-md mx-auto leading-relaxed">
                {hasActiveFilters
                  ? 'Try clearing or adjusting your State/UT, district, category, or availability filters.'
                  : 'Only genuine operational records registered by authorized government officials appear here. Use Add Resource to register a resource.'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={openCreateForm}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-electric hover:bg-electric-hover text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add Resource</span>
                </button>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-navy-base hover:bg-navy-elevated border border-navy-border text-xs font-semibold text-cool-white cursor-pointer"
                  >
                    <span>Clear Filters</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {resourceState.items.map((item) => {
                const isBusy = busyStatusId === item._id;

                return (
                  <article
                    key={item._id}
                    className="bg-navy-surface border border-navy-border rounded-xl p-5 space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                      <div className="space-y-1.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold text-electric">
                            {RESOURCE_CATEGORY_LABELS[item.category] || item.category}
                          </span>
                          <StatusBadge variant={statusBadgeVariant(item.status)} showDot={false}>
                            {item.status}
                          </StatusBadge>
                          <StatusBadge variant="verified" showDot={false}>
                            Verified Record
                          </StatusBadge>
                        </div>

                        <h3 className="text-base font-semibold text-cool-white">{item.name}</h3>

                        <div className="flex flex-wrap items-center gap-4 text-xs text-cool-muted">
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
                            <span>
                              {item.districtName}, {item.stateName}
                            </span>
                          </span>
                          <span>
                            Available: <strong className="text-cool-white">{item.availableQuantity}</strong> /{' '}
                            {item.quantity} {item.unit || 'units'}
                          </span>
                        </div>

                        {item.deployedLocation && (
                          <p className="text-xs text-amber-accent">
                            Deployed Location: {item.deployedLocation}
                          </p>
                        )}
                      </div>

                      {/* Quick Status + Edit/Delete */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <select
                          aria-label={`Update status for ${item.name}`}
                          value={item.status}
                          disabled={isBusy}
                          onChange={(e) => handleQuickStatusChange(item, e.target.value)}
                          className="px-2.5 py-1.5 rounded-lg bg-navy-base border border-navy-border text-xs text-cool-white"
                        >
                          {RESOURCE_STATUS_OPTIONS.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>

                        <button
                          type="button"
                          onClick={() => openEditForm(item)}
                          aria-label={`Edit ${item.name}`}
                          className="p-2 rounded-lg bg-navy-base hover:bg-navy-elevated border border-navy-border text-cool-muted hover:text-cool-white cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          onClick={() => setDeleteTarget(item)}
                          aria-label={`Delete ${item.name}`}
                          className="p-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-navy-border/60 flex flex-wrap items-center justify-between gap-2 text-[11px] text-cool-faint">
                      <div className="flex flex-wrap items-center gap-3">
                        {(item.contactName || item.contactPhone) && (
                          <span className="inline-flex items-center gap-1 text-cool-muted">
                            <Phone className="w-3 h-3 text-electric" aria-hidden="true" />
                            <span>
                              {[item.contactName, item.contactPhone].filter(Boolean).join(' · ')}
                            </span>
                          </span>
                        )}
                        {item.notes && <span className="text-cool-muted">{item.notes}</span>}
                      </div>

                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" aria-hidden="true" />
                        <span>Updated {formatDateTime(item.updatedAt)}</span>
                      </span>
                    </div>
                  </article>
                );
              })}

              {/* Pagination */}
              {resourceState.totalPages > 1 && (
                <div className="flex items-center justify-between pt-2 text-xs text-cool-muted">
                  <span>
                    Page <strong className="text-cool-white">{page}</strong> of {resourceState.totalPages} ({resourceState.total} total)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="px-3 py-1.5 rounded-lg bg-navy-surface border border-navy-border text-cool-white disabled:opacity-40 cursor-pointer"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={page >= resourceState.totalPages}
                      onClick={() => setPage((p) => p + 1)}
                      className="px-3 py-1.5 rounded-lg bg-navy-surface border border-navy-border text-cool-white disabled:opacity-40 cursor-pointer"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* State-wise & District-wise Verified Resource Summary */}
        <aside className="lg:col-span-4 space-y-4">
          <section className="bg-navy-surface border border-navy-border rounded-xl p-5 space-y-3">
            <div className="border-b border-navy-border pb-3">
              <h2 className="text-sm font-semibold text-cool-white">
                State &amp; UT Operational Summary
              </h2>
              <p className="text-[11px] text-cool-muted mt-0.5">
                Verified operational records across India (click a state to filter)
              </p>
            </div>

            {vSum.byState.length === 0 ? (
              <p className="text-xs text-cool-muted py-3">
                No verified resources registered yet. Use Add Resource to register records for any State or Union Territory.
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {vSum.byState.map((st) => (
                  <button
                    key={st.stateCode}
                    type="button"
                    onClick={() => handleStateFilterChange(st.stateCode)}
                    className={`w-full text-left p-2.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                      selectedStateCode === st.stateCode
                        ? 'bg-electric/15 border-electric/40 text-cool-white'
                        : 'bg-navy-base border-navy-border text-cool-muted hover:text-cool-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 font-medium text-cool-white">
                      <span className="truncate">{st.stateName}</span>
                      <span>{st.count} units</span>
                    </div>
                    <div className="text-[11px] text-cool-faint mt-0.5">
                      {st.availableQuantity} / {st.totalQuantity} available &middot; {st.deployedCount} deployed
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>

          {selectedStateCode && (
            <section className="bg-navy-surface border border-navy-border rounded-xl p-5 space-y-3">
              <div className="border-b border-navy-border pb-3">
                <h2 className="text-sm font-semibold text-cool-white">
                  District Summary — {selectedStateName}
                </h2>
                <p className="text-[11px] text-cool-muted mt-0.5">
                  {filteredDistricts.length} districts in directory
                </p>
              </div>

              {vSum.byDistrict.length === 0 ? (
                <p className="text-xs text-cool-muted py-2">
                  No verified resources registered in districts of {selectedStateName} yet.
                </p>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {vSum.byDistrict.map((dist) => (
                    <button
                      key={dist.districtLgdCode}
                      type="button"
                      onClick={() => handleDistrictFilterChange(dist.districtLgdCode)}
                      className={`w-full text-left p-2.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                        selectedDistrictCode === dist.districtLgdCode
                          ? 'bg-electric/15 border-electric/40 text-cool-white'
                          : 'bg-navy-base border-navy-border text-cool-muted hover:text-cool-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-medium text-cool-white">
                        <span className="truncate">{dist.districtName}</span>
                        <span>{dist.count} units</span>
                      </div>
                      <div className="text-[11px] text-cool-faint mt-0.5">
                        {dist.availableQuantity} / {dist.totalQuantity} available &middot; {dist.deployedCount} deployed
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          )}
        </aside>
      </div>

      {/* Add / Edit Resource Modal */}
      <ResourceFormDialog
        key={editingResource?._id || (isFormOpen ? 'create-verified' : 'closed')}
        isOpen={isFormOpen}
        initialResource={editingResource}
        defaultStateCode={selectedStateCode}
        defaultDistrictCode={selectedDistrictCode}
        isSaving={isSaving}
        apiError={formApiError}
        onSave={handleSaveResource}
        onClose={() => {
          if (!isSaving) {
            setIsFormOpen(false);
            setEditingResource(null);
          }
        }}
      />

      {/* Delete Confirmation Modal */}
      <ConfirmDialog
        isOpen={Boolean(deleteTarget)}
        title="Delete Resource Record?"
        message={
          deleteTarget
            ? `This will permanently remove "${deleteTarget.name}" (${deleteTarget.districtName}, ${deleteTarget.stateName}).`
            : ''
        }
        confirmLabel="Delete Resource"
        cancelLabel="Cancel"
        variant="danger"
        isBusy={isDeleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
