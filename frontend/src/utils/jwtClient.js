export const TOKEN_STORAGE_KEY = 'ndip_auth_token';
export const SESSION_EXPIRED_EVENT = 'ndip:session-expired';

export function notifySessionExpired() {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
}

const VALID_ROLES = new Set(['CITIZEN', 'ADMIN']);
const ADMIN_ONLY_PREFIXES = ['/dashboard', '/flood-prediction', '/gov'];

/**
 * Decodes the JSON payload of a JWT without trusting its cryptographic signature.
 * Signature verification is always enforced by the backend; client decoding is used
 * strictly as a fail-closed check for structural integrity and expiration (`exp`).
 */
export function parseJwtPayload(token) {
  if (typeof token !== 'string') return null;
  const trimmed = token.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts.some((part) => !part)) {
    return null;
  }

  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const jsonStr =
      typeof atob === 'function'
        ? decodeURIComponent(
            Array.from(atob(padded))
              .map((ch) => `%${ch.charCodeAt(0).toString(16).padStart(2, '0')}`)
              .join('')
          )
        : Buffer.from(padded, 'base64').toString('utf8');

    const payload = JSON.parse(jsonStr);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

/**
 * Returns true only when a JWT string is structurally valid, carries expected claims,
 * and has an `exp` timestamp strictly in the future.
 */
export function isJwtTokenValidAndUnexpired(token, nowMs = Date.now()) {
  const payload = parseJwtPayload(token);
  if (!payload) return false;
  if (!payload.id || typeof payload.id !== 'string') return false;
  if (!VALID_ROLES.has(payload.role)) return false;
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return false;
  return payload.exp * 1000 > nowMs;
}

/**
 * Returns milliseconds remaining before JWT expiration, or 0 if invalid/expired.
 */
export function getJwtRemainingMs(token, nowMs = Date.now()) {
  const payload = parseJwtPayload(token);
  if (!payload || typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    return 0;
  }
  return Math.max(0, payload.exp * 1000 - nowMs);
}

export function isAdminOnlyPath(pathname) {
  if (typeof pathname !== 'string' || !pathname) return false;
  return ADMIN_ONLY_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

/**
 * Computes safe post-login/post-register redirect path subject to role permissions.
 */
export function resolvePostLoginDestination(
  fromLocation,
  user,
  fallbackCitizenPath = '/assessment'
) {
  const roleDefault = user?.role === 'ADMIN' ? '/dashboard' : fallbackCitizenPath;
  if (!fromLocation) return roleDefault;

  const rawPathname =
    typeof fromLocation === 'string' ? fromLocation : fromLocation?.pathname || '';
  const cleanPathname = rawPathname.split('?')[0].split('#')[0];

  if (
    !cleanPathname ||
    cleanPathname === '/' ||
    cleanPathname === '/login' ||
    cleanPathname === '/register'
  ) {
    return roleDefault;
  }

  if (isAdminOnlyPath(cleanPathname) && user?.role !== 'ADMIN') {
    return fallbackCitizenPath;
  }

  if (typeof fromLocation === 'string') {
    return fromLocation;
  }
  return `${cleanPathname}${fromLocation.search || ''}${fromLocation.hash || ''}`;
}
