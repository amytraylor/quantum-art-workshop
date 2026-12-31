// Spectrum strip: every mode as a tick on a log-frequency axis, excited modes as decaying bars.
// Interactive: click a tick to audition that mode, drag to set a mode window, double-click to clear it.
export class Spectrum {
  constructor(canvas) {
    this.c = canvas; this.ctx = canvas.getContext('2d'); this.bars = []; this.crystal = null; this.mapping = null;
    this.window = null;          // [omegaLo, omegaHi] or null
    this.hover = -1;             // nearest mode index under the pointer, -1 for none
    this.drag = null;            // {x0, x1} while dragging
    this.onPick = null; this.onWindow = null; this.onGesture = null;
    canvas.addEventListener('pointerdown', (e) => { this.drag = { x0: e.offsetX, x1: e.offsetX }; canvas.setPointerCapture(e.pointerId); if (this.onGesture) this.onGesture(); });
    canvas.addEventListener('pointermove', (e) => { this.hover = this.nearestMode(e.offsetX); if (this.drag) this.drag.x1 = e.offsetX; });
    canvas.addEventListener('pointerup', (e) => {
      if (!this.drag) return;
      const { x0 } = this.drag, x1 = e.offsetX; this.drag = null;
      if (Math.abs(x1 - x0) < 4) { const p = this.nearestMode(x1); if (p >= 0 && this.onPick) this.onPick(p); }
      else {
        const lo = this.omegaAt(Math.min(x0, x1)), hi = this.omegaAt(Math.max(x0, x1));
        this.window = [lo, hi]; if (this.onWindow) this.onWindow(this.window);
      }
    });
    canvas.addEventListener('pointerleave', () => { this.hover = -1; });
    canvas.addEventListener('dblclick', () => this.clearWindow());
  }
  clearWindow() { this.window = null; if (this.onWindow) this.onWindow(null); }
  setCrystal(c) { this.crystal = c; this.bars = []; this.window = null; if (this.onWindow) this.onWindow(null); }
  setMapping(m) { this.mapping = m; }
  excite(omega, weight, t0) { this.bars.push({ omega, weight, t0 }); if (this.bars.length > 8) this.bars.shift(); }
  range() {
    const { f0, gamma } = this.mapping;
    const fmin = Math.max(20, f0 * Math.pow(this.crystal.meta.omega_min, gamma)) * 0.9;
    const fmax = f0 * Math.pow(this.crystal.meta.omega_max, gamma) * 1.1;
    return [fmin, fmax];
  }
  xOf(f, fmin, fmax, w) { return (Math.log(f / fmin) / Math.log(fmax / fmin)) * (w - 20) + 10; }
  fAt(x) { const [fmin, fmax] = this.range(); const W = this.c.clientWidth; return fmin * Math.pow(fmax / fmin, (x - 10) / (W - 20)); }
  omegaAt(x) { return Math.pow(this.fAt(x) / this.mapping.f0, 1 / this.mapping.gamma); }
  nearestMode(x) {
    if (!this.crystal || !this.mapping) return -1;
    const om = this.crystal.omega, [fmin, fmax] = this.range(), W = this.c.clientWidth, { f0, gamma } = this.mapping;
    let best = -1, bd = 9;
    for (let p = 0; p < om.length; p++) {
      if (om[p] < 1e-3) continue;
      const d = Math.abs(this.xOf(f0 * Math.pow(om[p], gamma), fmin, fmax, W) - x);
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }
  draw(now) {
    const { c, ctx } = this;
    const dpr = window.devicePixelRatio || 1;
    const W = c.clientWidth, H = c.clientHeight;
    if (c.width !== W * dpr || c.height !== H * dpr) { c.width = W * dpr; c.height = H * dpr; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!this.crystal || !this.mapping) return;
    const { f0, gamma, tau } = this.mapping;
    const om = this.crystal.omega;
    const [fmin, fmax] = this.range();
    // window band (committed, or the one being dragged)
    let band = null;
    if (this.drag && Math.abs(this.drag.x1 - this.drag.x0) >= 4) band = [Math.min(this.drag.x0, this.drag.x1), Math.max(this.drag.x0, this.drag.x1)];
    else if (this.window) band = [this.xOf(f0 * Math.pow(this.window[0], gamma), fmin, fmax, W), this.xOf(f0 * Math.pow(this.window[1], gamma), fmin, fmax, W)];
    if (band) { ctx.fillStyle = 'rgba(255,210,122,0.12)'; ctx.fillRect(band[0], 0, band[1] - band[0], H - 14); ctx.fillStyle = 'rgba(255,210,122,0.5)'; ctx.fillRect(band[0], 0, 1, H - 14); ctx.fillRect(band[1], 0, 1, H - 14); }
    // all modes as ticks
    ctx.strokeStyle = 'rgba(140,170,210,0.18)'; ctx.lineWidth = 1;
    ctx.beginPath();
    for (let p = 0; p < om.length; p++) {
      if (om[p] < 1e-3) continue;
      const x = this.xOf(f0 * Math.pow(om[p], gamma), fmin, fmax, W);
      ctx.moveTo(x, H - 4); ctx.lineTo(x, H - 12);
    }
    ctx.stroke();
    // octave grid + labels
    ctx.fillStyle = 'rgba(180,200,230,0.5)'; ctx.font = '10px system-ui, sans-serif'; ctx.textAlign = 'center';
    for (let f = 27.5; f < fmax * 2; f *= 2) {
      if (f < fmin) continue;
      const x = this.xOf(f, fmin, fmax, W);
      ctx.fillRect(x, 0, 1, H - 14); ctx.fillText(f >= 1000 ? (f / 1000).toFixed(1) + 'k' : Math.round(f) + '', x, H - 1);
    }
    // excited bars
    for (const b of this.bars) {
      const age = (now - b.t0) / 1000;
      const env = Math.exp(-age / Math.max(0.2, tau));
      if (env < 0.01) continue;
      let max = 0; for (let k = 0; k < b.weight.length; k++) max = Math.max(max, Math.abs(b.weight[k]));
      if (!max) continue;
      for (let k = 0; k < b.weight.length; k++) {
        const f = f0 * Math.pow(b.omega[k], gamma);
        const x = this.xOf(f, fmin, fmax, W);
        const h = (Math.abs(b.weight[k]) / max) * (H - 18) * env;
        const hue = 200 - 160 * Math.min(1, Math.log(f / fmin) / Math.log(fmax / fmin));
        ctx.fillStyle = `hsla(${hue},85%,65%,${0.25 + 0.6 * env})`;
        ctx.fillRect(x - 0.75, H - 14 - h, 1.5, h);
      }
    }
    // hover: highlight the nearest mode and name it
    if (this.hover >= 0 && !this.drag) {
      const p = this.hover, f = f0 * Math.pow(om[p], gamma), x = this.xOf(f, fmin, fmax, W);
      ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.fillRect(x - 0.5, 4, 1, H - 18);
      ctx.textAlign = x > W / 2 ? 'right' : 'left'; ctx.fillStyle = 'rgba(230,238,250,0.95)'; ctx.font = '11px system-ui, sans-serif';
      ctx.fillText(`mode ${p} · ${f.toFixed(1)} Hz · ${om[p].toFixed(3)} ω₀ · click to hear, drag to window`, x + (x > W / 2 ? -6 : 6), 14);
    }
  }
}
