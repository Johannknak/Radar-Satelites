import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  rotationMatrix, manualMatrix, cameraAzEl, enuFromAzEl, azElFromEnu,
  projectToScreen, orthonormalize, smoothMatrix, compassLabel, wrap180,
} from '../js/orientation.js';

const close = (a, b, tol = 1e-6, msg) => assert.ok(Math.abs(a - b) <= tol, msg ?? `${a} ≉ ${b}`);
const angClose = (a, b, tol = 1e-6) => close(wrap180(a - b), 0, tol, `${a}° ≉ ${b}°`);

function assertRotation(R) {
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    let s = 0; for (let k = 0; k < 3; k++) s += R[k][i] * R[k][j];
    close(s, i === j ? 1 : 0, 1e-9);
  }
}

test('rotation matrix is orthonormal for arbitrary angles', () => {
  for (const [a, b, g] of [[0, 0, 0], [37, 81, -12], [300, -45, 70], [123, 179, -89]]) assertRotation(rotationMatrix(a, b, g));
});

test('phone flat on a table, screen up: camera looks straight down', () => {
  close(cameraAzEl(rotationMatrix(0, 0, 0)).el, -90, 1e-9);
});

test('phone upright facing north: camera at the northern horizon', () => {
  const c = cameraAzEl(rotationMatrix(0, 90, 0));
  angClose(c.az, 0); close(c.el, 0, 1e-9);
});

test('alpha rotates counter-clockwise: alpha = 90° faces west', () => {
  const c = cameraAzEl(rotationMatrix(90, 90, 0));
  angClose(c.az, 270); close(c.el, 0, 1e-9);
});

test('manualMatrix points the camera where asked', () => {
  for (const [az, el] of [[0, 0], [45, 30], [200, 75], [359, -5]]) {
    const c = cameraAzEl(manualMatrix(az, el));
    angClose(c.az, az, 1e-9); close(c.el, el, 1e-9);
  }
});

test('enu <-> az/el round trip', () => {
  for (const [az, el] of [[10, 20], [100, -30], [270, 89]]) {
    const r = azElFromEnu(enuFromAzEl(az, el));
    angClose(r.az, az, 1e-9); close(r.el, el, 1e-9);
  }
});

test('projection: the pointing direction lands on the screen centre', () => {
  const R = manualMatrix(120, 40);
  const p = projectToScreen(enuFromAzEl(120, 40), R, 0, 500, 200, 300);
  close(p.x, 200); close(p.y, 300); assert.ok(p.depth > 0);
});

test('projection: east of target is to the right, higher is up', () => {
  const R = manualMatrix(0, 0);
  const right = projectToScreen(enuFromAzEl(10, 0), R, 0, 500, 0, 0);
  const up = projectToScreen(enuFromAzEl(0, 10), R, 0, 500, 0, 0);
  assert.ok(right.x > 0); close(right.y, 0, 1e-9);
  assert.ok(up.y < 0); close(up.x, 0, 1e-9);
  close(right.x, 500 * Math.tan(10 * Math.PI / 180), 1e-6);
});

test('projection: points behind the camera are flagged', () => {
  const p = projectToScreen(enuFromAzEl(180, 0), manualMatrix(0, 0), 0, 500, 0, 0);
  assert.ok(p.depth < 0); assert.ok(Number.isNaN(p.x));
});

test('projection: landscape (screen rotated 90°) swaps axes consistently', () => {
  // Phone upright facing north, then turned to landscape with its top to the left (gamma stays 0,
  // the rotation happens about the camera axis). An object above the target must still appear "up".
  const R = rotationMatrix(0, 90, 0);
  // Rotating the device 90° counter-clockwise about its z axis:
  const Rz = [[0, -1, 0], [1, 0, 0], [0, 0, 1]];
  const Rl = R.map((row) => [0, 1, 2].map((j) => row[0] * Rz[0][j] + row[1] * Rz[1][j] + row[2] * Rz[2][j]));
  const up = projectToScreen(enuFromAzEl(0, 10), Rl, 90, 500, 0, 0);
  assert.ok(up.y < 0, `y=${up.y}`); close(up.x, 0, 1e-9);
  const right = projectToScreen(enuFromAzEl(10, 0), Rl, 90, 500, 0, 0);
  assert.ok(right.x > 0, `x=${right.x}`);
});

test('smoothing keeps a valid rotation and converges', () => {
  let R = rotationMatrix(0, 90, 0);
  const target = rotationMatrix(30, 60, 10);
  for (let i = 0; i < 80; i++) { R = smoothMatrix(R, target, 0.25); assertRotation(R); }
  const a = cameraAzEl(R), b = cameraAzEl(target);
  angClose(a.az, b.az, 1e-3); close(a.el, b.el, 1e-3);
});

test('orthonormalize fixes a slightly skewed matrix', () => {
  const R = rotationMatrix(10, 20, 30).map((r) => r.map((x) => x * 1.01 + 0.003));
  assertRotation(orthonormalize(R));
});

test('compass labels in Portuguese', () => {
  assert.deepEqual([0, 44, 90, 135, 180, 225, 270, 315, 359].map(compassLabel), ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO', 'N']);
});
