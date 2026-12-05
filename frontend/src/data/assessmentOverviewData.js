import lgdData from './lgdDistricts.json' with { type: 'json' };

export const LGD_STATES = lgdData.states || [];
export const LGD_DISTRICTS = lgdData.districts || [];

export function computeDistrictCoverageStats(districts = LGD_DISTRICTS) {
  const totalDistricts = districts.length;
  const mappedBoundaryDistricts = districts.filter(
    (d) => d.census_2011_code && d.census_2011_code !== '000'
  ).length;
  const post2011PendingDistricts = totalDistricts - mappedBoundaryDistricts;

  return {
    totalStates: LGD_STATES.length,
    totalDistricts,
    mappedBoundaryDistricts,
    post2011PendingDistricts,
    coveragePercent:
      totalDistricts > 0 ? Math.round((mappedBoundaryDistricts / totalDistricts) * 100) : 0,
  };
}

export const HAZARD_CARDS = [
  {
    id: 'flood',
    name: 'Flood',
    iconKey: 'flood',
    statusLabel: 'Conditional Severity Model Ready',
    badgeVariant: 'verified',
    modelType: 'INDOFLOODS Severity Classifier (Flood vs. Severe Flood)',
    description:
      'Automated 10-day gridded rainfall retrieval and conditional severity classification are integrated for mapped districts (Admin access). Does not forecast flood occurrence on dry days.',
    availableInputs: '1, 3, 5, 7, 10-day cumulative rainfall & month',
  },
  {
    id: 'heatwave',
    name: 'Heatwave',
    iconKey: 'heatwave',
    statusLabel: 'Planned — No AI Model Yet',
    badgeVariant: 'pending',
    modelType: 'Scheduled for future phase',
    description:
      'Ambient temperature, relative humidity, and consecutive heat-index duration tracking are scoped for future integration. No live heatwave AI prediction model is active.',
    availableInputs: 'Pending IMD / weather temperature integration',
  },
  {
    id: 'landslide',
    name: 'Landslide',
    iconKey: 'landslide',
    statusLabel: 'Monitoring Scope — No AI Model Yet',
    badgeVariant: 'offline',
    modelType: 'Terrain & rainfall threshold planning',
    description:
      'Hill-state terrain slope vulnerability and multi-day rainfall saturation triggers are tracked at a conceptual level. No predictive landslide model is implemented.',
    availableInputs: 'Pending elevation & soil saturation layers',
  },
  {
    id: 'cyclone',
    name: 'Cyclone',
    iconKey: 'cyclone',
    statusLabel: 'Monitoring Scope — No AI Model Yet',
    badgeVariant: 'offline',
    modelType: 'Coastal preparedness scope only',
    description:
      'Coastal wind-speed advisories and storm-surge vulnerability tracking are planned for coastal districts. Rely strictly on official IMD cyclone bulletins.',
    availableInputs: 'Pending coastal meteorological feed',
  },
];

export const RAINFALL_AVAILABILITY_LABELS = {
  ACTUAL: 'Actual Data Available',
  ESTIMATED: 'Estimated Weather Data',
  UNAVAILABLE: 'Data Unavailable',
};

function toFiniteNonNegative(value) {
  if (value === null || value === undefined || typeof value === 'boolean') {
    return null;
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    return null;
  }
  return Math.round(num * 100) / 100;
}

/**
 * Computes trailing cumulative rainfall strictly from consecutive daily observations.
 * Returns null if any day in the requested window is missing/invalid (never fills null with 0).
 */
export function computeCumulativeRainfall(dailyObservations, windowDays) {
  if (!Array.isArray(dailyObservations) || !Number.isInteger(windowDays) || windowDays <= 0) {
    return null;
  }
  if (dailyObservations.length < windowDays) {
    return null;
  }

  const slice = dailyObservations.slice(-windowDays);
  let total = 0;
  for (const item of slice) {
    const val = toFiniteNonNegative(item?.rainfall_mm);
    if (val === null) {
      return null;
    }
    total += val;
  }

  return Math.round(total * 100) / 100;
}

