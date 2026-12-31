// Modal synthesis bank. Each voice is a set of decaying sinusoids (one per normal mode)
// implemented as complex rotations, so cost per sample is one complex multiply per mode.
// Load control: modes are dropped as they decay below audibility, there is a global oscillator
// budget (oldest voices fade out when a new tap would exceed it), and the budget adapts to measured load.
//
// A voice message: { type:'voice', freq, rate, gL, gR } rings and dies away. Optional extras, from a recording's LIVE block:
//   id     0 or more: a continuing voice. A later message with the same id moves the sounding one instead of striking again.
//   glide  seconds that move takes.   hold  seconds until release (left out or -1: ring freely).
//   map    { f0, gamma, tau, delta, lift } the settings the numbers were made with, and omegaRef, so 'tune' can remake them.
// { type:'tune', shift } changes everything ringing now and everything that follows; shift comes from shiftOf() in ioncloud-score.js.
// { type:'release' } fades the continuing voices out.
const SILENCE = 1e-5;           // amplitude below which a mode is dropped
const NO_SHIFT = { f0: 1, tau: 1, gamma: 0, delta: 0, lift: 0 };
const liftGain = (f, l) => l > 0 ? Math.max(1, Math.min(6, Math.pow(1000 / f, l))) : 1;
// Same as remap() in ioncloud-score.js; keep the two alike.
function remap(freq, rate, map, omegaRef, sh) {
  const w = map.gamma ? Math.pow(freq / map.f0, 1 / map.gamma) : 1;
  const f = map.gamma ? map.f0 * sh.f0 * Math.pow(w, map.gamma + sh.gamma) : freq * sh.f0;
  const r = rate / sh.tau * (sh.delta && omegaRef ? Math.pow(w / omegaRef, sh.delta) : 1);
  return { freq: f, rate: r, gain: map.lift || sh.lift ? liftGain(f, map.lift + sh.lift) / liftGain(freq, map.lift) : 1 };
}
class ModalBank extends AudioWorkletProcessor {
  constructor() {
    super();
    this.voices = [];           // struck: ring and die away
    this.held = [];             // continuing voices, and any with a set length
    this.shift = NO_SHIFT;
    this.maxVoices = 8;
    this.master = 0.5;
    this.budget = 2400;         // active oscillators allowed at once
    this.maxBudget = 3200;
    this.bufL = new Float32Array(128); this.bufR = new Float32Array(128);
    this.blocks = 0; this.busyMs = 0;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.type === 'voice') { if (d.id >= 0 || d.hold >= 0) this.moveVoice(d); else this.addVoice(d); }
      else if (d.type === 'clear') { this.voices = []; this.held = []; }
      else if (d.type === 'release') { for (const v of this.held) this.release(v); }
      else if (d.type === 'tune') { this.shift = { ...NO_SHIFT, ...d.shift }; for (const v of this.voices) this.retune(v); for (const v of this.held) this.aim(v, 0.03); }
      else if (d.type === 'master') this.master = d.value;
      else if (d.type === 'maxVoices') this.maxVoices = d.value;
      else if (d.type === 'budget') { this.maxBudget = d.value; this.budget = Math.min(this.budget, d.value); }   // per-node cap, set by a host that runs many banks
    };
  }
  // Remake a ringing voice under the current shift. Its phase carries on, so nothing clicks.
  retune(v) {
    for (let k = 0; k < v.src.length; k++) {
      const o = v.src[k], m = v.map ? remap(o.freq, o.rate, v.map, v.omegaRef, this.shift) : { freq: o.freq, rate: o.rate, gain: 1 };
      const w = 2 * Math.PI * m.freq / sampleRate, g = m.freq < 0.45 * sampleRate ? m.gain : 0;
      v.c[k] = Math.cos(w); v.s[k] = Math.sin(w); v.dec[k] = Math.exp(-m.rate / sampleRate); v.gL[k] = o.gL * g; v.gR[k] = o.gR * g;
      const a = Math.max(Math.abs(o.gL), Math.abs(o.gR)) * m.gain * this.master * Math.hypot(v.re[k], v.im[k]);
      v.death[k] = v.age + (a > SILENCE ? Math.min(120, Math.log(a / SILENCE) / Math.max(m.rate, 1e-3)) * sampleRate : 0);
    }
    v.active = v.src.length;    // a longer ring can wake modes that had been dropped
  }
  /** Start or move a continuing voice. Modes are matched by their place in the list. */
  moveVoice(d) {
    let v = d.id >= 0 ? this.held.find(x => x.id === d.id && !x.leaving) : null;
    if (!v) { v = { id: d.id >= 0 ? d.id : -1, modes: [], left: Infinity, leaving: false, fresh: true }; this.held.push(v); }
    while (v.modes.length < d.freq.length) v.modes.push({ ph: 0, f: 0, df: 1, env: 1, l: 0, r: 0, dl: 0, dr: 0, n: 0 });
    v.modes.forEach((m, k) => { const on = k < d.freq.length; if (on) m.src = { freq: d.freq[k], rate: d.rate[k], gL: d.gL[k], gR: d.gR[k] }; else m.src = { ...m.src, gL: 0, gR: 0 }; m.l *= m.env; m.r *= m.env; m.env = 1; });
    v.map = d.map || null; v.omegaRef = d.omegaRef || 0; v.left = d.hold >= 0 ? Math.round(d.hold * sampleRate) : Infinity;
    this.aim(v, v.fresh ? 0.005 : Math.max(0.005, d.glide || 0)); v.fresh = false;
  }
  /** Glide a continuing voice to what its numbers say under the current shift. */
  aim(v, seconds) {
    const n = Math.max(1, Math.round(seconds * sampleRate));
    for (const m of v.modes) {
      const o = m.src, q = v.map ? remap(o.freq, o.rate, v.map, v.omegaRef, this.shift) : { freq: o.freq, rate: o.rate, gain: 1 };
      const g = v.leaving || !(q.freq > 0 && q.freq < 0.45 * sampleRate) ? 0 : q.gain;
      m.dec = Math.exp(-q.rate / sampleRate);
      m.dl = (o.gL * g - m.l) / n; m.dr = (o.gR * g - m.r) / n; m.n = n; m.tl = o.gL * g; m.tr = o.gR * g;
      if (!m.f) m.f = q.freq; m.to = q.freq; m.df = Math.pow(q.freq / m.f, 1 / n);
    }
  }
  release(v) { if (!v.leaving) { v.leaving = true; v.left = Infinity; this.aim(v, 0.04); } }
  playHeld(L, R, n) {
    for (let i = this.held.length - 1; i >= 0; i--) {
      const v = this.held[i]; let loud = false;
      for (const m of v.modes) {
        if (!m.n && Math.max(Math.abs(m.l), Math.abs(m.r)) * m.env * this.master < SILENCE) continue;
        loud = true;
        for (let k = 0; k < n; k++) {
          if (m.n) { m.l += m.dl; m.r += m.dr; m.f *= m.df; if (!--m.n) { m.l = m.tl; m.r = m.tr; m.f = m.to; } }
          m.ph += m.f / sampleRate; if (m.ph >= 1) m.ph -= 1; m.env *= m.dec;
          const s = Math.sin(2 * Math.PI * m.ph) * m.env; L[k] += m.l * s; R[k] += m.r * s;
        }
      }
      v.left -= n; if (v.left <= 0) this.release(v);
      if (!loud && (v.leaving || v.id < 0)) this.held.splice(i, 1);
    }
  }
  activeCount() { let t = 0; for (const v of this.voices) if (!v.dying) t += v.active; return t; }
  addVoice(d) {
    const K = d.freq.length;
    // lifetime of each mode in samples: when its envelope falls under SILENCE
    const death = new Float64Array(K);
    for (let p = 0; p < K; p++) {
      const g = Math.max(Math.abs(d.gL[p]), Math.abs(d.gR[p])) * this.master;
      const t = g > SILENCE ? Math.log(g / SILENCE) / Math.max(d.rate[p], 1e-3) : 0;
      death[p] = Math.min(30, t) * sampleRate;
    }
    const order = Array.from({ length: K }, (_, p) => p).filter(p => death[p] > 0).sort((a, b) => death[b] - death[a]);
    const n = order.length; if (!n) return;
    const c = new Float32Array(n), s = new Float32Array(n), dec = new Float32Array(n);
    const re = new Float32Array(n), im = new Float32Array(n), gL = new Float32Array(n), gR = new Float32Array(n), dth = new Float64Array(n);
    for (let k = 0; k < n; k++) {
      const p = order[k], w = 2 * Math.PI * d.freq[p] / sampleRate;
      c[k] = Math.cos(w); s[k] = Math.sin(w); dec[k] = Math.exp(-d.rate[p] / sampleRate);
      im[k] = 1; gL[k] = d.gL[p]; gR[k] = d.gR[p]; dth[k] = death[p];
    }
    // steal: fade out the oldest voices until the new one fits the budget
    let total = this.activeCount();
    for (const v of this.voices) { if (total + n <= this.budget) break; if (!v.dying) { v.dying = true; total -= v.active; } }
    let live = this.voices.filter(v => !v.dying).length;
    for (const v of this.voices) { if (live < this.maxVoices) break; if (!v.dying) { v.dying = true; live--; } }
    const v = { c, s, dec, re, im, gL, gR, death: dth, active: n, age: 0, dying: false, map: d.map || null, omegaRef: d.omegaRef || 0,
      src: order.map(p => ({ freq: d.freq[p], rate: d.rate[p], gL: d.gL[p], gR: d.gR[p] })) };
    if (d.map) this.retune(v);
    this.voices.push(v);
  }
  process(inputs, outputs) {
    const t0 = Date.now();
    try {
      const L = outputs[0][0], R = outputs[0][1] || outputs[0][0];
      const n = L.length;
      if (this.bufL.length !== n) { this.bufL = new Float32Array(n); this.bufR = new Float32Array(n); }
      const bufL = this.bufL, bufR = this.bufR;
      bufL.fill(0); bufR.fill(0);
      for (let vi = this.voices.length - 1; vi >= 0; vi--) {
        const v = this.voices[vi];
        const { c, s, dec, re, im, gL, gR } = v;
        const K = v.active, fade = v.dying ? 1 / n : (v.age === 0 ? -1 / n : 0);   // -: attack ramp on the first block
        for (let p = 0; p < K; p++) {
          const cp = c[p], sp = s[p], dp = dec[p], gl = gL[p], gr = gR[p];
          let r = re[p], i = im[p];
          if (fade) {
            for (let k = 0; k < n; k++) {            // stolen voice: linear fade to silence over this block
              const nr = dp * (r * cp - i * sp);
              i = dp * (r * sp + i * cp);
              r = nr;
              const e = fade > 0 ? 1 - k * fade : k / n;
              bufL[k] += gl * r * e; bufR[k] += gr * r * e;
            }
          } else {
            for (let k = 0; k < n; k++) {
              const nr = dp * (r * cp - i * sp);
              i = dp * (r * sp + i * cp);
              r = nr;
              bufL[k] += gl * r; bufR[k] += gr * r;
            }
          }
          re[p] = r; im[p] = i;
        }
        if (v.dying) { this.voices.splice(vi, 1); continue; }
        v.age += n;
        while (v.active > 0 && v.death[v.active - 1] <= v.age) v.active--;
        if (v.active === 0) this.voices.splice(vi, 1);
      }
      this.playHeld(bufL, bufR, n);
      const m = this.master;
      for (let k = 0; k < n; k++) { L[k] = Math.tanh(bufL[k] * m); R[k] = Math.tanh(bufR[k] * m); }
    } catch (err) {
      this.voices = []; this.held = [];
      this.port.postMessage({ type: 'error', message: String(err) });
    }
    // load measurement and budget adaptation, every ~0.5 s
    this.busyMs += Date.now() - t0; this.blocks++;
    if (this.blocks >= 172) {
      const wall = this.blocks * 128 / sampleRate * 1000;
      const load = this.busyMs / wall;
      if (load > 0.55) this.budget = Math.max(256, Math.floor(this.budget * 0.75));
      else if (load < 0.3 && this.budget < this.maxBudget) this.budget = Math.min(this.maxBudget, Math.floor(this.budget * 1.15));
      this.port.postMessage({ type: 'load', load, budget: this.budget, oscillators: this.activeCount(), voices: this.voices.length });
      this.blocks = 0; this.busyMs = 0;
    }
    return true;
  }
}
registerProcessor('modal-bank', ModalBank);
