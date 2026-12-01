import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sunEquatorial, sunAzEl, sunUnitEci, isSunlit, EARTH_RADIUS_KM } from '../js/sun.js';

const R2D = 180 / Math.PI;
const close = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b} (±${tol})`);

test('solstice declinations are ±23.4°', () => {
  close(sunEquatorial(new Date('2026-06-21T08:24:00Z')).dec * R2D, 23.44, 0.05);
  close(sunEquatorial(new Date('2026-12-21T20:50:00Z')).dec * R2D, -23.44, 0.05);
});

test('equinox: Sun almost at zenith over the equator around solar noon', () => {
  // March equinox 2026 ≈ 14:46 UTC; at longitude where it is solar noon the Sun is ~overhead.
  const d = new Date('2026-03-20T12:07:00Z');
  const { el } = sunAzEl(d, 0, 0);
  assert.ok(el > 88, `el=${el}`);
});

test('morning in São José dos Campos: Sun in the east, rising', () => {
  const s = sunAzEl(new Date('2026-12-01T09:00:00Z'), -23.21, -45.88); // 06:00 local
  assert.ok(s.az > 90 && s.az < 130, `az=${s.az}`);
  assert.ok(s.el > -5 && s.el < 15, `el=${s.el}`);
});

test('summer noon in São José: Sun close to the zenith (Tropic of Capricorn!)', () => {
  // Solar noon in SJC on Dec 21: 12:00 UTC + 45.88°/15 h − equation of time (≈ 2 min) ≈ 15:02 UTC.
  // Max elevation = 90° − |lat − dec| = 90° − |−23.21° + 23.44°| ≈ 89.8°.
  const s = sunAzEl(new Date('2026-12-21T15:02:00Z'), -23.21, -45.88);
  assert.ok(s.el > 89.3, `el=${s.el}`);
});

test('Earth shadow model', () => {
  const sun = sunUnitEci(new Date('2026-12-01T12:00:00Z'));
  const r = EARTH_RADIUS_KM + 420;
  assert.equal(isSunlit(sun.map((x) => x * r), sun), true);           // day side
  assert.equal(isSunlit(sun.map((x) => -x * r), sun), false);         // straight behind Earth
  // Behind Earth but far off the shadow axis (a GPS-like orbit) is still lit.
  const perp = [-sun[1], sun[0], 0];
  const n = Math.hypot(...perp);
  const pos = perp.map((x, i) => (x / n) * 26560 - sun[i] * 1000);
  assert.equal(isSunlit(pos, sun), true);
});