export function formatFreshnessLabel(dataFreshness, observationBasis) {
  if (dataFreshness === 'near_real_time') {
    return observationBasis === 'nwp_model_analysis'
      ? 'Near-Real-Time (Daily NWP Model Analysis)'
      : 'Near-Real-Time';
  }
  if (dataFreshness === 'historical') {
    return 'Historical Reanalysis Archive';
  }
  if (dataFreshness === 'realtime_gauge') {
    return 'Live Gauge Telemetry';
  }
  return 'Unavailable';
}

/**
 * Normalizes backend/AI-service district rainfall response into transparent UI summary fields.
 * Never fabricates rainfall values or describes Open-Meteo NWP/reanalysis estimates as rain gauges.
 */
export function buildDistrictRainfallSummary(rainfallResponse) {
  if (!rainfallResponse || typeof rainfallResponse !== 'object') {
    return {
      availabilityStatus: RAINFALL_AVAILABILITY_LABELS.UNAVAILABLE,
      availabilityBadgeVariant: 'offline',
      latestDailyMm: null,
      cumulative3dMm: null,
      cumulative5dMm: null,
      cumulative7dMm: null,
      cumulative10dMm: null,
      latestObservationDate: null,
      windowStartDate: null,
      windowEndDate: null,
      assessmentDate: null,
      retrievedAtUtc: null,
      sourceName: 'Unavailable',
      sourceId: 'none',
      isDirectGaugeObservation: false,
      freshnessLabel: 'Unavailable',
      coverageStatus: 'NO_DATA',
      warnings: [],
    };
  }

  const features = rainfallResponse.calculated_features || {};
  const daily = Array.isArray(rainfallResponse.daily_observations)
    ? rainfallResponse.daily_observations
    : [];
  const source = rainfallResponse.data_source || {};
  const coverageStatus = rainfallResponse.coverage_status || 'NO_DATA';

  const latestDailyMm =
    'pre_event_rainfall_prev_1d_mm' in features
      ? toFiniteNonNegative(features.pre_event_rainfall_prev_1d_mm)
      : computeCumulativeRainfall(daily, 1);

  const cumulative3dMm =
    'pre_event_rainfall_prev_3d_mm' in features
      ? toFiniteNonNegative(features.pre_event_rainfall_prev_3d_mm)
      : computeCumulativeRainfall(daily, 3);

  const cumulative5dMm =
    'pre_event_rainfall_prev_5d_mm' in features
      ? toFiniteNonNegative(features.pre_event_rainfall_prev_5d_mm)
      : computeCumulativeRainfall(daily, 5);

  const cumulative7dMm =
    'pre_event_rainfall_prev_7d_mm' in features
      ? toFiniteNonNegative(features.pre_event_rainfall_prev_7d_mm)
      : computeCumulativeRainfall(daily, 7);

  const cumulative10dMm =
    'pre_event_rainfall_prev_10d_mm' in features
      ? toFiniteNonNegative(features.pre_event_rainfall_prev_10d_mm)
      : computeCumulativeRainfall(daily, 10);

  const hasAnyValidMeasurement =
    latestDailyMm !== null ||
    cumulative3dMm !== null ||
    cumulative5dMm !== null ||
    cumulative7dMm !== null ||
    cumulative10dMm !== null;

  const isDirectGaugeObservation = Boolean(source.is_direct_gauge_observation);

  let availabilityStatus = RAINFALL_AVAILABILITY_LABELS.UNAVAILABLE;
  let availabilityBadgeVariant = 'offline';

  if (
    coverageStatus !== 'UNMAPPED_BOUNDARY' &&
    coverageStatus !== 'NO_DATA' &&
    hasAnyValidMeasurement
  ) {
    if (isDirectGaugeObservation && coverageStatus === 'VALID') {
      availabilityStatus = RAINFALL_AVAILABILITY_LABELS.ACTUAL;
      availabilityBadgeVariant = 'verified';
    } else {
      availabilityStatus = RAINFALL_AVAILABILITY_LABELS.ESTIMATED;
      availabilityBadgeVariant = 'info';
    }
  }

  const timestamps = Array.isArray(rainfallResponse.observation_timestamps)
    ? rainfallResponse.observation_timestamps
    : [];
  const windowInfo = rainfallResponse.observation_window || {};
  const latestObservationDate =
    windowInfo.end_date ||
    (timestamps.length > 0 ? timestamps[timestamps.length - 1] : null);

  return {
    availabilityStatus,
    availabilityBadgeVariant,
    latestDailyMm,
    cumulative3dMm,
    cumulative5dMm,
    cumulative7dMm,
    cumulative10dMm,
    latestObservationDate,
    windowStartDate: windowInfo.start_date || null,
    windowEndDate: windowInfo.end_date || null,
    assessmentDate: rainfallResponse.assessment_date || null,
    retrievedAtUtc: rainfallResponse.retrieved_at_utc || null,
    sourceName: source.source_name || 'Unavailable',
    sourceId: source.source_id || 'none',
    isDirectGaugeObservation,
    freshnessLabel: formatFreshnessLabel(
      rainfallResponse.data_freshness,
      source.observation_basis
    ),
    coverageStatus,
    warnings: Array.isArray(rainfallResponse.missing_data_warnings)
      ? rainfallResponse.missing_data_warnings
      : [],
  };
}

