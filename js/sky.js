// Thin wrapper around satellite.js (SGP4/SDP4): look angles and pass prediction for one observer.
// The library is injected so the same code runs in the browser (CDN) and in Node tests (npm).

const R2D = 180 / Math.PI;
const D2R = Math.PI / 180;

export function createSky(sat) {
  const observer = ({ lat, lon, h = 0 }) => ({ latitude: lat * D2R, longitude: lon * D2R, height: h });
  const gmst = (date) => sat.gstime(date);

  function look(satrec, date, obs, g = gmst(date)) {
    let pv;
    try { pv = sat.propagate(satrec, date); } catch { return null; }
    const p = pv && pv.position, v = pv && pv.velocity;
    if (!p || typeof p !== 'object' || ![p.x, p.y, p.z].every(Number.isFinite)) return null;
    const la = sat.ecfToLookAngles(obs, sat.eciToEcf(p, g));
    const gd = sat.eciToGeodetic(p, g);
    return {
      az: la.azimuth * R2D,          // clockwise from north
      el: la.elevation * R2D,
      range: la.rangeSat,            // km
      alt: gd.height,                // km
      lat: gd.latitude * R2D,
      lon: gd.longitude * R2D,
      speed: Math.hypot(v.x, v.y, v.z), // km/s (inertial)
      eci: [p.x, p.y, p.z],
    };
  }

  const elevation = (satrec, t, obs) => { const l = look(satrec, new Date(t), obs); return l ? l.el : -90; };

  // Next time the satellite rises above minEl (or the pass in progress), within `hours`.
  function nextPass(satrec, from, obs, { minEl = 10, hours = 24, stepS = 30 } = {}) {
    const step = stepS * 1000;
    const el = (t) => elevation(satrec, t, obs);
    const refine = (a, b) => { // el(a) < minEl <= el(b)
      for (let i = 0; i < 30 && b - a > 500; i++) { const m = (a + b) / 2; if (el(m) >= minEl) b = m; else a = m; }
      return b;
    };
    const t0 = from.getTime();
    let start;
    if (el(t0) >= minEl) {
      let t = t0;
      while (t > t0 - 30 * 60e3 && el(t - step) >= minEl) t -= step;
      start = refine(t - step, t);
    } else {
      for (let t = t0; t < t0 + hours * 3600e3; t += step) {
        if (el(t + step) >= minEl) { start = refine(t, t + step); break; }
      }
      if (start === undefined) return null;
    }
    let maxEl = -90, maxAt = start, u = start;
    for (; u < start + 30 * 60e3; u += 5000) {
      const e = el(u);
      if (e > maxEl) { maxEl = e; maxAt = u; }
      if (e < minEl && u > start) break;
    }
    const at = (t) => look(satrec, new Date(t), obs);
    return {
      start: new Date(start), end: new Date(u), maxAt: new Date(maxAt), maxEl,
      startAz: at(start)?.az, maxAz: at(maxAt)?.az, endAz: at(u)?.az, maxLook: at(maxAt),
    };
  }

  return { observer, gmst, look, nextPass };
}
