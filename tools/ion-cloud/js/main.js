import * as THREE from 'three';
import { OrbitControls } from '../../../shared/vendor/OrbitControls.js';
import { loadCrystal } from './crystal.js';
import { Synth } from './synth.js';
import { Spectrum } from './spectrum.js';
import { Trail } from './trail.js';
import { formatScore } from '../../../shared/js/ioncloud-score.js';
import { attachSave } from '../../../shared/js/ion-save.js';

const $ = (id) => document.getElementById(id);

const DEFAULTS = {
  crystal: 'sphere', f0: 220, gamma: 1.0, tau: 3.0, delta: 0.0, K: 384,
  ripple: 1.5, kick: 'camera', mic: 'ears', volume: 0.5, lift: 0.5, sweep: false, rain: false,
};
let saver = null;        // record and save controls, js/ion-save.js
let modeWindow = null;   // [omegaLo, omegaHi] from the spectrum strip, or null
/** Per-student link: ?work=cc1-07&class=cc1&crystal=sphere&f0=220&gamma=1&tau=3&delta=0&lift=0.5&sphere=http://host:8787 */
const LINK = (() => {
  const q = new URLSearchParams(location.search), out = { work: '', cls: '', sphere: '', settings: {} };
  const tok = v => (v || '').trim().replace(/\s+/g, '-').slice(0, 64);
  out.work = tok(q.get('work')); out.cls = tok(q.get('class')); out.sphere = (q.get('sphere') || '').trim().replace(/\/+$/, '');
  if (q.get('crystal')) out.settings.crystal = q.get('crystal');
  for (const k of ['f0', 'gamma', 'tau', 'delta', 'lift', 'K']) if (q.has(k) && isFinite(+q.get(k))) out.settings[k] = k === 'K' ? parseInt(q.get(k), 10) : +q.get(k);
  return out;
})();
const MOTION_MODES = 16; // modes per event carried in the score's MOTION block
const NAMED_IONS = 24;   // ions a whole-crystal (named) kick counts as "used" in the score
let settings = { ...DEFAULTS };

// ---------- three.js scene ----------
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
renderer.setClearColor(0x05070d, 1);
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x05070d, 0.12);
const camera = new THREE.PerspectiveCamera(42, 1, 0.01, 100);
camera.position.set(0, 0.6, 3.2);
const controls = new OrbitControls(camera, canvas);
const trail = new Trail(renderer);
controls.enableDamping = true; controls.dampingFactor = 0.08;
controls.rotateSpeed = 0.7; controls.minDistance = 0.4; controls.maxDistance = 12;

function spriteTexture(ring) {
  const s = 64, c = document.createElement('canvas'); c.width = c.height = s;
  const g = c.getContext('2d');
  if (!ring) {
    const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.25, 'rgba(255,255,255,0.75)');
    grd.addColorStop(0.6, 'rgba(255,255,255,0.18)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, s, s);
  } else {
    g.strokeStyle = 'rgba(255,255,255,1)'; g.lineWidth = 5;
    g.beginPath(); g.arc(s / 2, s / 2, s / 2 - 5, 0, Math.PI * 2); g.stroke();
  }
  const t = new THREE.CanvasTexture(c); t.needsUpdate = true; return t;
}
const dotTex = spriteTexture(false), ringTex = spriteTexture(true);

let crystal = null, points = null, ears = null, earsIdx = [0, 0], earRows = [null, null];
let geomPos = null, geomCol = null, basePos = null;
const voices = [];            // visual voices: {idx, coef, t0}
const disp = { arr: null };
const synth = new Synth();
synth.onLoad = (d) => { $('audio-status').textContent = `audio: ${d.oscillators} oscillators in ${d.voices} voice${d.voices === 1 ? '' : 's'} · ${Math.round(d.load * 100)}% of the audio thread · budget ${d.budget}`; };
const spectrum = new Spectrum($('spectrum'));
spectrum.onGesture = () => { if (synth.ready) synth.resume(); else synth.init(); };
spectrum.onPick = (p) => exciteMode(p);
spectrum.onWindow = (w) => {
  modeWindow = w;
  if (!w || !crystal) { $('window-status').textContent = ''; return; }
  let n = 0; for (let p = 0; p < crystal.M; p++) if (crystal.omega[p] >= w[0] && crystal.omega[p] <= w[1]) n++;
  const m = mapping();
  $('window-status').textContent = `mode window ${(m.f0 * Math.pow(w[0], m.gamma)).toFixed(0)}–${(m.f0 * Math.pow(w[1], m.gamma)).toFixed(0)} Hz · ${n} modes · taps and strums play only these · double-click or Esc to clear`;
};
const flashes = [];           // tap flashes: {i, t0}

