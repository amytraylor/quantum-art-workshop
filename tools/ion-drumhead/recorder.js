// Writes what the drumhead's 64 modes do as an IONCLOUD 2 recording (FORMAT.md). Plain ES module, no browser needed.
//
// One continuing voice for each 2x2 block of pads. In the tuned trap that is one note; in the crystal, four neighboring ions. A hit on a block that is still ringing adds to it, as on
// the page. Moving the coupling, the ring time or the scale while notes ring writes 'bend' events that carry the
// ringing modes to their new pitches. A mode keeps its place in its voice's list, because the sphere matches by place.
//
// A seventeenth voice, SOUND, holds what an incoming sound does to all 64 modes. It is measured on the page about 50
// times a second, and a 'sound' event is written only when the modes stop dying away as the last event said they would.
//
// The page adds a new hit to a mode as a wave, so the result depends on where in its swing the mode was. Here the
// energies are added instead, which is the same on average over many hits.
const N = 64, MOST = 20, FLOOR = 0.01;      // modes kept per hit, and the weakest kept, as a share of the strongest
const SOUND = 16, SOUND_MODES = 32;         // most modes the sound voice may use in one recording
const QUIET = 0.004;                        // a voice below this share of a full hit is left out of bends
const BEND_EVERY = 0.12, MOST_BENDS = 1200; // seconds between bends; the sum over all voices before they are thinned
const TONE_BYTES = 3e6, TONE = 31, MOTION_BYTES = 3.4e6, MODE_BYTES = 900;   // the sphere takes files up to 8 MB

