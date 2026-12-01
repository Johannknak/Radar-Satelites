// Orientation math for the "point your phone at the sky" view.
//
// Frames (W3C DeviceOrientation spec):
//   Earth frame  : x = East, y = North, z = Up   (ENU)
//   Device frame : x = right edge of the screen, y = top edge, z = out of the screen
// R = Rz(alpha) · Rx(beta) · Ry(gamma) maps device coordinates -> ENU.
// The rear camera looks along the device's -z axis.

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

export function rotationMatrix(alphaDeg, betaDeg, gammaDeg) {
  const a = alphaDeg * D2R, b = betaDeg * D2R, g = gammaDeg * D2R;
  const cA = Math.cos(a), sA = Math.sin(a);
  const cB = Math.cos(b), sB = Math.sin(b);
  const cG = Math.cos(g), sG = Math.sin(g);
  return [
    [cA * cG - sA * sB * sG, -sA * cB, cA * sG + sA * sB * cG],
    [sA * cG + cA * sB * sG,  cA * cB, sA * sG - cA * sB * cG],
    [-cB * sG,                sB,      cB * cG],
  ];
}

// Matrix for a virtual camera pointing at (az, el) with no roll (desktop / drag mode).
// Phone upright facing north is beta = 90°; tilting up by el is beta = 90° + el; az = -alpha.
export function manualMatrix(azDeg, elDeg) {
  return rotationMatrix(-azDeg, 90 + elDeg, 0);
}

export function enuFromAzEl(azDeg, elDeg) {
  const az = azDeg * D2R, el = elDeg * D2R;
  return [Math.sin(az) * Math.cos(el), Math.cos(az) * Math.cos(el), Math.sin(el)];
}

export function azElFromEnu([e, n, u]) {
  const norm = Math.hypot(e, n, u) || 1;
  return { az: (Math.atan2(e, n) * R2D + 360) % 360, el: Math.asin(Math.max(-1, Math.min(1, u / norm))) * R2D };
}

// Where the rear camera is pointing: device -z expressed in ENU = minus the 3rd column of R.
export function cameraAzEl(R) {
  return azElFromEnu([-R[0][2], -R[1][2], -R[2][2]]);
}

// Project an ENU direction onto the screen.
// screenAngleDeg = screen.orientation.angle (0 portrait, 90 landscape with the top of the phone to the left).
// Returns { x, y, depth, sx, sy }: depth > 0 means the point is in front of the camera.
// sx/sy are the (unprojected) screen-plane components, useful to draw an arrow towards off-screen targets.
export function projectToScreen(v, R, screenAngleDeg, focalPx, cx, cy) {
  // d = Rᵀ v  (ENU -> device)
  const dx = R[0][0] * v[0] + R[1][0] * v[1] + R[2][0] * v[2];
  const dy = R[0][1] * v[0] + R[1][1] * v[1] + R[2][1] * v[2];
  const dz = R[0][2] * v[0] + R[1][2] * v[1] + R[2][2] * v[2];
  const t = (screenAngleDeg || 0) * D2R;
  const sx = dx * Math.cos(t) - dy * Math.sin(t);
  const sy = dx * Math.sin(t) + dy * Math.cos(t);
  const depth = -dz;
  if (depth <= 1e-3) return { x: NaN, y: NaN, depth, sx, sy };
  return { x: cx + (focalPx * sx) / depth, y: cy - (focalPx * sy) / depth, depth, sx, sy };
}

// Gram–Schmidt on the columns, so a smoothed matrix stays a rotation.
export function orthonormalize(R) {
  const col = (j) => [R[0][j], R[1][j], R[2][j]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm = (a) => { const n = Math.hypot(...a) || 1; return a.map((x) => x / n); };
  const c0 = norm(col(0));
  let c1 = col(1);
  const d = dot(c1, c0);
  c1 = norm(c1.map((x, i) => x - d * c0[i]));
  const c2 = [
    c0[1] * c1[2] - c0[2] * c1[1],
    c0[2] * c1[0] - c0[0] * c1[2],
    c0[0] * c1[1] - c0[1] * c1[0],
  ];
  return [0, 1, 2].map((i) => [c0[i], c1[i], c2[i]]);
}

// Exponential smoothing of sensor noise directly on the matrix (avoids Euler-angle wrap/gimbal issues).
export function smoothMatrix(prev, next, k = 0.25) {
  if (!prev) return next;
  return orthonormalize(prev.map((row, i) => row.map((x, j) => x * (1 - k) + next[i][j] * k)));
}

const COMPASS = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
export function compassLabel(azDeg) {
  return COMPASS[Math.round((((azDeg % 360) + 360) % 360) / 45) % 8];
}

export function wrap180(deg) {
  return ((((deg + 180) % 360) + 360) % 360) - 180;
}
