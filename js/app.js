import {
  rotationMatrix, manualMatrix, cameraAzEl, enuFromAzEl, projectToScreen,
  smoothMatrix, compassLabel, wrap180,
} from './orientation.js';
import { CATEGORIES, CATEGORY_ORDER, GROUPS, ORIGINS, celestrakUrl, mergeCatalog } from './catalog.js';
import { createSky } from './sky.js';
import { sunAzEl, sunUnitEci, isSunlit } from './sun.js';
import { Siren, speak } from './audio.js';

// ---------------------------------------------------------------- constants
const SATLIB_URL = 'https://cdn.jsdelivr.net/npm/satellite.js@5/+esm';
const ISS_ID = 25544;
const DEFAULT_SITE = { lat: -23.212, lon: -45.876, h: 0.6, label: 'ITA, São José dos Campos (padrão)' };
const D2R = Math.PI / 180;
const SJC_POA_KM = haversineKm(-23.1896, -45.8841, -30.0346, -51.2177);

// ---------------------------------------------------------------- tiny helpers
const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem('radar:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('radar:' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const fmtTime = (d) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const fmtNum = (x, n = 0) => x.toLocaleString('pt-BR', { maximumFractionDigits: n, minimumFractionDigits: n });
function haversineKm(lat1, lon1, lat2, lon2) {
  const a = Math.sin(((lat2 - lat1) * D2R) / 2) ** 2
    + Math.cos(lat1 * D2R) * Math.cos(lat2 * D2R) * Math.sin(((lon2 - lon1) * D2R) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}
function fmtIn(ms) {
  const m = Math.round(ms / 60000);
  if (m < 1) return 'menos de 1 min';
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}
let toastTimer;
function toast(msg, ms = 3500) {
  const el = $('toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

// ---------------------------------------------------------------- state
const allCats = Object.keys(CATEGORIES);
const state = {
  site: { ...DEFAULT_SITE },
  sky: null,
  obs: null,
  sats: [],
  byId: new Map(),
  manifest: null,
  view: 'radar',
  timeOffset: 0,
  selected: null,
  sensorR: null,
  sensorAt: 0,
  manual: { az: 0, el: 25 },
  headingOffset: store.get('headingOffset', 0),
  fov: store.get('fov', 65),
  layers: new Set(store.get('layers', allCats).filter((c) => allCats.includes(c))),
  sound: store.get('sound', true),
  camera: false,
  issAbove: false,
  issLatched: false,
  issPass: null,
  issPassComputedAt: -Infinity,
  counts: {},
  sun: null,
  hits: [],
  lastUpdateMs: 0,
  updateCost: 0,
};
const simNowMs = () => Date.now() + state.timeOffset;
const simNow = () => new Date(simNowMs());
const sensorsLive = () => !!state.sensorR && performance.now() - state.sensorAt < 1500;
const siren = new Siren();

// ---------------------------------------------------------------- loading (starts before the click)
const libPromise = import(SATLIB_URL).then((m) => (m.twoline2satrec ? m : m.default));
libPromise.catch(() => {});
const catalogPromise = loadCatalog();

async function loadCatalog() {
  let manifest = null;
  try {
    const r = await fetch('data/manifest.json', { cache: 'no-cache' });
    if (r.ok) manifest = await r.json();
  } catch { /* no local data: fall back to CelesTrak */ }
  const texts = {};
  // With a manifest, only fetch the groups that were actually downloaded; without one, go to CelesTrak.
  const groups = manifest ? GROUPS.filter((g) => manifest.groups?.[g.id]) : GROUPS;
  await Promise.all(groups.map(async (g) => {
    const urls = manifest ? [`data/${g.file}`] : [celestrakUrl(g)];
    for (const url of urls) {
      try {
        const r = await fetch(url);
        if (!r.ok) continue;
        const t = await r.text();
        if (/^1 /m.test(t)) { texts[g.id] = t; break; }
      } catch { /* try next source */ }
    }
  }));
  return { manifest, texts };
}

// ---------------------------------------------------------------- start screen
$('go').addEventListener('click', async () => {
  siren.unlock();
  const sensorsPromise = enableSensors(); // must run inside the click (iOS permission prompt)
  $('go').disabled = true;
  $('startMsg').textContent = 'Pegando a tua localização…';
  const [sensorsOk] = await Promise.all([sensorsPromise, locate()]);
  $('startMsg').textContent = 'Baixando as órbitas…';
  let lib, cat;
  try {
    [lib, cat] = await Promise.all([libPromise, catalogPromise]);
  } catch (e) {
    $('startMsg').textContent = `Não consegui carregar a biblioteca de órbitas (${e.message}). Tá sem internet?`;
    $('go').disabled = false;
    return;
  }
  const n = init(lib, cat);
  if (!n) {
    $('startMsg').textContent = 'Não achei nenhuma órbita pra carregar. Tenta de novo em instantes.';
    $('go').disabled = false;
    return;
  }
  $('start').hidden = true;
  if (!sensorsOk) toast('Sem acesso à bússola: no modo "Apontar" dá pra arrastar o dedo/mouse pra olhar em volta.', 5000);
});

async function enableSensors() {
  const DOE = window.DeviceOrientationEvent;
  if (!DOE) return false;
  if (typeof DOE.requestPermission === 'function') {
    try { if ((await DOE.requestPermission()) !== 'granted') return false; } catch { return false; }
  }
  if ('ondeviceorientationabsolute' in window) {
    window.addEventListener('deviceorientationabsolute', (e) => onOrientation(e, true));
  } else {
    window.addEventListener('deviceorientation', (e) => onOrientation(e, false));
  }
  return true;
}

function onOrientation(e, absoluteEvent) {
  if (e.alpha == null || e.beta == null || e.gamma == null) return;
  let alpha;
  if (typeof e.webkitCompassHeading === 'number' && !Number.isNaN(e.webkitCompassHeading)) {
    alpha = 360 - e.webkitCompassHeading; // iOS
  } else if (absoluteEvent || e.absolute) {
    alpha = e.alpha; // Android / Chrome
  } else {
    return; // relative-only orientation is useless for pointing at the sky
  }
  alpha -= state.headingOffset; // true azimuth = magnetic + offset  ->  alpha = -az
  state.sensorR = smoothMatrix(state.sensorR, rotationMatrix(alpha, e.beta, e.gamma), 0.25);
  state.sensorAt = performance.now();
}

function locate() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(false);
    const timer = setTimeout(() => resolve(false), 8000);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        clearTimeout(timer);
        state.site = {
          lat: p.coords.latitude, lon: p.coords.longitude, h: (p.coords.altitude || 0) / 1000,
          label: `GPS ${fmtNum(p.coords.latitude, 3)}°, ${fmtNum(p.coords.longitude, 3)}° (±${Math.round(p.coords.accuracy)} m)`,
        };
        resolve(true);
      },
      () => { clearTimeout(timer); resolve(false); },
      { enableHighAccuracy: false, timeout: 7000, maximumAge: 600000 },
    );
  });
}

