import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Map, Loader2, AlertTriangle, RefreshCw, Search, X } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { fetchMapBoundariesApi, fetchMapLayersApi } from '../services/mapApi';
import { fetchAssessmentDistrictRainfallApi } from '../services/assessmentApi';
import { getLatestAssessmentDateIst } from '../utils/floodValidation';
import {
  MAP_VIEWBOX_WIDTH,
  MAP_VIEWBOX_HEIGHT,
  createProjector,
  computeDistrictFitTransform,
} from '../utils/mapProjection';
import {
  LGD_STATES,
  LGD_DISTRICTS,
  buildDistrictRainfallSummary,
} from '../data/assessmentOverviewData';
import IndiaDistrictMap from '../components/map/IndiaDistrictMap';
import MapLegend from '../components/map/MapLegend';
import MapDistrictInfoPanel from '../components/map/MapDistrictInfoPanel';

const DEFAULT_TRANSFORM = { zoom: 1, panX: 0, panY: 0 };
const IDLE_RAINFALL_STATE = { key: '', status: 'idle', summary: null, error: null };

export default function DisasterMapPage() {
  const { token } = useAuth();

  const [mapLoadState, setMapLoadState] = useState({
    status: 'loading',
    boundaryData: null,
    layerData: null,
    error: null,
  });
  const [mapRetryNonce, setMapRetryNonce] = useState(0);

  const [selectedStateCode, setSelectedStateCode] = useState('');
  const [selectedDistrictCode, setSelectedDistrictCode] = useState('');
  const [selectedFeature, setSelectedFeature] = useState(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [transform, setTransform] = useState(DEFAULT_TRANSFORM);

  const [rainfallState, setRainfallState] = useState(IDLE_RAINFALL_STATE);
  const [rainfallRetryNonce, setRainfallRetryNonce] = useState(0);
  const rainfallAbortRef = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    let isActive = true;

    Promise.all([
      fetchMapBoundariesApi({ signal: controller.signal }),
      fetchMapLayersApi({ signal: controller.signal }).catch(() => ({
        type: 'FeatureCollection',
        metadata: { totalFeatures: 0 },
        features: [],
      })),
    ])
      .then(([boundaryData, layerData]) => {
        if (!isActive) return;
        setMapLoadState({
          status: 'ready',
          boundaryData,
          layerData,
          error: null,
        });
      })
      .catch((err) => {
        if (!isActive || err?.isCallerAbort) return;
        setMapLoadState({
          status: 'error',
          boundaryData: null,
          layerData: null,
          error:
            err?.message || 'Unable to load interactive district boundaries right now.',
        });
      });

    return () => {
      isActive = false;
      controller.abort();
    };
  }, [mapRetryNonce]);

  const featureByLgdCode = useMemo(() => {
    const map = new globalThis.Map();
    for (const feat of mapLoadState.boundaryData?.features || []) {
      const code = feat?.properties?.district_lgd_code;
      if (code) {
        map.set(code, feat);
      }
    }
    return map;
  }, [mapLoadState.boundaryData]);

  const filteredDistrictOptions = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return LGD_DISTRICTS.filter((d) => {
      if (selectedStateCode && d.state_code !== selectedStateCode) return false;
      if (
        q &&
        !d.district_name.toLowerCase().includes(q) &&
        !d.state_name.toLowerCase().includes(q) &&
        !d.district_lgd_code.includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [selectedStateCode, searchTerm]);

  const selectedSelection = useMemo(() => {
    if (selectedFeature) {
      const p = selectedFeature.properties || {};
      return {
        featureId: selectedFeature.id,
        district_name: p.district_name,
        state_name: p.state_name,
        district_lgd_code: p.district_lgd_code || null,
        state_code: p.state_code || null,
        hasBoundary: Boolean(p.hasBoundary),
        hasLgdMapping: Boolean(p.hasLgdMapping),
        bbox: p.bbox || null,
      };
    }

    if (selectedDistrictCode) {
      const lgdEntry = LGD_DISTRICTS.find((d) => d.district_lgd_code === selectedDistrictCode);
      if (!lgdEntry) return null;
      const matchedFeature = featureByLgdCode.get(lgdEntry.district_lgd_code) || null;
      return {
        featureId: matchedFeature?.id || null,
        district_name: lgdEntry.district_name,
        state_name: lgdEntry.state_name,
        district_lgd_code: lgdEntry.district_lgd_code,
        state_code: lgdEntry.state_code,
        hasBoundary: Boolean(matchedFeature),
        hasLgdMapping: true,
        bbox: matchedFeature?.properties?.bbox || null,
      };
    }

    return null;
  }, [selectedFeature, selectedDistrictCode, featureByLgdCode]);

  const selectedStateName = useMemo(() => {
    if (selectedSelection?.state_name) return selectedSelection.state_name;
    if (selectedStateCode) {
      return LGD_STATES.find((s) => s.state_code === selectedStateCode)?.state_name || '';
    }
    return '';
  }, [selectedSelection, selectedStateCode]);

  const selectionKey = selectedSelection
    ? `${selectedSelection.district_lgd_code || selectedSelection.featureId || ''}`
    : '';

  useEffect(() => {
    if (
      !selectedSelection ||
      !selectedSelection.hasBoundary ||
      !selectedSelection.hasLgdMapping ||
      !selectedSelection.district_lgd_code
    ) {
      return undefined;
    }

    const controller = new AbortController();
    rainfallAbortRef.current = controller;
    let isActive = true;
    const targetKey = selectionKey;

    fetchAssessmentDistrictRainfallApi(
      {
        district_lgd_code: selectedSelection.district_lgd_code,
        state_code: selectedSelection.state_code,
        assessment_date: getLatestAssessmentDateIst(),
      },
      {
        token,
        signal: controller.signal,
      }
    )
      .then((res) => {
        if (!isActive) return;
        setRainfallState({
          key: targetKey,
          status: 'ready',
          summary: buildDistrictRainfallSummary(res.data),
          error: null,
        });
      })
      .catch((err) => {
        if (!isActive || err?.isCallerAbort) return;
        setRainfallState({
          key: targetKey,
          status: 'error',
          summary: null,
          error: err?.message || 'Unable to retrieve rainfall status for this district.',
        });
      });

    return () => {
      isActive = false;
      controller.abort();
      if (rainfallAbortRef.current === controller) {
        rainfallAbortRef.current = null;
      }
    };
  }, [selectedSelection, selectionKey, token, rainfallRetryNonce]);

  const effectiveRainfallState = useMemo(() => {
    if (
      !selectedSelection ||
      !selectedSelection.hasBoundary ||
      !selectedSelection.hasLgdMapping
    ) {
      return IDLE_RAINFALL_STATE;
    }
    if (rainfallState.key !== selectionKey) {
      return { key: selectionKey, status: 'loading', summary: null, error: null };
    }
    return rainfallState;
  }, [selectedSelection, selectionKey, rainfallState]);

  const focusDistrictBbox = (featureBbox) => {
    if (!featureBbox || !mapLoadState.boundaryData?.metadata?.bbox) return;
    const proj = createProjector(
      mapLoadState.boundaryData.metadata.bbox,
      MAP_VIEWBOX_WIDTH,
      MAP_VIEWBOX_HEIGHT
    );
    setTransform(
      computeDistrictFitTransform(
        featureBbox,
        proj.projectPoint,
        MAP_VIEWBOX_WIDTH,
        MAP_VIEWBOX_HEIGHT
      )
    );
  };

  const handleSelectMapFeature = (feature) => {
    const props = feature?.properties || {};
    setSelectedFeature(feature);
    setSelectedStateCode(props.state_code || '');
    setSelectedDistrictCode(props.district_lgd_code || '');

    if (props.hasBoundary && props.hasLgdMapping && props.district_lgd_code) {
      setRainfallState({
        key: String(props.district_lgd_code),
        status: 'loading',
        summary: null,
        error: null,
      });
    } else {
      setRainfallState(IDLE_RAINFALL_STATE);
    }
  };

  const handleStateDropdownChange = (nextStateCode) => {
    setSelectedStateCode(nextStateCode);
    setSelectedDistrictCode('');
    setSelectedFeature(null);
    setRainfallState(IDLE_RAINFALL_STATE);
  };

  const handleDistrictDropdownChange = (nextDistrictCode) => {
    setSelectedDistrictCode(nextDistrictCode);
    if (!nextDistrictCode) {
      setSelectedFeature(null);
      setRainfallState(IDLE_RAINFALL_STATE);
      return;
    }

    const lgdEntry = LGD_DISTRICTS.find((d) => d.district_lgd_code === nextDistrictCode);
    if (lgdEntry && !selectedStateCode) {
      setSelectedStateCode(lgdEntry.state_code);
    }

    const matchedFeature = featureByLgdCode.get(nextDistrictCode) || null;
    setSelectedFeature(matchedFeature);

    if (matchedFeature?.properties?.bbox) {
      focusDistrictBbox(matchedFeature.properties.bbox);
      setRainfallState({
        key: nextDistrictCode,
        status: 'loading',
        summary: null,
        error: null,
      });
    } else {
      setRainfallState(IDLE_RAINFALL_STATE);
    }
  };

  const handleClearSelection = () => {
    setSelectedStateCode('');
    setSelectedDistrictCode('');
    setSelectedFeature(null);
    setSearchTerm('');
    setTransform(DEFAULT_TRANSFORM);
    setRainfallState(IDLE_RAINFALL_STATE);
  };

  const handleRetryMap = () => {
    setMapLoadState({ status: 'loading', boundaryData: null, layerData: null, error: null });
    setMapRetryNonce((prev) => prev + 1);
  };

  const handleRetryRainfall = () => {
    if (!selectionKey) return;
    setRainfallState({ key: selectionKey, status: 'loading', summary: null, error: null });
    setRainfallRetryNonce((prev) => prev + 1);
  };

  return (
    <div className="space-y-6">
      {/* Header Section */}
      <div className="border-b border-navy-border pb-5">
        <div className="flex items-center gap-2 mb-1">
          <span className="text-xs font-mono text-electric font-semibold uppercase tracking-wider">
            Module 2 &middot; Geospatial Explorer
          </span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-cool-white flex items-center gap-2.5">
          <Map className="w-7 h-7 text-electric shrink-0" aria-hidden="true" />
          Disaster Map
        </h1>
        <p className="text-sm text-cool-muted mt-1 max-w-3xl leading-relaxed">
          Explore India&apos;s verified state and district boundaries, active hazard overlays, and district rainfall status.
        </p>
      </div>

      {/* State Filter + District Search Bar */}
      <div className="bg-navy-surface border border-navy-border rounded-xl p-4 shadow-sm grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-4">
          <label htmlFor="map-state-select" className="block text-xs font-medium text-cool-white mb-1">
            Filter by State / UT
          </label>
          <select
            id="map-state-select"
            value={selectedStateCode}
            onChange={(e) => handleStateDropdownChange(e.target.value)}
            className="w-full px-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white focus:outline-none focus:border-electric transition-colors"
          >
            <option value="">All India ({LGD_STATES.length} States/UTs)</option>
            {LGD_STATES.map((st) => (
              <option key={st.state_code} value={st.state_code}>
                {st.state_name}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-3">
          <label htmlFor="map-district-search" className="block text-xs font-medium text-cool-white mb-1">
            Quick Search
          </label>
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-cool-faint absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="map-district-search"
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="District or LGD code..."
              className="w-full pl-8 pr-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white placeholder:text-cool-faint focus:outline-none focus:border-electric transition-colors"
            />
          </div>
        </div>

        <div className="md:col-span-4">
          <label htmlFor="map-district-select" className="block text-xs font-medium text-cool-white mb-1">
            Select District ({filteredDistrictOptions.length})
          </label>
          <select
            id="map-district-select"
            value={selectedDistrictCode}
            onChange={(e) => handleDistrictDropdownChange(e.target.value)}
            className="w-full px-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white focus:outline-none focus:border-electric transition-colors"
          >
            <option value="">Choose a District...</option>
            {filteredDistrictOptions.map((dist) => (
              <option key={dist.district_lgd_code} value={dist.district_lgd_code}>
                {dist.district_name} ({dist.state_name})
                {!dist.census_2011_code || dist.census_2011_code === '000'
                  ? ' — Post-2011'
                  : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-1 flex justify-end">
          <button
            type="button"
            onClick={handleClearSelection}
            title="Reset map selection"
            aria-label="Reset map selection"
            className="w-full md:w-auto inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-navy-base hover:bg-navy-elevated border border-navy-border text-xs font-medium text-cool-muted hover:text-cool-white transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="md:hidden">Reset</span>
          </button>
        </div>
      </div>

      {/* Main Map Grid + Information Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-4">
          {mapLoadState.status === 'loading' && (
            <div className="bg-navy-surface border border-navy-border rounded-xl p-12 flex flex-col items-center justify-center text-center min-h-[460px] space-y-3">
              <Loader2 className="w-8 h-8 text-electric animate-spin" aria-hidden="true" />
              <h2 className="text-base font-semibold text-cool-white">
                Loading India District Boundaries...
              </h2>
              <p className="text-xs text-cool-muted max-w-md">
                Preparing verified state borders and district boundary polygons from the NDIP GIS
                reference dataset.
              </p>
            </div>
          )}

          {mapLoadState.status === 'error' && (
            <div
              role="alert"
              className="bg-navy-surface border border-red-500/40 rounded-xl p-8 flex flex-col items-center justify-center text-center min-h-[380px] space-y-3"
            >
              <AlertTriangle className="w-8 h-8 text-amber-accent" aria-hidden="true" />
              <h2 className="text-base font-semibold text-cool-white">
                Unable to Load District Map
              </h2>
              <p className="text-xs text-cool-muted max-w-md">{mapLoadState.error}</p>
              <button
                type="button"
                onClick={handleRetryMap}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-electric hover:bg-electric-hover text-xs font-semibold text-navy-base transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Retry</span>
              </button>
            </div>
          )}

          {mapLoadState.status === 'ready' && mapLoadState.boundaryData && (
            <IndiaDistrictMap
              boundaryData={mapLoadState.boundaryData}
              layerData={mapLoadState.layerData}
              selectedFeatureId={selectedSelection?.featureId || null}
              selectedStateName={selectedStateName}
              onSelectFeature={handleSelectMapFeature}
              transform={transform}
              onTransformChange={setTransform}
              onResetView={() => setTransform(DEFAULT_TRANSFORM)}
            />
          )}

          <MapLegend
            boundaryMetadata={mapLoadState.boundaryData?.metadata}
            layerMetadata={mapLoadState.layerData?.metadata}
          />
        </div>

        <div className="lg:col-span-4">
          <MapDistrictInfoPanel
            selectedSelection={selectedSelection}
            rainfallState={effectiveRainfallState}
            onRetryRainfall={handleRetryRainfall}
            onFocusDistrict={focusDistrictBbox}
          />
        </div>
      </div>
    </div>
  );
}
