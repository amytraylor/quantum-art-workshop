// sphere-sound.js: the sound engine of the collective sphere. One placed voice per student work.
//
//   import { SphereSound } from './sphere-sound.js';
//   const sound = await SphereSound.start({ listener: 'inside' });          // from a click
//   sound.setPlate('cc1', { N: 12, alpha: 8.5, f0: 220 });                   // once per class: solves the chain's modes
//   const io = sound.addWork({ id: 'cc1-07', class: 'cc1', kind: 'p5', gain: 0.8 });   // io.ctx, io.out (mono), io.clock()
//   sound.tone('cc1-03', { ion: 2 });                                       // an ion-mode tone for a work with no sound
//   sound.playScore('cc1-05', scoreText, { loop: true });                   // an IONCLOUD recording, its own L/R kept
//   sound.tune('cc1-05', { f0: 110, tau: 8 });                              // change it live, ringing notes included (also gamma, delta, lift)
//   sound.setListener({ position: [0,0,0], forward: [0,0,-1], up: [0,1,0] }); // every frame
//   sound.place([{ id: 'cc1-07', xyz: [x, y, z], speed: 0.4, gain: 1 }, …]); // every frame
//   sound.solo(id); sound.mute(id, true); sound.stats(); sound.stop();
//
// Frame: right-handed, Y up, listener forward along -Z by default. Units are whatever the host uses; the
// distance model is inverse with reference distance 1, so put plates about 1 to 4 units from the listener.
//
// Placement: every work has a pair of PannerNodes (left and right of its position, a plate's width apart) so a
// stereo recording keeps its own image while being placed. The works nearest the listener's gaze use HRTF; the
// rest use equal-power panning, which is far cheaper. Air: a band of noise per work that swells with the work's
// speed, lifted from the patched spatial-listening engine. Room: one shared convolver with a synthetic tail.
// Loudness matching: a slow per-work gain that pulls each work's RMS toward one target. Master: a compressor and
// a soft clipper. Sines come from the Ion Cloud modal bank (../js/worklet.js), one bank per sounding work, each
// with its own oscillator budget set by distance from the gaze.
import { parseScore, shiftOf, scoreLength } from '../js/ioncloud-score.js';