// ---------------------------------------------------------------- init
function init(lib, { manifest, texts }) {
  state.sky = createSky(lib);
  state.obs = state.sky.observer(state.site);
  state.manifest = manifest;
  for (const rec of mergeCatalog(texts)) {
    let satrec;
    try { satrec = lib.twoline2satrec(rec.l1, rec.l2); } catch { continue; }
    if (!satrec || satrec.error) continue;
    const s = { ...rec, satrec, look: null, rate: null, lookT: 0 };
    state.sats.push(s);
    state.byId.set(s.norad, s);
  }
  $('where').textContent = `📍 ${state.site.label}`;
  $('dataInfo').textContent = `${fmtNum(state.sats.length)} objetos carregados. `
    + (manifest ? `Órbitas (TLE) da CelesTrak, atualizadas em ${new Date(manifest.updated).toLocaleString('pt-BR')}.`
      : 'Órbitas (TLE) baixadas agora da CelesTrak.');
  buildSettings();
  if (state.sats.length) { updateLoop(); requestAnimationFrame(frame); }
  return state.sats.length;
}

// ---------------------------------------------------------------- physics update (≈1 Hz, adaptive)
function updateLoop() {
  const t0 = performance.now();
  update();
  state.updateCost = performance.now() - t0;
  const next = Math.min(4000, Math.max(1000, state.updateCost * 8));
  setTimeout(updateLoop, next);
}

