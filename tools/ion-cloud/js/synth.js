// Web Audio side: owns the AudioContext and the modal-bank worklet, converts a mode excitation
// (per-mode amplitudes and two microphone weights) into a voice message.
// 0.1 s of silence as a WAV. On iOS, Web Audio alone plays on the ringer channel, which the mute switch
// silences on the speaker but not on headphones; a playing media element moves the page's audio session to
// playback, which the switch does not silence. Harmless elsewhere.
const SILENT_WAV = 'data:audio/wav;base64,UklGRmQGAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YUAGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export class Synth {
  constructor() { this.ctx = null; this.node = null; this.ready = false; this.master = 0.5; this.onLoad = null; this.starting = null; }

  /** Start the audio once; calls made while it starts share that start. Call from a user gesture: a touch only counts
   *  as one when the finger lifts, so a start begun on the press may still be waiting to be resumed from there. */
  init() {
    if (this.ready) return Promise.resolve(true);
    if (this.starting) { this.resume(); return this.starting; }
    return this.starting = this.start().finally(() => { this.starting = null; });
  }

  async start() {
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      this.unmute();
      const src = await fetch('../../shared/js/worklet.js').then(r => r.text());
      const url = URL.createObjectURL(new Blob([src], { type: 'application/javascript' }));
      await this.ctx.audioWorklet.addModule(url);
      this.node = new AudioWorkletNode(this.ctx, 'modal-bank', { outputChannelCount: [2] });
      this.node.connect(this.ctx.destination);
      this.node.port.postMessage({ type: 'master', value: this.master });
      this.node.port.onmessage = (e) => {
        if (e.data.type === 'load' && this.onLoad) this.onLoad(e.data);
        else if (e.data.type === 'error') console.error('modal bank error', e.data.message);
      };
      this.ready = true;
    } catch (err) {
      console.error('audio init failed', err);
      this.ready = false;
    }
    return this.ready;
  }

  /** Keep a looping silent media element playing so iOS treats the page as media playback (speaker despite the mute switch). */
  unmute() {
    try {
      if (!this.media) {
        const a = document.createElement('audio');
        a.setAttribute('playsinline', ''); a.loop = true; a.preload = 'auto'; a.src = SILENT_WAV;
        this.media = a;
      }
      const p = this.media.play(); if (p && p.catch) p.catch(() => {});
    } catch (_) { /* no-op */ }
  }

  /** Call from any user gesture: iOS suspends or interrupts the context on route changes and tab switches. */
  resume() {
    if (!this.ctx) return;
    if (this.ctx.state !== 'running') { const p = this.ctx.resume(); if (p && p.catch) p.catch(() => {}); }
    if (this.media && this.media.paused) this.unmute();
  }

  setMaster(v) { this.master = v; if (this.node) this.node.port.postMessage({ type: 'master', value: v }); }
  setMaxVoices(v) { if (this.node) this.node.port.postMessage({ type: 'maxVoices', value: v }); }
  clear() { if (this.node) this.node.port.postMessage({ type: 'clear' }); }

  /** omega: trap-unit mode frequencies; gL/gR: per-mode microphone weights (already include excitation).
   *  mapping: {f0, gamma, tau, delta, omegaRef} -> f = f0 * omega^gamma, rate = (1/tau) * (omega/omegaRef)^delta */
  play(omega, gL, gR, mapping) {
    if (!this.ready) return null;
    const K = omega.length;
    const freq = new Float32Array(K), rate = new Float32Array(K);
    const nyq = this.ctx.sampleRate * 0.45;
    const outL = new Float32Array(K), outR = new Float32Array(K);
    let energy = 0, kept = 0;
    for (let p = 0; p < K; p++) {
      const f = mapping.f0 * Math.pow(omega[p], mapping.gamma);
      if (!(f > 20 && f < nyq)) continue;
      freq[kept] = f;
      rate[kept] = (1 / mapping.tau) * Math.pow(omega[p] / mapping.omegaRef, mapping.delta);
      outL[kept] = gL[p]; outR[kept] = gR[p];
      energy += gL[p] * gL[p] + gR[p] * gR[p];
      kept++;
    }
    if (!kept || energy <= 0) return null;
    // normalise loudness so every tap sits at a similar level; timbre is in the distribution.
    // All modes start in phase, so also cap the coherent onset peak to keep the soft clipper clean.
    let norm = 0.35 / Math.sqrt(energy), peak = 0;
    for (let p = 0; p < kept; p++) peak += Math.max(Math.abs(outL[p]), Math.abs(outR[p]));
    if (peak * norm * this.master > 2.5) norm = 2.5 / (peak * this.master);
    for (let p = 0; p < kept; p++) { outL[p] *= norm; outR[p] *= norm; }
    // low-end lift: small speakers and equal-loudness curves both want more level below about 1 kHz
    if (mapping.lift > 0) for (let p = 0; p < kept; p++) { const g = Math.min(6, Math.pow(1000 / freq[p], mapping.lift)); if (g > 1) { outL[p] *= g; outR[p] *= g; } }
    const payload = { freq: freq.slice(0, kept), rate: rate.slice(0, kept), gL: outL.slice(0, kept), gR: outR.slice(0, kept) };
    this.playRaw(payload);
    return payload;   // what was actually played, in loudness order: this is what a recording stores
  }

  /** Play an already-mapped voice (used by recordings). */
  playRaw(v) {
    if (!this.ready || !v || !v.freq.length) return;
    this.node.port.postMessage({ type: 'voice', freq: v.freq, rate: v.rate, gL: v.gL, gR: v.gR });
  }
}
