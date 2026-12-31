// The shared recording format of the ion instruments: reader, writer, and live changes. FORMAT.md describes the text.
// Plain ES module, no dependencies. Every tool and the sphere use this one file.
//
//   import { parseScore, formatScore, retune, shiftOf, scoreLength, MotionPlayer, crystalToHost } from './ioncloud-score.js';
//   const score = parseScore(text);
//   score.header   { version, crystal, N, beta, f0, gamma, tau, delta, lift }   settings when recording started
//   score.work     { id, cls } or null          score.frame  'crystal-z-up' or null
//   score.camera   { position:[3], target:[3], up:[3], fov, aspect } or null
//   score.ears     [ionL, ionR] or null         score.ions   [{ index, xyz:[3] }]   unit = max radius
//   score.events   [{ t, kind, ion, kick:[3], modes:[{ freq, rate, gL, gR }],
//                     voice, glide, hold, map:{ f0, gamma, tau, delta, lift } }]
//   score.strokes  [{ tEnd, pts:[{ t, u, v, xyz:[3]|null, ion }] }]
//   score.motion   [{ event, modes:[{ freq, disp: Float32Array(3 * ions.length) }] }]
//   score.omegaRef number or null               score.source { tool, info:{} } or null
//   score.duration seconds to the last event or stroke, not counting the last ring (see scoreLength)

/** Crystal frame (trap axis z) to the sphere host's frame (Y up, forward -Z). Scale by the plate radius afterwards. */
export function crystalToHost(v) { return [v[0], v[2], -v[1]]; }

const NUM = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;

export function parseScore(text) {
  const tok = text.split(/\s+/).filter(Boolean);
  let i = 0;
  const next = () => { if (i >= tok.length) throw new Error('the recording ends early'); return tok[i++]; };
  const num = () => { const s = next(); if (!NUM.test(s)) throw new Error('expected a number, found ' + s.slice(0, 20)); return parseFloat(s); };
  const int = () => Math.trunc(num());
  const list = (n, f) => { const a = []; for (let k = 0; k < n; k++) a.push(f()); return a; };
  if (next() !== 'IONCLOUD') throw new Error('not an Ion Cloud score');
  const version = int();
  const header = { version, crystal: next(), N: int(), beta: num(), f0: num(), gamma: num(), tau: num(), delta: num(), lift: version >= 2 ? num() : 0 };
  const score = { header, work: null, frame: null, camera: null, ears: null, ions: [], events: [], strokes: [], motion: [], omegaRef: null, source: null, duration: 0 };
  while (i < tok.length && !/^\d+$/.test(tok[i])) {      // labelled blocks until the event count, a bare integer
    const tag = next();
    if (tag === 'WORK') score.work = { id: next(), cls: next() };
    else if (tag === 'FRAME') { score.frame = next(); next(); }
    else if (tag === 'CAMERA') score.camera = { position: list(3, num), target: list(3, num), up: list(3, num), fov: num(), aspect: num() };
    else if (tag === 'EARS') score.ears = [int(), int()];
    else if (tag === 'IONS') score.ions = list(int(), () => ({ index: int(), xyz: list(3, num) }));
    else throw new Error('unknown block ' + tag.slice(0, 20));
  }
  const own = { f0: header.f0, gamma: header.gamma, tau: header.tau, delta: header.delta, lift: header.lift };
  score.events = list(int(), () => {
    const ev = { t: num(), kind: next(), ion: int(), kick: version >= 2 ? list(3, num) : [0, 0, 0], modes: null, voice: -1, glide: 0, hold: -1, map: own };
    ev.modes = list(int(), () => ({ freq: num(), rate: num(), gL: num(), gR: num() }));
    score.duration = Math.max(score.duration, ev.t);
    return ev;
  });
  while (i < tok.length) {
    const tag = next();
    if (tag === 'STROKES') {
      score.strokes = list(int(), () => {
        const tEnd = num(), n = int();
        score.duration = Math.max(score.duration, tEnd);
        return { tEnd, pts: list(n, () => ({ t: num(), u: num(), v: num(), xyz: version >= 2 ? list(3, num) : null, ion: version >= 2 ? int() : -1 })) };
      });
    } else if (tag === 'MOTION') {
      const n = 3 * score.ions.length;
      score.motion = list(int(), () => { const event = int(); return { event, modes: list(int(), () => ({ freq: num(), disp: Float32Array.from(list(n, num)) })) }; });
    } else if (tag === 'LIVE') {
      const n = int(), ref = num(); score.omegaRef = ref > 0 ? ref : null;
      for (let k = 0; k < n; k++) {
        const ev = score.events[int()]; if (!ev) throw new Error('LIVE names an event that is not there');
        ev.voice = int(); ev.glide = num(); ev.hold = num();
        ev.map = { f0: num(), gamma: num(), tau: num(), delta: num(), lift: num() };
      }
    } else if (tag === 'SOURCE') {
      score.source = { tool: next(), info: {} };
      for (let k = int(); k > 0; k--) { const key = next(); score.source.info[key] = next(); }
    } else break;                                         // a later addition this reader does not know: ignore the rest
  }
  return score;
}