function update() {
  const nowMs = simNowMs();
  const now = new Date(nowMs);
  const g = state.sky.gmst(now);
  const counts = {};
  for (const s of state.sats) {
    const prev = s.look, prevT = s.lookT;
    s.look = state.sky.look(s.satrec, now, state.obs, g);
    s.lookT = nowMs;
    const dt = nowMs - prevT;
    s.rate = prev && s.look && dt > 0 && dt < 10000
      ? { az: wrap180(s.look.az - prev.az) / dt, el: (s.look.el - prev.el) / dt } : null;
    if (s.look && s.look.el > 0) counts[s.cat] = (counts[s.cat] || 0) + 1;
  }
  state.counts = counts;
  state.sun = sunAzEl(now, state.site.lat, state.site.lon);
  checkIss(now);
  renderClock(now);
  renderCounts(now);
  renderCard(now);
}

// Smooth motion between physics updates: linear extrapolation of az/el.
function currentAzEl(s, tMs) {
  const L = s.look;
  if (!L) return null;
  if (!s.rate) return L;
  const dt = Math.min(5000, tMs - s.lookT);
  return { az: (L.az + s.rate.az * dt + 360) % 360, el: L.el + s.rate.el * dt };
}

// ---------------------------------------------------------------- ISS alarm + pass prediction
function checkIss(now) {
  const iss = state.byId.get(ISS_ID);
  if (!iss) return;
  const el = iss.look ? iss.look.el : -90;
  state.issAbove = el > 10;
  if (state.issAbove && !state.issLatched) {
    state.issLatched = true;
    fireAlarm();
    if (!state.selected) state.selected = iss;
  }
  if (el < 5) state.issLatched = false;
  $('alarm').hidden = !state.issAbove;

  const stale = Math.abs(now - state.issPassComputedAt) > 5 * 60e3;
  const over = state.issPass && now > state.issPass.end;
  if (stale || over) {
    state.issPass = computePass(iss, now);
    state.issPassComputedAt = now.getTime();
  }
}

function computePass(s, now) {
  const p = state.sky.nextPass(s.satrec, now, state.obs, { minEl: 10, hours: 48 });
  if (!p) return null;
  const sunObs = sunAzEl(p.maxAt, state.site.lat, state.site.lon);
  p.visible = !!p.maxLook && sunObs.el < -6 && isSunlit(p.maxLook.eci, sunUnitEci(p.maxAt));
  return p;
}

function fireAlarm() {
  navigator.vibrate?.([400, 150, 400, 150, 400]);
  if (!state.sound) return;
  siren.play(3);
  setTimeout(() => speak('Atenção! A Estação Espacial Internacional está passando sobre a tua cabeça. Olha pra cima!'), 2600);
}

// ---------------------------------------------------------------- panels
function renderClock(now) {
  const el = $('clock');
  const sim = Math.abs(state.timeOffset) > 30000;
  el.textContent = now.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' })
    + (sim ? `  ⏱ SIMULADO (${state.timeOffset > 0 ? '+' : '−'}${fmtIn(Math.abs(state.timeOffset))})` : '');
  el.classList.toggle('sim', sim);
}

