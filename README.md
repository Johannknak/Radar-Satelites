# 🛰️ Radar de Satélites

**Point your phone at the sky and see what's flying over your head right now**: the International Space Station, CubeSats, GPS satellites, Starlink trains and thousands of pieces of space junk. When the ISS rises above you, the phone sounds a siren and a dramatic announcer tells you to look up.

**▶ Live:** `https://<your-user>.github.io/radar-satelites/` (open it on your phone)

> UI in Brazilian Portuguese. Works fully client-side: your location never leaves the device.

## Features

- **Radar view**: polar sky map (zenith in the centre, horizon at the edge) with a sweeping radar beam. Objects glow as the beam passes over them.
- **Point mode (AR)**: uses the phone's compass and gyroscope (and optionally the rear camera) to overlay satellites on the real sky, with an arrow guiding you to the selected object when it's off-screen.
- **ISS alarm**: Web Audio siren + speech synthesis + vibration whenever the ISS climbs above 10°.
- **Pass prediction**: next ISS pass (start, max elevation, direction) and whether it will be **visible to the naked eye** (satellite sunlit while the observer is in twilight/darkness).
- **Live counter**: how many objects of each kind are above your horizon right now.
- **Time travel**: jump ahead to the next ISS pass to demo the alarm any time.
- **Compass calibration**: magnetic-declination correction, either manually or by pointing the phone at the Sun.
- ~10,000 objects, refreshed every 6 hours from CelesTrak by GitHub Actions. Zero cost, no backend.

## How it works

| Step | What happens | Where |
|---|---|---|
| Orbital data | Two-Line Element sets (TLEs) for 10 CelesTrak groups are downloaded by a scheduled GitHub Action and bundled with the static site. | `scripts/update-tle.mjs`, `.github/workflows/deploy.yml` |
| Propagation | SGP4/SDP4 (via [satellite.js](https://github.com/shashwatak/satellite-js)) turns each TLE into a position at the current time (TEME frame), then into Earth-fixed coordinates using Greenwich sidereal time. | `js/sky.js` |
| Look angles | Each position is converted to topocentric azimuth/elevation for the observer's GPS location. Between 1 Hz physics updates, motion is linearly extrapolated for smooth 60 fps rendering. The update rate adapts to the device's speed. | `js/sky.js`, `js/app.js` |
| Phone attitude | `DeviceOrientationEvent` angles (α, β, γ) build the rotation matrix **R = R_z(α)·R_x(β)·R_y(γ)** (device frame → East-North-Up). The rear camera looks along the device's −z axis. Sensor noise is filtered by exponential smoothing on the matrix followed by Gram–Schmidt re-orthonormalisation, which avoids the gimbal-lock jumps you get when filtering Euler angles with the phone held upright. | `js/orientation.js` |
| Projection | Each satellite's ENU unit vector is rotated into the device frame (Rᵀv), corrected for screen rotation (portrait/landscape) and pinhole-projected with a focal length derived from the field of view. | `js/orientation.js` |
| Sun & shadow | Low-precision solar ephemeris (≈0.01°) for drawing the Sun, compass calibration and a cylindrical Earth-shadow model for naked-eye visibility. | `js/sun.js` |
| Pass search | 30 s coarse search over the next 48 h, bisection refinement of the rise time to < 0.5 s, then a 5 s walk to find culmination and set. | `js/sky.js` |

## Run locally

```bash
npm install        # dev dependency: satellite.js (used by the tests)
npm run tle        # download fresh TLEs into data/
npm run serve      # http://localhost:8080
npm test           # unit + SGP4 integration tests (node:test)
```

Compass and camera only work over HTTPS (or `localhost`), so test the AR mode on the deployed GitHub Pages site.

## Deploy (GitHub Pages)

1. Push to `main`.
2. Repository **Settings → Pages → Source: GitHub Actions**.
3. The `Test & deploy` workflow runs the tests, downloads the TLEs and publishes the site. It runs again every 6 hours to keep orbits fresh.

## Tests

- Rotation-matrix properties, camera pointing for known phone poses, projection geometry (incl. landscape), smoothing stability.
- TLE checksum/parsing, catalogue deduplication and debris classification.
- Sun position at solstices, equinox and local noon in São José dos Campos; Earth-shadow model.
- SGP4 against the Vallado verification case; zenith/azimuth sanity checks; ISS pass prediction boundaries.

## Data & credits

- Orbital elements: [CelesTrak](https://celestrak.org) (Dr. T.S. Kelso). Please keep the download frequency polite.
- SGP4 implementation: [satellite.js](https://github.com/shashwatak/satellite-js) (MIT).

## License

MIT
