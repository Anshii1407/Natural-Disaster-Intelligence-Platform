import React from 'react';
import { Link } from 'react-router-dom';
import {
  Droplets,
  Play,
  Loader2,
  AlertTriangle,
  RefreshCw,
  Lock,
  ShieldAlert,
  LogIn,
} from 'lucide-react';
import StatusBadge from '../common/StatusBadge';
import FloodResultPanel from '../flood/FloodResultPanel';
import Assam48hResultPanel from '../flood/Assam48hResultPanel';
import { RAINFALL_WINDOWS } from '../../utils/floodValidation';

export default function AssessmentFloodPredictionSection({
  selectedDistrict,
  rainfallState,
  modelInputCheck,
  assessmentMode = 'severity_24h',
  onAssessmentModeChange = null,
  predictionState,
  isAuthenticated,
  isAdmin,
  onRunAssessment,
}) {
  const is48hMode = assessmentMode === 'assam_48h';
  const isRainfallLoading = rainfallState?.status === 'loading';
  const isPredicting = predictionState?.status === 'loading';
  const isRainfallReady = Boolean(
    selectedDistrict && rainfallState?.status === 'ready' && modelInputCheck?.isReady
  );
  const canRunAssessment = Boolean(
    isAdmin && selectedDistrict && !isPredicting && (is48hMode || isRainfallReady)
  );

  const resultStatus = predictionState?.result?.data?.validation_status;
  const result48hStatus = predictionState?.result?.data?.prediction_status;
  let sectionBadge = { text: 'Select District', variant: 'pending' };
  if (selectedDistrict) {
    if (!isAdmin) {
      sectionBadge = { text: 'Admin Access Required', variant: 'offline' };
    } else if (isPredicting) {
      sectionBadge = { text: 'Running AI Model', variant: 'info' };
    } else if (is48hMode) {
      if (predictionState?.status === 'ready' && result48hStatus === 'VALID') {
        sectionBadge = { text: '48h Assessment Available', variant: 'verified' };
      } else if (predictionState?.status === 'ready' && result48hStatus) {
        sectionBadge = { text: 'Insufficient 48h Data', variant: 'pending' };
      } else {
        sectionBadge = { text: 'Ready for 48h Check', variant: 'verified' };
      }
    } else if (isRainfallLoading) {
      sectionBadge = { text: 'Preparing Rainfall', variant: 'info' };
    } else if (predictionState?.status === 'ready' && resultStatus === 'OUT_OF_DISTRIBUTION') {
      sectionBadge = { text: 'Outside Model Training Range', variant: 'pending' };
    } else if (predictionState?.status === 'ready' && resultStatus === 'VALID') {
      sectionBadge = { text: 'Assessment Available', variant: 'verified' };
    } else if (isRainfallReady) {
      sectionBadge = { text: 'Ready for AI Check', variant: 'verified' };
    } else {
      sectionBadge = { text: 'Insufficient Rainfall Data', variant: 'alert' };
    }
  }

  return (
    <section
      aria-labelledby="assessment-flood-ai-heading"
      className="bg-navy-surface border border-navy-border rounded-xl p-6 shadow-lg space-y-5"
    >
      {/* Header + Action Control */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-navy-border pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-electric uppercase tracking-wider flex items-center gap-1.5">
              <Droplets className="w-3.5 h-3.5" aria-hidden="true" />
              <span>AI Flood Severity &amp; Early Warning</span>
            </span>
            <StatusBadge variant={sectionBadge.variant} showDot={false}>
              {sectionBadge.text}
            </StatusBadge>
          </div>
          <h2 id="assessment-flood-ai-heading" className="text-lg font-semibold text-cool-white">
            Evaluate District Flood Risk ({selectedDistrict ? `${selectedDistrict.district_name}, ${selectedDistrict.state_name}` : 'No District Selected'})
          </h2>
          <p className="text-xs text-cool-muted max-w-3xl leading-relaxed">
            {is48hMode
              ? 'Evaluates next-two-calendar-day flood onset risk for monitored Assam districts using rainfall and river observations.'
              : 'Runs an AI-based conditional flood severity assessment (Flood vs. Severe Flood) using automatically retrieved district rainfall inputs. This evaluates severity assuming a flood event occurs and is not a flood probability or occurrence forecast.'}
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onRunAssessment}
            disabled={!canRunAssessment}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-electric hover:bg-electric-hover disabled:bg-navy-elevated disabled:text-cool-faint disabled:border-navy-border border border-electric text-sm font-semibold text-navy-base transition-colors cursor-pointer disabled:cursor-not-allowed"
          >
            {isPredicting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Running AI Assessment...</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4" aria-hidden="true" />
                <span>{is48hMode ? 'Run 48-Hour Early Warning' : 'Run AI Flood Assessment'}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Mode Switcher: 24-Hour Severity vs 48-Hour Assam Early Warning */}
      {onAssessmentModeChange && (
        <div className="flex flex-wrap items-center gap-2 bg-navy-base border border-navy-border rounded-xl px-4 py-2.5 text-xs">
          <span className="font-semibold text-cool-muted mr-1">Assessment Window:</span>
          <button
            type="button"
            onClick={() => onAssessmentModeChange('severity_24h')}
            disabled={isPredicting}
            className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
              !is48hMode
                ? 'bg-electric text-white'
                : 'bg-navy-surface text-cool-muted hover:text-cool-white border border-navy-border'
            }`}
          >
            24-Hour Flood Severity (All India)
          </button>
          <button
            type="button"
            onClick={() => onAssessmentModeChange('assam_48h')}
            disabled={isPredicting}
            className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
              is48hMode
                ? 'bg-electric text-white'
                : 'bg-navy-surface text-cool-muted hover:text-cool-white border border-navy-border'
            }`}
          >
            48-Hour Early Warning (Assam)
          </button>
        </div>
      )}

      {/* State-specific Feedback & Inline Result Display */}
      {!selectedDistrict && (
        <div className="p-4 rounded-xl bg-navy-base border border-dashed border-navy-border text-xs text-cool-muted">
          Select a State and District in Geographic Assessment above to run 24-hour flood severity
          or 48-hour Assam early-warning checks directly within Risk Assessment.
        </div>
      )}

      {selectedDistrict && !isAdmin && (
        <div className="p-4 rounded-xl bg-navy-base border border-navy-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-cool-muted">
            <Lock className="w-4 h-4 text-amber-accent shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <strong className="text-cool-white block mb-0.5">
                Government Official Authorization Required
              </strong>
              <span>
                {isAuthenticated
                  ? 'Your account can review district rainfall observations, while running AI flood prediction models requires an authorized Government Official account.'
                  : 'District rainfall overview is public, while running AI flood prediction models requires signing in with an authorized Government Official account.'}
              </span>
            </div>
          </div>

          {!isAuthenticated && (
            <Link
              to="/login"
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-electric/15 hover:bg-electric/25 border border-electric/35 text-xs font-semibold text-electric transition-colors shrink-0"
            >
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Admin Sign In</span>
            </Link>
          )}
        </div>
      )}

      {selectedDistrict && isAdmin && !is48hMode && isRainfallLoading && (
        <div className="p-5 rounded-xl bg-navy-base border border-navy-border flex items-center gap-3 text-xs text-cool-muted">
          <Loader2 className="w-4 h-4 text-electric animate-spin shrink-0" aria-hidden="true" />
          <span>
            Retrieving 1–10 day gridded rainfall data for {selectedDistrict.district_name}. The AI
            assessment action will activate automatically if valid data is available.
          </span>
        </div>
      )}

      {selectedDistrict && isAdmin && !is48hMode && !isRainfallLoading && !isRainfallReady && (
        <div className="p-4 rounded-xl bg-amber-accent/10 border border-amber-accent/35 flex items-start gap-2.5 text-xs text-amber-100/90">
          <ShieldAlert className="w-4 h-4 text-amber-accent shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <strong className="text-amber-accent block">
              Assessment Unavailable — Insufficient Rainfall Data
            </strong>
            <p className="leading-relaxed">
              {rainfallState?.status === 'error'
                ? rainfallState.error
                : modelInputCheck?.reason ||
                  'Complete 1–10 day rainfall data is required before running the Flood Severity model. Missing values are never substituted with zero.'}
            </p>
          </div>
        </div>
      )}

      {selectedDistrict && isAdmin && !is48hMode && isRainfallReady && predictionState?.status === 'idle' && (
        <div className="p-4 rounded-xl bg-navy-base border border-navy-border space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-cool-white">
              Validated Model Inputs Ready ({rainfallState.data?.assessment_date})
            </span>
            <span className="text-cool-faint">
              Month: {modelInputCheck.payload.event_month} · Source:{' '}
              {rainfallState.data?.data_source?.source_name}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {RAINFALL_WINDOWS.map((win) => (
              <div
                key={win.key}
                className="px-2.5 py-2 rounded-lg bg-navy-surface border border-navy-border/80 text-center"
              >
                <span className="text-[11px] text-cool-muted block">{win.shortLabel}</span>
                <span className="text-xs font-bold text-cool-white">
                  {Number(modelInputCheck.payload[win.key]).toFixed(1)} mm
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {selectedDistrict && isAdmin && is48hMode && predictionState?.status === 'idle' && (
        <Assam48hResultPanel result={null} isLoading={false} apiError={null} />
      )}

      {selectedDistrict && isAdmin && isPredicting && (
        <div
          aria-live="polite"
          className="p-8 rounded-xl bg-navy-base border border-electric/30 flex flex-col items-center justify-center text-center space-y-2"
        >
          <Loader2 className="w-7 h-7 text-electric animate-spin" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-cool-white">
            {is48hMode
              ? 'Running 48-Hour Flood Early-Warning Assessment...'
              : 'Running AI Flood Severity Classification...'}
          </h3>
          <p className="text-xs text-cool-muted max-w-md">
            {is48hMode
              ? `Checking recent rainfall and river observations for ${selectedDistrict.district_name}.`
              : `Evaluating retrieved 1–10 day rainfall totals for ${selectedDistrict.district_name} against historical flood severity records.`}
          </p>
        </div>
      )}

      {selectedDistrict && isAdmin && predictionState?.status === 'error' && (
        <div
          role="alert"
          className="p-5 rounded-xl bg-navy-base border border-red-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <div className="p-2 rounded-lg bg-red-500/15 border border-red-500/30 text-red-400 shrink-0">
              <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold text-red-200">
                Unable to Complete AI Flood Assessment
              </h3>
              <p className="text-xs text-red-100/90 leading-relaxed">{predictionState.error}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onRunAssessment}
            disabled={!canRunAssessment}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-navy-surface hover:bg-navy-elevated border border-navy-border text-xs font-semibold text-cool-white transition-colors shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {selectedDistrict &&
        isAdmin &&
        predictionState?.status === 'ready' &&
        predictionState.result?.data &&
        (is48hMode ? (
          <Assam48hResultPanel result={predictionState.result} isLoading={false} apiError={null} />
        ) : (
          <FloodResultPanel
            rainfallData={rainfallState.data}
            result={predictionState.result}
            isLoading={false}
            loadingStage={null}
            apiError={null}
          />
        ))}
    </section>
  );
}