function renderCounts(now) {
  const total = Object.values(state.counts).reduce((a, b) => a + b, 0);
  const items = CATEGORY_ORDER.filter((c) => state.counts[c])
    .map((c) => `<li><span><span class="dot" style="background:${CATEGORIES[c].color}"></span>${CATEGORIES[c].emoji} ${CATEGORIES[c].label}</span><b>${state.counts[c]}</b></li>`)
    .join('');
  const deb = state.counts.debris || 0;
  const fun = deb ? `${deb} ${deb === 1 ? 'pedaço' : 'pedaços'} de lixo espacial sobre a tua cabeça. Tranquilo, tchê.` : '';
  let pass = '';
  const p = state.issPass;
  if (p && p.start <= now) {
    pass = `🚨 <b>ISS passando agora</b>: máx ${fmtNum(p.maxEl)}° às ${fmtTime(p.maxAt)}`;
  } else if (p) {
    pass = `Próxima ISS: <b>${fmtTime(p.start)}</b> (em ${fmtIn(p.start - now)}), máx ${fmtNum(p.maxEl)}° ${compassLabel(p.maxAz ?? 0)}`
      + (p.visible ? ' · <b>visível a olho nu</b>' : '');
  } else if (state.byId.has(ISS_ID)) {
    pass = 'ISS: nenhuma passagem alta nas próximas 48 h.';
  }
  $('counts').innerHTML = `<h3>SOBRE TI AGORA: ${fmtNum(total)} OBJETOS</h3><ul>${items}</ul>`
    + (fun ? `<p class="fun">${fun}</p>` : '') + (pass ? `<p class="pass">${pass}</p>` : '');
}

function renderCard(now) {
  const s = state.selected;
  const card = $('card');
  if (!s) { card.hidden = true; return; }
  const L = s.look;
  const C = CATEGORIES[s.cat];
  let html = `<button class="close" data-action="close">✕</button>
    <h2 style="color:${C.color}">${C.emoji} ${escapeHtml(s.name)}</h2>
    <p class="tag">${C.label} · NORAD ${s.norad}</p>`;
  if (L) {
    html += L.el > 0
      ? `<p>Azimute <b>${fmtNum(L.az)}° (${compassLabel(L.az)})</b> · Elevação <b>${fmtNum(L.el)}°</b></p>`
      : `<p>Abaixo do horizonte agora (elevação ${fmtNum(L.el)}°).</p>`;
    html += `<p>Altitude ${fmtNum(L.alt)} km · Distância de ti ${fmtNum(L.range)} km</p>`;
    html += `<p>Velocidade ${fmtNum(L.speed, 2)} km/s: faria São José → Porto Alegre em <b>${fmtNum(SJC_POA_KM / L.speed)} s</b>.</p>`;
  } else {
    html += '<p>Não consegui propagar essa órbita agora (TLE velha ou objeto já reentrou).</p>';
  }
  if (s.norad === ISS_ID) html += '<p>👩‍🚀 Tem gente aí dentro.</p>';
  if (s.origin) html += `<p class="tag">${ORIGINS[s.origin]}</p>`;
  if (s.pass === undefined || s.passFor !== s.norad) {
    html += '<div class="row"><button data-action="pass">Quando passa de novo?</button></div>';
  } else {
    const p = s.pass;
    html += p
      ? `<p>${p.start <= now ? 'Passando agora' : `Próxima passagem: <b>${fmtTime(p.start)}</b> (em ${fmtIn(p.start - now)})`}, máx ${fmtNum(p.maxEl)}°${p.visible ? ', visível a olho nu' : ''}.</p>`
      : '<p>Não passa acima de 10° nas próximas 48 h.</p>';
  }
  card.innerHTML = html;
  card.hidden = false;
}

$('card').addEventListener('click', (e) => {
  const action = e.target.closest('button')?.dataset.action;
  const s = state.selected;
  if (action === 'close') { state.selected = null; renderCard(simNow()); }
  if (action === 'pass' && s) { s.pass = computePass(s, simNow()); s.passFor = s.norad; renderCard(simNow()); }
});