function mapping() {
  return { f0: settings.f0, gamma: settings.gamma, tau: settings.tau, delta: settings.delta, lift: settings.lift, omegaRef: crystal ? crystal.meta.omega_max : 1 };
}

async function setCrystal(name) {
  if (saver && saver.recording) await saver.stop();
  $('status').textContent = 'loading ' + name + ' …';
  const c = await loadCrystal(name);
  crystal = c; voices.length = 0; flashes.length = 0;
  if (points) { scene.remove(points); points.geometry.dispose(); }
  if (ears) { scene.remove(ears); ears.geometry.dispose(); }
  const N = c.N;
  basePos = c.pos; geomPos = new Float32Array(c.pos); geomCol = new Float32Array(N * 3);
  disp.arr = new Float32Array(N * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(geomPos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('color', new THREE.BufferAttribute(geomCol, 3).setUsage(THREE.DynamicDrawUsage));
  const mat = new THREE.PointsMaterial({ size: pointSize(c), map: dotTex, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
  points = new THREE.Points(geo, mat); scene.add(points);
  // ears: the two ions farthest apart along the crystal's longest axis
  earsIdx = c.extremes(longestAxis(c));
  earRows = earsIdx.map(m => c.micRow(m, [c.radial[3 * m], c.radial[3 * m + 1], c.radial[3 * m + 2]]));
  const eg = new THREE.BufferGeometry();
  const ep = new Float32Array(6);
  for (let k = 0; k < 2; k++) for (let d = 0; d < 3; d++) ep[3 * k + d] = c.pos[3 * earsIdx[k] + d];
  eg.setAttribute('position', new THREE.BufferAttribute(ep, 3));
  ears = new THREE.Points(eg, new THREE.PointsMaterial({ size: Math.max(0.05, pointSize(c) * 1.6), map: ringTex, color: 0xffd27a, transparent: true, depthWrite: false, sizeAttenuation: true }));
  ears.visible = settings.mic === 'ears'; scene.add(ears);
  spectrum.setCrystal(c); spectrum.setMapping(mapping());
  const m = c.meta;
  $('status').textContent = `${m.N} ions · β = ${m.beta} · ${m.zero_modes} zero mode${m.zero_modes === 1 ? '' : 's'} · band ${m.omega_min.toFixed(2)}–${m.omega_max.toFixed(2)} ω₀ · ${(1200 * Math.log2(m.omega_max / m.omega_min)).toFixed(0)} cents`;
  $('stat').textContent = 'tap the cloud';
  // look along x for the needle (its long axis is z), otherwise from slightly above the xy plane
  if (longestAxis(c) === 2 && c.meta.aspect_z > 2) camera.position.set(3.0, 0.7, 0.4);
  else camera.position.set(0, name === 'planar' ? 1.6 : 0.6, name === 'planar' ? 3.0 : 3.2);
  controls.target.set(0, 0, 0); controls.update();
}

function longestAxis(c) {
  let best = 0, bw = -1;
  for (let a = 0; a < 3; a++) { const [lo, hi] = c.extremes(a); const w = c.pos[3 * hi + a] - c.pos[3 * lo + a]; if (w > bw) { bw = w; best = a; } }
  return best;
}
function pointSize(c) {
  // median nearest-neighbour distance sets the dot size so dense crystals do not fuse into a blob
  const N = c.N, nn = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    let bd = Infinity;
    for (let j = 0; j < N; j++) { if (i === j) continue; const d = (c.pos[3*i]-c.pos[3*j])**2 + (c.pos[3*i+1]-c.pos[3*j+1])**2 + (c.pos[3*i+2]-c.pos[3*j+2])**2; if (d < bd) bd = d; }
    nn[i] = Math.sqrt(bd);
  }
  const sorted = Array.from(nn).sort((a, b) => a - b);
  return Math.min(0.1, Math.max(0.014, 1.4 * sorted[N >> 1]));
}

// ---------- tapping ----------
const tmpV = new THREE.Vector3();
function kickDirection(i) {
  const c = crystal;
  if (settings.kick === 'z') return [0, 0, 1];
  if (settings.kick === 'radial') return [c.radial[3 * i], c.radial[3 * i + 1], c.radial[3 * i + 2]];
  if (settings.kick === 'random') { const v = tmpV.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(); return [v.x, v.y, v.z]; }
  camera.getWorldDirection(tmpV); return [-tmpV.x, -tmpV.y, -tmpV.z];
}

function tap(i, dir) {
  if (!crystal) return;
  excite(crystal.project(i, dir), i, undefined, false, dir);
}

/** Named collective patterns from the chain literature, written as displacement fields over the whole crystal. */
const NAMED = {
  comz:      { label: 'centre of mass (z)', f: (p) => [0, 0, 1] },
  breathing: { label: 'breathing u = r',    f: (p) => [p[0], p[1], p[2]] },
  stretch:   { label: 'axial stretch u_z ∝ z', f: (p) => [0, 0, p[2]] },
  quad:      { label: 'quadrupole u = (x, y, −2z)', f: (p) => [p[0], p[1], -2 * p[2]] },
  egyptian:  { label: 'Egyptian u_z ∝ z² − ⟨z²⟩', f: (p, c) => [0, 0, p[2] * p[2] - c.z2] },
  rocking:   { label: 'rocking u_x ∝ z',    f: (p) => [p[2], 0, 0] },
};
function exciteNamed(key) {
  if (!crystal) return;
  const c = crystal, N = c.N, M = c.M;
  let z2 = 0; for (let i = 0; i < N; i++) z2 += c.pos[3 * i + 2] ** 2; z2 /= N;
  const u = new Float32Array(M);
  for (let i = 0; i < N; i++) { const v = NAMED[key].f([c.pos[3 * i], c.pos[3 * i + 1], c.pos[3 * i + 2]], { z2 }); u[3 * i] = v[0]; u[3 * i + 1] = v[1]; u[3 * i + 2] = v[2]; }
  let n = 0; for (let r = 0; r < M; r++) n += u[r] * u[r]; n = Math.sqrt(n) || 1;
  // a_p = u · v_p over the whole crystal
  const a = new Float32Array(M);
  for (let r = 0; r < M; r++) { const w = u[r] / n; if (w === 0) continue; const row = r * M; for (let p = 0; p < M; p++) a[p] += w * c.V[row + p]; }
  for (let p = 0; p < M; p++) a[p] *= c.cs[p] * c.liveMask[p];
  excite(a, -1, NAMED[key].label);
}

function exciteMode(p) {
  if (!crystal) return;
  const a = new Float32Array(crystal.M); a[p] = 1;
  excite(a, -1, `mode ${p} (${crystal.omega[p].toFixed(3)} ω₀)`, true);
}

/** The first tap also has to start the audio, which takes a moment. Hold it until then so that it is heard, and keep
 *  only the latest if there are more. If the audio is slow or fails, the ions still move. */
let held = null;
function excite(...kick) {
  if (synth.ready) { exciteNow(...kick); return; }
  const waiting = !!held; held = { kick, crystal };
  const started = synth.init();
  if (!waiting) Promise.race([started, new Promise(r => setTimeout(r, 1500))]).then(() => { const h = held; held = null; if (h.crystal === crystal) exciteNow(...h.kick); });
}

function exciteNow(a, i, label, ignoreWindow, dir) {
  const c = crystal, M = c.M;
  if (modeWindow && !ignoreWindow) { for (let p = 0; p < M; p++) if (c.omega[p] < modeWindow[0] || c.omega[p] > modeWindow[1]) a[p] = 0; }
  let micL, micR;
  if (settings.mic === 'tapped') { micL = micR = a; }
  else { micL = earRows[0]; micR = earRows[1]; }
  const gL = new Float32Array(M), gR = new Float32Array(M), w = new Float32Array(M);
  for (let p = 0; p < M; p++) { gL[p] = a[p] * micL[p]; gR[p] = a[p] * micR[p]; w[p] = Math.abs(gL[p]) + Math.abs(gR[p]); }
  const K = settings.K;
  const idxA = c.topK(w, K);
  if (!idxA.length) { $('stat').textContent = 'nothing in the mode window for that tap'; return; }
  const om = new Float32Array(idxA.length), sL = new Float32Array(idxA.length), sR = new Float32Array(idxA.length), sw = new Float32Array(idxA.length);
  for (let k = 0; k < idxA.length; k++) { const p = idxA[k]; om[k] = c.omega[p]; sL[k] = gL[p]; sR[k] = gR[p]; sw[k] = w[p]; }
  const played = synth.play(om, sL, sR, mapping());
  spectrum.excite(om, sw, performance.now());
  // visual voice: top modes by excitation amplitude regardless of microphones
  const idxV = c.topK(a, Math.min(K, Math.max(48, Math.round(160000 / c.N))));
  const coef = new Float32Array(idxV.length);
  for (let k = 0; k < idxV.length; k++) coef[k] = a[idxV[k]] * c.cs[idxV[k]];
  if (played) {
    // motion for the score: the 16 strongest modes, and for a whole-crystal kick the 24 ions they move most
    const nM = Math.min(MOTION_MODES, idxV.length), idxM = Array.from(idxV.slice(0, nM)), coefM = Array.from(coef.slice(0, nM));
    let used = i >= 0 ? [i] : [];
    if (i < 0) {
      const e = new Float64Array(c.N);
      for (let ii = 0; ii < c.N; ii++) for (let d = 0; d < 3; d++) { const row = (3 * ii + d) * M; let v = 0; for (let k = 0; k < nM; k++) v += coefM[k] * c.V[row + idxM[k]]; e[ii] += v * v; }
      used = Array.from(c.topK(e, NAMED_IONS));
    }
    recorder.add(i >= 0 ? 'tap' : 'named:' + (label || '').split(' ')[0].toLowerCase(), i, played, om, { dir: dir || [0, 0, 0], idxM, coefM, used });
  }
  voices.push({ idx: idxV, coef, t0: performance.now() });
  while (voices.length > 8) voices.shift();
  if (i >= 0) flashes.push({ i, t0: performance.now() });
  // stats
  let s2 = 0, s4 = 0, cents = 0;
  for (let p = 0; p < M; p++) { const q = a[p] * a[p]; s2 += q; s4 += q * q; }
  for (let p = 0; p < M; p++) if (a[p]) cents += (a[p] * a[p] / s2) * 1200 * Math.log2(c.omega[p] / c.meta.omega_min);
  const neff = s2 > 0 ? (s2 * s2) / s4 : 0;
  let who;
  if (i >= 0) { const r = Math.hypot(c.pos[3 * i], c.pos[3 * i + 1], c.pos[3 * i + 2]); who = `ion ${i} at r = ${r.toFixed(2)}`; }
  else {
    // for a named pattern, say which mode frequencies carry it
    const top = Array.from(c.topK(a, 3)).map(p => `${c.omega[p].toFixed(3)} ω₀`).join(', ');
    who = `${label} → strongest at ${top}`;
  }
  $('stat').textContent = `${who} · ${neff.toFixed(0)} effective modes · mean pitch ${cents.toFixed(0)} cents above band bottom · playing ${idxA.length}`;
}

/** Where the pointer ray meets the plane through the crystal centre that faces the camera, in crystal units. */
function pointerOnCrystalPlane(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  const nx = ((clientX - rect.left) / rect.width) * 2 - 1, ny = -((clientY - rect.top) / rect.height) * 2 + 1;
  const o = camera.position.clone(), d = new THREE.Vector3(nx, ny, 0.5).unproject(camera).sub(o).normalize();
  const n = camera.getWorldDirection(new THREE.Vector3());
  const den = d.dot(n); if (Math.abs(den) < 1e-6) return [0, 0, 0];
  const t = -o.dot(n) / den; const q = o.add(d.multiplyScalar(t));
  return [q.x, q.y, q.z];
}
function pickIon(clientX, clientY, radiusPx) {
  if (!crystal) return -1;
  const rect = canvas.getBoundingClientRect();
  const nx = ((clientX - rect.left) / rect.width) * 2 - 1, ny = -((clientY - rect.top) / rect.height) * 2 + 1;
  let best = -1, bd = Infinity;
  const r2 = (radiusPx / rect.width * 2) ** 2;
  for (let i = 0; i < crystal.N; i++) {
    tmpV.set(geomPos[3 * i], geomPos[3 * i + 1], geomPos[3 * i + 2]).project(camera);
    if (tmpV.z > 1) continue;
    const dx = tmpV.x - nx, dy = (tmpV.y - ny) * (rect.height / rect.width);
    const d = dx * dx + dy * dy + tmpV.z * 1e-4; // tiny depth tie-break toward the near side
    if (d < bd && dx * dx + dy * dy < r2) { bd = d; best = i; }
  }
  return best;
}

let downPos = null, lastSweepIon = -1, lastSweepT = 0;
canvas.addEventListener('pointerdown', (e) => { downPos = [e.clientX, e.clientY]; trail.begin(e.clientX, e.clientY); recorder.stroke('begin', e.clientX, e.clientY); if (synth.ready) synth.resume(); else synth.init(); });
canvas.addEventListener('pointermove', (e) => { if (e.buttons & 1) { trail.add(e.clientX, e.clientY); recorder.stroke('add', e.clientX, e.clientY); } });
window.addEventListener('pointerup', (e) => { trail.end(); recorder.stroke('end', e.clientX, e.clientY); });
window.addEventListener('pointercancel', (e) => { trail.end(); recorder.stroke('end', e.clientX, e.clientY); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && synth.ready) synth.resume(); });
canvas.addEventListener('pointerup', (e) => {
  if (!downPos) return;
  const moved = Math.hypot(e.clientX - downPos[0], e.clientY - downPos[1]);
  downPos = null;
  if (moved > 6 || settings.sweep) return;
  const i = pickIon(e.clientX, e.clientY, 28);
  if (i >= 0) tap(i, kickDirection(i));
});
canvas.addEventListener('pointermove', (e) => {
  if (!settings.sweep || !(e.buttons & 1)) return;
  const now = performance.now();
  if (now - lastSweepT < 45) return;
  const i = pickIon(e.clientX, e.clientY, 22);
  if (i >= 0 && i !== lastSweepIon) { lastSweepIon = i; lastSweepT = now; tap(i, kickDirection(i)); }
});
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape') spectrum.clearWindow();
  if (e.code === 'Space' && crystal) { e.preventDefault(); if (synth.ready) synth.resume(); else synth.init(); const i = Math.floor(Math.random() * crystal.N); tap(i, kickDirection(i)); }
});

