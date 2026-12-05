import { fetchMapBoundariesApi } from '../services/mapApi';

let cachedCentroidsPromise = null;

/**
 * Loads district bounding-box centers keyed by district_lgd_code from /api/map/boundaries
 * so forms can auto-fill valid [longitude, latitude] coordinates when a user picks a district.
 */
export async function getDistrictCentroidsMap() {
  if (!cachedCentroidsPromise) {
    cachedCentroidsPromise = fetchMapBoundariesApi()
      .then((geo) => {
        const map = new Map();
        for (const feat of geo?.features || []) {
          const code = feat?.properties?.district_lgd_code;
          const bbox = feat?.properties?.bbox;
          if (code && Array.isArray(bbox) && bbox.length === 4) {
            const lon = Math.round(((bbox[0] + bbox[2]) / 2) * 10000) / 10000;
            const lat = Math.round(((bbox[1] + bbox[3]) / 2) * 10000) / 10000;
            map.set(String(code), [lon, lat]);
          }
        }
        return map;
      })
      .catch(() => {
        cachedCentroidsPromise = null;
        return new Map();
      });
  }
  return cachedCentroidsPromise;
}

export function formatDateTime(iso) {
  if (!iso) return 'Unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Unknown';
  return d.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}