function escapeHtml(t) {
  return t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---------------------------------------------------------------- settings
function buildSettings() {
  $('layers').innerHTML = CATEGORY_ORDER.map((c) => `<label><input type="checkbox" value="${c}" ${state.layers.has(c) ? 'checked' : ''}>
    <span class="dot" style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${CATEGORIES[c].color}"></span>
    ${CATEGORIES[c].emoji} ${CATEGORIES[c].label}</label>`).join('');
  $('layers').addEventListener('change', (e) => {
    if (e.target.checked) state.layers.add(e.target.value); else state.layers.delete(e.target.value);
    store.set('layers', [...state.layers]);
  });

  const offset = $('offset');
  offset.value = state.headingOffset;
  const showOffset = () => { $('offsetVal').textContent = `${state.headingOffset > 0 ? '+' : ''}${fmtNum(state.headingOffset, 1)}°`; };
  showOffset();
  offset.addEventListener('input', () => { state.headingOffset = Number(offset.value); store.set('headingOffset', state.headingOffset); showOffset(); });

  const fov = $('fov');
  fov.value = state.fov;
  $('fovVal').textContent = `${state.fov}°`;
  fov.addEventListener('input', () => { state.fov = Number(fov.value); store.set('fov', state.fov); $('fovVal').textContent = `${state.fov}°`; });

  $('calSun').addEventListener('click', () => {
    const sun = state.sun;
    if (!sensorsLive()) return toast('Precisa da bússola do celular ligada pra calibrar.');
    if (!sun || sun.el < 3) return toast('O Sol está abaixo do horizonte agora.');
    if (sun.el > 75) return toast('O Sol está alto demais (perto do zênite) pra calibrar a direção.');
    const cam = cameraAzEl(state.sensorR);
    state.headingOffset = Math.round((state.headingOffset + wrap180(sun.az - cam.az)) * 2) / 2;
    offset.value = state.headingOffset; showOffset(); store.set('headingOffset', state.headingOffset);
    toast(`Bússola calibrada: correção de ${fmtNum(state.headingOffset, 1)}°. Não olha direto pro Sol!`);
  });

  document.querySelectorAll('[data-time]').forEach((b) => b.addEventListener('click', () => {
    const dt = Number(b.dataset.time) * 1000;
    state.timeOffset = dt === 0 ? 0 : state.timeOffset + dt;
    resetTimeDependent();
  }));
  $('jumpIss').addEventListener('click', () => {
    const iss = state.byId.get(ISS_ID);
    if (!iss) return toast('A ISS não está no catálogo carregado.');
    const p = state.sky.nextPass(iss.satrec, new Date(simNowMs() + 60e3), state.obs, { minEl: 10, hours: 48 });
    if (!p) return toast('Nenhuma passagem da ISS nas próximas 48 h.');
    state.timeOffset = p.start.getTime() - 8e3 - Date.now(); // a few seconds before it rises
    state.selected = iss;
    resetTimeDependent();
    $('settings').hidden = true;
    toast('⏩ Viajando no tempo até a próxima passagem da ISS…');
  });

  const soundBtn = $('soundToggle');
  const showSound = () => { soundBtn.textContent = state.sound ? '🔊 Som ligado' : '🔇 Som desligado'; };
  showSound();
  soundBtn.addEventListener('click', () => { state.sound = !state.sound; store.set('sound', state.sound); showSound(); });
  $('testAlarm').addEventListener('click', () => { siren.unlock(); fireAlarm(); });
  $('camToggle').addEventListener('click', toggleCamera);
}

function resetTimeDependent() {
  state.issPassComputedAt = -Infinity;
  state.issLatched = false;
  for (const s of state.sats) { s.rate = null; s.pass = undefined; }
  update();
}

async function toggleCamera() {
  const video = $('cam');
  if (state.camera) {
    video.srcObject?.getTracks().forEach((t) => t.stop());
    video.srcObject = null; state.camera = false; video.hidden = true;
    $('camToggle').classList.remove('on');
    return;
  }
  try {
    video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    state.camera = true;
    $('camToggle').classList.add('on');
    setView('ar');
    $('settings').hidden = true;
  } catch {
    toast('Não consegui abrir a câmera (permissão negada ou sem câmera).');
  }
}

// ---------------------------------------------------------------- navigation + input
function setView(v) {
  state.view = v;
  document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
  $('counts').classList.toggle('mini', v === 'ar');
}
document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => { setView(b.dataset.view); $('settings').hidden = true; }));
$('settingsBtn').addEventListener('click', () => { $('settings').hidden = !$('settings').hidden; });