/**
 * Builds visual risk indicator entries for the selected district.
 * Clearly distinguishes live retrieved rainfall and verified LGD boundary readiness from demonstration baselines.
 */
export function buildRiskIndicators(selectedDistrict, rainfallState = null) {
  const stats = computeDistrictCoverageStats();
  const hasMappedBoundary = Boolean(
    selectedDistrict &&
      selectedDistrict.census_2011_code &&
      selectedDistrict.census_2011_code !== '000'
  );

  let rainfallIndicator;
  if (!selectedDistrict || !rainfallState || rainfallState.status === 'idle') {
    rainfallIndicator = {
      id: 'rainfall',
      label: 'Rainfall Conditions',
      dataTag: selectedDistrict ? 'Awaiting Retrieval' : 'Demonstration Baseline',
      isRealData: false,
      percent: selectedDistrict ? 0 : 35,
      statusText: selectedDistrict
        ? 'District selected — awaiting automated rainfall retrieval.'
        : 'Select a State and District above to load automated district rainfall data.',
      barClass: 'bg-electric',
    };
  } else if (rainfallState.status === 'loading') {
    rainfallIndicator = {
      id: 'rainfall',
      label: 'Rainfall Conditions',
      dataTag: 'Retrieving Data...',
      isRealData: false,
      percent: 25,
      statusText: `Fetching gridded precipitation data for ${selectedDistrict.district_name}, ${selectedDistrict.state_name}...`,
      barClass: 'bg-electric animate-pulse',
    };
  } else if (
    rainfallState.status === 'ready' &&
    rainfallState.summary &&
    rainfallState.summary.availabilityStatus !== RAINFALL_AVAILABILITY_LABELS.UNAVAILABLE
  ) {
    const summary = rainfallState.summary;
    const referenceMm =
      summary.cumulative10dMm ??
      summary.cumulative7dMm ??
      summary.cumulative3dMm ??
      summary.latestDailyMm ??
      0;
    const scaledPercent =
      referenceMm === 0 ? 4 : Math.min(100, Math.max(8, Math.round((referenceMm / 250) * 100)));
    const latestText =
      summary.latestDailyMm !== null ? `${summary.latestDailyMm.toFixed(1)} mm` : 'Unavailable';
    const tenDayText =
      summary.cumulative10dMm !== null ? `${summary.cumulative10dMm.toFixed(1)} mm` : 'Unavailable';

    rainfallIndicator = {
      id: 'rainfall',
      label: 'Rainfall Conditions',
      dataTag: summary.availabilityStatus,
      isRealData: true,
      percent: scaledPercent,
      statusText: `Latest day (${summary.latestObservationDate || 'N/A'}): ${latestText} · 10-day cumulative: ${tenDayText}. Weather-model gridded summary only; does not predict flood occurrence.`,
      barClass: 'bg-electric',
    };
  } else {
    const fallbackReason =
      rainfallState.error ||
      rainfallState.summary?.warnings?.[0] ||
      'Rainfall data is currently unavailable for the selected district.';
    rainfallIndicator = {
      id: 'rainfall',
      label: 'Rainfall Conditions',
      dataTag: RAINFALL_AVAILABILITY_LABELS.UNAVAILABLE,
      isRealData: false,
      percent: 0,
      statusText: fallbackReason,
      barClass: 'bg-amber-accent',
    };
  }

  return [
    rainfallIndicator,
    {
      id: 'temperature',
      label: 'Temperature Conditions',
      dataTag: 'Demonstration Baseline',
      isRealData: false,
      percent: 40,
      statusText:
        'Illustrative placeholder tier; live IMD temperature and heat-index feeds are not yet connected.',
      barClass: 'bg-amber-accent',
    },
    {
      id: 'vulnerability',
      label: 'Geographic Vulnerability & Boundary Readiness',
      dataTag: selectedDistrict ? 'Verified Directory Metadata' : 'National Directory Summary',
      isRealData: true,
      percent: selectedDistrict ? (hasMappedBoundary ? 82 : 30) : stats.coveragePercent,
      statusText: selectedDistrict
        ? hasMappedBoundary
          ? `${selectedDistrict.district_name} has a verified 2011 district boundary polygon for gridded rainfall extraction.`
          : `${selectedDistrict.district_name} was formed after 2011 and lacks a boundary polygon in the 2011 GIS dataset.`
        : `${stats.mappedBoundaryDistricts} of ${stats.totalDistricts} official LGD districts have verified 2011 boundary polygons for gridded analysis.`,
      barClass: hasMappedBoundary || !selectedDistrict ? 'bg-emerald-400' : 'bg-amber-accent',
    },
    {
      id: 'exposure',
      label: 'Historical Disaster Exposure',
      dataTag: 'Demonstration Baseline',
      isRealData: false,
      percent: selectedDistrict ? 50 : 45,
      statusText:
        'Demonstration indicator only; multi-hazard district exposure scoring is scheduled for a later phase.',
      barClass: 'bg-teal-400',
    },
  ];
}

