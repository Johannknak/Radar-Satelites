// Low-precision Sun position (Astronomical Almanac formula, ~0.01° — plenty for a phone compass).
// Used to (1) draw the Sun, (2) calibrate the compass, (3) decide if a pass is visible to the naked eye.

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;
export const EARTH_RADIUS_KM = 6378.137;

export function julianDate(date) {
  return date.getTime() / 86400000 + 2440587.5;
}

export function sunEquatorial(date) {
  const n = julianDate(date) - 2451545.0;
  const L = 280.46 + 0.9856474 * n;
  const g = (357.528 + 0.9856003 * n) * D2R;
  const lambda = (L + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D2R;
  const eps = (23.439 - 0.0000004 * n) * D2R;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda));
  const dec = Math.asin(Math.sin(eps) * Math.sin(lambda));
  return { ra, dec, lambda, eps };
}

export function gmstRad(date) {
  const n = julianDate(date) - 2451545.0;
  const deg = (((280.46061837 + 360.98564736629 * n) % 360) + 360) % 360;
  return deg * D2R;
}

// Azimuth (clockwise from north) and elevation, in degrees.
export function sunAzEl(date, latDeg, lonDeg) {
  const { ra, dec } = sunEquatorial(date);
  const ha = gmstRad(date) + lonDeg * D2R - ra;
  const phi = latDeg * D2R;
  const el = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(
    -Math.sin(ha) * Math.cos(dec),
    Math.cos(phi) * Math.sin(dec) - Math.sin(phi) * Math.cos(dec) * Math.cos(ha),
  );
  return { az: (az * R2D + 360) % 360, el: el * R2D };
}

// Unit vector towards the Sun in an Earth-centred inertial frame (good enough for TEME shadow checks).
export function sunUnitEci(date) {
  const { lambda, eps } = sunEquatorial(date);
  return [Math.cos(lambda), Math.cos(eps) * Math.sin(lambda), Math.sin(eps) * Math.sin(lambda)];
}

// Cylindrical Earth-shadow model: is a satellite at posKm (ECI) lit by the Sun?
export function isSunlit(posKm, sunUnit) {
  const d = posKm[0] * sunUnit[0] + posKm[1] * sunUnit[1] + posKm[2] * sunUnit[2];
  if (d > 0) return true;
  const r2 = posKm[0] ** 2 + posKm[1] ** 2 + posKm[2] ** 2;
  return r2 - d * d > EARTH_RADIUS_KM ** 2;
}