const canvas = $('view');
const ctx = canvas.getContext('2d');
let drag = null;
canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, moved: 0 }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.moved += Math.abs(dx) + Math.abs(dy);
  drag.x = e.clientX; drag.y = e.clientY;
  if (state.view === 'ar' && !sensorsLive()) {
    const degPerPx = state.fov / Math.max(canvas.clientWidth, canvas.clientHeight);
    state.manual.az = (state.manual.az - dx * degPerPx + 360) % 360;
    state.manual.el = Math.max(-10, Math.min(90, state.manual.el + dy * degPerPx));
  }
});
canvas.addEventListener('pointerup', (e) => {
  if (drag && drag.moved < 8) pick(e.clientX, e.clientY);
  drag = null;
});

function pick(x, y) {
  let best = null, bestD = 30 * 30;
  for (const h of state.hits) {
    const d = (h.x - x) ** 2 + (h.y - y) ** 2;
    if (d < bestD) { bestD = d; best = h.s; }
  }
  state.selected = best;
  renderCard(simNow());
}

// ---------------------------------------------------------------- rendering
function frame() {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  state.hits = [];
  const t = simNowMs();
  $('cam').hidden = !(state.camera && state.view === 'ar');
  if (state.view === 'radar') { drawRadar(w, h, t); $('hud').textContent = ''; } else drawAR(w, h, t);
  requestAnimationFrame(frame);
}

const visibleSats = () => state.sats.filter((s) => s.look && state.layers.has(s.cat));
const isSpecial = (s) => s.cat === 'stations' || s === state.selected;

function drawRadar(w, h, t) {
  const cx = w / 2, cy = h * 0.58;
  const r = Math.min(w * 0.4, h * 0.26);
  const toXY = (az, el) => { const rr = (r * (90 - el)) / 90; return [cx + rr * Math.sin(az * D2R), cy - rr * Math.cos(az * D2R)]; };

  ctx.fillStyle = '#020806'; ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(80,255,160,0.04)'; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 2 * Math.PI); ctx.fill();

  // rings and cross
  ctx.strokeStyle = 'rgba(80,255,160,0.28)'; ctx.lineWidth = 1;
  for (const el of [0, 30, 60]) { ctx.beginPath(); ctx.arc(cx, cy, (r * (90 - el)) / 90, 0, 2 * Math.PI); ctx.stroke(); }
  ctx.beginPath(); ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy); ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r); ctx.stroke();
  ctx.fillStyle = 'rgba(80,255,160,0.8)'; ctx.font = '13px ui-monospace, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  [['N', 0], ['L', 90], ['S', 180], ['O', 270]].forEach(([l, az]) => { const [x, y] = toXY(az, -9); ctx.fillText(l, x, y); });
  ctx.font = '10px ui-monospace, monospace'; ctx.fillStyle = 'rgba(80,255,160,0.45)';
  [30, 60].forEach((el) => ctx.fillText(`${el}°`, cx + 12, cy - (r * (90 - el)) / 90 + 8));

  // sweep
  const sweepAz = ((t / 4000) % 1) * 360;
  const sweepCanvas = (sweepAz - 90) * D2R;
  if (ctx.createConicGradient) {
    const grad = ctx.createConicGradient(sweepCanvas, cx, cy);
    grad.addColorStop(0, 'rgba(80,255,160,0.35)');
    grad.addColorStop(0.0001, 'rgba(80,255,160,0)');
    grad.addColorStop(0.83, 'rgba(80,255,160,0)');
    grad.addColorStop(1, 'rgba(80,255,160,0.3)');
    ctx.fillStyle = grad; ctx.beginPath(); ctx.arc(cx, cy, r, 0, 2 * Math.PI); ctx.fill();
  }
  ctx.strokeStyle = 'rgba(80,255,160,0.9)'; ctx.beginPath(); ctx.moveTo(cx, cy);
  ctx.lineTo(...toXY(sweepAz, 0)); ctx.stroke();

  // where the phone is pointing
  if (sensorsLive()) {
    const cam = cameraAzEl(state.sensorR);
    const half = state.fov / 2;
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.beginPath(); ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, (cam.az - half - 90) * D2R, (cam.az + half - 90) * D2R); ctx.closePath(); ctx.fill();
  }

  // sun
  if (state.sun && state.sun.el > 0) {
    const [x, y] = toXY(state.sun.az, state.sun.el);
    ctx.fillStyle = '#ffcc33'; ctx.beginPath(); ctx.arc(x, y, 7, 0, 2 * Math.PI); ctx.fill();
  }

  // satellites (they "glow" right after the sweep passes over them)
  const list = visibleSats();
  const special = [];
  for (const s of list) {
    const p = currentAzEl(s, t);
    if (!p || p.el <= 0) continue;
    const [x, y] = toXY(p.az, p.el);
    const phase = (((sweepAz - p.az) % 360) + 360) % 360 / 360;
    const C = CATEGORIES[s.cat];
    ctx.globalAlpha = 1 - 0.7 * phase;
    ctx.fillStyle = C.color;
    ctx.beginPath(); ctx.arc(x, y, C.size, 0, 2 * Math.PI); ctx.fill();
    state.hits.push({ x, y, s });
    if (isSpecial(s)) special.push([s, x, y]);
  }
  ctx.globalAlpha = 1;
  for (const [s, x, y] of special) drawLabel(s, x, y);
}