let rainTimer = null;
function setRain(on) {
  if (rainTimer) { clearInterval(rainTimer); rainTimer = null; }
  if (on) rainTimer = setInterval(() => { if (crystal && synth.ready) { const i = Math.floor(Math.random() * crystal.N); tap(i, kickDirection(i)); } }, 700);
}

// ---------- recording ----------
// A performance is the list of what was actually played: for each event, its time and the mapped modes
// (frequency, decay rate, stereo gains), in loudness order. That is enough for any synth to replay it.
const recorder = {
  on: false, t0: 0, events: [], strokes: [], meta: null, ions: new Set(), camera: null, ears: [-1, -1],
  start() {
    this.on = true; this.t0 = performance.now(); this.events = []; this.strokes = []; this.ions = new Set();
    this.meta = { ...settings, N: crystal ? crystal.N : 0, beta: crystal ? crystal.meta.beta : 0 };
    this.camera = { p: camera.position.toArray(), t: controls.target.toArray(), u: camera.up.toArray(), fov: camera.fov, aspect: camera.aspect };
    this.ears = settings.mic === 'ears' ? [earsIdx[0], earsIdx[1]] : [-1, -1];
    if (settings.mic === 'ears') { this.ions.add(earsIdx[0]); this.ions.add(earsIdx[1]); }
    this.show();
  },
  stop() { this.on = false; this.show(); },
  add(kind, ion, played, omega, extra) {
    if (!this.on) return;
    const ev = { t: (performance.now() - this.t0) / 1000, kind, ion, played, omega: omega.slice(0, played.freq.length), kick: extra.dir, idxM: extra.idxM, coefM: extra.coefM, map: mapping() };
    for (const u of extra.used) this.ions.add(u);
    this.events.push(ev);
    this.show();
  },
  /** Pointer strokes are recorded as fractions of the canvas so a replay survives a resize. */
  stroke(phase, x, y) {
    if (!this.on) return;
    const t = (performance.now() - this.t0) / 1000, w = canvas.clientWidth || 1, h = canvas.clientHeight || 1;
    const pt = () => { const q = pointerOnCrystalPlane(x, y), ion = pickIon(x, y, 14); if (ion >= 0) this.ions.add(ion); return [t, x / w, y / h, q[0], q[1], q[2], ion]; };
    if (phase === 'begin') this.strokes.push({ pts: [pt()], end: -1 });
    else if (this.strokes.length) {
      const st = this.strokes[this.strokes.length - 1];
      if (phase === 'add') st.pts.push(pt());
      else if (st.end < 0) { st.end = t; if (st.pts.length < 2) this.strokes.pop(); }   // a plain tap is not a stroke
    }
  },
  duration() {
    let d = this.events.length ? this.events[this.events.length - 1].t : 0;
    for (const st of this.strokes) d = Math.max(d, st.end >= 0 ? st.end : st.pts[st.pts.length - 1][0]);
    return d;
  },
  show() {
    const n = this.events.length, ns = this.strokes.length, sTxt = ns ? ` · ${ns} stroke${ns === 1 ? '' : 's'}` : '';
    $('rec-status').textContent = this.on ? `recording · ${n} event${n === 1 ? '' : 's'}${sTxt} · ${this.duration().toFixed(1)} s`
      : (n || ns) ? `${n} event${n === 1 ? '' : 's'}${sTxt} · ${this.duration().toFixed(1)} s · ${(this.text(exportModes()).length / 1024).toFixed(0)} KB as text` : 'nothing recorded yet';
    for (const id of ['rec-copy', 'rec-show', 'rec-share', 'rec-send']) $(id).disabled = this.on || !n;
    $('rec-replay').disabled = this.on || !(n || ns);
  },
  /** IONCLOUD 2 text score. Blocks after the header each start with a count so a reader can skip them. */
  score(maxModes) {
    const m = this.meta || settings, c = crystal, sameCrystal = !!c && c.meta.name === m.crystal && c.N === m.N;
    const ions = Array.from(this.ions).filter(i => i >= 0 && (!c || i < c.N)).sort((a, b) => a - b);
    const cam = this.camera || { p: camera.position.toArray(), t: controls.target.toArray(), u: camera.up.toArray(), fov: camera.fov, aspect: camera.aspect };
    return {
      header: { crystal: m.crystal, N: m.N || 0, beta: m.beta || 0, f0: m.f0, gamma: m.gamma, tau: m.tau, delta: m.delta, lift: m.lift },
      work: LINK.work ? { id: LINK.work, cls: LINK.cls || '-' } : null,
      camera: { position: cam.p, target: cam.t, up: cam.u, fov: cam.fov, aspect: cam.aspect }, ears: this.ears,
      ions: sameCrystal ? ions.map(i => ({ index: i, xyz: [c.pos[3 * i], c.pos[3 * i + 1], c.pos[3 * i + 2]] })) : [],
      // each event keeps the settings it was played with, so a slider moved while recording is remembered
      events: this.events.map(e => ({ t: e.t, kind: e.kind, ion: e.ion, kick: e.kick, voice: -1, glide: 0, hold: -1, map: e.map,
        modes: Array.from({ length: Math.min(e.played.freq.length, maxModes) }, (_, k) => ({ freq: e.played.freq[k], rate: e.played.rate[k], gL: e.played.gL[k], gR: e.played.gR[k] })) })),
      // drawing strokes: canvas fractions, the point on the view plane through the crystal centre, the ion under the pointer
      strokes: this.strokes.map(st => ({ tEnd: st.end >= 0 ? st.end : st.pts[st.pts.length - 1][0], pts: st.pts.map(([t, u, v, x, y, z, ion]) => ({ t, u, v, xyz: [x, y, z], ion })) })),
      // motion: for each event's strongest modes, the displacement of every listed ion (dimensionless, unit = max radius)
      motion: sameCrystal && ions.length ? this.events.map((e, event) => ({ event, modes: e.idxM.map((p, k) => ({ freq: e.map.f0 * Math.pow(c.omega[p], e.map.gamma), disp: ions.flatMap(i => [0, 1, 2].map(d => e.coefM[k] * c.V[(3 * i + d) * c.M + p])) })) })) : [],
      omegaRef: this.events.length ? this.events[0].map.omegaRef : null, source: { tool: 'ion-cloud', info: {} },
    };
  },
  text(maxModes) { return formatScore(this.score(maxModes)); },
  replayTimers: [],
  replay() {
    this.replayTimers.forEach(clearTimeout); this.replayTimers = [];
    for (const st of this.strokes) {
      st.pts.forEach(([t, fx, fy], k) => this.replayTimers.push(setTimeout(() => {
        const x = fx * canvas.clientWidth, y = fy * canvas.clientHeight;
        if (k === 0) trail.begin(x, y); else trail.add(x, y);
      }, t * 1000)));
      const tEnd = st.end >= 0 ? st.end : st.pts[st.pts.length - 1][0];
      this.replayTimers.push(setTimeout(() => trail.end(), tEnd * 1000 + 1));
    }
    for (const e of this.events) {
      this.replayTimers.push(setTimeout(() => {
        synth.playRaw(e.played);
        spectrum.excite(e.omega, e.played.gL.map((g, k) => Math.abs(g) + Math.abs(e.played.gR[k])), performance.now());
        if (e.ion >= 0 && crystal) { const dir = kickDirection(e.ion); const a = crystal.project(e.ion, dir); const idxV = crystal.topK(a, Math.max(48, Math.round(160000 / crystal.N))); const coef = new Float32Array(idxV.length); for (let k = 0; k < idxV.length; k++) coef[k] = a[idxV[k]] * crystal.cs[idxV[k]]; voices.push({ idx: idxV, coef, t0: performance.now() }); flashes.push({ i: e.ion, t0: performance.now() }); }
      }, e.t * 1000));
    }
  },
};
function exportModes() { return parseInt($('rec-modes').value, 10) || 1e9; }
function scoreFileName() { return `${LINK.work || 'performance'}.ioncloud.txt`; }
async function shareScore(btn) {
  const text = recorder.text(exportModes()), old = btn.textContent;
  try {
    const file = new File([text], scoreFileName(), { type: 'text/plain' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: scoreFileName() });
    else if (navigator.share) await navigator.share({ title: scoreFileName(), text });
    else throw new Error('no share');
    btn.textContent = 'Shared';
  } catch (e) { if (e && e.name === 'AbortError') return; await copyText(text, btn); return; }
  setTimeout(() => { btn.textContent = old; }, 1800);
}
async function sendScore(btn) {
  const base = ($('relay-url').value || '').trim().replace(/\/+$/, '');
  const status = $('send-status');
  if (!base) { status.textContent = 'enter the sphere address first, e.g. http://192.168.1.10:8787'; return; }
  if (location.protocol === 'https:' && /^http:\/\/(?!localhost|127\.0\.0\.1)/.test(base)) {
    status.textContent = 'this page is https, so the browser will refuse a plain http sphere on another machine: open Ion Cloud from the sphere laptop\'s own address instead (the relay serves it), or give the relay https.';
  }
  const old = btn.textContent; btn.textContent = 'Sending…'; btn.disabled = true;
  try {
    const r = await fetch(base + '/score', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ work: LINK.work || 'anonymous-' + Math.random().toString(36).slice(2, 8), class: LINK.cls || '-', crystal: (recorder.meta || settings).crystal, score: recorder.text(exportModes()) }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || r.status);
    status.textContent = `sent as ${j.work} · the sphere now holds ${j.count} score${j.count === 1 ? '' : 's'}`;
    btn.textContent = 'Sent';
  } catch (e) { status.textContent = 'send failed: ' + (e.message || e); btn.textContent = 'Send failed'; }
  btn.disabled = false; setTimeout(() => { btn.textContent = old; }, 1800);
}
async function copyText(text, btn) {
  const old = btn.textContent;
  try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied'; }
  catch (_) { $('rec-text').value = text; $('rec-text').hidden = false; $('rec-text').select(); btn.textContent = 'Select and copy below'; }
  setTimeout(() => { btn.textContent = old; }, 1800);
}