/** Score object to text. LIVE and SOURCE are written last so that every older block keeps its place. */
export function formatScore(s) {
  const f4 = v => (+v).toFixed(4), p4 = v => (+v).toPrecision(4), p5 = v => (+v).toPrecision(5), g = v => String(+(+v).toPrecision(8)), word = v => String(v).trim().replace(/\s+/g, '-') || '-';
  const h = s.header, out = ['IONCLOUD 2', `${word(h.crystal)} ${h.N || 0} ${h.beta || 0} ${g(h.f0)} ${g(h.gamma)} ${g(h.tau)} ${g(h.delta || 0)} ${g(h.lift || 0)}`];
  if (s.work) out.push(`WORK ${word(s.work.id)} ${word(s.work.cls || '-')}`);
  out.push('FRAME crystal-z-up unit=max-radius');
  if (s.camera) out.push(`CAMERA ${[...s.camera.position, ...s.camera.target, ...s.camera.up, s.camera.fov, s.camera.aspect].map(f4).join(' ')}`);
  out.push(`EARS ${(s.ears || [-1, -1]).join(' ')}`, `IONS ${s.ions.length}`);
  for (const o of s.ions) out.push(`${o.index} ${Array.from(o.xyz, f4).join(' ')}`);
  out.push(String(s.events.length));
  for (const e of s.events) {
    out.push(`${f4(e.t)} ${word(e.kind)} ${e.ion} ${Array.from(e.kick || [0, 0, 0], f4).join(' ')} ${e.modes.length}`);
    for (const m of e.modes) out.push(`${m.freq.toFixed(2)} ${p4(m.rate)} ${p4(m.gL)} ${p4(m.gR)}`);
  }
  if (s.strokes && s.strokes.length) {
    out.push(`STROKES ${s.strokes.length}`);
    for (const st of s.strokes) { out.push(`${f4(st.tEnd)} ${st.pts.length}`); for (const p of st.pts) out.push(`${f4(p.t)} ${f4(p.u)} ${f4(p.v)} ${Array.from(p.xyz, f4).join(' ')} ${p.ion}`); }
  }
  if (s.motion && s.motion.length) {
    out.push(`MOTION ${s.motion.length}`);
    for (const b of s.motion) { out.push(`${b.event} ${b.modes.length}`); for (const m of b.modes) out.push(`${m.freq.toFixed(2)} ${Array.from(m.disp, v => v ? p5(v) : '0').join(' ')}`); }
  }
  if (s.events.length) {
    out.push(`LIVE ${s.events.length} ${g(s.omegaRef || 0)}`);
    s.events.forEach((e, k) => { const m = e.map || h; out.push(`${k} ${e.voice ?? -1} ${g(e.glide || 0)} ${g(e.hold ?? -1)} ${g(m.f0)} ${g(m.gamma)} ${g(m.tau)} ${g(m.delta || 0)} ${g(m.lift || 0)}`); });
  }
  if (s.source) { const kv = Object.entries(s.source.info || {}); out.push(`SOURCE ${word(s.source.tool)} ${kv.length}`); for (const [k, v] of kv) out.push(`${word(k)} ${word(v)}`); }
  return out.join('\n') + '\n';
}

// ---------- live changes ----------
// Each frequency was made as freq = f0 * w^gamma, each decay as rate = (w / omegaRef)^delta / tau, so w can be worked
// back out and the sound remade. A knob starts at the header's value; turning it changes every event by the same
// ratio (f0, tau) or the same difference (gamma, delta, lift), whatever that event's own settings were.