function drawLabel(s, x, y) {
  const C = CATEGORIES[s.cat];
  if (s === state.selected) {
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x, y, 12, 0, 2 * Math.PI); ctx.stroke();
  }
  ctx.font = s.norad === ISS_ID ? 'bold 13px ui-monospace, monospace' : '11px ui-monospace, monospace';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#000'; ctx.fillText(s.name, x + 11, y + 1);
  ctx.fillStyle = C.color; ctx.fillText(s.name, x + 10, y);
}

function screenAngle() {
  return screen.orientation?.angle ?? (typeof window.orientation === 'number' ? window.orientation : 0);
}

function drawAR(w, h, t) {
  const live = sensorsLive();
  const R = live ? state.sensorR : manualMatrix(state.manual.az, state.manual.el);
  const angle = live ? screenAngle() : 0;
  const f = Math.max(w, h) / 2 / Math.tan((state.fov / 2) * D2R);
  const cx = w / 2, cy = h / 2;
  const proj = (az, el) => projectToScreen(enuFromAzEl(az, el), R, angle, f, cx, cy);
  const onScreen = (p) => p.depth > 0 && p.x > -50 && p.x < w + 50 && p.y > -50 && p.y < h + 50;

  if (!(state.camera && !$('cam').hidden)) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#06121f'); g.addColorStop(1, '#020806');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  }

  // grid: horizon, 30° and 60° circles, azimuth lines
  const polyline = (pts) => {
    ctx.beginPath(); let pen = false, last = null;
    for (const p of pts) {
      const ok = p.depth > 0.05 && Number.isFinite(p.x) && Math.abs(p.x) < 4 * w && Math.abs(p.y) < 4 * h;
      if (ok && pen && last && Math.hypot(p.x - last.x, p.y - last.y) < w) ctx.lineTo(p.x, p.y);
      else if (ok) ctx.moveTo(p.x, p.y);
      pen = ok; last = p;
    }
    ctx.stroke();
  };
  for (const el of [0, 30, 60]) {
    ctx.strokeStyle = el === 0 ? 'rgba(80,255,160,0.8)' : 'rgba(80,255,160,0.25)';
    ctx.lineWidth = el === 0 ? 2 : 1;
    const pts = []; for (let az = 0; az <= 360; az += 2) pts.push(proj(az, el)); polyline(pts);
  }
  ctx.strokeStyle = 'rgba(80,255,160,0.18)'; ctx.lineWidth = 1;
  for (let az = 0; az < 360; az += 45) { const pts = []; for (let el = 0; el <= 88; el += 2) pts.push(proj(az, el)); polyline(pts); }
  ctx.font = 'bold 15px ui-monospace, monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (let az = 0; az < 360; az += 45) {
    const p = proj(az, 0);
    if (onScreen(p)) { ctx.fillStyle = '#000'; ctx.fillText(compassLabel(az), p.x + 1, p.y + 13); ctx.fillStyle = '#50ffa0'; ctx.fillText(compassLabel(az), p.x, p.y + 12); }
  }

  // sun
  if (state.sun && state.sun.el > -2) {
    const p = proj(state.sun.az, state.sun.el);
    if (onScreen(p)) { ctx.fillStyle = 'rgba(255,204,51,0.9)'; ctx.beginPath(); ctx.arc(p.x, p.y, 14, 0, 2 * Math.PI); ctx.fill(); }
  }

  // satellites
  const special = [];
  for (const s of visibleSats()) {
    const a = currentAzEl(s, t);
    if (!a || a.el <= 0) continue;
    const p = proj(a.az, a.el);
    if (!onScreen(p)) continue;
    const C = CATEGORIES[s.cat];
    ctx.fillStyle = C.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, C.size + 1, 0, 2 * Math.PI); ctx.fill();
    state.hits.push({ x: p.x, y: p.y, s });
    if (isSpecial(s) || Math.hypot(p.x - cx, p.y - cy) < 60) special.push([s, p.x, p.y]);
  }
  for (const [s, x, y] of special.slice(0, 12)) drawLabel(s, x, y);

  // arrow towards the selected object when it is off-screen
  const sel = state.selected;
  const a = sel && currentAzEl(sel, t);
  if (a) {
    const p = proj(a.az, a.el);
    if (!onScreen(p) || a.el <= 0) drawEdgeArrow(p, w, h, sel.name + (a.el <= 0 ? ' (abaixo do horizonte)' : ''));
  }

  // crosshair + readout
  ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(cx - 14, cy); ctx.lineTo(cx + 14, cy); ctx.moveTo(cx, cy - 14); ctx.lineTo(cx, cy + 14); ctx.stroke();
  const cam = cameraAzEl(R);
  $('hud').textContent = `Apontando: ${fmtNum(cam.az)}° ${compassLabel(cam.az)} · ${fmtNum(cam.el)}° de elevação`
    + (live ? '' : '  ·  sem bússola: arrasta pra olhar em volta');
}

function drawEdgeArrow(p, w, h, label) {
  let dx = p.sx, dy = -p.sy; // screen-space direction (y down)
  if (Math.hypot(dx, dy) < 1e-6) { dx = 0; dy = 1; }
  const n = Math.hypot(dx, dy); dx /= n; dy /= n;
  const cx = w / 2, cy = h / 2, m = 60;
  const k = Math.min(Math.abs((cx - m) / (dx || 1e-9)), Math.abs((cy - m - 40) / (dy || 1e-9)));
  const x = cx + dx * k, y = cy + dy * k;
  const ang = Math.atan2(dy, dx);
  ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
  ctx.fillStyle = '#ffd34d'; ctx.beginPath(); ctx.moveTo(18, 0); ctx.lineTo(-10, -12); ctx.lineTo(-10, 12); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.font = '12px ui-monospace, monospace'; ctx.fillStyle = '#ffd34d'; ctx.textAlign = 'center';
  ctx.fillText(label, Math.min(w - 90, Math.max(90, x - dx * 40)), y - dy * 40 - 16 * Math.sign(dy || 1));
}

// Debug handle for the console (and for automated tests).
window.radar = { state, update, setView, pick };
