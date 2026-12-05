import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { X, Loader2, AlertCircle } from 'lucide-react';
import { LGD_STATES, LGD_DISTRICTS } from '../../data/assessmentOverviewData';
import {
  RESOURCE_CATEGORY_OPTIONS,
  RESOURCE_STATUS_OPTIONS,
} from '../../data/resourceCatalog';

function buildInitialValues(initialResource, defaultStateCode, defaultDistrictCode) {
  if (initialResource) {
    return {
      name: initialResource.name || '',
      category: initialResource.category || 'ndrf_sdrf_team',
      stateCode: initialResource.stateCode || '',
      districtLgdCode: initialResource.districtLgdCode || '',
      quantity: String(initialResource.quantity ?? ''),
      availableQuantity: String(initialResource.availableQuantity ?? ''),
      unit: initialResource.unit || 'units',
      status: initialResource.status || 'Available',
      deployedLocation: initialResource.deployedLocation || '',
      contactName: initialResource.contactName || '',
      contactPhone: initialResource.contactPhone || '',
      contactEmail: initialResource.contactEmail || '',
      notes: initialResource.notes || '',
    };
  }
  return {
    name: '',
    category: 'ndrf_sdrf_team',
    stateCode: defaultStateCode || '',
    districtLgdCode: defaultDistrictCode || '',
    quantity: '',
    availableQuantity: '',
    unit: 'personnel',
    status: 'Available',
    deployedLocation: '',
    contactName: '',
    contactPhone: '',
    contactEmail: '',
    notes: '',
  };
}

