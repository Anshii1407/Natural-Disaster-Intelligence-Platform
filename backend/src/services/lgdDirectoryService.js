import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../../');
const LGD_CSV_PATH = path.join(REPO_ROOT, 'ai-service/data/reference/lgd_district_master.csv');

let cachedDirectory = null;

function parseCsvLine(line) {
  const fields = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

export function getLgdDirectory() {
  if (cachedDirectory) {
    return cachedDirectory;
  }

  const raw = fs.readFileSync(LGD_CSV_PATH, 'utf8');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const header = parseCsvLine(lines[0]);

  const idxStateCode = header.indexOf('state_code');
  const idxStateName = header.indexOf('state_name');
  const idxDistrictCode = header.indexOf('district_lgd_code');
  const idxDistrictName = header.indexOf('district_name');

  const statesMap = new Map();
  const districts = [];
  const districtByCode = new Map();

  for (let i = 1; i < lines.length; i += 1) {
    const cols = parseCsvLine(lines[i]);
    const stateCode = cols[idxStateCode] || '';
    const stateName = cols[idxStateName] || '';
    const districtLgdCode = cols[idxDistrictCode] || '';
    const districtName = cols[idxDistrictName] || '';

    if (!stateCode || !stateName || !districtLgdCode || !districtName) continue;

    if (!statesMap.has(stateCode)) {
      statesMap.set(stateCode, { state_code: stateCode, state_name: stateName });
    }

    const entry = {
      state_code: stateCode,
      state_name: stateName,
      district_lgd_code: districtLgdCode,
      district_name: districtName,
    };
    districts.push(entry);
    districtByCode.set(districtLgdCode, entry);
  }

  const states = Array.from(statesMap.values()).sort((a, b) =>
    a.state_name.localeCompare(b.state_name)
  );

  cachedDirectory = {
    states,
    districts,
    statesMap,
    districtByCode,
  };

  return cachedDirectory;
}

/**
 * Validates that stateCode and districtLgdCode exist and belong together.
 * Returns normalized { stateCode, stateName, districtLgdCode, districtName } or null if invalid.
 */
export function resolveStateAndDistrict(stateCode, districtLgdCode) {
  if (!stateCode || !districtLgdCode) return null;
  const { districtByCode } = getLgdDirectory();
  const matched = districtByCode.get(String(districtLgdCode).trim());
  if (!matched) return null;
  if (matched.state_code !== String(stateCode).trim()) {
    return null;
  }
  return {
    stateCode: matched.state_code,
    stateName: matched.state_name,
    districtLgdCode: matched.district_lgd_code,
    districtName: matched.district_name,
  };
}
