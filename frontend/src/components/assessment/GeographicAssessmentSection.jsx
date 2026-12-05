import React from 'react';
import { Link } from 'react-router-dom';
import {
  MapPin,
  Map,
  ArrowRight,
  CheckCircle2,
  Info,
  Play,
  Loader2,
  LogIn,
} from 'lucide-react';
import StatusBadge from '../common/StatusBadge';

export default function GeographicAssessmentSection({
  states,
  filteredDistricts,
  selectedStateCode,
  selectedDistrictCode,
  selectedDistrict,
  onStateChange,
  onDistrictChange,
  onClear,
  isAuthenticated = false,
  isAdmin = false,
  isRainfallLoading = false,
  isRainfallReady = false,
  isPredicting = false,
  onRunAssessment = null,
}) {
  const hasMappedBoundary = Boolean(
    selectedDistrict &&
      selectedDistrict.census_2011_code &&
      selectedDistrict.census_2011_code !== '000'
  );

  return (
    <section
      aria-labelledby="geo-assessment-heading"
      className="bg-navy-surface border border-navy-border rounded-xl p-6 shadow-lg space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-navy-border pb-4">
        <div>
          <span className="text-xs font-semibold text-electric uppercase tracking-wider">
            Geographic Assessment
          </span>
          <h2 id="geo-assessment-heading" className="text-lg font-semibold text-cool-white mt-1">
            Select State &amp; District Overview
          </h2>
          <p className="text-xs text-cool-muted mt-1">
            Inspect regional assessment readiness across India&apos;s verified state and district directory.
          </p>
        </div>

        {(selectedStateCode || selectedDistrictCode) && (
          <button
            type="button"
            onClick={onClear}
            className="px-3 py-1.5 rounded-lg border border-navy-border bg-navy-elevated/60 hover:bg-navy-elevated text-xs font-medium text-cool-muted hover:text-cool-white transition-colors cursor-pointer"
          >
            Reset Area
          </button>
        )}
      </div>

      {/* State & District Selectors */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label
            htmlFor="overview-state-select"
            className="flex items-center gap-1.5 text-xs font-medium text-cool-white mb-1.5"
          >
            <MapPin className="w-3.5 h-3.5 text-electric" />
            <span>State / Union Territory</span>
          </label>
          <select
            id="overview-state-select"
            value={selectedStateCode}
            onChange={(e) => onStateChange(e.target.value)}
            className="w-full px-3 py-2.5 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white focus:outline-none focus:border-electric transition-colors"
          >
            <option value="">All India (Select a State...)</option>
            {states.map((st) => (
              <option key={st.state_code} value={st.state_code}>
                {st.state_name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            htmlFor="overview-district-select"
            className="flex items-center gap-1.5 text-xs font-medium text-cool-white mb-1.5"
          >
            <MapPin className="w-3.5 h-3.5 text-electric" />
            <span>District</span>
          </label>
          <select
            id="overview-district-select"
            value={selectedDistrictCode}
            onChange={(e) => onDistrictChange(e.target.value)}
            disabled={!selectedStateCode}
            className="w-full px-3 py-2.5 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white focus:outline-none focus:border-electric transition-colors disabled:opacity-50"
          >
            <option value="">
              {selectedStateCode
                ? `Select a District (${filteredDistricts.length} available)...`
                : 'Choose a State first'}
            </option>
            {filteredDistricts.map((dist) => (
              <option key={dist.district_lgd_code} value={dist.district_lgd_code}>
                {dist.district_name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Selected Area Overview + Existing Map Infrastructure Status */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl bg-navy-base border border-navy-border flex flex-col justify-between gap-4">
          {selectedDistrict ? (
            <>
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold text-cool-white">
                      {selectedDistrict.district_name}
                    </h3>
                    <p className="text-xs text-cool-muted">{selectedDistrict.state_name}</p>
                  </div>
                  <StatusBadge variant={hasMappedBoundary ? 'verified' : 'pending'} showDot={false}>
                    {hasMappedBoundary ? 'Boundary Ready' : 'Post-2011 District'}
                  </StatusBadge>
                </div>

                <div
                  className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                    hasMappedBoundary
                      ? 'bg-emerald-500/5 border-emerald-500/25 text-cool-muted'
                      : 'bg-amber-accent/10 border-amber-accent/30 text-amber-100/90'
                  }`}
                >
                  {hasMappedBoundary ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <span>
                        Supports automated 10-day gridded rainfall extraction and conditional flood
                        severity classification.
                      </span>
                    </>
                  ) : (
                    <>
                      <Info className="w-4 h-4 text-amber-accent shrink-0 mt-0.5" />
                      <span>
                        Created after 2011; lacks a 2011 reference polygon so gridded automated
                        rainfall extraction is currently unavailable for this district.
                      </span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-navy-border/70">
                {isAdmin ? (
                  <>
                    <span className="text-[11px] text-cool-muted">
                      {isPredicting
                        ? 'Running AI conditional flood severity model...'
                        : isRainfallLoading
                          ? 'Retrieving 1–10 day district rainfall inputs...'
                          : isRainfallReady
                            ? 'Validated rainfall inputs ready — run assessment inline.'
                            : 'Complete 1–10 day rainfall data is required before running AI assessment.'}
                    </span>
                    <button
                      type="button"
                      onClick={onRunAssessment}
                      disabled={!isRainfallReady || isPredicting || !onRunAssessment}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-electric hover:bg-electric-hover disabled:bg-navy-elevated disabled:text-cool-faint disabled:border-navy-border border border-electric text-xs font-semibold text-navy-base transition-colors cursor-pointer disabled:cursor-not-allowed shrink-0"
                    >
                      {isPredicting ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          <span>Running AI Assessment...</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Run AI Flood Assessment</span>
                        </>
                      )}
                    </button>
                  </>
                ) : (
                  <>
                    <span className="text-[11px] text-cool-muted">
                      {isAuthenticated
                        ? 'Running AI flood severity checks requires Government Admin access.'
                        : 'Live AI flood severity checks require Government Admin sign-in.'}
                    </span>
                    {!isAuthenticated && (
                      <Link
                        to="/login"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-electric hover:text-electric-hover transition-colors"
                      >
                        <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Admin Sign In</span>
                      </Link>
                    )}
                  </>
                )}
              </div>
            </>
          ) : (
            <div className="my-auto py-4 text-center space-y-2">
              <MapPin className="w-6 h-6 text-cool-faint mx-auto" />
              <p className="text-sm font-medium text-cool-white">National Overview Active</p>
              <p className="text-xs text-cool-muted max-w-sm mx-auto">
                Select a State and District above to inspect area readiness, indicators, and
                preparedness guidance.
              </p>
            </div>
          )}
        </div>

        {/* Existing Map Infrastructure Status Card (Honest representation, no new map library) */}
        <div className="p-4 rounded-xl border border-dashed border-navy-border bg-navy-base/90 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-cool-white">
              <Map className="w-4 h-4 text-electric" />
              <span>Geographic Map Layer</span>
            </div>
            <StatusBadge variant="offline" showDot={false}>
              Map Engine Unmounted
            </StatusBadge>
          </div>

          <p className="text-xs text-cool-muted leading-relaxed">
            {selectedDistrict
              ? `Selected area: ${selectedDistrict.district_name}, ${selectedDistrict.state_name}. Interactive map polygon rendering is not yet mounted in this build; no synthetic boundaries or fake hazard markers are displayed.`
              : 'The interactive map engine on the Disaster Map page is currently unmounted. District risk summaries remain accessible without synthetic map overlays.'}
          </p>

          <div className="pt-2 border-t border-navy-border/70 flex justify-end">
            <Link
              to="/map"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-cool-muted hover:text-cool-white transition-colors"
            >
              <span>View Disaster Map Status</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