// ---------- animation ----------
const VIS_RATE = 2 * Math.PI * 0.6; // one trap period = 1/0.6 s on screen
function animate() {
  requestAnimationFrame(animate);
  controls.update();
  if (crystal) {
    const now = performance.now(), N = crystal.N, M = crystal.M, V = crystal.V;
    const d = disp.arr; d.fill(0);
    const tauVis = Math.max(1.5, settings.tau);
    for (let vi = voices.length - 1; vi >= 0; vi--) {
      const v = voices[vi];
      const t = (now - v.t0) / 1000;
      const env = Math.exp(-t / tauVis);
      if (env < 0.01) { voices.splice(vi, 1); continue; }
      const K = v.idx.length, cw = new Float32Array(K);
      for (let k = 0; k < K; k++) cw[k] = v.coef[k] * Math.sin(crystal.omega[v.idx[k]] * VIS_RATE * t) * env;
      const A = 0.09 * settings.ripple;
      for (let r = 0; r < 3 * N; r++) {
        const row = r * M; let s = 0;
        for (let k = 0; k < K; k++) s += cw[k] * V[row + v.idx[k]];
        d[r] += s * A;
      }
    }
    for (let i = 0; i < N; i++) {
      const dx = d[3 * i], dy = d[3 * i + 1], dz = d[3 * i + 2];
      geomPos[3 * i] = basePos[3 * i] + dx; geomPos[3 * i + 1] = basePos[3 * i + 1] + dy; geomPos[3 * i + 2] = basePos[3 * i + 2] + dz;
      const mag = Math.min(1, Math.hypot(dx, dy, dz) * 14);
      // cool resting colour, warming toward white-gold with motion
      geomCol[3 * i] = 0.22 + 0.78 * mag; geomCol[3 * i + 1] = 0.36 + 0.5 * mag; geomCol[3 * i + 2] = 0.62 + 0.15 * mag;
    }
    for (let fi = flashes.length - 1; fi >= 0; fi--) {
      const f = flashes[fi], age = (now - f.t0) / 1000;
      if (age > 0.6) { flashes.splice(fi, 1); continue; }
      const g = 1 - age / 0.6; const i = f.i;
      geomCol[3 * i] = Math.min(1, geomCol[3 * i] + g); geomCol[3 * i + 1] = Math.min(1, geomCol[3 * i + 1] + g * 0.9); geomCol[3 * i + 2] = Math.min(1, geomCol[3 * i + 2] + g * 0.6);
    }
    points.geometry.attributes.position.needsUpdate = true;
    points.geometry.attributes.color.needsUpdate = true;
    spectrum.draw(now);
  }
  renderer.render(scene, camera);
  trail.render();
  if (saver) saver.frame();
}

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  const panelW = (!document.body.classList.contains('panel-hidden') && w > 720) ? $('panel').offsetWidth : 0;
  if (panelW > 0) { camera.aspect = (w + panelW) / h; camera.setViewOffset(w + panelW, h, 0, 0, w, h); }
  else { camera.clearViewOffset(); camera.aspect = w / h; }
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