export default function ResourceFormDialog({
  isOpen,
  initialResource = null,
  defaultStateCode = '',
  defaultDistrictCode = '',
  isSaving = false,
  apiError = '',
  onSave,
  onClose,
}) {
  const dialogRef = useRef(null);
  const titleId = useId();
  const [form, setForm] = useState(() =>
    buildInitialValues(initialResource, defaultStateCode, defaultDistrictCode)
  );
  const [validationError, setValidationError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen && !dialog.open) {
      dialog.showModal();
    } else if (!isOpen && dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const handleCancel = (e) => {
      e.preventDefault();
      if (!isSaving) onClose?.();
    };
    dialog.addEventListener('cancel', handleCancel);
    return () => dialog.removeEventListener('cancel', handleCancel);
  }, [isSaving, onClose]);

  const filteredDistricts = useMemo(() => {
    if (!form.stateCode) return [];
    return LGD_DISTRICTS.filter((d) => d.state_code === form.stateCode);
  }, [form.stateCode]);

  const sortedStates = useMemo(
    () => [...LGD_STATES].sort((a, b) => a.state_name.localeCompare(b.state_name)),
    []
  );

  const handleCategoryChange = (nextCategory) => {
    const meta = RESOURCE_CATEGORY_OPTIONS.find((c) => c.value === nextCategory);
    setForm((prev) => ({
      ...prev,
      category: nextCategory,
      unit: meta?.defaultUnit || prev.unit,
    }));
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setValidationError('');

    if (!form.name.trim() || form.name.trim().length < 2) {
      setValidationError('Please enter a resource name (at least 2 characters).');
      return;
    }
    if (!form.stateCode || !form.districtLgdCode) {
      setValidationError('Please select both a State/UT and a District.');
      return;
    }

    const totalQty = Number(form.quantity);
    if (form.quantity === '' || !Number.isFinite(totalQty) || totalQty < 0) {
      setValidationError('Total quantity / personnel count must be 0 or greater.');
      return;
    }

    const availQty =
      form.availableQuantity === '' ? totalQty : Number(form.availableQuantity);
    if (!Number.isFinite(availQty) || availQty < 0 || availQty > totalQty) {
      setValidationError('Available quantity must be between 0 and total quantity.');
      return;
    }

    onSave?.({
      name: form.name.trim(),
      category: form.category,
      stateCode: form.stateCode,
      districtLgdCode: form.districtLgdCode,
      quantity: totalQty,
      availableQuantity: availQty,
      unit: form.unit.trim() || 'units',
      status: form.status,
      deployedLocation: form.deployedLocation.trim(),
      contactName: form.contactName.trim(),
      contactPhone: form.contactPhone.trim(),
      contactEmail: form.contactEmail.trim(),
      notes: form.notes.trim(),
    });
  };

  const errorToShow = validationError || apiError;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      closedby={isSaving ? 'none' : 'any'}
      className="m-auto w-[min(42rem,calc(100vw-2rem))] max-h-[90dvh] overflow-y-auto rounded-2xl bg-navy-surface border border-navy-border text-cool-white p-0 shadow-2xl"
    >
      <form onSubmit={handleSubmit} className="p-6 space-y-5">
        <div className="flex items-start justify-between gap-3 border-b border-navy-border pb-4">
          <div>
            <h1 id={titleId} className="text-lg font-semibold text-cool-white">
              {initialResource ? 'Edit Resource Record' : 'Add Resource'}
            </h1>
            <p className="text-xs text-cool-muted mt-0.5">
              Assign State/UT, district, quantity, availability, and deployment status.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            aria-label="Close resource form"
            className="p-1.5 rounded-lg text-cool-muted hover:text-cool-white hover:bg-navy-elevated"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {errorToShow && (
          <div role="alert" className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-2 text-xs text-rose-200">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{errorToShow}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label htmlFor="res-form-name" className="block text-xs font-medium text-cool-white mb-1">
              Resource Name *
            </label>
            <input
              id="res-form-name"
              type="text"
              autoFocus
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              placeholder="e.g., SDRF Unit 3 — Flood Rescue Squad"
              className="w-full px-3 py-2 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
            />
          </div>

          <div>
            <label htmlFor="res-form-category" className="block text-xs font-medium text-cool-white mb-1">
              Category *
            </label>
            <select
              id="res-form-category"
              value={form.category}
              onChange={(e) => handleCategoryChange(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
            >
              {RESOURCE_CATEGORY_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="res-form-status" className="block text-xs font-medium text-cool-white mb-1">
              Deployment Status *
            </label>
            <select
              id="res-form-status"
              value={form.status}
              onChange={(e) => setForm((p) => ({ ...p, status: e.target.value }))}
              className="w-full px-3 py-2 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
            >
              {RESOURCE_STATUS_OPTIONS.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="res-form-state" className="block text-xs font-medium text-cool-white mb-1">
              State / Union Territory *
            </label>
            <select
              id="res-form-state"
              value={form.stateCode}
              onChange={(e) =>
                setForm((p) => ({ ...p, stateCode: e.target.value, districtLgdCode: '' }))
              }
              className="w-full px-3 py-2 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
            >
              <option value="">Select State / UT...</option>
              {sortedStates.map((st) => (
                <option key={st.state_code} value={st.state_code}>
                  {st.state_name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="res-form-district" className="block text-xs font-medium text-cool-white mb-1">
              District *
            </label>
            <select
              id="res-form-district"
              value={form.districtLgdCode}
              onChange={(e) => setForm((p) => ({ ...p, districtLgdCode: e.target.value }))}
              disabled={!form.stateCode}
              className="w-full px-3 py-2 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white disabled:opacity-50"
            >
              <option value="">
                {form.stateCode
                  ? `Select District (${filteredDistricts.length})...`
                  : 'Select State/UT first'}
              </option>
              {filteredDistricts.map((dist) => (
                <option key={dist.district_lgd_code} value={dist.district_lgd_code}>
                  {dist.district_name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="res-form-qty" className="block text-xs font-medium text-cool-white mb-1">
              Total Quantity / Personnel *
            </label>
            <input
              id="res-form-qty"
              type="text"
              inputMode="numeric"
              value={form.quantity}
              onChange={(e) => setForm((p) => ({ ...p, quantity: e.target.value }))}
              placeholder="e.g., 25"
              className="w-full px-3 py-2 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
            />
          </div>

          <div>
            <label htmlFor="res-form-avail" className="block text-xs font-medium text-cool-white mb-1">
              Currently Available
            </label>
            <input
              id="res-form-avail"
              type="text"
              inputMode="numeric"
              value={form.availableQuantity}
              onChange={(e) => setForm((p) => ({ ...p, availableQuantity: e.target.value }))}
              placeholder="Defaults to total"
              className="w-full px-3 py-2 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
            />
          </div>

          <div>
            <label htmlFor="res-form-unit" className="block text-xs font-medium text-cool-white mb-1">
              Unit Label
            </label>
            <input
              id="res-form-unit"
              type="text"
              value={form.unit}
              onChange={(e) => setForm((p) => ({ ...p, unit: e.target.value }))}
              placeholder="personnel, vehicles, beds, kits..."
              className="w-full px-3 py-2 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
            />
          </div>

          <div>
            <label htmlFor="res-form-deployed" className="block text-xs font-medium text-cool-white mb-1">
              Deployed Location (Optional)
            </label>
            <input
              id="res-form-deployed"
              type="text"
              value={form.deployedLocation}
              onChange={(e) => setForm((p) => ({ ...p, deployedLocation: e.target.value }))}
              placeholder="Zone, relief camp, or sector"
              className="w-full px-3 py-2 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
            />
          </div>

          <div>
            <label htmlFor="res-form-contact-name" className="block text-xs font-medium text-cool-white mb-1">
              Contact Officer / Desk
            </label>
            <input
              id="res-form-contact-name"
              type="text"
              value={form.contactName}
              onChange={(e) => setForm((p) => ({ ...p, contactName: e.target.value }))}
              placeholder="Officer or control room name"
              className="w-full px-3 py-2 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
            />
          </div>

          <div>
            <label htmlFor="res-form-contact-phone" className="block text-xs font-medium text-cool-white mb-1">
              Contact Phone
            </label>
            <input
              id="res-form-contact-phone"
              type="text"
              value={form.contactPhone}
              onChange={(e) => setForm((p) => ({ ...p, contactPhone: e.target.value }))}
              placeholder="Control room phone"
              className="w-full px-3 py-2 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
            />
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="res-form-notes" className="block text-xs font-medium text-cool-white mb-1">
              Notes (Optional)
            </label>
            <textarea
              id="res-form-notes"
              rows={2}
              value={form.notes}
              onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
              placeholder="Equipment details, readiness notes, or capacity remarks"
              className="w-full px-3 py-2 rounded-xl bg-navy-base border border-navy-border text-sm text-cool-white"
            />
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-navy-border">
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="px-4 py-2 rounded-xl bg-navy-base hover:bg-navy-elevated border border-navy-border text-xs sm:text-sm font-medium text-cool-white cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-electric hover:bg-electric-hover text-white text-xs sm:text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            {isSaving && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            <span>{initialResource ? 'Save Changes' : 'Create Resource'}</span>
          </button>
        </div>
      </form>
    </dialog>
  );
}
