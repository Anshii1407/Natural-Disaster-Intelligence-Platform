import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../');

const DEFAULT_GEOJSON_PATH = path.join(REPO_ROOT, 'ai-service/data/reference/2011_Dist.geojson');
const DEFAULT_LGD_CSV_PATH = path.join(REPO_ROOT, 'ai-service/data/reference/lgd_district_master.csv');
const DEFAULT_EPSILON = 0.012;

let cachedBoundaryCollection = null;

function roundCoord(val) {
  return Math.round(val * 1000) / 1000;
}

function sqSegmentDist(p, a, b) {
  let x = a[0];
  let y = a[1];
  let dx = b[0] - x;
  let dy = b[1] - y;

  if (dx !== 0 || dy !== 0) {
    const t = ((p[0] - x) * dx + (p[1] - y) * dy) / (dx * dx + dy * dy);
    if (t > 1) {
      x = b[0];
      y = b[1];
    } else if (t > 0) {
      x += dx * t;
      y += dy * t;
    }
  }

  dx = p[0] - x;
  dy = p[1] - y;
  return dx * dx + dy * dy;
}

function simplifyPoints(pts, epsilon, { isRing = false } = {}) {
  if (!Array.isArray(pts) || pts.length <= 2) return pts || [];
  if (isRing && pts.length <= 4) {
    return pts.map((p) => [roundCoord(p[0]), roundCoord(p[1])]);
  }

  const sqEps = epsilon * epsilon;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];

  while (stack.length > 0) {
    const [first, last] = stack.pop();
    let maxSq = 0;
    let idx = -1;
    for (let i = first + 1; i < last; i += 1) {
      const d = sqSegmentDist(pts[i], pts[first], pts[last]);
      if (d > maxSq) {
        maxSq = d;
        idx = i;
      }
    }
    if (maxSq > sqEps && idx !== -1) {
      keep[idx] = 1;
      stack.push([first, idx], [idx, last]);
    }
  }

  const simplified = [];
  for (let i = 0; i < pts.length; i += 1) {
    if (keep[i]) {
      const rx = roundCoord(pts[i][0]);
      const ry = roundCoord(pts[i][1]);
      const prev = simplified[simplified.length - 1];
      if (!prev || prev[0] !== rx || prev[1] !== ry) {
        simplified.push([rx, ry]);
      }
    }
  }

  if (isRing) {
    if (simplified.length < 4) {
      return pts.slice(0, Math.min(4, pts.length)).map((p) => [roundCoord(p[0]), roundCoord(p[1])]);
    }
    const first = simplified[0];
    const last = simplified[simplified.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      simplified.push([first[0], first[1]]);
    }
  }

  return simplified;
}

function parseLgdCsv(csvPath) {
  const raw = fs.readFileSync(csvPath, 'utf8');
  const lines = raw.trim().split(/\r?\n/);
  if (lines.length < 2) {
    return { byCensus: new Map(), totalLgd: 0 };
  }

  const headers = lines[0].split(',').map((h) => h.trim());
  const idxStateCode = headers.indexOf('state_code');
  const idxStateName = headers.indexOf('state_name');
  const idxDistCode = headers.indexOf('district_lgd_code');
  const idxDistName = headers.indexOf('district_name');
  const idxCensus = headers.indexOf('census_2011_code');

  const byCensus = new Map();
  let totalLgd = 0;

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = line.split(',');
    const dCode = (cols[idxDistCode] || '').trim();
    if (!dCode) continue;
    totalLgd += 1;

    const cRaw = (cols[idxCensus] || '').trim();
    if (cRaw && cRaw !== '000' && /^\d+$/.test(cRaw)) {
      byCensus.set(String(Number.parseInt(cRaw, 10)), {
        district_lgd_code: dCode,
        district_name: (cols[idxDistName] || '').trim(),
        state_code: (cols[idxStateCode] || '').trim(),
        state_name: (cols[idxStateName] || '').trim(),
        census_2011_code: cRaw,
      });
    }
  }

  return { byCensus, totalLgd };
}

function extractStateBorderLines(rawFeatures, epsilon) {
  const edgeMap = new Map();

  for (const feat of rawFeatures) {
    const st = String(feat?.properties?.ST_NM || '').trim();
    const geom = feat?.geometry;
    if (!geom || !geom.coordinates) continue;
    const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;

    for (const poly of polys) {
      for (const ring of poly) {
        for (let i = 0; i < ring.length - 1; i += 1) {
          const ax = Math.round(ring[i][0] * 10000) / 10000;
          const ay = Math.round(ring[i][1] * 10000) / 10000;
          const bx = Math.round(ring[i + 1][0] * 10000) / 10000;
          const by = Math.round(ring[i + 1][1] * 10000) / 10000;
          if (ax === bx && ay === by) continue;

          const aKey = `${ax},${ay}`;
          const bKey = `${bx},${by}`;
          const edgeKey = aKey < bKey ? `${aKey}|${bKey}` : `${bKey}|${aKey}`;

          let entry = edgeMap.get(edgeKey);
          if (!entry) {
            entry = { count: 0, st, diffState: false, aKey, bKey, p1: [ax, ay], p2: [bx, by] };
            edgeMap.set(edgeKey, entry);
          } else if (entry.st !== st) {
            entry.diffState = true;
          }
          entry.count += 1;
        }
      }
    }
  }

  const adj = new Map();
  const borderEdges = [];
  for (const edge of edgeMap.values()) {
    if (edge.count === 1 || edge.diffState) {
      const idx = borderEdges.length;
      borderEdges.push(edge);
      if (!adj.has(edge.aKey)) adj.set(edge.aKey, []);
      if (!adj.has(edge.bKey)) adj.set(edge.bKey, []);
      adj.get(edge.aKey).push(idx);
      adj.get(edge.bKey).push(idx);
    }
  }

  const used = new Uint8Array(borderEdges.length);
  const stateLines = [];

  for (let i = 0; i < borderEdges.length; i += 1) {
    if (used[i]) continue;
    used[i] = 1;
    const pts = [borderEdges[i].p1, borderEdges[i].p2];
    let head = borderEdges[i].bKey;

    while (true) {
      const nbrs = adj.get(head);
      let nextIdx = -1;
      if (nbrs) {
        for (let k = 0; k < nbrs.length; k += 1) {
          if (!used[nbrs[k]]) {
            nextIdx = nbrs[k];
            break;
          }
        }
      }
      if (nextIdx === -1) break;
      used[nextIdx] = 1;
      const ne = borderEdges[nextIdx];
      if (ne.aKey === head) {
        pts.push(ne.p2);
        head = ne.bKey;
      } else {
        pts.push(ne.p1);
        head = ne.aKey;
      }
    }

    const simplified = simplifyPoints(pts, epsilon, { isRing: false });
    if (simplified.length >= 2) {
      stateLines.push(simplified);
    }
  }

  return stateLines;
}

