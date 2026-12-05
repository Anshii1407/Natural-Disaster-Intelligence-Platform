import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { fetchAssessmentDistrictRainfallApi } from '../services/assessmentApi';
import { assessAssam48hApi, predictFloodApi } from '../services/floodApi';
import {
  getLatestAssessmentDateIst,
  prepareFloodModelInputFromRainfall,
} from '../utils/floodValidation';
import {
  LGD_STATES,
  LGD_DISTRICTS,
  computeDistrictCoverageStats,
  HAZARD_CARDS,
  buildDistrictRainfallSummary,
  buildRiskIndicators,
  buildReferenceInsights,
} from '../data/assessmentOverviewData';
import AssessmentOverviewCards from '../components/assessment/AssessmentOverviewCards';
import GeographicAssessmentSection from '../components/assessment/GeographicAssessmentSection';
import HazardOverviewGrid from '../components/assessment/HazardOverviewGrid';
import RiskIndicatorsSection from '../components/assessment/RiskIndicatorsSection';
import AssessmentInsightsSection from '../components/assessment/AssessmentInsightsSection';
import AssessmentFloodPredictionSection from '../components/assessment/AssessmentFloodPredictionSection';

const COVERAGE_STATS = computeDistrictCoverageStats();
const IDLE_RAINFALL_STATE = {
  districtCode: '',
  status: 'idle',
  data: null,
  summary: null,
  error: null,
};
const IDLE_PREDICTION_STATE = {
  districtCode: '',
  mode: 'severity_24h',
  status: 'idle',
  result: null,
  error: null,
};

function resolveInitialSelection(searchParams) {
  const rawState = (searchParams.get('state') || '').trim();
  const rawDist = (searchParams.get('district') || '').trim();

  if (rawDist) {
    const matchedDist = LGD_DISTRICTS.find((d) => d.district_lgd_code === rawDist);
    if (matchedDist && (!rawState || matchedDist.state_code === rawState)) {
      return {
        stateCode: matchedDist.state_code,
        districtCode: matchedDist.district_lgd_code,
      };
    }
  }

  if (rawState) {
    const matchedState = LGD_STATES.find((s) => s.state_code === rawState);
    if (matchedState) {
      return { stateCode: matchedState.state_code, districtCode: '' };
    }
  }

  return { stateCode: '', districtCode: '' };
}