// ---------- UI ----------
const fmt = { lift: v => (+v).toFixed(2), f0: v => `${Math.round(v)} Hz`, gamma: v => `ω^${(+v).toFixed(2)}`, tau: v => `${(+v).toFixed(1)} s`, delta: v => (+v).toFixed(2), K: v => `${v}`, ripple: v => `×${(+v).toFixed(1)}`, volume: v => `${Math.round(v * 100)}%` };
function bindSlider(id, key, parse = parseFloat) {
  const el = $(id), out = $(id + '-out');
  const show = () => { out.textContent = fmt[key](settings[key]); };
  el.value = settings[key]; show();
  el.addEventListener('input', () => { settings[key] = parse(el.value); show(); onSettings(); });
}
function onSettings() {
  spectrum.setMapping(mapping());
  synth.setMaster(settings.volume);
  if (ears) ears.visible = settings.mic === 'ears';
  controls.enabled = !settings.sweep;
  snapshot();
}
function snapshot() { try { window.claude?.hot?.snapshot?.(() => settings); } catch (_) { /* no-op */ } }

function buildUI() {
  bindSlider('f0', 'f0'); bindSlider('gamma', 'gamma'); bindSlider('tau', 'tau'); bindSlider('delta', 'delta');
  bindSlider('K', 'K', v => parseInt(v, 10)); bindSlider('ripple', 'ripple'); bindSlider('volume', 'volume'); bindSlider('lift', 'lift');
  $('crystal').value = settings.crystal;
  $('crystal').addEventListener('change', async () => { settings.crystal = $('crystal').value; snapshot(); await setCrystal(settings.crystal); });
  $('kick').value = settings.kick; $('kick').addEventListener('change', () => { settings.kick = $('kick').value; onSettings(); });
  $('mic').value = settings.mic; $('mic').addEventListener('change', () => { settings.mic = $('mic').value; onSettings(); });
  $('sweep').checked = settings.sweep; $('sweep').addEventListener('change', () => { settings.sweep = $('sweep').checked; onSettings(); });
  $('rain').checked = settings.rain; $('rain').addEventListener('change', () => { settings.rain = $('rain').checked; synth.init(); setRain(settings.rain); onSettings(); });
  $('reset').addEventListener('click', () => { const c = settings.crystal; settings = { ...DEFAULTS, crystal: c }; setRain(settings.rain); buildValues(); onSettings(); });
  $('toggle-panel').addEventListener('click', () => { document.body.classList.toggle('panel-hidden'); resize(); setTimeout(resize, 280); });
  $('silence').addEventListener('click', () => { synth.clear(); voices.length = 0; });
  document.querySelectorAll('[data-named]').forEach(b => b.addEventListener('click', async () => { await synth.init(); exciteNamed(b.dataset.named); }));
  saver = attachSave({
    into: $('save'), name: LINK.work || 'ion-cloud', background: '#05070d', canvases: () => [canvas], ownFrames: true, maxSeconds: 600,
    async ready() { return await synth.init() ? { ctx: synth.ctx, heard: synth.node } : null; },
    begin: () => recorder.start(), end: () => recorder.stop(), score: () => recorder.score(exportModes()),
  });
  $('rec-replay').addEventListener('click', async () => { await synth.init(); recorder.replay(); });
  $('rec-copy').addEventListener('click', () => copyText(recorder.text(exportModes()), $('rec-copy')));
  $('rec-show').addEventListener('click', () => { const t = $('rec-text'); t.hidden = !t.hidden; if (!t.hidden) t.value = recorder.text(exportModes()); });
  $('rec-modes').addEventListener('change', () => { recorder.show(); if (!$('rec-text').hidden) $('rec-text').value = recorder.text(exportModes()); });
  $('rec-script').addEventListener('click', async () => { const src = await fetch('chuck/ioncloud_replay.ck').then(r => r.text()); copyText(src, $('rec-script')); });
  $('rec-share').addEventListener('click', () => shareScore($('rec-share')));
  $('rec-send').addEventListener('click', () => sendScore($('rec-send')));
  $('relay-url').value = LINK.sphere;
  if (location.protocol === 'https:' && !LINK.sphere) for (const e of [$('relay-url').closest('label'), $('rec-send'), $('work-id'), $('send-how')]) e.style.display = 'none';   // a website can't send to a laptop in the room; students save the file and hand it in
  $('work-id').textContent = LINK.work ? `${LINK.work}${LINK.cls ? ' · class ' + LINK.cls : ''}` : 'no work id in this link: the score will be anonymous';
  recorder.show();
}
function buildValues() {
  for (const k of ['f0', 'gamma', 'tau', 'delta', 'K', 'ripple', 'volume', 'lift']) { $(k).value = settings[k]; $(k + '-out').textContent = fmt[k](settings[k]); }
  $('kick').value = settings.kick; $('mic').value = settings.mic; $('sweep').checked = settings.sweep; $('rain').checked = settings.rain;
}

async function start(saved) {
  if (saved && typeof saved === 'object' && 'f0' in saved) settings = { ...DEFAULTS, ...saved, rain: false };
  if (Object.keys(LINK.settings).length) settings = { ...settings, ...LINK.settings };   // the class trap from the link wins
  if (window.innerWidth < 720) document.body.classList.add('panel-hidden');
  buildUI(); resize(); onSettings();
  animate();
  try { await setCrystal(settings.crystal); } catch (err) { $('status').textContent = 'failed to load crystal: ' + err.message; console.error(err); }
}
if (window.claude?.hot?.ready) window.claude.hot.ready(start); else start(window.claude?.hot?.data ?? {});