const WORKLET_URL = new URL('../js/worklet.js', import.meta.url);
const v3 = (a) => [a[0] || 0, a[1] || 0, a[2] || 0];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const norm = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// ---------- the linear chain, after James (1998): equilibrium, axial modes, transverse modes ----------
/** Equilibrium positions of N ions on a line, in units of (e²/4πε₀ m ω_z²)^(1/3). Newton's method. */
export function chainEquilibrium(N) {
  const u = new Float64Array(N);
  for (let m = 0; m < N; m++) u[m] = (m - (N - 1) / 2) * 1.2 * Math.pow(N, -0.2) * 2.0 / Math.max(1, Math.pow(N, 0.56) / 2); // rough start
  for (let m = 0; m < N; m++) u[m] = (m - (N - 1) / 2) * 1.6 / Math.pow(N, 0.25);
  for (let it = 0; it < 60; it++) {
    const g = new Float64Array(N), H = axialHessian(u);
    for (let m = 0; m < N; m++) { let s = u[m]; for (let n = 0; n < N; n++) if (n !== m) { const d = u[m] - u[n]; s -= Math.sign(d) / (d * d); } g[m] = s; }
    const step = solve(H, g); let mx = 0;
    for (let m = 0; m < N; m++) { u[m] -= step[m]; mx = Math.max(mx, Math.abs(step[m])); }
    if (mx < 1e-12) break;
  }
  return u;
}
export function axialHessian(u) {
  const N = u.length, A = Array.from({ length: N }, () => new Float64Array(N));
  for (let m = 0; m < N; m++) { let d = 1; for (let p = 0; p < N; p++) if (p !== m) { const r = Math.abs(u[m] - u[p]); d += 2 / (r * r * r); A[m][p] = -2 / (r * r * r); } A[m][m] = d; }
  return A;
}
function solve(A, b) { // Gaussian elimination, small N
  const N = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < N; c++) {
    let p = c; for (let r = c + 1; r < N; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < N; r++) { const f = M[r][c] / M[c][c]; for (let k = c; k <= N; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Float64Array(N);
  for (let r = N - 1; r >= 0; r--) { let s = M[r][N]; for (let k = r + 1; k < N; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; }
  return x;
}
/** Eigen-decomposition of a small symmetric matrix by Jacobi rotations: { values (ascending), vectors[p][i] }. */
export function eigSym(A) {
  const N = A.length, a = A.map(r => Float64Array.from(r)), V = Array.from({ length: N }, (_, i) => { const r = new Float64Array(N); r[i] = 1; return r; });
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0; for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) off += a[i][j] * a[i][j];
    if (off < 1e-22) break;
    for (let p = 0; p < N; p++) for (let q = p + 1; q < N; q++) {
      if (Math.abs(a[p][q]) < 1e-300) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < N; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
      for (let k = 0; k < N; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
      for (let k = 0; k < N; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; }
    }
  }
  const order = Array.from({ length: N }, (_, i) => i).sort((i, j) => a[i][i] - a[j][j]);
  return { values: order.map(i => a[i][i]), vectors: order.map(i => Float64Array.from({ length: N }, (_, k) => V[k][i])) };
}
/** Modes of an N-ion chain at sideways strength alpha = ω_x/ω_z. Frequencies in units of ω_z. */
export function chainModes(N, alpha) {
  const u = chainEquilibrium(N), { values: mu, vectors } = eigSym(axialHessian(u));
  const axial = mu.map(Math.sqrt), alphaCritical = Math.sqrt((mu[N - 1] - 1) / 2);
  const transverse = alpha ? mu.map(m => { const t = alpha * alpha - (m - 1) / 2; return t > 0 ? Math.sqrt(t) : 0; }) : null;
  return { N, alpha, u: Array.from(u), axial, transverse, vectors, alphaCritical };
}

// ---------- the engine ----------
export class SphereSound {
  static async start(opts = {}) {
    const s = new SphereSound(opts);
    await s._init();
    return s;
  }
  constructor(opts) {
    this.opts = { listener: 'inside', f0: 110, hrtfCount: 16, air: 0.45, room: 0.3, match: true, width: 0.12, harmonics: true, nearBudget: 512, farBudget: 128, ...opts };
    this.works = new Map(); this.plates = new Map(); this.soloId = null; this.ready = false;
    this.listener = { position: [0, 0, 0], forward: [0, 0, -1], up: [0, 1, 0] };
    this._loads = new Map();
  }
  async _init() {
    const ctx = this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    if (ctx.state === 'suspended') await ctx.resume();
    await ctx.audioWorklet.addModule(WORKLET_URL);
    // master chain
    this.masterIn = ctx.createGain(); this.masterIn.gain.value = 1;
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -12; comp.knee.value = 6; comp.ratio.value = 12; comp.attack.value = 0.003; comp.release.value = 0.15;
    const clip = ctx.createWaveShaper(); const curve = new Float32Array(1025); for (let i = 0; i <= 1024; i++) { const x = (i / 512 - 1) * 2; curve[i] = Math.tanh(x); } clip.curve = curve; clip.oversample = '2x';
    this.masterOut = ctx.createGain(); this.masterOut.gain.value = 0.8;
    this.masterIn.connect(comp); comp.connect(clip); clip.connect(this.masterOut); this.masterOut.connect(ctx.destination);
    // room
    this.roomIn = ctx.createGain(); const conv = ctx.createConvolver(); conv.buffer = this._roomIR(1.6); this.roomOut = ctx.createGain(); this.roomOut.gain.value = this.opts.room * 0.6;
    this.roomIn.connect(conv); conv.connect(this.roomOut); this.roomOut.connect(this.masterIn);
    // shared noise for Air
    this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); const d = this.noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // listener
    const L = ctx.listener; this._setListenerNow();
    // iOS: keep a silent media element playing so the ringer switch does not mute the speaker
    try { const a = document.createElement('audio'); a.setAttribute('playsinline', ''); a.loop = true; a.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA='; const p = a.play(); if (p && p.catch) p.catch(() => {}); this.media = a; } catch (_) { /* no-op */ }
    this.ready = true;
    this._matchTimer = setInterval(() => this._matchLoudness(), 300);
  }
  _roomIR(sec) { const ctx = this.ctx, n = Math.round(ctx.sampleRate * sec), b = ctx.createBuffer(2, n, ctx.sampleRate); for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3) * 0.5; } return b; }

  /** Solve one class's chain. alpha defaults to 1.3 × the zigzag threshold, so the softest transverse mode stays audible. */
  setPlate(classId, { N, alpha, f0, tau = 4 } = {}) {
    const first = chainModes(N, 0);
    const a = alpha || 1.3 * first.alphaCritical;
    const modes = chainModes(N, a);
    const plate = { id: classId, N, alpha: a, f0: f0 || this.opts.f0, tau, modes, hz: { axial: modes.axial.map(w => (f0 || this.opts.f0) * w), transverse: modes.transverse.map(w => (f0 || this.opts.f0) * w) } };
    this.plates.set(classId, plate);
    return plate;
  }

  /** Register a work. Returns io: { id, ctx, out (mono GainNode), outL, outR (stereo), clock() }. */
  addWork(work) {
    const ctx = this.ctx, id = work.id;
    if (this.works.has(id)) return this.works.get(id).io;
    const w = { id, work, gainBase: work.gain ?? 1, match: 1, muted: false, position: [0, 0, 2], speed: 0, hrtf: false };
    w.inM = ctx.createGain(); w.inL = ctx.createGain(); w.inR = ctx.createGain();
    w.gain = ctx.createGain(); w.gain.gain.value = w.gainBase;
    w.pL = this._panner(); w.pR = this._panner();
    w.busL = ctx.createGain(); w.busR = ctx.createGain();
    w.inM.gain.value = 0.707; w.inM.connect(w.busL); w.inM.connect(w.busR);
    w.inL.connect(w.busL); w.inR.connect(w.busR);
    // loudness-matched gain sits on both channels, then placement
    w.gL = ctx.createGain(); w.gR = ctx.createGain();
    w.busL.connect(w.gL); w.busR.connect(w.gR); w.gL.connect(w.pL); w.gR.connect(w.pR);
    w.pL.connect(this.masterIn); w.pR.connect(this.masterIn);
    // room send
    w.room = ctx.createGain(); w.room.gain.value = 0.35; w.gL.connect(w.room); w.gR.connect(w.room); w.room.connect(this.roomIn);
    // air: a band of noise that swells with speed
    w.noise = ctx.createBufferSource(); w.noise.buffer = this.noiseBuf; w.noise.loop = true;
    w.band = ctx.createBiquadFilter(); w.band.type = 'bandpass'; w.band.frequency.value = 1800 * Math.pow(1.12, this.works.size % 12); w.band.Q.value = 0.9;
    w.air = ctx.createGain(); w.air.gain.value = 0; w.noise.connect(w.band); w.band.connect(w.air); w.air.connect(w.gL); w.air.connect(w.gR); w.noise.start(ctx.currentTime, Math.random() * 1.9);
    // meter for loudness matching
    w.meter = ctx.createAnalyser(); w.meter.fftSize = 1024; w.busL.connect(w.meter); w.meterBuf = new Float32Array(1024);
    w.io = { id, ctx, out: w.inM, outL: w.inL, outR: w.inR, clock: () => ctx.currentTime };
    w.timers = []; w.bank = null;
    this.works.set(id, w);
    this._applyGain(w);
    return w.io;
  }
  _panner() {
    const p = this.ctx.createPanner(); p.panningModel = 'equalpower'; p.distanceModel = 'inverse'; p.refDistance = 1; p.rolloffFactor = 1; p.maxDistance = 100;
    p.coneInnerAngle = 360; p.coneOuterAngle = 360; return p;
  }
  _bank(w, budget) {
    if (w.bank) return w.bank;
    const node = new AudioWorkletNode(this.ctx, 'modal-bank', { outputChannelCount: [2] });
    const split = this.ctx.createChannelSplitter(2); node.connect(split); split.connect(w.inL, 0); split.connect(w.inR, 1);
    node.port.postMessage({ type: 'master', value: 1 }); node.port.postMessage({ type: 'budget', value: budget || this.opts.nearBudget });
    node.port.onmessage = (e) => { if (e.data.type === 'load') this._loads.set(w.id, e.data); };
    w.bank = node; return node;
  }
  removeWork(id) {
    const w = this.works.get(id); if (!w) return;
    this._stopTimers(w);
    for (const n of [w.inM, w.inL, w.inR, w.busL, w.busR, w.gL, w.gR, w.pL, w.pR, w.room, w.air, w.band, w.meter]) try { n.disconnect(); } catch (_) { /* no-op */ }
    try { w.noise.stop(); } catch (_) { /* no-op */ }
    if (w.bank) { w.bank.port.postMessage({ type: 'clear' }); try { w.bank.disconnect(); } catch (_) { /* no-op */ } }
    this.works.delete(id); this._loads.delete(id);
  }

  /** An ion-mode tone for a work with no sound of its own: the chain's axial modes as heard at one ion, re-kicked gently. */
  tone(id, { plate, ion = 0, level = 0.5, set = 'axial', period = 4 } = {}) {
    const w = this.works.get(id); if (!w) throw new Error('unknown work ' + id);
    const pl = this.plates.get(plate || w.work.class); if (!pl) throw new Error('no plate for ' + (plate || w.work.class) + ': call setPlate first');
    this._stopTimers(w);
    const { modes, hz, tau } = pl, N = pl.N, k = Math.max(0, Math.min(N - 1, ion));
    const freqs = [], gains = [];
    const add = (f, g) => { if (f > 20 && f < 12000 && g > 1e-4) { freqs.push(f); gains.push(g); if (this.opts.harmonics) { freqs.push(2 * f); gains.push(g * 0.3); freqs.push(3 * f); gains.push(g * 0.12); } } };
    for (let p = 0; p < N; p++) { const g = Math.abs(modes.vectors[p][k]); add(hz.axial[p], g); if (set === 'both' && hz.transverse) add(hz.transverse[p], g * 0.7); }
    const e = Math.sqrt(gains.reduce((s, g) => s + g * g, 0)) || 1, scale = 0.25 * level / e;
    const detune = Math.pow(2, ((this.works.size % 7) - 3) * 3 / 1200);   // a few cents per work, so works never fuse
    const payload = { type: 'voice', freq: freqs.map(f => f * detune), rate: freqs.map(() => 1 / tau), gL: gains.map(g => g * scale), gR: gains.map(g => g * scale) };
    const bank = this._bank(w);
    const kick = () => { if (!this.works.has(id)) return; bank.port.postMessage(payload); w.timers.push(setTimeout(kick, (period * (0.7 + 0.6 * Math.random())) * 1000)); };
    w.timers.push(setTimeout(kick, Math.random() * period * 1000));
    w.toneInfo = { ion: k, freqs: freqs.length };
    return w.toneInfo;
  }

  /** Play an IONCLOUD recording through the work's bank, keeping its own left-right image. */
  playScore(id, textOrScore, { loop = false, modesPerEvent = 128 } = {}) {
    const w = this.works.get(id); if (!w) throw new Error('unknown work ' + id);
    const score = typeof textOrScore === 'string' ? parseScore(textOrScore) : textOrScore;
    this._stopTimers(w);
    const bank = this._bank(w);
    w.score = score; w.shift = shiftOf(score.header, w.tuning);
    bank.port.postMessage({ type: 'tune', shift: w.shift });
    const run = () => {
      if (!this.works.has(id)) return;
      const t0 = performance.now();
      bank.port.postMessage({ type: 'release' });
      for (const ev of score.events) {
        const m = ev.modes.slice(0, modesPerEvent);
        const payload = { type: 'voice', freq: m.map(x => x.freq), rate: m.map(x => x.rate), gL: m.map(x => x.gL), gR: m.map(x => x.gR), id: ev.voice, glide: ev.glide, hold: ev.hold, map: ev.map, omegaRef: score.omegaRef };
        w.timers.push(setTimeout(() => bank.port.postMessage(payload), ev.t * 1000));
      }
      w.playing = true; w.scoreStart = t0;
      const wait = () => {      // the length follows the ring knob, so look again when the time comes
        const left = scoreLength(score, w.shift) * 1000 - (performance.now() - t0);
        if (left > 5) { w.timers.push(setTimeout(wait, Math.min(left, 500))); return; }
        if (loop) run(); else { w.playing = false; bank.port.postMessage({ type: 'release' }); }
      };
      wait();
    };
    run();
    return score;
  }
  /** Knob positions for a work's recording, as in retune(). They start at the recording's own header values; {} puts them back. */
  tune(id, to = {}) {
    const w = this.works.get(id); if (!w) throw new Error('unknown work ' + id);
    w.tuning = { ...to };
    if (w.score) { w.shift = shiftOf(w.score.header, w.tuning); if (w.bank) w.bank.port.postMessage({ type: 'tune', shift: w.shift }); }
  }
  _stopTimers(w) { for (const t of w.timers) clearTimeout(t); w.timers = []; w.playing = false; }
  stopWork(id) { const w = this.works.get(id); if (w) { this._stopTimers(w); if (w.bank) w.bank.port.postMessage({ type: 'clear' }); } }

  /** Listener pose, each frame. */
  setListener({ position, forward, up } = {}) {
    if (position) this.listener.position = v3(position);
    if (forward) this.listener.forward = norm(v3(forward));
    if (up) this.listener.up = norm(v3(up));
    this._setListenerNow();
  }
  _setListenerNow() {
    const L = this.ctx.listener, { position: p, forward: f, up: u } = this.listener, t = this.ctx.currentTime;
    if (L.positionX) { const tc = 0.03; L.positionX.setTargetAtTime(p[0], t, tc); L.positionY.setTargetAtTime(p[1], t, tc); L.positionZ.setTargetAtTime(p[2], t, tc); L.forwardX.setTargetAtTime(f[0], t, tc); L.forwardY.setTargetAtTime(f[1], t, tc); L.forwardZ.setTargetAtTime(f[2], t, tc); L.upX.setTargetAtTime(u[0], t, tc); L.upY.setTargetAtTime(u[1], t, tc); L.upZ.setTargetAtTime(u[2], t, tc); }
    else { L.setPosition(p[0], p[1], p[2]); L.setOrientation(f[0], f[1], f[2], u[0], u[1], u[2]); }
  }

  /** Where every work is this frame: [{ id, xyz, speed, gain }]. Chooses which works get HRTF. */
  place(sources) {
    const t = this.ctx.currentTime, { position: lp, forward: lf, up: lu } = this.listener;
    const ranked = [];
    for (const s of sources) {
      const w = this.works.get(s.id); if (!w) continue;
      w.position = v3(s.xyz); w.speed = Math.max(0, s.speed || 0); w.gainSrc = s.gain ?? 1;
      const d = sub(w.position, lp), dist = len(d) || 1e-3, dir = [d[0] / dist, d[1] / dist, d[2] / dist];
      w.dist = dist; w.rank = (1 - dot(lf, dir)) + 0.25 * dist;   // small = near the gaze and close
      ranked.push(w);
      // the pair sits a plate's width apart, perpendicular to the line of sight
      const right = norm(cross(lu, dir)), hw = this.opts.width * Math.max(0.4, dist) * (w.work.kind === 'p5' || w.work.kind === 'audio' ? 0.4 : 1);
      this._pos(w.pL, [w.position[0] - right[0] * hw, w.position[1] - right[1] * hw, w.position[2] - right[2] * hw], t);
      this._pos(w.pR, [w.position[0] + right[0] * hw, w.position[1] + right[1] * hw, w.position[2] + right[2] * hw], t);
      w.air.gain.setTargetAtTime(this.opts.air * 0.35 * Math.pow(Math.min(1, w.speed), 1.5), t, 0.03);
      this._applyGain(w);
    }
    ranked.sort((a, b) => a.rank - b.rank);
    ranked.forEach((w, i) => {
      const near = i < this.opts.hrtfCount;
      if (near !== w.hrtf) {
        w.hrtf = near; const model = near ? 'HRTF' : 'equalpower';
        w.pL.panningModel = model; w.pR.panningModel = model;
        if (w.bank) w.bank.port.postMessage({ type: 'budget', value: near ? this.opts.nearBudget : this.opts.farBudget });
      }
    });
  }
  _pos(p, xyz, t) { if (p.positionX) { p.positionX.setTargetAtTime(xyz[0], t, 0.03); p.positionY.setTargetAtTime(xyz[1], t, 0.03); p.positionZ.setTargetAtTime(xyz[2], t, 0.03); } else p.setPosition(xyz[0], xyz[1], xyz[2]); }
  _applyGain(w) {
    const on = !w.muted && (this.soloId === null || this.soloId === w.id);
    const g = on ? w.gainBase * (w.gainSrc ?? 1) * w.match : 0;
    w.gain.gain.value = g; w.gL.gain.setTargetAtTime(g, this.ctx.currentTime, 0.04); w.gR.gain.setTargetAtTime(g, this.ctx.currentTime, 0.04);
  }
  _matchLoudness() {
    if (!this.opts.match) return;
    const target = 0.1;   // RMS at the work's bus, before placement
    for (const w of this.works.values()) {
      w.meter.getFloatTimeDomainData(w.meterBuf); let s = 0; for (let i = 0; i < w.meterBuf.length; i++) s += w.meterBuf[i] * w.meterBuf[i];
      const rms = Math.sqrt(s / w.meterBuf.length); w.rms = rms;
      if (rms < 1e-4) continue;                                     // silent: leave the gain alone
      const want = Math.min(4, Math.max(0.25, w.match * target / rms));
      w.match += (want - w.match) * 0.15;                           // slow, so a tap's attack is not squashed
      this._applyGain(w);
    }
  }

  solo(id) { this.soloId = id ?? null; for (const w of this.works.values()) this._applyGain(w); }
  mute(id, on = true) { const w = this.works.get(id); if (w) { w.muted = on; this._applyGain(w); } }
  setAir(v) { this.opts.air = v; }
  setRoom(v) { this.opts.room = v; this.roomOut.gain.setTargetAtTime(v * 0.6, this.ctx.currentTime, 0.1); }
  setMaster(v) { this.masterOut.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); }
  stats() {
    let osc = 0, load = 0, n = 0; for (const l of this._loads.values()) { osc += l.oscillators; load = Math.max(load, l.load); n++; }
    return { works: this.works.size, banks: n, hrtf: Array.from(this.works.values()).filter(w => w.hrtf).length, oscillators: osc, load, plates: this.plates.size };
  }
  work(id) { return this.works.get(id); }
  async stop() { clearInterval(this._matchTimer); for (const id of Array.from(this.works.keys())) this.removeWork(id); try { await this.ctx.close(); } catch (_) { /* no-op */ } this.ready = false; }
}