export default function RiskAssessmentPage() {
  const { token, isAuthenticated, isAdmin } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialSelection = resolveInitialSelection(searchParams);

  const [selectedStateCode, setSelectedStateCode] = useState(initialSelection.stateCode);
  const [selectedDistrictCode, setSelectedDistrictCode] = useState(initialSelection.districtCode);
  const [rainfallState, setRainfallState] = useState(IDLE_RAINFALL_STATE);
  const [assessmentMode, setAssessmentMode] = useState('severity_24h');
  const [predictionState, setPredictionState] = useState(IDLE_PREDICTION_STATE);
  const [retryNonce, setRetryNonce] = useState(0);
  const predictionAbortRef = useRef(null);
  const floodResultRef = useRef(null);

  const filteredDistricts = useMemo(() => {
    if (!selectedStateCode) return [];
    return LGD_DISTRICTS.filter((district) => district.state_code === selectedStateCode);
  }, [selectedStateCode]);

  const selectedDistrict = useMemo(() => {
    if (!selectedDistrictCode) return null;
    return (
      filteredDistricts.find((district) => district.district_lgd_code === selectedDistrictCode) ||
      null
    );
  }, [filteredDistricts, selectedDistrictCode]);

  useEffect(() => {
    return () => {
      if (predictionAbortRef.current) {
        predictionAbortRef.current.abort();
        predictionAbortRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!selectedDistrict) {
      return undefined;
    }

    const controller = new AbortController();
    let isActive = true;
    const targetDistrictCode = selectedDistrict.district_lgd_code;
    const assessmentDate = getLatestAssessmentDateIst();

    fetchAssessmentDistrictRainfallApi(
      {
        district_lgd_code: targetDistrictCode,
        state_code: selectedDistrict.state_code,
        assessment_date: assessmentDate,
      },
      {
        token,
        signal: controller.signal,
      }
    )
      .then((res) => {
        if (!isActive) return;
        const summary = buildDistrictRainfallSummary(res.data);
        setRainfallState({
          districtCode: targetDistrictCode,
          status: 'ready',
          data: res.data,
          summary,
          error: null,
        });
      })
      .catch((err) => {
        if (!isActive || err?.isCallerAbort) return;
        setRainfallState({
          districtCode: targetDistrictCode,
          status: 'error',
          data: null,
          summary: null,
          error:
            err?.message ||
            'Unable to retrieve rainfall data for the selected district right now.',
        });
      });

    return () => {
      isActive = false;
      controller.abort();
    };
  }, [selectedDistrict, token, retryNonce]);

  const effectiveRainfallState = useMemo(() => {
    if (!selectedDistrict) {
      return IDLE_RAINFALL_STATE;
    }
    if (rainfallState.districtCode !== selectedDistrict.district_lgd_code) {
      return {
        districtCode: selectedDistrict.district_lgd_code,
        status: 'loading',
        data: null,
        summary: null,
        error: null,
      };
    }
    return rainfallState;
  }, [selectedDistrict, rainfallState]);

  const modelInputCheck = useMemo(() => {
    if (effectiveRainfallState.status !== 'ready' || !effectiveRainfallState.data) {
      return { isReady: false, payload: null, reason: null };
    }
    return prepareFloodModelInputFromRainfall(effectiveRainfallState.data, selectedDistrict);
  }, [effectiveRainfallState, selectedDistrict]);

  const effectivePredictionState = useMemo(() => {
    if (!selectedDistrict) {
      return IDLE_PREDICTION_STATE;
    }
    if (assessmentMode === 'severity_24h' && effectiveRainfallState.status !== 'ready') {
      return IDLE_PREDICTION_STATE;
    }
    if (
      predictionState.districtCode !== selectedDistrict.district_lgd_code ||
      predictionState.mode !== assessmentMode
    ) {
      return IDLE_PREDICTION_STATE;
    }
    return predictionState;
  }, [selectedDistrict, assessmentMode, effectiveRainfallState.status, predictionState]);

  const indicators = useMemo(
    () => buildRiskIndicators(selectedDistrict, effectiveRainfallState),
    [selectedDistrict, effectiveRainfallState]
  );
  const insights = useMemo(() => buildReferenceInsights(selectedDistrict), [selectedDistrict]);

  const cancelActivePrediction = () => {
    if (predictionAbortRef.current) {
      predictionAbortRef.current.abort();
      predictionAbortRef.current = null;
    }
    setPredictionState(IDLE_PREDICTION_STATE);
  };

  const handleStateChange = (nextStateCode) => {
    cancelActivePrediction();
    setSelectedStateCode(nextStateCode);
    setSelectedDistrictCode('');
    setRainfallState(IDLE_RAINFALL_STATE);
    if (nextStateCode) {
      setSearchParams({ state: nextStateCode }, { replace: true });
    } else {
      setSearchParams({}, { replace: true });
    }
  };

  const handleDistrictChange = (nextDistrictCode) => {
    cancelActivePrediction();
    setSelectedDistrictCode(nextDistrictCode);
    if (!nextDistrictCode) {
      setRainfallState(IDLE_RAINFALL_STATE);
      setSearchParams(selectedStateCode ? { state: selectedStateCode } : {}, { replace: true });
      return;
    }
    setSearchParams(
      selectedStateCode
        ? { state: selectedStateCode, district: nextDistrictCode }
        : { district: nextDistrictCode },
      { replace: true }
    );
    setRainfallState({
      districtCode: nextDistrictCode,
      status: 'loading',
      data: null,
      summary: null,
      error: null,
    });
  };

  const handleClearArea = () => {
    cancelActivePrediction();
    setSelectedStateCode('');
    setSelectedDistrictCode('');
    setRainfallState(IDLE_RAINFALL_STATE);
    setSearchParams({}, { replace: true });
  };

  const handleRetryRainfall = () => {
    if (!selectedDistrict) return;
    cancelActivePrediction();
    setRainfallState({
      districtCode: selectedDistrict.district_lgd_code,
      status: 'loading',
      data: null,
      summary: null,
      error: null,
    });
    setRetryNonce((prev) => prev + 1);
  };

  const handleAssessmentModeChange = (nextMode) => {
    if (nextMode === assessmentMode) return;
    cancelActivePrediction();
    setAssessmentMode(nextMode);
  };

  const handleRunFloodAssessment = async () => {
    if (!isAdmin || !token || !selectedDistrict) return;
    if (
      assessmentMode === 'severity_24h' &&
      (effectiveRainfallState.status !== 'ready' || !modelInputCheck.isReady || !modelInputCheck.payload)
    ) {
      return;
    }
    if (predictionAbortRef.current) {
      return;
    }

    const controller = new AbortController();
    const targetDistrictCode = selectedDistrict.district_lgd_code;
    const targetMode = assessmentMode;
    predictionAbortRef.current = controller;

    setPredictionState({
      districtCode: targetDistrictCode,
      mode: targetMode,
      status: 'loading',
      result: null,
      error: null,
    });

    if (typeof floodResultRef.current?.scrollIntoView === 'function') {
      floodResultRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    try {
      const predResp =
        targetMode === 'assam_48h'
          ? await assessAssam48hApi(
              {
                district_lgd_code: targetDistrictCode,
                state_code: selectedDistrict.state_code,
                prediction_date: getLatestAssessmentDateIst(),
              },
              token,
              { signal: controller.signal }
            )
          : await predictFloodApi(modelInputCheck.payload, token, {
              signal: controller.signal,
            });
      if (controller.signal.aborted) return;

      setPredictionState({
        districtCode: targetDistrictCode,
        mode: targetMode,
        status: 'ready',
        result: predResp,
        error: null,
      });
    } catch (err) {
      if (controller.signal.aborted || err?.isCallerAbort) return;

      setPredictionState({
        districtCode: targetDistrictCode,
        mode: targetMode,
        status: 'error',
        result: null,
        error:
          err?.message ||
          'Unable to complete the AI flood assessment right now. Please try again.',
      });
    } finally {
      if (predictionAbortRef.current === controller) {
        predictionAbortRef.current = null;
      }
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Section */}
      <div className="border-b border-navy-border pb-5">
        <div className="flex items-center gap-2 mb-1">
          <span className="text-xs font-mono text-electric font-semibold uppercase tracking-wider">
            Module 1 &middot; National Disaster Overview
          </span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-cool-white flex items-center gap-2.5">
          <ShieldCheck className="w-7 h-7 text-electric shrink-0" aria-hidden="true" />
          Risk Assessment
        </h1>
        <p className="text-sm text-cool-muted mt-1 max-w-3xl leading-relaxed">
          Evaluate district rainfall patterns, regional risk indicators, and conditional flood severity across India.
        </p>
      </div>

      {/* 1. Risk Assessment Overview */}
      <AssessmentOverviewCards coverageStats={COVERAGE_STATS} selectedDistrict={selectedDistrict} />

      {/* 2. Geographic Assessment */}
      <GeographicAssessmentSection
        states={LGD_STATES}
        filteredDistricts={filteredDistricts}
        selectedStateCode={selectedStateCode}
        selectedDistrictCode={selectedDistrictCode}
        selectedDistrict={selectedDistrict}
        onStateChange={handleStateChange}
        onDistrictChange={handleDistrictChange}
        onClear={handleClearArea}
        isAuthenticated={isAuthenticated}
        isAdmin={isAdmin}
        isRainfallLoading={effectiveRainfallState.status === 'loading'}
        isRainfallReady={Boolean(
          selectedDistrict &&
            effectiveRainfallState.status === 'ready' &&
            modelInputCheck.isReady
        )}
        isPredicting={effectivePredictionState.status === 'loading'}
        onRunAssessment={handleRunFloodAssessment}
      />

      {/* 3 & 4. Risk Indicators (with Live/Estimated 1-10 Day Rainfall) + Assessment Insights */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <RiskIndicatorsSection
          indicators={indicators}
          selectedDistrict={selectedDistrict}
          rainfallState={effectiveRainfallState}
          onRetryRainfall={handleRetryRainfall}
        />
        <AssessmentInsightsSection insights={insights} />
      </div>

      {/* 5. Integrated AI Flood Prediction (24h Severity + 48h Early Warning) */}
      <div ref={floodResultRef}>
        <AssessmentFloodPredictionSection
          selectedDistrict={selectedDistrict}
          rainfallState={effectiveRainfallState}
          modelInputCheck={modelInputCheck}
          assessmentMode={assessmentMode}
          onAssessmentModeChange={handleAssessmentModeChange}
          predictionState={effectivePredictionState}
          isAuthenticated={isAuthenticated}
          isAdmin={isAdmin}
          onRunAssessment={handleRunFloodAssessment}
        />
      </div>

      {/* 6. Hazard Overview */}
      <HazardOverviewGrid hazards={HAZARD_CARDS} />
    </div>
  );
}
