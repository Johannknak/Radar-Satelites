// Integration tests against the real SGP4 implementation (satellite.js, installed as a dev dependency).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSky } from '../js/sky.js';

let sat = null;
try { const m = await import('satellite.js'); sat = m.twoline2satrec ? m : m.default; } catch { /* not installed */ }
const opts = { skip: sat ? false : 'satellite.js not installed (run npm install)' };

const ISS = ['1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927',
             '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537'];
const EPOCH = new Date(Date.UTC(2008, 8, 20, 12, 25, 40)); // 2008 day 264.5178

test('SGP4 matches Vallado verification case (sat 00005 at epoch)', opts, () => {
  const rec = sat.twoline2satrec(
    '1 00005U 58002B   00179.78495062  .00000023  00000-0  28098-4 0  4753',
    '2 00005  34.2682 348.7242 1859667 331.7664  19.3264 10.82419157413667');
  const { position: p } = sat.sgp4(rec, 0);
  assert.ok(Math.abs(p.x - 7022.46529266) < 1e-3);
  assert.ok(Math.abs(p.y + 1400.08296755) < 1e-3);
  assert.ok(Math.abs(p.z - 0.03995155) < 1e-3);
});

test('an observer right under the ISS sees it at the zenith', opts, () => {
  const sky = createSky(sat);
  const rec = sat.twoline2satrec(...ISS);
  const t = new Date(EPOCH.getTime() + 37 * 60e3);
  const sub = sky.look(rec, t, sky.observer({ lat: 0, lon: 0, h: 0 }));
  const above = sky.look(rec, t, sky.observer({ lat: sub.lat, lon: sub.lon, h: 0 }));
  assert.ok(above.el > 89.5, `el=${above.el}`);
  assert.ok(Math.abs(above.range - sub.alt) < 1, `range=${above.range} alt=${sub.alt}`);
  assert.ok(sub.alt > 300 && sub.alt < 450, `alt=${sub.alt}`);
  assert.ok(Math.abs(sub.speed - 7.7) < 0.15, `speed=${sub.speed}`);
});

test('azimuth convention: object due east has az ≈ 90°', opts, () => {
  const sky = createSky(sat);
  const rec = sat.twoline2satrec(...ISS);
  const t = new Date(EPOCH.getTime() + 37 * 60e3);
  const sub = sky.look(rec, t, sky.observer({ lat: 0, lon: 0, h: 0 }));
  // Observer on the same latitude, 10° west of the sub-satellite point -> satellite to the east.
  const l = sky.look(rec, t, sky.observer({ lat: sub.lat, lon: sub.lon - 10, h: 0 }));
  assert.ok(Math.abs(l.az - 90) < 10, `az=${l.az}`);
});

test('ISS pass prediction over São José dos Campos', opts, () => {
  const sky = createSky(sat);
  const rec = sat.twoline2satrec(...ISS);
  const obs = sky.observer({ lat: -23.21, lon: -45.88, h: 0.6 });
  const p = sky.nextPass(rec, EPOCH, obs, { minEl: 10, hours: 48 });
  assert.ok(p, 'expected a pass within 48 h');
  assert.ok(p.start >= EPOCH);
  assert.ok(p.end > p.start);
  const minutes = (p.end - p.start) / 60e3;
  assert.ok(minutes > 0.5 && minutes < 12, `duration=${minutes} min`);
  assert.ok(p.maxEl >= 10 && p.maxEl <= 90);
  // Boundaries really are at ~10°.
  assert.ok(Math.abs(sky.look(rec, p.start, obs).el - 10) < 0.2);
  // Asking again in the middle of the pass returns the same pass.
  const mid = new Date((p.start.getTime() + p.end.getTime()) / 2);
  const again = sky.nextPass(rec, mid, obs, { minEl: 10 });
  assert.ok(Math.abs(again.start - p.start) < 2000);
});
