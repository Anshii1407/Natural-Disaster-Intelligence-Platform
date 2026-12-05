import React, { useEffect, useMemo, useState } from 'react';
import {
  Radar,
  Loader2,
  AlertTriangle,
  RefreshCw,
  Search,
  X,
  Activity,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { fetchMapBoundariesApi, fetchMapLayersApi } from '../../services/mapApi';
import { fetchAssessmentDistrictRainfallApi } from '../../services/assessmentApi';
import { fetchAssessmentHistoryApi, fetchNearbyHazardsApi } from '../../services/citizenApi';
import { getLatestAssessmentDateIst } from '../../utils/floodValidation';
import {
  MAP_VIEWBOX_WIDTH,
  MAP_VIEWBOX_HEIGHT,
  createProjector,
  computeDistrictFitTransform,
} from '../../utils/mapProjection';
import {
  LGD_STATES,
  LGD_DISTRICTS,
  buildDistrictRainfallSummary,
} from '../../data/assessmentOverviewData';
import IndiaDistrictMap from '../../components/map/IndiaDistrictMap';
import MapLegend from '../../components/map/MapLegend';
import MapDistrictInfoPanel from '../../components/map/MapDistrictInfoPanel';
import StatusBadge from '../../components/common/StatusBadge';
import GovSubNav from '../../components/layout/GovSubNav';
import { formatDateTime } from '../../utils/districtLookup';

const DEFAULT_TRANSFORM = { zoom: 1, panX: 0, panY: 0 };
const IDLE_RAINFALL_STATE = { key: '', status: 'idle', summary: null, error: null };

function riskBadgeVariant(riskLevel) {
  const r = String(riskLevel || '').toLowerCase();
  if (r === 'severe') return 'severe';
  if (r === 'high') return 'high';
  if (r === 'moderate') return 'moderate';
  return 'low';
}

export default function GovMonitoringPage() {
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
  const [nearbyState, setNearbyState] = useState({ status: 'idle', count: 0, reports: [], assessments: [] });

  // Assessment History Log
  const [historyState, setHistoryState] = useState({ status: 'loading', items: [], error: null });
  const [historyDisasterFilter, setHistoryDisasterFilter] = useState('');
  const [historyRiskFilter, setHistoryRiskFilter] = useState('');
  const [historyNonce, setHistoryNonce] = useState(0);

  const handleRetryHistory = () => {
    setHistoryState((prev) => ({ ...prev, status: 'loading', error: null }));
    setHistoryNonce((n) => n + 1);
  };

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
          error: err?.message || 'Unable to load map boundaries.',
        });
      });

    return () => {
      isActive = false;
      controller.abort();
    };
  }, [mapRetryNonce]);

  useEffect(() => {
    const controller = new AbortController();
    let isActive = true;

    fetchAssessmentHistoryApi(
      {
        disasterType: historyDisasterFilter,
        riskLevel: historyRiskFilter,
        limit: 12,
      },
      { signal: controller.signal }
    )
      .then((res) => {
        if (!isActive) return;
        setHistoryState({
          status: 'ready',
          items: Array.isArray(res?.data) ? res.data : [],
          error: null,
        });
      })
      .catch((err) => {
        if (!isActive || err?.isCallerAbort) return;
        setHistoryState({
          status: 'error',
          items: [],
          error: err?.message || 'Unable to load assessment history.',
        });
      });

    return () => {
      isActive = false;
      controller.abort();
    };
  }, [historyDisasterFilter, historyRiskFilter, historyNonce]);

  const featureByLgdCode = useMemo(() => {
    const map = new globalThis.Map();
    for (const feat of mapLoadState.boundaryData?.features || []) {
      const code = feat?.properties?.district_lgd_code;
      if (code) map.set(code, feat);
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
    let isActive = true;
    const targetKey = selectionKey;

    fetchAssessmentDistrictRainfallApi(
      {
        district_lgd_code: selectedSelection.district_lgd_code,
        state_code: selectedSelection.state_code,
        assessment_date: getLatestAssessmentDateIst(),
      },
      { token, signal: controller.signal }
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
          error: err?.message || 'Unable to retrieve rainfall status.',
        });
      });

    if (Array.isArray(selectedSelection.bbox) && selectedSelection.bbox.length === 4) {
      const [minLon, minLat, maxLon, maxLat] = selectedSelection.bbox;
      const lng = (minLon + maxLon) / 2;
      const lat = (minLat + maxLat) / 2;
      fetchNearbyHazardsApi({ lng, lat, radiusKm: 50 }, { signal: controller.signal })
        .then((res) => {
          if (!isActive) return;
          setNearbyState({
            status: 'ready',
            count: res?.count || 0,
            reports: res?.reports || [],
            assessments: res?.assessments || [],
          });
        })
        .catch(() => {
          if (!isActive) return;
          setNearbyState({ status: 'idle', count: 0, reports: [], assessments: [] });
        });
    }

    return () => {
      isActive = false;
      controller.abort();
    };
  }, [selectedSelection, selectionKey, token]);

  const effectiveRainfallState = useMemo(() => {
    if (!selectedSelection || !selectedSelection.hasBoundary || !selectedSelection.hasLgdMapping) {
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

  const layerMeta = mapLoadState.layerData?.metadata || {
    riskZonesCount: 0,
    citizenReportsCount: 0,
    activeAlertsCount: 0,
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <header className="border-b border-navy-border pb-5 flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-electric flex items-center gap-1.5">
            <Radar className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Situational Awareness</span>
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-cool-white mt-1">
            Disaster Monitoring
          </h1>
          <p className="text-sm text-cool-muted mt-1 max-w-3xl">
            Monitor district boundaries, active map overlays, automated rainfall availability, and recorded risk assessments across India.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge variant="info" showDot={false}>Risk Zones: {layerMeta.riskZonesCount || 0}</StatusBadge>
          <StatusBadge variant="verified" showDot={false}>Verified Reports: {layerMeta.citizenReportsCount || 0}</StatusBadge>
          <StatusBadge variant="moderate" showDot={false}>Active Alerts: {layerMeta.activeAlertsCount || 0}</StatusBadge>
        </div>
      </header>

      <GovSubNav />

      {/* Filter Controls */}
      <div className="bg-navy-surface border border-navy-border rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
        <div className="md:col-span-4">
          <label htmlFor="gov-map-state" className="block text-xs font-medium text-cool-white mb-1">
            Filter by State / UT
          </label>
          <select
            id="gov-map-state"
            value={selectedStateCode}
            onChange={(e) => {
              setSelectedStateCode(e.target.value);
              setSelectedDistrictCode('');
              setSelectedFeature(null);
            }}
            className="w-full px-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white focus:outline-none focus:border-electric"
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
          <label htmlFor="gov-map-search" className="block text-xs font-medium text-cool-white mb-1">
            Quick Search
          </label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-cool-faint absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              id="gov-map-search"
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search district or state..."
              className="w-full pl-8 pr-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white placeholder:text-cool-faint focus:outline-none focus:border-electric"
            />
          </div>
        </div>

        <div className="md:col-span-4">
          <label htmlFor="gov-map-district" className="block text-xs font-medium text-cool-white mb-1">
            Select District ({filteredDistrictOptions.length})
          </label>
          <select
            id="gov-map-district"
            value={selectedDistrictCode}
            onChange={(e) => {
              const code = e.target.value;
              setSelectedDistrictCode(code);
              if (!code) {
                setSelectedFeature(null);
                return;
              }
              const lgdEntry = LGD_DISTRICTS.find((d) => d.district_lgd_code === code);
              if (lgdEntry && !selectedStateCode) setSelectedStateCode(lgdEntry.state_code);
              const matched = featureByLgdCode.get(code) || null;
              setSelectedFeature(matched);
              if (matched?.properties?.bbox) focusDistrictBbox(matched.properties.bbox);
            }}
            className="w-full px-3 py-2 rounded-lg bg-navy-base border border-navy-border text-sm text-cool-white focus:outline-none focus:border-electric"
          >
            <option value="">Choose a District...</option>
            {filteredDistrictOptions.map((d) => (
              <option key={d.district_lgd_code} value={d.district_lgd_code}>
                {d.district_name} ({d.state_name})
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-1 flex justify-end">
          <button
            type="button"
            onClick={() => {
              setSelectedStateCode('');
              setSelectedDistrictCode('');
              setSelectedFeature(null);
              setSearchTerm('');
              setTransform(DEFAULT_TRANSFORM);
              setNearbyState({ status: 'idle', count: 0, reports: [], assessments: [] });
            }}
            aria-label="Reset map selection"
            className="w-full md:w-auto inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-navy-base hover:bg-navy-elevated border border-navy-border text-xs text-cool-muted hover:text-cool-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="md:hidden">Reset</span>
          </button>
        </div>
      </div>

      {/* Map + District Detail Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-4">
          {mapLoadState.status === 'loading' && (
            <div className="bg-navy-surface border border-navy-border rounded-xl p-12 flex flex-col items-center justify-center min-h-[420px] space-y-3">
              <Loader2 className="w-8 h-8 text-electric animate-spin" aria-hidden="true" />
              <p className="text-sm text-cool-muted">Loading India district boundaries &amp; map layers...</p>
            </div>
          )}

          {mapLoadState.status === 'error' && (
            <div role="alert" className="bg-navy-surface border border-rose-500/40 rounded-xl p-8 text-center space-y-3">
              <AlertTriangle className="w-8 h-8 text-amber-accent mx-auto" aria-hidden="true" />
              <p className="text-sm text-cool-white font-semibold">Unable to Load Monitoring Map</p>
              <p className="text-xs text-cool-muted">{mapLoadState.error}</p>
              <button
                type="button"
                onClick={() => setMapRetryNonce((n) => n + 1)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-electric text-white text-xs font-semibold cursor-pointer"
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
              selectedStateName={selectedSelection?.state_name || ''}
              onSelectFeature={(feat) => {
                const p = feat?.properties || {};
                setSelectedFeature(feat);
                setSelectedStateCode(p.state_code || '');
                setSelectedDistrictCode(p.district_lgd_code || '');
              }}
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

        <div className="lg:col-span-4 space-y-4">
          <MapDistrictInfoPanel
            selectedSelection={selectedSelection}
            rainfallState={effectiveRainfallState}
            onRetryRainfall={() => setMapRetryNonce((n) => n + 1)}
            onFocusDistrict={focusDistrictBbox}
          />

          {selectedSelection && nearbyState.status === 'ready' && (
            <div className="bg-navy-surface border border-navy-border rounded-xl p-4 space-y-2">
              <div className="text-xs font-semibold text-cool-white">
                Nearby Activity (50 km Radius)
              </div>
              <p className="text-xs text-cool-muted">
                Found <strong className="text-cool-white">{nearbyState.reports.length}</strong> reports and{' '}
                <strong className="text-cool-white">{nearbyState.assessments.length}</strong> recorded assessments near{' '}
                {selectedSelection.district_name}.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Recorded Risk Assessment History */}
      <section className="bg-navy-surface border border-navy-border rounded-2xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-navy-border pb-4">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-electric" aria-hidden="true" />
            <div>
              <h2 className="text-base font-semibold text-cool-white">Recorded Risk Assessment Log</h2>
              <p className="text-xs text-cool-muted">Historical regional risk records</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter assessment log by disaster type"
              value={historyDisasterFilter}
              onChange={(e) => {
                setHistoryState((prev) => ({ ...prev, status: 'loading', error: null }));
                setHistoryDisasterFilter(e.target.value);
              }}
              className="px-3 py-1.5 rounded-lg bg-navy-base border border-navy-border text-xs text-cool-white"
            >
              <option value="">All Disasters</option>
              <option value="flood">Flood</option>
              <option value="heatwave">Heatwave</option>
            </select>

            <select
              aria-label="Filter assessment log by risk level"
              value={historyRiskFilter}
              onChange={(e) => {
                setHistoryState((prev) => ({ ...prev, status: 'loading', error: null }));
                setHistoryRiskFilter(e.target.value);
              }}
              className="px-3 py-1.5 rounded-lg bg-navy-base border border-navy-border text-xs text-cool-white"
            >
              <option value="">All Risk Levels</option>
              <option value="Severe">Severe</option>
              <option value="High">High</option>
              <option value="Moderate">Moderate</option>
              <option value="Low">Low</option>
            </select>
          </div>
        </div>

        {historyState.status === 'loading' ? (
          <div className="py-6 flex items-center justify-center gap-2 text-xs text-cool-muted">
            <Loader2 className="w-4 h-4 text-electric animate-spin" aria-hidden="true" />
            <span>Loading assessment records...</span>
          </div>
        ) : historyState.status === 'error' ? (
          <div className="py-6 text-center space-y-2">
            <p className="text-xs text-rose-200">{historyState.error}</p>
            <button
              type="button"
              onClick={handleRetryHistory}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-navy-base border border-navy-border text-xs text-cool-white cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-electric" aria-hidden="true" />
              <span>Retry</span>
            </button>
          </div>
        ) : historyState.items.length === 0 ? (
          <p className="text-xs text-cool-muted py-4 text-center">
            No risk assessment records match your filter.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-navy-border text-cool-muted">
                  <th className="py-2.5 pr-4 font-semibold">Region</th>
                  <th className="py-2.5 pr-4 font-semibold">Disaster</th>
                  <th className="py-2.5 pr-4 font-semibold">Risk Level</th>
                  <th className="py-2.5 pr-4 font-semibold">Score</th>
                  <th className="py-2.5 font-semibold">Recorded At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-border/60">
                {historyState.items.map((item) => (
                  <tr key={item._id} className="hover:bg-navy-base/50">
                    <td className="py-3 pr-4 font-medium text-cool-white">{item.region}</td>
                    <td className="py-3 pr-4 capitalize text-cool-muted">{item.disasterType}</td>
                    <td className="py-3 pr-4">
                      <StatusBadge variant={riskBadgeVariant(item.riskLevel)} showDot={false}>
                        {item.riskLevel}
                      </StatusBadge>
                    </td>
                    <td className="py-3 pr-4 font-mono text-cool-muted">
                      {item.riskScore ?? '—'}
                    </td>
                    <td className="py-3 text-cool-muted">{formatDateTime(item.assessedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
