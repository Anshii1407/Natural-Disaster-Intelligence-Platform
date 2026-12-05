import React, { useMemo, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, RotateCcw, Layers } from 'lucide-react';
import {
  MAP_VIEWBOX_WIDTH,
  MAP_VIEWBOX_HEIGHT,
  createProjector,
  buildGeometrySvgPath,
  buildPolylineSvgPath,
} from '../../utils/mapProjection';

const MIN_ZOOM = 1;
const MAX_ZOOM = 10;

function clamp(val, min, max) {
  return Math.min(max, Math.max(min, val));
}

export default function IndiaDistrictMap({
  boundaryData,
  layerData,
  selectedFeatureId,
  selectedStateName,
  onSelectFeature,
  transform,
  onTransformChange,
  onResetView,
}) {
  const svgRef = useRef(null);
  const dragRef = useRef({
    active: false,
    moved: false,
    startClientX: 0,
    startClientY: 0,
    startPanX: 0,
    startPanY: 0,
  });

  const [hoveredFeature, setHoveredFeature] = useState(null);
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 });
  const [showStateBorders, setShowStateBorders] = useState(true);

  const bbox = boundaryData?.metadata?.bbox;

  const { projector, districtShapes, stateBorderPaths, overlayPins } = useMemo(() => {
    const proj = createProjector(bbox, MAP_VIEWBOX_WIDTH, MAP_VIEWBOX_HEIGHT);
    const features = boundaryData?.features || [];

    const shapes = features.map((feature) => ({
      id: feature.id,
      feature,
      path: buildGeometrySvgPath(feature.geometry, proj.projectPoint),
    }));

    const borderPaths = (boundaryData?.stateLines || []).map((line, idx) => ({
      id: `st-${idx}`,
      d: buildPolylineSvgPath(line, proj.projectPoint),
    }));

    const pins = [];
    for (const item of layerData?.features || []) {
      if (item?.geometry?.type === 'Point' && Array.isArray(item.geometry.coordinates)) {
        const [lon, lat] = item.geometry.coordinates;
        if (Number.isFinite(lon) && Number.isFinite(lat)) {
          const [x, y] = proj.projectPoint([lon, lat]);
          pins.push({
            id: item.id,
            x,
            y,
            layerType: item.properties?.layerType || 'marker',
            label:
              item.properties?.title ||
              item.properties?.regionName ||
              item.properties?.region ||
              item.properties?.hazardType ||
              'Verified Report',
          });
        }
      }
    }

    return {
      projector: proj,
      districtShapes: shapes,
      stateBorderPaths: borderPaths,
      overlayPins: pins,
    };
  }, [boundaryData, layerData, bbox]);

  const toSvgCoords = (clientX, clientY) => {
    const svgEl = svgRef.current;
    if (!svgEl) return { x: MAP_VIEWBOX_WIDTH / 2, y: MAP_VIEWBOX_HEIGHT / 2 };
    const rect = svgEl.getBoundingClientRect();
    if (!rect.width || !rect.height) {
      return { x: MAP_VIEWBOX_WIDTH / 2, y: MAP_VIEWBOX_HEIGHT / 2 };
    }
    return {
      x: ((clientX - rect.left) / rect.width) * MAP_VIEWBOX_WIDTH,
      y: ((clientY - rect.top) / rect.height) * MAP_VIEWBOX_HEIGHT,
    };
  };

  const applyZoomAtPoint = (nextZoomRaw, svgX, svgY) => {
    const nextZoom = clamp(Math.round(nextZoomRaw * 100) / 100, MIN_ZOOM, MAX_ZOOM);
    if (nextZoom === 1) {
      onTransformChange({ zoom: 1, panX: 0, panY: 0 });
      return;
    }
    const ratio = nextZoom / transform.zoom;
    const nextPanX = svgX - (svgX - transform.panX) * ratio;
    const nextPanY = svgY - (svgY - transform.panY) * ratio;
    onTransformChange({
      zoom: nextZoom,
      panX: Math.round(nextPanX * 100) / 100,
      panY: Math.round(nextPanY * 100) / 100,
    });
  };

  const handleWheel = (e) => {
    e.preventDefault();
    const pt = toSvgCoords(e.clientX, e.clientY);
    const factor = e.deltaY < 0 ? 1.25 : 0.8;
    applyZoomAtPoint(transform.zoom * factor, pt.x, pt.y);
  };

  const handlePointerDown = (e) => {
    if (e.button !== 0) return;
    dragRef.current = {
      active: true,
      moved: false,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPanX: transform.panX,
      startPanY: transform.panY,
    };
  };

  const handlePointerMove = (e) => {
    const svgEl = svgRef.current;
    if (svgEl) {
      const rect = svgEl.getBoundingClientRect();
      setTooltipPos({
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      });
    }

    if (!dragRef.current.active || !svgEl) return;
    const dxPx = e.clientX - dragRef.current.startClientX;
    const dyPx = e.clientY - dragRef.current.startClientY;
    if (Math.hypot(dxPx, dyPx) > 4) {
      dragRef.current.moved = true;
    }

    const rect = svgEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const scaleX = MAP_VIEWBOX_WIDTH / rect.width;
    const scaleY = MAP_VIEWBOX_HEIGHT / rect.height;

    onTransformChange({
      zoom: transform.zoom,
      panX: Math.round((dragRef.current.startPanX + dxPx * scaleX) * 100) / 100,
      panY: Math.round((dragRef.current.startPanY + dyPx * scaleY) * 100) / 100,
    });
  };

  const endDrag = () => {
    dragRef.current.active = false;
  };

  const handlePolygonClick = (feature) => {
    if (dragRef.current.moved) return;
    onSelectFeature(feature);
  };

  const strokeInv = 1 / Math.max(1, transform.zoom);

  return (
    <div className="relative bg-navy-base border border-navy-border rounded-xl overflow-hidden select-none">
      {/* Top Map Controls Overlay */}
      <div className="absolute top-3 left-3 z-10 flex flex-wrap items-center gap-2">
        <span className="px-2.5 py-1 rounded-lg bg-navy-surface/90 backdrop-blur-sm border border-navy-border text-[11px] font-medium text-cool-muted">
          2011 Census District Boundaries ({districtShapes.length} polygons)
        </span>
        <button
          type="button"
          onClick={() => setShowStateBorders((prev) => !prev)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
            showStateBorders
              ? 'bg-electric/20 border-electric/40 text-electric'
              : 'bg-navy-surface/90 border-navy-border text-cool-muted hover:text-cool-white'
          }`}
        >
          <Layers className="w-3.5 h-3.5" aria-hidden="true" />
          <span>State Borders</span>
        </button>
      </div>

      {/* Right Zoom & Reset Controls */}
      <div className="absolute top-3 right-3 z-10 flex flex-col gap-1.5">
        <button
          type="button"
          onClick={() => applyZoomAtPoint(transform.zoom * 1.4, MAP_VIEWBOX_WIDTH / 2, MAP_VIEWBOX_HEIGHT / 2)}
          aria-label="Zoom in"
          title="Zoom in"
          className="p-2 rounded-lg bg-navy-surface/95 hover:bg-navy-elevated border border-navy-border text-cool-white transition-colors cursor-pointer shadow"
        >
          <ZoomIn className="w-4 h-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => applyZoomAtPoint(transform.zoom / 1.4, MAP_VIEWBOX_WIDTH / 2, MAP_VIEWBOX_HEIGHT / 2)}
          aria-label="Zoom out"
          title="Zoom out"
          className="p-2 rounded-lg bg-navy-surface/95 hover:bg-navy-elevated border border-navy-border text-cool-white transition-colors cursor-pointer shadow"
        >
          <ZoomOut className="w-4 h-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={onResetView}
          aria-label="Reset map view"
          title="Reset map view"
          className="p-2 rounded-lg bg-navy-surface/95 hover:bg-navy-elevated border border-navy-border text-cool-white transition-colors cursor-pointer shadow"
        >
          <RotateCcw className="w-4 h-4" aria-hidden="true" />
        </button>
        <div className="text-[10px] font-mono text-center text-cool-muted bg-navy-surface/90 border border-navy-border rounded px-1.5 py-0.5">
          {transform.zoom.toFixed(1)}x
        </div>
      </div>

      {/* Hover Tooltip */}
      {hoveredFeature && (
        <div
          className="pointer-events-none absolute z-20 px-2.5 py-1.5 rounded-lg bg-navy-surface/95 border border-electric/40 shadow-lg text-xs max-w-[230px]"
          style={{
            left: Math.min(tooltipPos.x + 14, 520),
            top: Math.max(8, tooltipPos.y - 44),
          }}
        >
          <div className="font-semibold text-cool-white truncate">
            {hoveredFeature.properties?.district_name}
          </div>
          <div className="text-[11px] text-cool-muted truncate">
            {hoveredFeature.properties?.state_name}
            {hoveredFeature.properties?.district_lgd_code
              ? ` · LGD ${hoveredFeature.properties.district_lgd_code}`
              : ' · Unmapped'}
          </div>
        </div>
      )}

      {/* Interactive SVG Canvas */}
      <svg
        ref={svgRef}
        role="img"
        aria-label="Interactive district boundary map of India"
        viewBox={`0 0 ${projector.viewWidth} ${projector.viewHeight}`}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerLeave={() => {
          endDrag();
          setHoveredFeature(null);
        }}
        className="w-full h-[460px] sm:h-[560px] lg:h-[620px] cursor-grab active:cursor-grabbing block touch-none"
      >
        <rect
          x="0"
          y="0"
          width={projector.viewWidth}
          height={projector.viewHeight}
          fill="#081220"
        />

        <g transform={`translate(${transform.panX}, ${transform.panY}) scale(${transform.zoom})`}>
          {/* District Boundary Polygons */}
          {districtShapes.map(({ id, feature, path }) => {
            if (!path) return null;
            const props = feature.properties || {};
            const isSelected = id === selectedFeatureId;
            const isHovered = hoveredFeature?.id === id;
            const isSameState =
              selectedStateName &&
              props.state_name &&
              props.state_name.toLowerCase() === selectedStateName.toLowerCase();
            const isUnmapped = !props.hasLgdMapping;

            let fill = '#152A4A';
            let stroke = '#2A4A7C';
            let strokeWidth = 0.55 * strokeInv;

            if (isUnmapped) {
              fill = '#101F36';
            }
            if (isSameState && !isUnmapped) {
              fill = '#1B3A66';
            }
            if (isHovered && !isSelected) {
              fill = isUnmapped ? '#1B304D' : '#244C82';
              stroke = '#60A5FA';
              strokeWidth = 1.0 * strokeInv;
            }
            if (isSelected) {
              fill = '#2786E8';
              stroke = '#E5EDF7';
              strokeWidth = 1.5 * strokeInv;
            }

            return (
              <path
                key={id}
                d={path}
                fill={fill}
                fillRule="evenodd"
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeLinejoin="round"
                onMouseEnter={() => setHoveredFeature(feature)}
                onClick={() => handlePolygonClick(feature)}
                className="transition-colors duration-75 cursor-pointer"
              />
            );
          })}

          {/* Crisp State & National Coastline Borders */}
          {showStateBorders &&
            stateBorderPaths.map((line) => (
              <path
                key={line.id}
                d={line.d}
                fill="none"
                stroke="#638CC7"
                strokeOpacity={0.85}
                strokeWidth={1.15 * strokeInv}
                strokeLinecap="round"
                strokeLinejoin="round"
                className="pointer-events-none"
              />
            ))}

          {/* Optional Verified MongoDB Overlay Pins */}
          {overlayPins.map((pin) => (
            <circle
              key={pin.id}
              cx={pin.x}
              cy={pin.y}
              r={4 * strokeInv}
              fill={pin.layerType === 'government_alert' ? '#F0AD4E' : '#34D399'}
              stroke="#0B1728"
              strokeWidth={1 * strokeInv}
            >
              <title>{pin.label}</title>
            </circle>
          ))}
        </g>
      </svg>

      {/* Subtle Navigation Hint Bar */}
      <div className="px-4 py-2 bg-navy-surface/80 border-t border-navy-border flex flex-wrap items-center justify-between gap-2 text-[11px] text-cool-faint">
        <span>Drag to pan · Scroll or use +/- to zoom · Click any district polygon to inspect</span>
        <span>Neutral boundary view · No synthetic flood risk coloring</span>
      </div>
    </div>
  );
}