export function buildDistrictBoundariesCollection({
  geojsonPath = DEFAULT_GEOJSON_PATH,
  lgdCsvPath = DEFAULT_LGD_CSV_PATH,
  epsilon = DEFAULT_EPSILON,
} = {}) {
  const { byCensus, totalLgd } = parseLgdCsv(lgdCsvPath);
  const rawGeo = JSON.parse(fs.readFileSync(geojsonPath, 'utf8'));
  const rawFeatures = Array.isArray(rawGeo?.features) ? rawGeo.features : [];

  let globalMinLon = Infinity;
  let globalMinLat = Infinity;
  let globalMaxLon = -Infinity;
  let globalMaxLat = -Infinity;

  let mappedPolygonCount = 0;
  let unmappedPolygonCount = 0;

  const features = rawFeatures.map((feat, idx) => {
    const props = feat?.properties || {};
    const geom = feat?.geometry || { type: 'Polygon', coordinates: [] };
    const polys = geom.type === 'Polygon' ? [geom.coordinates] : geom.coordinates;

    let minLon = Infinity;
    let minLat = Infinity;
    let maxLon = -Infinity;
    let maxLat = -Infinity;

    const simplifiedPolys = polys.map((poly) =>
      poly.map((ring) => {
        const sRing = simplifyPoints(ring, epsilon, { isRing: true });
        for (const [lon, lat] of sRing) {
          if (lon < minLon) minLon = lon;
          if (lon > maxLon) maxLon = lon;
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
        }
        return sRing;
      })
    );

    if (Number.isFinite(minLon)) {
      if (minLon < globalMinLon) globalMinLon = minLon;
      if (maxLon > globalMaxLon) globalMaxLon = maxLon;
      if (minLat < globalMinLat) globalMinLat = minLat;
      if (maxLat > globalMaxLat) globalMaxLat = maxLat;
    }

    const rawCensus = String(props.censuscode ?? '').trim();
    const normCensus =
      rawCensus && rawCensus !== '0' && /^\d+$/.test(rawCensus)
        ? String(Number.parseInt(rawCensus, 10))
        : null;
    const lgdMatch = normCensus ? byCensus.get(normCensus) || null : null;

    if (lgdMatch) {
      mappedPolygonCount += 1;
    } else {
      unmappedPolygonCount += 1;
    }

    const districtName = lgdMatch?.district_name || String(props.DISTRICT || 'Unknown District').trim();
    const stateName = lgdMatch?.state_name || String(props.ST_NM || 'Unknown State').trim();

    return {
      type: 'Feature',
      id: lgdMatch ? `lgd-${lgdMatch.district_lgd_code}` : `geo-${rawCensus || idx}-${idx}`,
      properties: {
        district_name: districtName,
        state_name: stateName,
        district_lgd_code: lgdMatch?.district_lgd_code || null,
        state_code: lgdMatch?.state_code || null,
        census_2011_code: lgdMatch?.census_2011_code || (rawCensus || null),
        hasLgdMapping: Boolean(lgdMatch),
        hasBoundary: true,
        bbox: Number.isFinite(minLon) ? [minLon, minLat, maxLon, maxLat] : null,
      },
      geometry: {
        type: geom.type,
        coordinates: geom.type === 'Polygon' ? simplifiedPolys[0] : simplifiedPolys,
      },
    };
  });

  const stateLines = extractStateBorderLines(rawFeatures, epsilon);

  return {
    type: 'FeatureCollection',
    metadata: {
      source: '2011_Dist.geojson + lgd_district_master.csv',
      totalFeatures: features.length,
      mappedPolygonCount,
      unmappedPolygonCount,
      totalRegisteredLgdDistricts: totalLgd,
      stateBorderLinesCount: stateLines.length,
      bbox: Number.isFinite(globalMinLon)
        ? [globalMinLon, globalMinLat, globalMaxLon, globalMaxLat]
        : [68.1, 6.7, 97.4, 37.1],
    },
    stateLines,
    features,
  };
}

export function getDistrictBoundariesGeoJson() {
  if (!cachedBoundaryCollection) {
    cachedBoundaryCollection = buildDistrictBoundariesCollection();
  }
  return cachedBoundaryCollection;
}

export function clearMapBoundariesCache() {
  cachedBoundaryCollection = null;
}
