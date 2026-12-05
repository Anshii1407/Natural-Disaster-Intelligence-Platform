import React, { useMemo, useState } from 'react';
import { ShieldCheck, Droplets, ChevronDown } from 'lucide-react';
import lgdData from '../data/lgdDistricts.json';
import { useAuth } from '../hooks/useAuth';
import {
  getLatestAssessmentDateIst,
  validateAssessmentSelection,
  validateFloodForm,
} from '../utils/floodValidation';
import {
  assessAssam48hApi,
  fetchDistrictRainfallApi,
  predictFloodApi,
} from '../services/floodApi';
import StatusBadge from '../components/common/StatusBadge';
import FloodInputSection from '../components/flood/FloodInputSection';
import FloodResultPanel from '../components/flood/FloodResultPanel';
import Assam48hResultPanel from '../components/flood/Assam48hResultPanel';
import FloodExplainabilityPanel from '../components/flood/FloodExplainabilityPanel';
import FloodDistrictMapPanel from '../components/flood/FloodDistrictMapPanel';

const LGD_STATES = lgdData.states || [];
const LGD_DISTRICTS = lgdData.districts || [];

function createInitialFormState() {
  return {
    state_code: '',
    district_lgd_code: '',
    assessment_date: getLatestAssessmentDateIst(),
  };
}

