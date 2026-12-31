/* =============================================================================
 *  Ion trap as instrument.
 *
 *  Several species in one linear Paul trap, each integrated per audio sample
 *  by the Mathieu equation with its own (a, q) = (a, q)_Ca * 40 / m. The RF
 *  drive sits at a few kHz. What is heard is the image current on the
 *  electrodes, as in a real trap: the x pair is the left channel, the y pair
 *  the right, low-passed so the drive is gone and the secular tones remain.
 *  Each species rings at beta * Omega / 2, pitch set by mass: a chord.
 *
 *  The tickle electrode is whatever you put in: the microphone, a sine set by
 *  dragging the spectrum, or window.trap.tickle(hz, amp) from a sensor. A tone
 *  at a species' secular frequency pumps that species until it leaves the
 *  trap: resonant ejection. Cooling is a damping term. Dragging the field is a
 *  stray DC push. The ions are a dilute cloud: no Coulomb coupling here.
 * ========================================================================== */
(() => {
  "use strict";
  const SPECIES = [
    { name: 'Be⁺', m: 9,   col: '#E1903E' }, { name: 'Mg⁺', m: 24,  col: '#EFCE7B' }, { name: 'Ca⁺', m: 40,  col: '#CBD183' },
    { name: 'Sr⁺', m: 88,  col: '#6777B6' }, { name: 'Ba⁺', m: 138, col: '#D17089' }, { name: 'Yb⁺', m: 171, col: '#D3C2CD' },
  ];
  const MREF = 40;
  // A resonant push grows the motion by F/(2 beta) per unit tau, and tau runs at pi*frf per second, so the tickle is tiny.
  const TICK = 4e-4, MIC = 2e-3;
  const INK = '#b6b2a8', AMBER = '#E1903E', GREYBLUE = '#92A2A6', ROSE = '#D17089';

  // ---------- physics shared with the audio thread ----------
  const PHYSICS = `
    const LOST = 5;
    function deriv(p, ion, tau, s, tick, out) {
      const c = Math.cos(2 * tau), a = p.a * ion.k, q = p.q * ion.k, g = p.gamma;
      out[0] = s[2]; out[1] = s[3];
      out[2] = -(a - 2 * q * c) * s[0] - g * s[2] + (p.fx + tick) * ion.k;
      out[3] = -(-a + 2 * q * c) * s[1] - g * s[3] + (p.fy + 0.5 * tick) * ion.k;
    }
    function rk4(p, ion, S, tau, h, tick) {
      const s = S.s, k1 = [0,0,0,0], k2 = [0,0,0,0], k3 = [0,0,0,0], k4 = [0,0,0,0], t = [0,0,0,0];
      deriv(p, ion, tau, s, tick, k1);
      for (let i = 0; i < 4; i++) t[i] = s[i] + 0.5 * h * k1[i];
      deriv(p, ion, tau + 0.5 * h, t, tick, k2);
      for (let i = 0; i < 4; i++) t[i] = s[i] + 0.5 * h * k2[i];
      deriv(p, ion, tau + 0.5 * h, t, tick, k3);
      for (let i = 0; i < 4; i++) t[i] = s[i] + h * k3[i];
      deriv(p, ion, tau + h, t, tick, k4);
      for (let i = 0; i < 4; i++) s[i] += h / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
    }
    function lost(S) { return Math.abs(S.s[0]) > LOST || Math.abs(S.s[1]) > LOST || !isFinite(S.s[0]) || !isFinite(S.s[1]); }
    function load(S, i) { const ang = i * 1.7; S.s[0] = 0.35 * Math.cos(ang); S.s[1] = 0.35 * Math.sin(ang); S.s[2] = 0; S.s[3] = 0; S.lost = false; S.amp = 0; }
  `;
  const WORKLET = PHYSICS + `
    class TrapInstrument extends AudioWorkletProcessor {
      constructor() {
        super();
        this.p = { a: 0, q: 0.2, frf: 7000, gamma: 3.6e-5, fx: 0, fy: 0, micGain: 0, tickF: 0, tickA: 0, raw: false, ks: [] };
        this.ions = []; this.tau = 0; this.t = 0; this.peak = 0.3; this.lp = [0, 0, 0, 0]; this.count = 0; this.micLevel = 0;
        this.port.onmessage = e => {
          const d = e.data;
          if (d.p) Object.assign(this.p, d.p);
          if (d.ks) { this.ions = d.ks.map((k, i) => { const S = { s: [0,0,0,0], k, lost: false, amp: 0 }; load(S, i); return S; }); }
          if (d.reload) this.ions.forEach((S, i) => load(S, i));
          if (d.kick) this.ions.forEach(S => { if (!S.lost) { S.s[2] += d.kick * (Math.random() - 0.5); S.s[3] += d.kick * (Math.random() - 0.5); } });
        };
      }
      process(inputs, outputs) {
        const out = outputs[0], L = out[0], R = out[1] || out[0], flat = outputs[1] || [], p = this.p, mic = inputs[0] && inputs[0][0];
        const h = Math.PI * p.frf / sampleRate, dt = 1 / sampleRate, SUB = 4; // ~28 steps per RF period: RK4 at 7 would damp the light ions
        const al = 1 - Math.exp(-2 * Math.PI * 2200 / sampleRate);
        for (let i = 0; i < L.length; i++) {
          let tick = 0;
          if (mic) { const m = mic[i] * p.micGain; tick += m; this.micLevel = Math.max(Math.abs(m), this.micLevel * 0.9995); }
          if (p.tickA > 0 && p.tickF > 0) tick += p.tickA * Math.sin(2 * Math.PI * p.tickF * this.t);
          let sx = 0, sy = 0;
          for (const S of this.ions) {
            if (S.lost) continue;
            for (let k = 0; k < SUB; k++) rk4(p, S, S, this.tau + k * h / SUB, h / SUB, tick);
            if (lost(S)) { S.lost = true; continue; }
            const r = Math.hypot(S.s[0], S.s[1]); S.amp = Math.max(r, S.amp * 0.9997);
            sx += S.s[2]; sy += S.s[3]; // image current: the velocity, summed over the cloud
          }
          this.tau += h; this.t += dt;
          // two one-pole low-passes: the drive goes, the secular tones stay
          const lp = this.lp; lp[0] += al * (sx - lp[0]); lp[1] += al * (lp[0] - lp[1]); lp[2] += al * (sy - lp[2]); lp[3] += al * (lp[2] - lp[3]);
          const ox = p.raw ? sx : lp[1], oy = p.raw ? sy : lp[3];
          const m = Math.max(Math.abs(ox), Math.abs(oy)); this.peak = Math.max(m, this.peak * 0.99998, 0.02);
          const g = 0.5 / this.peak; L[i] = ox * g; R[i] = oy * g; if (flat[1]) { flat[0][i] = ox; flat[1][i] = oy; }   // the second output is not levelled: the recorder reads it
          if (++this.count >= 1024) { this.count = 0; this.port.postMessage({ ions: this.ions.map(S => ({ x: S.s[0], y: S.s[1], amp: S.amp, lost: S.lost })), tau: this.tau, mic: this.micLevel }); }
        }
        return true;
      }
    }
    registerProcessor('trap-instrument', TrapInstrument);
  `;

  // ---------- monodromy, for the labels and the diagram ----------
  function monodromy(a, q) {
    const N = 160, h = Math.PI / N; let u1 = 1, v1 = 0, u2 = 0, v2 = 1, tau = 0; const f = (t, u) => -(a - 2 * q * Math.cos(2 * t)) * u;
    for (let i = 0; i < N; i++) {
      const k1a = v1, k1b = f(tau, u1), k1c = v2, k1d = f(tau, u2);
      const k2a = v1 + 0.5 * h * k1b, k2b = f(tau + 0.5 * h, u1 + 0.5 * h * k1a), k2c = v2 + 0.5 * h * k1d, k2d = f(tau + 0.5 * h, u2 + 0.5 * h * k1c);
      const k3a = v1 + 0.5 * h * k2b, k3b = f(tau + 0.5 * h, u1 + 0.5 * h * k2a), k3c = v2 + 0.5 * h * k2d, k3d = f(tau + 0.5 * h, u2 + 0.5 * h * k2c);
      const k4a = v1 + h * k3b, k4b = f(tau + h, u1 + h * k3a), k4c = v2 + h * k3d, k4d = f(tau + h, u2 + h * k3c);
      u1 += h / 6 * (k1a + 2 * k2a + 2 * k3a + k4a); v1 += h / 6 * (k1b + 2 * k2b + 2 * k3b + k4b); u2 += h / 6 * (k1c + 2 * k2c + 2 * k3c + k4c); v2 += h / 6 * (k1d + 2 * k2d + 2 * k3d + k4d); tau += h;
    }
    return u1 + v2;
  }
  const beta = (a, q) => { const tr = monodromy(a, q); return Math.abs(tr) < 2 ? Math.acos(tr / 2) / Math.PI : NaN; };
  const NOTE = f => { if (!(f > 0)) return ''; const n = ['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B']; const k = Math.round(12 * Math.log2(f / 440)) + 57; return k < 0 ? '' : n[((k % 12) + 12) % 12] + Math.floor(k / 12); };

  // ---------- state ----------
  const P = { a: 0, q: 0.2, frf: 7000, gamma: 3.6e-5, fx: 0, fy: 0, micGain: 0, tickF: 0, tickA: 0, raw: false };
  const on = [false, true, true, true, false, false];
  let view = { ions: [], tau: 0, mic: 0 }, paused = false, slowPhase = 0;
  const $ = id => document.getElementById(id);
  const active = () => SPECIES.map((sp, i) => ({ ...sp, i, k: MREF / sp.m })).filter(sp => on[sp.i]);
  function info() { return active().map(sp => { const bx = beta(P.a * sp.k, P.q * sp.k), by = beta(-P.a * sp.k, -P.q * sp.k); const ok = isFinite(bx) && isFinite(by); return { ...sp, bx, by, ok, fx: ok ? bx * P.frf / 2 : NaN, fy: ok ? by * P.frf / 2 : NaN }; }); }

  // ---------- canvases ----------
  const cvs = { field: $('field'), stab: $('stab'), spec: $('spec') }, ctxs = {}; for (const k in cvs) ctxs[k] = cvs[k].getContext('2d');
  let stabImage = null; const QMAX = 1.2, AMAX = 0.6;
  function fit(cv) { const r = cv.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2); const w = Math.max(2, Math.round(r.width * d)), h = Math.max(2, Math.round(r.height * d)); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; if (cv === cvs.stab) stabImage = null; } }
  function fitAll() { for (const k in cvs) fit(cvs[k]); }
  if (window.ResizeObserver) { const ro = new ResizeObserver(fitAll); for (const k in cvs) ro.observe(cvs[k].parentElement); } else addEventListener('resize', fitAll);
  fitAll();

  function drawField(now) {
    const cv = cvs.field, ctx = ctxs.field, W = cv.width, H = cv.height, sc = Math.min(W, H) / 3.0, cx = W / 2, cy = H / 2;
    const X = x => cx + x * sc, Y = y => cy - y * sc, fs = Math.max(9, Math.min(W, H) * 0.045);
    ctx.clearRect(0, 0, W, H); ctx.font = `500 ${fs}px "Segoe UI", system-ui, sans-serif`;
    const sgn = Math.cos(slowPhase); // the drive, slowed to visible: ~1000x slower than the sound
    const n = 13, step = 2.6 / (n - 1);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = -1.3 + i * step, y = -1.3 + j * step, ex = sgn * x + P.fx * 3, ey = -sgn * y + P.fy * 3, m = Math.hypot(ex, ey); if (m < 0.02) continue;
      const L = Math.min(0.13, 0.12 * m) * sc, ux = ex / m, uy = ey / m, x0 = X(x) - ux * L / 2, y0 = Y(y) + uy * L / 2, x1 = X(x) + ux * L / 2, y1 = Y(y) - uy * L / 2;
      ctx.strokeStyle = `rgba(146,162,166,${0.3 + 0.45 * Math.min(1, m)})`; ctx.lineWidth = Math.max(1, sc * 0.012);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      const hl = L * 0.35; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x1 - hl * (ux * 0.9 - uy * 0.5), y1 + hl * (uy * 0.9 + ux * 0.5)); ctx.moveTo(x1, y1); ctx.lineTo(x1 - hl * (ux * 0.9 + uy * 0.5), y1 + hl * (uy * 0.9 - ux * 0.5)); ctx.stroke();
    }
    const er = Math.max(5, sc * 0.075), colX = sgn >= 0 ? AMBER : '#6777B6', colY = sgn >= 0 ? '#6777B6' : AMBER;
    for (const [x, y, c] of [[1.45, 0, colX], [-1.45, 0, colX], [0, 1.45, colY], [0, -1.45, colY]]) { ctx.fillStyle = c; ctx.globalAlpha = 0.35 + 0.65 * Math.abs(sgn); ctx.beginPath(); ctx.arc(X(x), Y(y), er, 0, Math.PI * 2); ctx.fill(); }
    ctx.globalAlpha = 1;
    // the ions: a ring for the amplitude of each, a dot where it is
    const inf = info();
    view.ions.forEach((io, idx) => { const sp = inf[idx]; if (!sp) return;
      const px = X(io.x), py = Y(io.y), r = Math.max(0.02, Math.min(2.5, io.amp)) * sc;
      if (io.lost) { ctx.strokeStyle = sp.col; ctx.globalAlpha = 0.35; ctx.setLineDash([3, 5]); ctx.beginPath(); ctx.arc(cx, cy, 2.2 * sc, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; return; }
      ctx.strokeStyle = sp.col; ctx.globalAlpha = 0.55; ctx.lineWidth = Math.max(1, sc * 0.012); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke(); ctx.globalAlpha = 1;
      const g = ctx.createRadialGradient(px, py, 1, px, py, sc * 0.14); g.addColorStop(0, sp.col); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.globalAlpha = 0.7; ctx.beginPath(); ctx.arc(px, py, sc * 0.14, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
      ctx.fillStyle = '#f3f0fa'; ctx.beginPath(); ctx.arc(px, py, Math.max(2.5, sc * 0.03), 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = sp.col; ctx.textAlign = 'left'; ctx.fillText(sp.name, px + sc * 0.06, py - sc * 0.05);
    });
    ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.fillText('the RF field, slowed ~1000×; drag to push the cloud', fs * 0.8, fs * 1.4);
    ctx.textAlign = 'right'; ctx.fillText(audio ? `mic ${P.micGain > 0 ? (20 * Math.log10(Math.max(1e-4, view.mic))).toFixed(0) + ' dB' : 'off'}` : 'press Hear it', W - fs * 0.8, fs * 1.4);
  }
  // drag on the field: a stray DC field
  (() => { let down = false; const set = e => { const r = cvs.field.getBoundingClientRect(); P.fx = ((e.clientX - r.left) / r.width - 0.5) * 0.5; P.fy = -((e.clientY - r.top) / r.height - 0.5) * 0.5; send(); };
    cvs.field.addEventListener('pointerdown', e => { down = true; cvs.field.setPointerCapture(e.pointerId); set(e); });
    cvs.field.addEventListener('pointermove', e => { if (down) set(e); });
    const up = () => { down = false; P.fx = 0; P.fy = 0; send(); }; cvs.field.addEventListener('pointerup', up); cvs.field.addEventListener('pointercancel', up); })();

  function stabilityImage(W, H) {
    const img = ctxs.stab.createImageData(W, H), d = img.data, cols = Math.min(W, 150), rows = Math.min(H, 120), cache = new Uint8Array(cols * rows);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { const q = QMAX * (i + 0.5) / cols, a = AMAX - 2 * AMAX * (j + 0.5) / rows; const sx = Math.abs(monodromy(a, q)) < 2, sy = Math.abs(monodromy(-a, -q)) < 2; cache[j * cols + i] = sx && sy ? 3 : sx || sy ? 1 : 0; }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = cache[Math.min(rows - 1, Math.floor(y / H * rows)) * cols + Math.min(cols - 1, Math.floor(x / W * cols))], k = 4 * (y * W + x); if (c === 3) { d[k] = 225; d[k + 1] = 144; d[k + 2] = 62; d[k + 3] = 110; } else if (c) { d[k] = 103; d[k + 1] = 119; d[k + 2] = 182; d[k + 3] = 55; } }
    return img;
  }
  function drawStab() {
    const cv = cvs.stab, ctx = ctxs.stab, W = cv.width, H = cv.height; ctx.clearRect(0, 0, W, H);
    const fs = Math.max(9, Math.min(26, Math.min(W, H) * 0.075)); ctx.font = `500 ${fs}px "Segoe UI", system-ui, sans-serif`;
    if (!stabImage) stabImage = stabilityImage(W, H); ctx.putImageData(stabImage, 0, 0);
    ctx.strokeStyle = 'rgba(146,162,166,.5)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();
    // the operating line: every species on one line through the origin
    const PX = (a, q) => [q / QMAX * W, (AMAX - a) / (2 * AMAX) * H];
    if (P.q > 0) { const t = QMAX / P.q, [x1, y1] = PX(P.a * t, P.q * t); ctx.strokeStyle = 'rgba(243,240,250,.35)'; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(...PX(0, 0)); ctx.lineTo(x1, y1); ctx.stroke(); ctx.setLineDash([]); }
    for (const sp of info()) { const [x, y] = PX(P.a * sp.k, P.q * sp.k); if (x > W + 10) continue; ctx.fillStyle = sp.col; ctx.beginPath(); ctx.arc(Math.min(W - 3, x), y, Math.max(3, W * 0.018), 0, Math.PI * 2); ctx.fill(); ctx.textAlign = 'left'; ctx.fillText(sp.name, Math.min(W - fs * 2.2, x + fs * 0.4), y - fs * 0.4); }
    ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.fillText('stable, by mass: drag to set a and q', fs * 0.6, fs * 1.3);
    ctx.textAlign = 'right'; ctx.fillText('q →', W - fs * 0.5, H - fs * 0.5);
  }
  (() => { let down = false; const set = e => { const r = cvs.stab.getBoundingClientRect(); P.q = Math.max(0.01, Math.min(QMAX, (e.clientX - r.left) / r.width * QMAX)); P.a = Math.max(-AMAX, Math.min(AMAX, AMAX - (e.clientY - r.top) / r.height * 2 * AMAX)); syncSliders(); changed(); };
    cvs.stab.addEventListener('pointerdown', e => { down = true; cvs.stab.setPointerCapture(e.pointerId); set(e); }); cvs.stab.addEventListener('pointermove', e => { if (down) set(e); }); cvs.stab.addEventListener('pointerup', () => { down = false; }); })();

  let analyser = null, specBuf = null; const FMAX = 3000;
  function drawSpec() {
    const cv = cvs.spec, ctx = ctxs.spec, W = cv.width, H = cv.height; ctx.clearRect(0, 0, W, H);
    const fs = Math.max(9, H * 0.16); ctx.font = `500 ${fs}px "Segoe UI", system-ui, sans-serif`;
    if (analyser) { analyser.getFloatFrequencyData(specBuf); const binHz = audio.sampleRate / analyser.fftSize, nb = Math.min(specBuf.length, Math.floor(FMAX / binHz));
      ctx.beginPath(); for (let i = 0; i < nb; i++) { const v = Math.max(0, (specBuf[i] + 100) / 100), x = i / nb * W, y = H - v * H * 0.92; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fillStyle = 'rgba(146,162,166,.35)'; ctx.fill(); }
    let row = 0;
    for (const sp of info()) { if (!sp.ok) continue; const x = sp.fx / FMAX * W; if (x > W) continue; ctx.strokeStyle = sp.col; ctx.setLineDash([3, 4]); ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = sp.col; ctx.textAlign = 'center'; ctx.fillText(`${sp.name} ${sp.fx.toFixed(0)}`, Math.max(fs * 2, Math.min(W - fs * 2, x)), fs * (1.1 + 1.1 * (row++ % 2))); }
    if (P.tickA > 0 && P.tickF > 0) { const x = P.tickF / FMAX * W; ctx.strokeStyle = '#f3f0fa'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); ctx.lineWidth = 1; ctx.fillStyle = '#f3f0fa'; ctx.textAlign = 'center'; ctx.fillText(`tickle ${P.tickF.toFixed(0)} Hz`, Math.max(fs * 3, Math.min(W - fs * 3, x)), fs * 3.3); }
    ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.fillText(analyser ? 'image current on the electrodes · drag here to tickle' : 'drag here to set the tickle tone', fs * 0.6, H - fs * 0.4);
    ctx.textAlign = 'right'; ctx.fillText(`0 … ${FMAX} Hz`, W - fs * 0.5, H - fs * 0.4);
  }
  (() => { let down = false; const set = e => { const r = cvs.spec.getBoundingClientRect(); P.tickF = Math.max(20, (e.clientX - r.left) / r.width * FMAX); P.tickA = +$('tick').value / 100 * TICK; send(); };
    cvs.spec.addEventListener('pointerdown', e => { down = true; cvs.spec.setPointerCapture(e.pointerId); if (+$('tick').value === 0) { $('tick').value = 40; } set(e); }); cvs.spec.addEventListener('pointermove', e => { if (down) set(e); });
    const up = () => { down = false; if (!$('hold').matches('[aria-pressed="true"]')) { P.tickA = 0; send(); } }; cvs.spec.addEventListener('pointerup', up); cvs.spec.addEventListener('pointercancel', up); })();

  function caption() {
    const inf = info(); if (!inf.length) { $('caption').innerHTML = '<b>Empty trap.</b> Load a species.'; return; }
    const parts = inf.map((sp, idx) => { const io = view.ions[idx]; if (!sp.ok) return `<span style="color:${sp.col}">${sp.name}</span> unstable at this q`; if (io && io.lost) return `<span style="color:${sp.col}">${sp.name}</span> ejected`; return `<span style="color:${sp.col}">${sp.name}</span> ${sp.fx.toFixed(0)} Hz ${NOTE(sp.fx)}${Math.abs(sp.fy - sp.fx) > 1 ? ` / ${sp.fy.toFixed(0)} Hz right` : ''}`; });
    $('caption').innerHTML = `<b>The chord, by mass.</b> ${parts.join(' · ')}. Pitch goes as β(a, q) with q ∝ 1/m; raise q and the lightest leaves first. A tickle at a species’ note pumps it out of the trap.`;
  }

  // ---------- sound ----------
  let audio = null, node = null, micStream = null, micSource = null, bus = null;
  const struck = (kind, ion, lead) => { if (window.ionRec) window.ionRec.strike(kind, ion, lead); };   // tells the recorder, js/ion-save.js
  function send() { if (node) node.port.postMessage({ p: { a: P.a, q: P.q, frf: P.frf, gamma: P.gamma, fx: P.fx, fy: P.fy, micGain: P.micGain, tickF: P.tickF, tickA: P.tickA, raw: P.raw } }); }
  function sendSpecies() { if (node) node.port.postMessage({ ks: active().map(sp => sp.k) }); view.ions = active().map(() => ({ x: 0, y: 0, amp: 0, lost: false })); }
  async function startAudio() {
    audio = new (window.AudioContext || window.webkitAudioContext)();
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    await audio.audioWorklet.addModule(url);
    node = new AudioWorkletNode(audio, 'trap-instrument', { numberOfInputs: 1, numberOfOutputs: 2, outputChannelCount: [2, 2] });
    node.port.onmessage = e => { if (e.data.ions) { view = e.data; } };
    const gain = bus = audio.createGain(); gain.gain.value = 0.6; node.connect(gain).connect(audio.destination);
    analyser = audio.createAnalyser(); analyser.fftSize = 8192; analyser.smoothingTimeConstant = 0.7; specBuf = new Float32Array(analyser.frequencyBinCount);
    const split = audio.createChannelSplitter(2); node.connect(split); split.connect(analyser, 0);
    sendSpecies(); send(); if (paused) audio.suspend();
  }
  function stopAudio() { if (micStream) micStream.getTracks().forEach(t => t.stop()); micStream = null; micSource = null; if (audio) audio.close(); audio = null; node = null; analyser = null; $('mic').setAttribute('aria-pressed', 'false'); P.micGain = 0; }
  $('hear').onclick = async e => { const b = e.currentTarget; try { if (!audio) { await startAudio(); b.setAttribute('aria-pressed', 'true'); } else { stopAudio(); b.setAttribute('aria-pressed', 'false'); } } catch (err) { $('caption').textContent = 'Sound could not start here: ' + err.message; } };
  $('mic').onclick = async e => { const b = e.currentTarget;
    try { if (!audio) await startAudio(), $('hear').setAttribute('aria-pressed', 'true');
      if (!micStream) { micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); micSource = audio.createMediaStreamSource(micStream); micSource.connect(node); P.micGain = +$('micgain').value / 100 * MIC; b.setAttribute('aria-pressed', 'true'); }
      else { micStream.getTracks().forEach(t => t.stop()); micStream = null; P.micGain = 0; b.setAttribute('aria-pressed', 'false'); }
      send(); } catch (err) { $('caption').textContent = 'No microphone: ' + err.message; } };

  // ---------- controls ----------
  function syncSliders() { $('a').value = P.a; $('q').value = P.q; $('aval').textContent = P.a.toFixed(2); $('qval').textContent = P.q.toFixed(2); }
  function changed() { send(); caption(); }
  $('a').oninput = e => { P.a = +e.target.value; $('aval').textContent = P.a.toFixed(2); changed(); };
  $('q').oninput = e => { P.q = +e.target.value; $('qval').textContent = P.q.toFixed(2); changed(); };
  $('frf').oninput = e => { P.frf = +e.target.value; $('frfval').textContent = (P.frf / 1000).toFixed(1) + ' kHz'; changed(); };
  $('cool').oninput = e => { const v = +e.target.value / 100; P.gamma = v * v * 4e-4; const T = 2 / (P.gamma * Math.PI * P.frf); $('coolval').textContent = v === 0 ? 'none' : T > 1 ? T.toFixed(1) + ' s' : (T * 1000).toFixed(0) + ' ms'; send(); };
  $('micgain').oninput = e => { if (micStream) { P.micGain = +e.target.value / 100 * MIC; send(); } };
  $('tick').oninput = e => { if ($('hold').matches('[aria-pressed="true"]')) { P.tickA = +e.target.value / 100 * TICK; send(); } };
  $('hold').onclick = e => { const h = e.currentTarget.getAttribute('aria-pressed') !== 'true'; e.currentTarget.setAttribute('aria-pressed', String(h)); P.tickA = h ? +$('tick').value / 100 * TICK : 0; if (h && !P.tickF) P.tickF = 400; send(); };
  $('raw').onclick = e => { P.raw = !P.raw; e.currentTarget.setAttribute('aria-pressed', String(P.raw)); send(); };
  $('kick').onclick = () => { if (node) { node.port.postMessage({ kick: 0.15 }); struck('kick'); } };
  $('reload').onclick = () => { if (node) { node.port.postMessage({ reload: true }); struck('reload'); } view.ions.forEach(io => { io.lost = false; io.amp = 0; }); caption(); };
  const box = $('species'); SPECIES.forEach((sp, i) => { const b = document.createElement('button'); b.innerHTML = `<span style="color:${on[i] ? '#1a1200' : sp.col}">${sp.name}</span><span class="w">${sp.m}</span>`; b.setAttribute('aria-pressed', String(on[i])); b.style.setProperty('--on', sp.col);
    b.onclick = () => { on[i] = !on[i]; b.setAttribute('aria-pressed', String(on[i])); b.firstChild.style.color = on[i] ? '#1a1200' : sp.col; sendSpecies(); caption(); }; box.appendChild(b); });
  function setPaused(p) { paused = p; const b = $('pause'); b.setAttribute('aria-pressed', String(paused)); b.textContent = paused ? 'Play' : 'Pause'; if (audio) (paused ? audio.suspend() : audio.resume()); }
  $('pause').onclick = () => setPaused(!paused);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) setPaused(true);

  // a door for a sensor: window.trap.set({a, q, frf, gamma, fx, fy}), window.trap.tickle(hz, amp 0..1), window.trap.species([true,...])
  window.trap = { set(o) { Object.assign(P, o); syncSliders(); changed(); }, tickle(hz, amp) { P.tickF = hz; P.tickA = Math.max(0, Math.min(1, amp)) * TICK; send(); }, species(arr) { arr.forEach((v, i) => { on[i] = !!v; }); box.querySelectorAll('button').forEach((b, i) => { b.setAttribute('aria-pressed', String(on[i])); b.firstChild.style.color = on[i] ? '#1a1200' : SPECIES[i].col; }); sendSpecies(); caption(); }, state: () => ({ ...P, species: on.slice(), ions: view.ions }) };

  // what the recorder needs to know; js/ion-save.js does the rest. Frequencies are kept in units of 3% of the drive,
  // so that the recording's base pitch is one that can be heard: f = 0.03 frf * w, with w = beta / 0.06.
  const UNIT = 0.03, ringTime = () => P.gamma > 0 ? 2 / (P.gamma * Math.PI * P.frf) : 0;
  window.ionHost = {
    async ready() { if (!audio) { await startAudio(); $('hear').setAttribute('aria-pressed', 'true'); } if (paused) setPaused(false); return { ctx: audio, heard: bus, raw: { node, output: 1 } }; },
    modes() {
      const sp = info(), all = sp.flatMap(s => s.ok ? [s.bx, s.by] : [0, 0]), notes = all.length, near = (a, b) => Math.abs(a - b) * P.frf / 2 < 3;
      if (P.tickA > 0 && P.tickF > 0) all.push(2 * P.tickF / P.frf);      // under a steady tickle the ions also move at the tickle's own pitch
      return { driven: notes, omega: all.map(b => b / (2 * UNIT)), map: { f0: UNIT * P.frf, gamma: 1, tau: ringTime(), delta: 0, lift: 0 },
        // left is motion along x, right along y; the current is a velocity, so divide by the frequency
        shape: (k, l, r) => k >= notes ? sp.flatMap(s => s.ok ? [Math.abs(l) / all[k] / sp.length, Math.abs(r) / all[k] / sp.length, 0] : [0, 0, 0]) : sp.flatMap(s => s.ok && all[k] > 0 ? [near(s.bx, all[k]) ? Math.abs(l) / all[k] : 0, near(s.by, all[k]) ? Math.abs(r) / all[k] : 0, 0] : [0, 0, 0]) };
    },
    about() {
      const sp = active();
      return { tool: 'ion-trap', crystal: 'ion-trap', N: sp.length, header: { f0: UNIT * P.frf, gamma: 1, tau: ringTime() || 4, delta: 0, lift: 0 }, camera: window.ionView,
        ions: sp.map((s, i) => ({ index: i, xyz: [Math.cos(i * 1.7), Math.sin(i * 1.7), 0] })), info: { species: sp.map(s => s.m).join(','), drive: P.frf, a: P.a, q: P.q } };
    },
  };

  let last = performance.now();
  function frame(now) { const dt = Math.min(0.05, (now - last) / 1000); last = now; if (!paused) slowPhase += 2 * Math.PI * 1.2 * dt; drawField(now); drawStab(); drawSpec(); requestAnimationFrame(frame); }
  syncSliders(); sendSpecies(); caption(); requestAnimationFrame(frame);
})();