/**
 * Returns rule-based preparedness guidance (explicitly NOT AI-generated conclusions).
 */
export function buildReferenceInsights(selectedDistrict) {
  const areaLabel = selectedDistrict
    ? `${selectedDistrict.district_name}, ${selectedDistrict.state_name}`
    : 'All India (National Overview)';
  const hasMappedBoundary = Boolean(
    selectedDistrict &&
      selectedDistrict.census_2011_code &&
      selectedDistrict.census_2011_code !== '000'
  );

  return {
    areaLabel,
    riskSummary: selectedDistrict
      ? `${areaLabel} is currently shown in overview mode. ${
          hasMappedBoundary
            ? 'Automated 10-day rainfall retrieval and conditional flood severity classification are supported for this district via the Flood Assessment tool.'
            : 'This district is registered in the directory but formed after 2011, so automated gridded rainfall extraction is unavailable until updated boundary polygons are added.'
        } Multi-hazard national risk scoring (Heatwave, Landslide, Cyclone) is not yet operational.`
      : 'This national overview consolidates verified administrative district coverage (36 States/UTs, 790 districts) alongside current hazard-module readiness. Only conditional Flood severity assessment is operational; other hazard scores shown on this page are demonstration baselines.',
    contributingFactors: [
      'Short-duration (1-day to 3-day) rainfall intensity spikes relative to 10-day seasonal accumulation.',
      'Seasonal monsoon and post-monsoon timing affecting river-basin flood severity patterns.',
      'Administrative boundary availability (pre-2011 polygons vs. newly formed districts) for gridded weather extraction.',
      'Local river gauge thresholds, drainage capacity, and upstream reservoir operations (not captured by gridded rainfall alone).',
    ],
    preparednessActions: [
      'Authorized officials can open the Flood Assessment tool to fetch automated 10-day rainfall and run conditional flood severity checks.',
      'Cross-verify any elevated flood severity signal against official IMD rainfall warnings and CWC river-gauge bulletins.',
      'Review district drainage, emergency shelter readiness, and citizen incident reports ahead of peak monsoon months.',
    ],
  };
}