export class DrumRecorder {
  /** now(): seconds.  trap(): { f, V, rate(p), tau, f0, X, tileOf, scale, coupling } as they are at this moment. */
  constructor(now, trap) { this.now = now; this.trap = trap; this.voices = Array.from({ length: 17 }, () => this.silent()); this.on = false; this.events = []; this.bendAt = -9; this.rates = this.getRates(); }
  silent() { return { l: new Float64Array(N), r: new Float64Array(N), t: 0, order: [] }; }
  getRates() { const T = this.trap(); return Float64Array.from({ length: N }, (_, p) => T.rate(p)); }
  settle(v, t) { const d = t - v.t; v.t = t; for (let p = 0; p < N; p++) { const g = Math.exp(-this.rates[p] * d); v.l[p] *= g; v.r[p] *= g; } }
  level(v) { let s = 0; for (let p = 0; p < N; p++) s += v.l[p] ** 2 + v.r[p] ** 2; return Math.sqrt(s); }
  write(tile, kind, ion, vel, glide, t, moves = kind !== 'bend') {
    const v = this.voices[tile], T = this.trap(), size = p => Math.max(v.l[p], v.r[p]), top = Math.max(...v.l.map((_, p) => size(p)));
    const pick = [...Array(N).keys()].filter(p => size(p) > FLOOR * top).sort((a, b) => size(b) - size(a)).slice(0, MOST);
    for (const p of pick) if (!v.order.includes(p) && (tile !== SOUND || v.order.length < SOUND_MODES)) v.order.push(p);
    this.events.push({ t: t - this.t0, kind, ion, kick: [0, 0, vel], voice: tile, glide, hold: -1, map: { f0: T.f0, gamma: 1, tau: T.tau, delta: 0.5, lift: 0 },
      modes: v.order.map(p => ({ freq: T.f[p], rate: this.rates[p], gL: v.l[p], gR: v.r[p] })),
      // how far each mode carries every ion, and how strongly it is swinging: the same V[p][j] as on the page
      swing: !moves ? null : { V: T.V, amount: v.order.map(p => ({ p, a: Math.hypot(v.l[p], v.r[p]) })) } });
    if (tile === SOUND) { this.told = { t, a: Float64Array.from({ length: N }, (_, p) => Math.hypot(v.l[p], v.r[p])) }; if (moves) this.swungAt = t; }
  }
  /** a: how hard each mode was driven. l, r: its balance between the two sides. */
  hit(ion, vel, a, l, r) {
    const t = this.now(), tile = this.trap().tileOf(ion), v = this.voices[tile]; this.settle(v, t);
    for (let p = 0; p < N; p++) { v.l[p] = Math.hypot(v.l[p], a[p] * l); v.r[p] = Math.hypot(v.r[p], a[p] * r); }
    if (this.on) this.write(tile, 'hit', ion, vel, 0.004, t);
  }
  /** l, r: how far the incoming sound has driven each mode, just measured. */
  sound(l, r) {
    const t = this.now(), v = this.voices[SOUND]; v.t = t; v.l.set(l); v.r.set(r); if (!this.on) return;
    const was = this.told, level = this.level(v), since = was ? t - was.t : 9; let off = 0, ref = 0, left = 0;
    for (let p = 0; p < N; p++) { const g = was ? Math.exp(-this.rates[p] * since) : 0, a = Math.hypot(l[p], r[p]), b = was ? was.a[p] * g : 0; off += (a - b) ** 2; ref += Math.max(a, b) ** 2; left += b * b; }
    const change = Math.sqrt(off / (ref || 1)), rising = level > 1.5 * Math.sqrt(left);
    if (Math.sqrt(ref) < QUIET || change < 0.18 || (since < 0.08 && !(rising && since > 0.018))) return;
    this.write(SOUND, 'sound', -1, 0, rising ? 0.015 : 0.08, t, t - (this.swungAt ?? -9) > 0.4);
  }
  /** Call after the coupling, the ring time or the scale has changed. */
  changed() {
    const t = this.now(); for (const v of this.voices) this.settle(v, t);     // up to now they died away at the old rates
    this.rates = this.getRates(); clearTimeout(this.later);
    if (!this.on) return;
    if (t - this.bendAt >= BEND_EVERY) this.bend('bend', BEND_EVERY);
    else this.later = setTimeout(() => this.on && this.bend('bend', BEND_EVERY), BEND_EVERY * 1000);      // so the last position is never missed
  }
  bend(kind, glide) { const t = this.bendAt = this.now(); this.voices.forEach((v, tile) => { this.settle(v, t); if (this.level(v) > QUIET) this.write(tile, kind, -1, 0, glide, t); }); }
  begin() {
    this.t0 = this.now(); this.events = []; this.bendAt = -9; this.told = this.swungAt = null; for (const v of this.voices) v.order = [];
    const T = this.trap(), c = [0, 1].map(d => T.X.reduce((s, x) => s + x[d], 0) / N), R = Math.max(...T.X.map(x => Math.hypot(x[0] - c[0], x[1] - c[1])));
    this.start = { f0: T.f0, tau: T.tau, info: { scale: T.scale, coupling: T.coupling.toFixed(2) }, ions: T.X.map((x, index) => ({ index, xyz: [(x[0] - c[0]) / R, (x[1] - c[1]) / R, 0] })) };
    this.on = true; this.bend('ringing', 0.005);              // notes that were already sounding
  }
  end() { this.on = false; clearTimeout(this.later); }
  score() {
    // a long gesture over many ringing notes is thinned, always keeping where it stopped
    const times = [...new Set(this.events.filter(e => e.kind === 'bend').map(e => e.t))], bends = this.events.filter(e => e.kind === 'bend').length, every = Math.ceil(bends / MOST_BENDS) || 1;
    const keep = new Set(times.filter((t, k) => k % every === 0 || !(times[k + 1] - t < 3 * BEND_EVERY)));
    const events = this.events.filter(e => e.kind !== 'bend' || keep.has(e.t)), moving = events.filter(e => e.swing).length, room = Math.max(1, Math.min(6, Math.floor(MOTION_BYTES / (MODE_BYTES * (moving || 1)))));
    // a very long recording keeps only each voice's strongest modes. The ones kept stay in the same order throughout
    const most1 = Math.max(6, Math.floor(TONE_BYTES / (TONE * (events.length || 1)))), strong = Array.from({ length: 17 }, () => new Float64Array(N));
    for (const e of events) e.modes.forEach((m, k) => { strong[e.voice][k] += m.gL ** 2 + m.gR ** 2; });
    const stay = strong.map(s => new Set([...s.keys()].sort((a, b) => s[b] - s[a]).slice(0, most1)));
    events.forEach((e, n) => { const on = (_, k) => stay[e.voice].has(k); if (e.modes.length > most1) events[n] = { ...e, modes: e.modes.filter(on), swing: e.swing && { V: e.swing.V, amount: e.swing.amount.filter(on) } }; });
    const shown = Array.from({ length: 17 }, () => []), motion = []; let most = 1e-12;
    events.forEach((e, event) => {
      if (!e.swing) return; const mine = shown[e.voice], V = e.swing.V, now = new Map(e.swing.amount.map(o => [o.p, o.a]));
      for (const o of [...e.swing.amount].sort((x, y) => y.a - x.a).slice(0, room)) if (!mine.includes(o.p) && mine.length < room) mine.push(o.p);
      const order = e.swing.amount.map(o => o.p), modes = mine.map(p => ({ freq: e.modes[order.indexOf(p)].freq, disp: Float32Array.from({ length: 3 * N }, (_, j) => j % 3 === 2 ? V[p][(j - 2) / 3] * now.get(p) : 0) }));
      for (let j = 2; j < 3 * N; j += 3) most = Math.max(most, modes.reduce((s, m) => s + Math.abs(m.disp[j]), 0));
      motion.push({ event, modes });
    });
    for (const b of motion) for (const m of b.modes) for (let j = 2; j < 3 * N; j += 3) { const d = m.disp[j] * 0.15 / most; m.disp[j] = Math.abs(d) < 3e-4 ? 0 : d; }     // the largest swing is drawn about as large as a tap in Ion Cloud
    const { f0, tau, ions, info } = this.start;
    return { header: { version: 2, crystal: 'drumhead', N, beta: 0, f0, gamma: 1, tau, delta: 0.5, lift: 0 }, work: null, camera: VIEW, ears: [-1, -1], ions, events: events.map(({ swing, ...e }) => e), strokes: [], motion, omegaRef: 1, source: { tool: 'ion-drumhead', info } };
  }
}
/** The drum seen from above its near edge: the ions move out of the plane, which a view from straight above would hide. */
const VIEW = { position: [0, -2.1, 2.1], target: [0, 0, 0], up: [0, 1, 0], fov: 42, aspect: 1.3 };