/** What a set of knob positions changes, relative to the recording's header. Leave out a knob to leave it alone. */
export function shiftOf(header, to = {}) {
  const v = k => to[k] ?? header[k];
  return { f0: v('f0') / header.f0, tau: v('tau') / header.tau, gamma: v('gamma') - header.gamma, delta: v('delta') - header.delta, lift: v('lift') - header.lift };
}
const liftGain = (f, l) => l > 0 ? Math.max(1, Math.min(6, Math.pow(1000 / f, l))) : 1;
/** One mode under a shift. js/worklet.js holds the same function for notes already ringing; keep the two alike. */
export function remap(freq, rate, map, omegaRef, sh) {
  const w = map.gamma ? Math.pow(freq / map.f0, 1 / map.gamma) : 1;
  const f = map.gamma ? map.f0 * sh.f0 * Math.pow(w, map.gamma + sh.gamma) : freq * sh.f0;
  const r = rate / sh.tau * (sh.delta && omegaRef ? Math.pow(w / omegaRef, sh.delta) : 1);
  return { freq: f, rate: r, gain: map.lift || sh.lift ? liftGain(f, map.lift + sh.lift) / liftGain(freq, map.lift) : 1 };
}
/** A new score with other settings; the original is left alone. Example: retune(score, { f0: 110, tau: 8 }). */
export function retune(score, to) {
  const sh = shiftOf(score.header, to), one = (m, e) => remap(m.freq, m.rate || 0, e.map, score.omegaRef, sh);
  return { ...score, header: { ...score.header, ...to },
    events: score.events.map(e => ({ ...e, map: { f0: e.map.f0 * sh.f0, gamma: e.map.gamma + sh.gamma, tau: e.map.tau * sh.tau, delta: e.map.delta + sh.delta, lift: e.map.lift + sh.lift },
      modes: e.modes.map(m => { const r = one(m, e); return { freq: r.freq, rate: r.rate, gL: m.gL * r.gain, gR: m.gR * r.gain }; }) })),
    motion: score.motion.map(b => ({ event: b.event, modes: b.modes.map(m => ({ ...m, freq: one(m, score.events[b.event]).freq })) })) };
}
/** Seconds from the start until the last sound has died away, for looping. */
export function scoreLength(score, sh = shiftOf(score.header)) {
  let end = score.duration;
  score.events.forEach(e => {
    if (e.hold >= 0) { end = Math.max(end, e.t + e.hold); return; }
    if (e.voice >= 0 && score.events.some(o => o.voice === e.voice && o.t > e.t)) return;
    if (e.modes.some(m => m.gL || m.gR) && e.map.tau > 0) end = Math.max(end, e.t + e.map.tau * sh.tau * 1.5);
  });
  return end + 0.1;
}

/** Ion positions while a recording plays. Phase is carried from call to call, so live changes never make an ion jump. */
export class MotionPlayer {
  constructor(score) {
    this.score = score; this.shift = shiftOf(score.header); this.last = 0;
    this.blocks = score.motion.map(b => {
      const e = score.events[b.event]; let end = e.hold >= 0 ? e.t + e.hold : Infinity;
      if (e.voice >= 0) for (const o of score.events) if (o.voice === e.voice && o.t > e.t && o.t < end && (!o.modes.some(m => m.gL || m.gR) || score.motion.some(c => score.events[c.event] === o))) end = o.t;
      return { b, e, end };
    });
    this.reset();
  }
  reset() { this.last = 0; this.phase = new Map(); }
  /** Knob positions, as for retune. */
  tune(to) { this.shift = shiftOf(this.score.header, to); }
  /** Displacement of every listed ion at t seconds, in units of the plate radius. */
  at(t) {
    const out = new Float32Array(3 * this.score.ions.length);
    if (t < this.last) this.reset();
    for (const { b, e, end } of this.blocks) {
      if (t < e.t || t >= end) continue;
      const age = t - e.t, dt = Math.min(age, t - this.last), tau = e.map.tau * this.shift.tau;
      const env = tau > 0 ? Math.exp(-age / tau) : 1, soft = Math.min(1, e.voice >= 0 ? 1 : age / 0.01);
      const key = e.voice >= 0 ? 'v' + e.voice : b; let ph = this.phase.get(key); if (!ph) this.phase.set(key, ph = []);
      b.modes.forEach((m, k) => {
        // slowed 300 times from the sounding pitch, so it can be seen
        ph[k] = (ph[k] || 0) + 2 * Math.PI * remap(m.freq, 0, e.map, null, this.shift).freq / 300 * dt;
        const s = Math.sin(ph[k]) * env * soft * 0.09; if (Math.abs(s) > 1e-5) for (let j = 0; j < out.length; j++) out[j] += m.disp[j] * s;
      });
    }
    this.last = t; return out;
  }
}
/** Displacements at one moment, without keeping any state. */
export function motionAt(score, t) { return new MotionPlayer(score).at(t); }