export default function FloodPredictionPage() {
  const { token, user } = useAuth();
  const latestDate = useMemo(() => getLatestAssessmentDateIst(), []);

  const [formState, setFormState] = useState(createInitialFormState);
  const [fieldErrors, setFieldErrors] = useState({});
  const [generalError, setGeneralError] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loadingStage, setLoadingStage] = useState(null); // 'rainfall' | 'predicting' | null
  const [apiError, setApiError] = useState(null);
  const [rainfallData, setRainfallData] = useState(null);
  const [result, setResult] = useState(null);
  const [assessmentMode, setAssessmentMode] = useState('severity_24h'); // 'severity_24h' | 'assam_48h'
  const [assam48hResult, setAssam48hResult] = useState(null);

  const filteredDistricts = useMemo(() => {
    if (!formState.state_code) return [];
    return LGD_DISTRICTS.filter((d) => d.state_code === formState.state_code);
  }, [formState.state_code]);

  const selectedDistrict = useMemo(() => {
    if (!formState.district_lgd_code) return null;
    return (
      LGD_DISTRICTS.find((d) => d.district_lgd_code === formState.district_lgd_code) || null
    );
  }, [formState.district_lgd_code]);

  const activeDistrict = useMemo(() => {
    if (rainfallData?.district_lgd_code) {
      return (
        LGD_DISTRICTS.find((d) => d.district_lgd_code === rainfallData.district_lgd_code) ||
        selectedDistrict
      );
    }
    return selectedDistrict;
  }, [rainfallData, selectedDistrict]);

  const clearFieldError = (key) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setGeneralError(null);
  };

  const handleStateChange = (newStateCode) => {
    setFormState((prev) => ({
      ...prev,
      state_code: newStateCode,
      district_lgd_code: '',
    }));
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.state_code;
      delete next.district_lgd_code;
      return next;
    });
    setGeneralError(null);
    setApiError(null);
    setRainfallData(null);
    setResult(null);
    setAssam48hResult(null);
  };

  const handleFieldChange = (key, value) => {
    setFormState((prev) => ({
      ...prev,
      [key]: value,
    }));
    clearFieldError(key);
    setApiError(null);
    setRainfallData(null);
    setResult(null);
    setAssam48hResult(null);
  };

  const handleReset = () => {
    setFormState(createInitialFormState());
    setFieldErrors({});
    setGeneralError(null);
    setApiError(null);
    setRainfallData(null);
    setResult(null);
    setAssam48hResult(null);
    setLoadingStage(null);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setApiError(null);

    const check = validateAssessmentSelection(formState);
    if (!check.isValid) {
      setFieldErrors(check.fieldErrors);
      setGeneralError(check.generalError);
      return;
    }

    setFieldErrors({});
    setGeneralError(null);
    setResult(null);
    setAssam48hResult(null);
    setRainfallData(null);
    setIsSubmitting(true);
    setLoadingStage(assessmentMode === 'assam_48h' ? 'predicting' : 'rainfall');

    try {
      if (assessmentMode === 'assam_48h') {
        const resp48h = await assessAssam48hApi(
          {
            district_lgd_code: check.selection.district_lgd_code,
            state_code: check.selection.state_code,
            prediction_date: check.selection.assessment_date,
          },
          token
        );
        setAssam48hResult(resp48h);
        return;
      }

      // Step 1: Automatically retrieve & calculate district rainfall via Node gateway -> Phase 5 FastAPI
      const rainfallResp = await fetchDistrictRainfallApi(check.selection, token);
      const rf = rainfallResp.data;
      setRainfallData(rf);

      // Step 2: Refuse prediction if data is unsuitable, incomplete, or unmapped
      if (!rf.suitable_for_model) {
        setResult(null);
        return;
      }

      const calc = rf.calculated_features || {};
      const modelInputCheck = validateFloodForm({
        pre_event_rainfall_prev_1d_mm: calc.pre_event_rainfall_prev_1d_mm,
        pre_event_rainfall_prev_3d_mm: calc.pre_event_rainfall_prev_3d_mm,
        pre_event_rainfall_prev_5d_mm: calc.pre_event_rainfall_prev_5d_mm,
        pre_event_rainfall_prev_7d_mm: calc.pre_event_rainfall_prev_7d_mm,
        pre_event_rainfall_prev_10d_mm: calc.pre_event_rainfall_prev_10d_mm,
        event_month: calc.event_month,
        state_code: rf.state_code || check.selection.state_code,
        district_lgd_code: rf.district_lgd_code || check.selection.district_lgd_code,
      });

      if (!modelInputCheck.isValid) {
        setResult(null);
        setApiError({
          status: 422,
          message:
            modelInputCheck.generalError ||
            'Retrieved rainfall values did not pass model input checks.',
        });
        return;
      }

      // Step 3: Run trained Flood Severity Classification model via Node gateway -> FastAPI
      setLoadingStage('predicting');
      const predResp = await predictFloodApi(modelInputCheck.payload, token);
      setResult(predResp);
    } catch (err) {
      setResult(null);
      setApiError({
        status: err.status || null,
        message:
          err.message ||
          'Unable to complete the flood severity assessment right now. Please try again.',
      });
    } finally {
      setIsSubmitting(false);
      setLoadingStage(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Clean Page Header */}
      <header className="border-b border-navy-border pb-5 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-electric uppercase tracking-wider">
            <Droplets className="w-4 h-4" />
            <span>Flood Risk Assessment</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold text-cool-white tracking-tight mt-1">
            District Flood Severity Assessment
          </h1>
          <p className="text-sm text-cool-muted mt-1.5 max-w-3xl">
            Select a district and date to automatically gather recent rainfall observations and
            assess conditional flood severity using historical flood event patterns.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <StatusBadge variant="verified" showDot={false}>
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5" />
              Authorized Official: {user?.name || user?.email || 'Signed In'}
            </span>
          </StatusBadge>
          <StatusBadge variant="info" showDot={false}>
            {LGD_DISTRICTS.length} Districts Available
          </StatusBadge>
        </div>
      </header>

      {/* Compact Model Selector (preserves existing Severity flow untouched) */}
      <div className="flex flex-wrap items-center gap-2 bg-navy-surface border border-navy-border rounded-xl px-4 py-3 text-xs">
        <span className="font-semibold text-cool-muted mr-2">Assessment Mode:</span>
        <button
          type="button"
          onClick={() => {
            setAssessmentMode('severity_24h');
            setApiError(null);
          }}
          disabled={isSubmitting}
          className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
            assessmentMode === 'severity_24h'
              ? 'bg-electric text-white'
              : 'bg-navy-base text-cool-muted hover:text-cool-white border border-navy-border'
          }`}
        >
          All-India Flood Severity
        </button>
        <button
          type="button"
          onClick={() => {
            setAssessmentMode('assam_48h');
            setApiError(null);
          }}
          disabled={isSubmitting}
          className={`px-3 py-1.5 rounded-lg font-medium transition-colors cursor-pointer ${
            assessmentMode === 'assam_48h'
              ? 'bg-electric text-white'
              : 'bg-navy-base text-cool-muted hover:text-cool-white border border-navy-border'
          }`}
        >
          Assam 48-Hour Early Warning
        </button>
      </div>

      {/* Section 1: State, District & Assessment Date Selection */}
      <FloodInputSection
        formState={formState}
        states={LGD_STATES}
        filteredDistricts={filteredDistricts}
        latestDate={latestDate}
        fieldErrors={fieldErrors}
        generalError={generalError}
        isSubmitting={isSubmitting}
        loadingStage={loadingStage}
        onStateChange={handleStateChange}
        onFieldChange={handleFieldChange}
        onSubmit={handleSubmit}
        onReset={handleReset}
      />

      {/* Section 2: Assessment Result */}
      {assessmentMode === 'assam_48h' ? (
        <Assam48hResultPanel
          result={assam48hResult}
          isLoading={isSubmitting}
          apiError={apiError}
        />
      ) : (
        <FloodResultPanel
          rainfallData={rainfallData}
          result={result}
          isLoading={isSubmitting}
          loadingStage={loadingStage}
          apiError={apiError}
        />
      )}

      {/* Section 3 & 4: Automated Rainfall Breakdown & District Overview */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <FloodExplainabilityPanel rainfallData={rainfallData} />
        <FloodDistrictMapPanel
          selectedDistrict={activeDistrict}
          resultData={result?.data || null}
        />
      </div>

      {/* Collapsed Technical Details (Admin View Only) */}
      {user?.role === 'ADMIN' && (rainfallData || result?.data || activeDistrict) && (
        <details className="bg-navy-surface/70 border border-navy-border rounded-xl p-4 text-xs text-cool-muted">
          <summary className="cursor-pointer select-none font-medium text-cool-white flex items-center justify-between gap-2">
            <span>Technical Details (Administrators Only)</span>
            <ChevronDown className="w-4 h-4 text-cool-faint" />
          </summary>

          <div className="mt-4 pt-3 border-t border-navy-border grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 font-mono text-[11px]">
            {activeDistrict && (
              <>
                <div className="p-2.5 rounded bg-navy-base border border-navy-border">
                  <span className="text-cool-faint block">state_code</span>
                  <span className="text-cool-white">{activeDistrict.state_code}</span>
                </div>
                <div className="p-2.5 rounded bg-navy-base border border-navy-border">
                  <span className="text-cool-faint block">district_lgd_code</span>
                  <span className="text-cool-white">{activeDistrict.district_lgd_code}</span>
                </div>
                <div className="p-2.5 rounded bg-navy-base border border-navy-border">
                  <span className="text-cool-faint block">census_2011_code</span>
                  <span className="text-cool-white">{activeDistrict.census_2011_code || 'N/A'}</span>
                </div>
              </>
            )}
            {rainfallData && (
              <>
                <div className="p-2.5 rounded bg-navy-base border border-navy-border">
                  <span className="text-cool-faint block">rainfall_source_id / freshness</span>
                  <span className="text-cool-white">
                    {rainfallData.data_source?.source_id} | {rainfallData.data_freshness}
                  </span>
                </div>
                <div className="p-2.5 rounded bg-navy-base border border-navy-border">
                  <span className="text-cool-faint block">coverage_status / suitable_for_model</span>
                  <span className="text-cool-white">
                    {rainfallData.coverage_status} | suitable={String(rainfallData.suitable_for_model)}
                  </span>
                </div>
              </>
            )}
            {result?.data && (
              <>
                <div className="p-2.5 rounded bg-navy-base border border-navy-border sm:col-span-2">
                  <span className="text-cool-faint block">model_identifier</span>
                  <span className="text-cool-white break-all">{result.data.model_identifier}</span>
                </div>
                <div className="p-2.5 rounded bg-navy-base border border-navy-border">
                  <span className="text-cool-faint block">raw prediction / status</span>
                  <span className="text-cool-white">
                    class={result.data.prediction} | score={result.data.model_score} | cutoff={result.data.prediction_threshold} | {result.data.validation_status}
                  </span>
                </div>
              </>
            )}
          </div>
        </details>
      )}
    </div>
  );
}
