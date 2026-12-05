/**
 * India Geographic Projection & District Map Utilities
 *
 * Uses aspect-corrected equirectangular projection calibrated over India's
 * actual bounding box from `2011_Dist.geojson`, with zero fabricated geometries.
 */

export const MAP_VIEWBOX_WIDTH = 800;
export const MAP_VIEWBOX_HEIGHT = 840;
export const MAP_PADDING = 28;
export const DEFAULT_INDIA_BBOX = [68.1, 6.7, 97.4, 37.1];

/**
 * Creates a deterministic geographic-to-SVG coordinate projector.
 */
export function createProjector(
  bbox = DEFAULT_INDIA_BBOX,
  viewWidth = MAP_VIEWBOX_WIDTH,
  viewHeight = MAP_VIEWBOX_HEIGHT,
  padding = MAP_PADDING
) {
  const [minLon, minLat, maxLon, maxLat] =
    Array.isArray(bbox) && bbox.length === 4 ? bbox : DEFAULT_INDIA_BBOX;

  const midLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const cosLat = Math.max(0.5, Math.cos(midLatRad));

  const geoWidth = Math.max(0.01, (maxLon - minLon) * cosLat);
  const geoHeight = Math.max(0.01, maxLat - minLat);

  const usableWidth = viewWidth - padding * 2;
  const usableHeight = viewHeight - padding * 2;
  const scale = Math.min(usableWidth / geoWidth, usableHeight / geoHeight);

  const renderedWidth = geoWidth * scale;
  const renderedHeight = geoHeight * scale;
  const offsetX = (viewWidth - renderedWidth) / 2;
  const offsetY = (viewHeight - renderedHeight) / 2;

  const projectPoint = ([lon, lat]) => {
    const x = offsetX + (lon - minLon) * cosLat * scale;
    const y = offsetY + (maxLat - lat) * scale;
    return [Math.round(x * 100) / 100, Math.round(y * 100) / 100];
  };

  return {
    projectPoint,
    viewWidth,
    viewHeight,
    cosLat,
    scale,
  };
}

/**
 * Converts a GeoJSON Polygon or MultiPolygon into a single SVG path string.
 */
export function buildGeometrySvgPath(geometry, projectPoint) {
  if (!geometry || !Array.isArray(geometry.coordinates)) return '';
  const polygons =
    geometry.type === 'Polygon'
      ? [geometry.coordinates]
      : geometry.type === 'MultiPolygon'
        ? geometry.coordinates
        : [];

  const parts = [];
  for (const poly of polygons) {
    for (const ring of poly) {
      if (!Array.isArray(ring) || ring.length < 3) continue;
      for (let i = 0; i < ring.length; i += 1) {
        const [x, y] = projectPoint(ring[i]);
        parts.push(`${i === 0 ? 'M' : 'L'}${x},${y}`);
      }
      parts.push('Z');
    }
  }
  return parts.join('');
}

/**
 * Converts a polyline coordinate array into an SVG stroke path string.
 */
export function buildPolylineSvgPath(points, projectPoint) {
  if (!Array.isArray(points) || points.length < 2) return '';
  const parts = [];
  for (let i = 0; i < points.length; i += 1) {
    const [x, y] = projectPoint(points[i]);
    parts.push(`${i === 0 ? 'M' : 'L'}${x},${y}`);
  }
  return parts.join('');
}

/**
 * Computes zoom and translation to fit a district's bounding box cleanly inside the map viewport.
 */
export function computeDistrictFitTransform(
  featureBbox,
  projectPoint,
  viewWidth = MAP_VIEWBOX_WIDTH,
  viewHeight = MAP_VIEWBOX_HEIGHT
) {
  if (!Array.isArray(featureBbox) || featureBbox.length !== 4) {
    return { zoom: 1, panX: 0, panY: 0 };
  }

  const [minLon, minLat, maxLon, maxLat] = featureBbox;
  const [x1, y1] = projectPoint([minLon, maxLat]);
  const [x2, y2] = projectPoint([maxLon, minLat]);

  const boxW = Math.max(8, Math.abs(x2 - x1));
  const boxH = Math.max(8, Math.abs(y2 - y1));
  const cx = (x1 + x2) / 2;
  const cy = (y1 + y2) / 2;

  const zoom = Math.min(7, Math.max(1.8, Math.min((viewWidth * 0.45) / boxW, (viewHeight * 0.45) / boxH)));
  const panX = viewWidth / 2 - cx * zoom;
  const panY = viewHeight / 2 - cy * zoom;

  return {
    zoom: Math.round(zoom * 100) / 100,
    panX: Math.round(panX * 100) / 100,
    panY: Math.round(panY * 100) / 100,
  };
}

/**
 * Builds the Risk Assessment URL preserving selected State & District codes.
 */
export function buildRiskAssessmentUrl({ state_code, district_lgd_code } = {}) {
  const params = new URLSearchParams();
  if (state_code) params.set('state', String(state_code));
  if (district_lgd_code) params.set('district', String(district_lgd_code));
  const qs = params.toString();
  return qs ? `/assessment?${qs}` : '/assessment';
}
