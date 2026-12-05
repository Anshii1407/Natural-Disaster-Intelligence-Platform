import React from 'react';
import {
  CloudRain,
  MapPin,
  Calendar,
  Send,
  RotateCcw,
  AlertCircle,
  Loader2,
} from 'lucide-react';

/**
 * FloodInputSection (Phase 6 Automated Selection)
 *
 * Allows officials to choose State, District, and Assessment Date, then triggers
 * automated district-level rainfall retrieval and flood severity classification.
 * Manual rainfall entry fields are removed from the regular UI.
 */
export default function FloodInputSection({
  formState,
  states,
  filteredDistricts,
  latestDate,
  fieldErrors,
  generalError,
  isSubmitting,
  loadingStage,
  onStateChange,
  onFieldChange,
  onSubmit,
  onReset,
}) {
  const loadingText =
    loadingStage === 'rainfall'
      ? 'Retrieving Rainfall Data...'
      : 'Assessing Flood Severity...';

  return (
    <section
      aria-labelledby="flood-input-heading"
      className="bg-navy-surface border border-navy-border rounded-xl p-6 shadow-lg"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-navy-border pb-4 mb-6">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-electric uppercase tracking-wider">
            <CloudRain className="w-4 h-4" />
            <span>Step 1 · Select Area &amp; Date</span>
          </div>
          <h2 id="flood-input-heading" className="text-lg font-semibold text-cool-white mt-1">
            Automated District Flood Severity Assessment
          </h2>
          <p className="text-xs text-cool-muted mt-1 max-w-2xl leading-relaxed">
            Choose a State, District, and Assessment Date. The platform automatically retrieves the
            preceding 10 days of district rainfall observations and runs the flood severity model.
          </p>
        </div>

        <button
          type="button"
          onClick={onReset}
          disabled={isSubmitting}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-navy-border bg-navy-elevated/60 hover:bg-navy-elevated text-xs font-medium text-cool-muted hover:text-cool-white transition-colors disabled:opacity-50 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset Selection</span>
        </button>
      </div>

      {generalError && (
        <div
          role="alert"
          className="mb-5 flex items-start gap-2.5 p-3.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-200 text-xs"
        >
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <span>{generalError}</span>
        </div>
      )}

      <form onSubmit={onSubmit} noValidate className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* State */}
          <div>
            <label
              htmlFor="flood-state-select"
              className="flex items-center gap-1.5 text-xs font-medium text-cool-white mb-1.5"
            >
              <MapPin className="w-3.5 h-3.5 text-electric" />
              <span>State</span>
              <span className="text-red-400">*</span>
            </label>
            <select
              id="flood-state-select"
              value={formState.state_code}
              onChange={(e) => onStateChange(e.target.value)}
              disabled={isSubmitting}
              aria-invalid={Boolean(fieldErrors.state_code)}
              aria-describedby={fieldErrors.state_code ? 'err-state-code' : undefined}
              className="w-full px-3 py-2.5 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white focus:outline-none focus:border-electric transition-colors disabled:opacity-60"
            >
              <option value="">Select a State...</option>
              {states.map((st) => (
                <option key={st.state_code} value={st.state_code}>
                  {st.state_name}
                </option>
              ))}
            </select>
            {fieldErrors.state_code && (
              <p id="err-state-code" className="mt-1 text-xs text-red-400">
                {fieldErrors.state_code}
              </p>
            )}
          </div>

          {/* District */}
          <div>
            <label
              htmlFor="flood-district-select"
              className="flex items-center gap-1.5 text-xs font-medium text-cool-white mb-1.5"
            >
              <MapPin className="w-3.5 h-3.5 text-electric" />
              <span>District</span>
              <span className="text-red-400">*</span>
            </label>
            <select
              id="flood-district-select"
              value={formState.district_lgd_code}
              onChange={(e) => onFieldChange('district_lgd_code', e.target.value)}
              disabled={isSubmitting || !formState.state_code}
              aria-invalid={Boolean(fieldErrors.district_lgd_code)}
              aria-describedby={fieldErrors.district_lgd_code ? 'err-district-code' : undefined}
              className="w-full px-3 py-2.5 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white focus:outline-none focus:border-electric transition-colors disabled:opacity-50"
            >
              <option value="">
                {formState.state_code
                  ? `Select a District (${filteredDistricts.length} available)...`
                  : 'Choose a State first'}
              </option>
              {filteredDistricts.map((dist) => (
                <option key={dist.district_lgd_code} value={dist.district_lgd_code}>
                  {dist.district_name}
                </option>
              ))}
            </select>
            {fieldErrors.district_lgd_code && (
              <p id="err-district-code" className="mt-1 text-xs text-red-400">
                {fieldErrors.district_lgd_code}
              </p>
            )}
          </div>

          {/* Assessment Date */}
          <div>
            <label
              htmlFor="flood-date-input"
              className="flex items-center gap-1.5 text-xs font-medium text-cool-white mb-1.5"
            >
              <Calendar className="w-3.5 h-3.5 text-electric" />
              <span>Assessment Date</span>
              <span className="text-red-400">*</span>
            </label>
            <input
              id="flood-date-input"
              type="date"
              max={latestDate}
              value={formState.assessment_date}
              onChange={(e) => onFieldChange('assessment_date', e.target.value)}
              disabled={isSubmitting}
              aria-invalid={Boolean(fieldErrors.assessment_date)}
              aria-describedby={fieldErrors.assessment_date ? 'err-assessment-date' : 'desc-assessment-date'}
              className="w-full px-3 py-2.5 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white focus:outline-none focus:border-electric transition-colors disabled:opacity-60"
            />
            <p id="desc-assessment-date" className="mt-1 text-[11px] text-cool-muted">
              Uses preceding 10-day rainfall totals (weather-model estimate or historical archive) before this date.
            </p>
            {fieldErrors.assessment_date && (
              <p id="err-assessment-date" className="mt-1 text-xs text-red-400">
                {fieldErrors.assessment_date}
              </p>
            )}
          </div>
        </div>

        {/* Submit Action */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-navy-border">
          <p className="text-xs text-cool-muted">
            Rainfall data is retrieved automatically and checked for completeness before running classification.
          </p>
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-electric hover:bg-electric-hover text-white text-sm font-semibold shadow-sm transition-colors disabled:opacity-60 cursor-pointer"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{loadingText}</span>
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                <span>Assess Flood Severity</span>
              </>
            )}
          </button>
        </div>
      </form>
    </section>
  );
}
