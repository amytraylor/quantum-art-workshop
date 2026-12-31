/* =============================================================================
 *  Paul trap, Penning trap: the trajectory is the waveform.
 *
 *  Paul trap, radial plane of a linear quadrupole, in Mathieu form with
 *  tau = Omega t / 2:
 *      x'' = -(a - 2q cos 2tau) x + fx
 *      y'' = -(-a + 2q cos 2tau) y + fy
 *  a is the DC voltage, q the RF voltage, (fx, fy) a stray DC field. The same
 *  dimensionless equation is integrated twice: once on the display clock,
 *  slow enough to see the micromotion, and once per audio sample inside an
 *  AudioWorklet, with the RF drive at an audible frequency. x is the left
 *  channel, y the right. Nothing is mapped: the sound is the motion.
 *
 *  Penning trap, radial plane, with tau = omega_z t and R = omega_c / omega_z:
 *      x'' =  R y' + x/2
 *      y'' = -R x' + y/2
 *  Two modes: the modified cyclotron omega_+ and the magnetron omega_-.
 *
 *  Stability of the Paul trap is computed, not drawn: the monodromy matrix of
 *  the Mathieu equation over one drive period, |trace| < 2, for (a, q) and
 *  (-a, -q) both. cos(pi beta) = trace / 2 gives beta, so the secular
 *  frequency shown is exact, not the small-q estimate.
 * ========================================================================== */
(() => {
  "use strict";

  // ---------- the equations, as a string shared with the audio thread ----------
  const PHYSICS = `
    function deriv(p, tau, s, out) {
      if (p.mode === 'paul') {
        const c = Math.cos(2 * tau);
        out[0] = s[2]; out[1] = s[3];
        out[2] = -(p.a - 2 * p.q * c) * s[0] + p.fx;
        out[3] = -(-p.a + 2 * p.q * c) * s[1] + p.fy;
      } else {
        out[0] = s[2]; out[1] = s[3];
        out[2] =  p.R * s[3] + 0.5 * s[0] + p.fx;
        out[3] = -p.R * s[2] + 0.5 * s[1] + p.fy;
      }
    }
    function rk4(p, S, h) { // S = {s:[x,y,vx,vy], tau}
      const s = S.s, k1 = [0,0,0,0], k2 = [0,0,0,0], k3 = [0,0,0,0], k4 = [0,0,0,0], t = [0,0,0,0];
      deriv(p, S.tau, s, k1);
      for (let i = 0; i < 4; i++) t[i] = s[i] + 0.5 * h * k1[i];
      deriv(p, S.tau + 0.5 * h, t, k2);
      for (let i = 0; i < 4; i++) t[i] = s[i] + 0.5 * h * k2[i];
      deriv(p, S.tau + 0.5 * h, t, k3);
      for (let i = 0; i < 4; i++) t[i] = s[i] + h * k3[i];
      deriv(p, S.tau + h, t, k4);
      for (let i = 0; i < 4; i++) s[i] += h / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
      S.tau += h;
    }
    const LOST = 6;
    function lost(S) { return Math.abs(S.s[0]) > LOST || Math.abs(S.s[1]) > LOST || !isFinite(S.s[0]) || !isFinite(S.s[1]); }
    function reload(S) { S.s[0] = 0.5; S.s[1] = 0.3; S.s[2] = 0; S.s[3] = 0; }
  `;
  // eslint-disable-next-line no-new-func
  const { deriv, rk4, lost, reload } = new Function(PHYSICS + '; return { deriv, rk4, lost, reload };')();

  // ---------- Mathieu stability: monodromy over one period ----------
  function monodromy(a, q) {
    const N = 160, h = Math.PI / N; let u1 = 1, v1 = 0, u2 = 0, v2 = 1, tau = 0;
    const f = (t, u) => -(a - 2 * q * Math.cos(2 * t)) * u;
    for (let i = 0; i < N; i++) {
      // RK4 on both fundamental solutions at once
      const k1a = v1, k1b = f(tau, u1), k1c = v2, k1d = f(tau, u2);
      const k2a = v1 + 0.5 * h * k1b, k2b = f(tau + 0.5 * h, u1 + 0.5 * h * k1a), k2c = v2 + 0.5 * h * k1d, k2d = f(tau + 0.5 * h, u2 + 0.5 * h * k1c);
      const k3a = v1 + 0.5 * h * k2b, k3b = f(tau + 0.5 * h, u1 + 0.5 * h * k2a), k3c = v2 + 0.5 * h * k2d, k3d = f(tau + 0.5 * h, u2 + 0.5 * h * k2c);
      const k4a = v1 + h * k3b, k4b = f(tau + h, u1 + h * k3a), k4c = v2 + h * k3d, k4d = f(tau + h, u2 + h * k3c);
      u1 += h / 6 * (k1a + 2 * k2a + 2 * k3a + k4a); v1 += h / 6 * (k1b + 2 * k2b + 2 * k3b + k4b);
      u2 += h / 6 * (k1c + 2 * k2c + 2 * k3c + k4c); v2 += h / 6 * (k1d + 2 * k2d + 2 * k3d + k4d);
      tau += h;
    }
    return u1 + v2; // trace
  }
  function beta(a, q) { const tr = monodromy(a, q); return Math.abs(tr) < 2 ? Math.acos(tr / 2) / Math.PI : NaN; }

  // ---------- state ----------
  const P = { mode: 'paul', a: 0, q: 0.3, fx: 0, fy: 0, R: 5 };
  let frf = 900, fz = 120;         // audio: RF drive in Hz, Penning axial frequency in Hz
  const VIS = { paul: 1.4, penning: 0.6 }; // display clock: cycles per second of the drive / of omega_z
  const S = { s: [0.5, 0.3, 0, 0], tau: 0 };
  let paused = false, lostAt = 0, trail = [], secular = [], lp = [0.5, 0.3];
  const $ = id => document.getElementById(id);
  const NOTE = f => { if (!(f > 0)) return ''; const n = ['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B']; const k = Math.round(12 * Math.log2(f / 440)) + 57; return k < 0 ? 'below hearing' : n[((k % 12) + 12) % 12] + Math.floor(k / 12); };
  const INK = '#b6b2a8', AMBER = '#E1903E', PERI = '#6777B6', ROSE = '#D17089', GREYBLUE = '#92A2A6';

  // ---------- canvases ----------
  const cvs = { field: $('field'), saddle: $('saddle'), stab: $('stab'), spec: $('spec') };
  const ctxs = {}; for (const k in cvs) ctxs[k] = cvs[k].getContext('2d');
  let stabImage = null; const QMAX = 1.5, AMAX = 0.75;
  function fit(cv) { const r = cv.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2); const w = Math.max(2, Math.round(r.width * d)), h = Math.max(2, Math.round(r.height * d)); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; if (cv === cvs.stab) stabImage = null; } }
  function fitAll() { for (const k in cvs) fit(cvs[k]); }
  if (window.ResizeObserver) { const ro = new ResizeObserver(fitAll); for (const k in cvs) ro.observe(cvs[k].parentElement); } else addEventListener('resize', fitAll);
  fitAll();

  // ---------- the field panel: electrodes, quiver, trajectory ----------
  function drawField(now) {
    const cv = cvs.field, ctx = ctxs.field, W = cv.width, H = cv.height, sc = Math.min(W, H) / 3.0, cx = W / 2, cy = H / 2;
    const X = x => cx + x * sc, Y = y => cy - y * sc, fs = Math.max(9, Math.min(W, H) * 0.045);
    ctx.clearRect(0, 0, W, H); ctx.font = `500 ${fs}px "Segoe UI", system-ui, sans-serif`;
    const sgn = P.mode === 'paul' ? Math.cos(2 * S.tau) : 1;
    // quiver: E ∝ (x, -y) sgn for the RF quadrupole; (x, y)/2 outward for the Penning DC saddle in the radial plane
    const n = 13, step = 2.6 / (n - 1);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = -1.3 + i * step, y = -1.3 + j * step;
      let ex, ey; if (P.mode === 'paul') { ex = sgn * x; ey = -sgn * y; } else { ex = 0.5 * x; ey = 0.5 * y; }
      const m = Math.hypot(ex, ey); if (m < 0.02) continue;
      const L = Math.min(0.13, 0.12 * m) * sc, ux = ex / m, uy = ey / m;
      const x0 = X(x) - ux * L / 2, y0 = Y(y) + uy * L / 2, x1 = X(x) + ux * L / 2, y1 = Y(y) - uy * L / 2;
      ctx.strokeStyle = `rgba(146,162,166,${0.35 + 0.5 * Math.min(1, m)})`; ctx.lineWidth = Math.max(1, sc * 0.012);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      const hl = L * 0.35; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x1 - hl * (ux * 0.9 - uy * 0.5), y1 + hl * (uy * 0.9 + ux * 0.5)); ctx.moveTo(x1, y1); ctx.lineTo(x1 - hl * (ux * 0.9 + uy * 0.5), y1 + hl * (uy * 0.9 - ux * 0.5)); ctx.stroke();
    }
    // electrodes: the x pair and the y pair, opposite in sign, swapping with the drive
    const er = Math.max(5, sc * 0.075);
    const colX = P.mode === 'paul' ? (sgn >= 0 ? AMBER : PERI) : GREYBLUE, colY = P.mode === 'paul' ? (sgn >= 0 ? PERI : AMBER) : GREYBLUE;
    for (const [x, y, c] of [[1.45, 0, colX], [-1.45, 0, colX], [0, 1.45, colY], [0, -1.45, colY]]) { ctx.fillStyle = c; ctx.globalAlpha = P.mode === 'paul' ? 0.35 + 0.65 * Math.abs(sgn) : 0.8; ctx.beginPath(); ctx.arc(X(x), Y(y), er, 0, Math.PI * 2); ctx.fill(); }
    ctx.globalAlpha = 1;
    if (P.mode === 'penning') { // B out of the page, as dots in circles at the corners
      ctx.strokeStyle = ROSE; ctx.fillStyle = ROSE; ctx.lineWidth = 1.5;
      for (const [x, y] of [[-1.3, 1.3], [1.3, 1.3], [-1.3, -1.3], [1.3, -1.3]]) { ctx.beginPath(); ctx.arc(X(x), Y(y), er * 0.8, 0, Math.PI * 2); ctx.stroke(); ctx.beginPath(); ctx.arc(X(x), Y(y), er * 0.22, 0, Math.PI * 2); ctx.fill(); }
      ctx.fillStyle = ROSE; ctx.textAlign = 'left'; ctx.fillText('B out of the page', X(-1.3) + er * 1.3, Y(-1.3) + fs * 1.5);
    }
    // trajectory: micromotion in periwinkle, the secular path in amber
    ctx.lineWidth = Math.max(1, sc * 0.008); ctx.strokeStyle = 'rgba(103,119,182,.75)'; ctx.beginPath();
    trail.forEach(([x, y], i) => i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))); ctx.stroke();
    ctx.lineWidth = Math.max(1.5, sc * 0.014); ctx.strokeStyle = 'rgba(225,144,62,.9)'; ctx.beginPath();
    secular.forEach(([x, y], i) => i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))); ctx.stroke();
    // the ion
    const [x, y] = S.s, px = X(x), py = Y(y), R = Math.max(10, sc * 0.16);
    const g = ctx.createRadialGradient(px, py, 1, px, py, R); g.addColorStop(0, 'rgba(226,228,255,.95)'); g.addColorStop(0.3, 'rgba(103,119,182,.5)'); g.addColorStop(1, 'rgba(103,119,182,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, py, R, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f3f0fa'; ctx.beginPath(); ctx.arc(px, py, Math.max(3, sc * 0.035), 0, Math.PI * 2); ctx.fill();
    // the force on the ion now, as one arrow
    const d = [0, 0, 0, 0]; deriv(P, S.tau, S.s, d); const fm = Math.hypot(d[2], d[3]);
    if (fm > 1e-3) { const L = Math.min(0.5, 0.35 * fm) * sc; ctx.strokeStyle = ROSE; ctx.lineWidth = Math.max(1.5, sc * 0.016); ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + d[2] / fm * L, py - d[3] / fm * L); ctx.stroke(); }
    ctx.fillStyle = INK; ctx.textAlign = 'left';
    ctx.fillText(P.mode === 'paul' ? 'RF quadrupole field, now' : 'DC field in the radial plane, pushing out', fs * 0.8, fs * 1.4);
    ctx.textAlign = 'right';
    if (lostAt && now - lostAt < 1800) { ctx.fillStyle = ROSE; ctx.fillText('ion lost: unstable', W - fs * 0.8, fs * 1.4); }
    else { ctx.fillStyle = INK; ctx.fillText(P.mode === 'paul' ? `drive phase ${(((S.tau * 2 / (2 * Math.PI)) % 1 + 1) % 1 * 360).toFixed(0)}°` : '', W - fs * 0.8, fs * 1.4); }
  }

  // ---------- the saddle: the potential surface, rocking with the drive ----------
  function drawSaddle() {
    const cv = cvs.saddle, ctx = ctxs.saddle, W = cv.width, H = cv.height; ctx.clearRect(0, 0, W, H);
    const sgn = P.mode === 'paul' ? Math.cos(2 * S.tau) : 1;
    const phi = (x, y) => P.mode === 'paul' ? 0.5 * sgn * (x * x - y * y) : -0.25 * (x * x + y * y);
    const az = 0.65, tilt = 0.95, ca = Math.cos(az), sa = Math.sin(az), ct = Math.cos(tilt), st = Math.sin(tilt);
    const sc = Math.min(W, H) * 0.32, cx = W / 2, cy = H * 0.52;
    const proj = (x, y, z) => { const xr = x * ca - y * sa, yr = x * sa + y * ca; return [cx + xr * sc, cy - (z * st * 1.2 + yr * ct) * sc * 0.9 + yr * 0]; };
    const n = 14, lim = 1.2, lw = Math.max(1, sc * 0.012);
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i <= n; i++) {
      ctx.beginPath(); let first = true, zsum = 0;
      for (let j = 0; j <= n; j++) {
        const u = -lim + 2 * lim * i / n, v = -lim + 2 * lim * j / n, x = pass ? u : v, y = pass ? v : u, z = phi(x, y); zsum += z;
        const [px, py] = proj(x, y, z); first ? ctx.moveTo(px, py) : ctx.lineTo(px, py); first = false;
      }
      const zm = zsum / (n + 1); ctx.strokeStyle = zm >= 0 ? `rgba(225,144,62,${0.35 + Math.min(0.55, Math.abs(zm))})` : `rgba(103,119,182,${0.35 + Math.min(0.55, Math.abs(zm))})`; ctx.lineWidth = lw; ctx.stroke();
    }
    const [x, y] = S.s, xc = Math.max(-lim, Math.min(lim, x)), yc = Math.max(-lim, Math.min(lim, y)), [px, py] = proj(xc, yc, phi(xc, yc));
    ctx.fillStyle = '#f3f0fa'; ctx.beginPath(); ctx.arc(px, py, Math.max(3, sc * 0.07), 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(243,240,250,.5)'; ctx.lineWidth = lw; ctx.beginPath(); ctx.arc(px, py, Math.max(6, sc * 0.13), 0, Math.PI * 2); ctx.stroke();
    const fs = Math.max(9, Math.min(W, H) * 0.06); ctx.font = `500 ${fs}px "Segoe UI", system-ui, sans-serif`; ctx.fillStyle = INK; ctx.textAlign = 'left';
    ctx.fillText(P.mode === 'paul' ? 'the saddle, rocking' : 'the DC potential: a hill', fs * 0.6, fs * 1.3);
  }

  // ---------- stability diagram, computed ----------
  function stabilityImage(W, H) {
    const img = ctxs.stab.createImageData(W, H), d = img.data;
    const cols = Math.min(W, 150), rows = Math.min(H, 120), cache = new Uint8Array(cols * rows);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const q = QMAX * (i + 0.5) / cols, a = AMAX - 2 * AMAX * (j + 0.5) / rows;
      const sx = Math.abs(monodromy(a, q)) < 2, sy = Math.abs(monodromy(-a, -q)) < 2;
      cache[j * cols + i] = sx && sy ? 3 : sx ? 1 : sy ? 2 : 0;
    }
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const c = cache[Math.min(rows - 1, Math.floor(y / H * rows)) * cols + Math.min(cols - 1, Math.floor(x / W * cols))], k = 4 * (y * W + x);
      if (c === 3) { d[k] = 225; d[k + 1] = 144; d[k + 2] = 62; d[k + 3] = 150; }
      else if (c) { d[k] = 103; d[k + 1] = 119; d[k + 2] = 182; d[k + 3] = 70; }
      else { d[k + 3] = 0; }
    }
    return img;
  }
  function drawStab() {
    const cv = cvs.stab, ctx = ctxs.stab, W = cv.width, H = cv.height; ctx.clearRect(0, 0, W, H);
    const fs = Math.max(9, Math.min(W, H) * 0.075); ctx.font = `500 ${fs}px "Segoe UI", system-ui, sans-serif`;
    if (P.mode === 'penning') {
      const R = P.R, disc = R * R / 4 - 0.5, ok = disc > 0, wp = ok ? R / 2 + Math.sqrt(disc) : NaN, wm = ok ? R / 2 - Math.sqrt(disc) : NaN;
      ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.fillText('two modes, in units of ω_z', fs * 0.6, fs * 1.3);
      const base = H * 0.72, left = W * 0.16, span = W * 0.7, scale = span / Math.max(6, R + 1);
      ctx.strokeStyle = 'rgba(146,162,166,.4)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(left, base); ctx.lineTo(left + span, base); ctx.stroke();
      const bar = (w, col, label) => { if (!isFinite(w)) return; const x = left + w * scale; ctx.fillStyle = col; ctx.fillRect(x - 2, base - H * 0.4, 4, H * 0.4); ctx.textAlign = 'center'; ctx.fillText(label, x, base + fs * 1.2); };
      bar(wm, AMBER, `ω₋ magnetron ${wm.toFixed(2)}`); bar(wp, PERI, `ω₊ cyclotron ${wp.toFixed(2)}`);
      if (!ok) { ctx.fillStyle = ROSE; ctx.textAlign = 'left'; ctx.fillText('ω_c < √2 ω_z: no radial trapping', fs * 0.6, H * 0.5); }
      return;
    }
    if (!stabImage) stabImage = stabilityImage(W, H);
    ctx.putImageData(stabImage, 0, 0);
    ctx.strokeStyle = 'rgba(146,162,166,.5)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(0, H / 2); ctx.lineTo(W, H / 2); ctx.stroke();
    const px = P.q / QMAX * W, py = (AMAX - P.a) / (2 * AMAX) * H;
    ctx.fillStyle = '#f3f0fa'; ctx.beginPath(); ctx.arc(px, py, Math.max(4, W * 0.02), 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#f3f0fa'; ctx.beginPath(); ctx.arc(px, py, Math.max(8, W * 0.04), 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.fillText('stable in both x and y', fs * 0.6, fs * 1.3);
    ctx.textAlign = 'right'; ctx.fillText('q →', W - fs * 0.5, H - fs * 0.5); ctx.textAlign = 'left'; ctx.fillText('a ↑', fs * 0.5, H / 2 - fs * 0.4);
    ctx.fillText('drag the point', fs * 0.6, fs * 2.5);
  }
  // drag on the diagram sets a and q
  (() => { let down = false; const set = e => { const r = cvs.stab.getBoundingClientRect(); P.q = Math.max(0, Math.min(QMAX, (e.clientX - r.left) / r.width * QMAX)); P.a = Math.max(-AMAX, Math.min(AMAX, AMAX - (e.clientY - r.top) / r.height * 2 * AMAX)); syncSliders(); changed(); };
    cvs.stab.addEventListener('pointerdown', e => { if (P.mode !== 'paul') return; down = true; cvs.stab.setPointerCapture(e.pointerId); set(e); });
    cvs.stab.addEventListener('pointermove', e => { if (down) set(e); }); cvs.stab.addEventListener('pointerup', () => { down = false; }); })();

  // ---------- spectrum of the left channel ----------
  function drawSpec() {
    const cv = cvs.spec, ctx = ctxs.spec, W = cv.width, H = cv.height; ctx.clearRect(0, 0, W, H);
    const fs = Math.max(9, H * 0.16); ctx.font = `500 ${fs}px "Segoe UI", system-ui, sans-serif`; ctx.fillStyle = INK; ctx.textAlign = 'left';
    if (!audio || !analyser) { ctx.fillText('press Hear it: the spectrum of the ion’s own motion appears here', fs * 0.6, H / 2 + fs * 0.35); return; }
    analyser.getFloatFrequencyData(specBuf);
    const fmax = P.mode === 'paul' ? frf * 2.4 : fz * (P.R + 2), binHz = audio.sampleRate / analyser.fftSize, nb = Math.min(specBuf.length, Math.floor(fmax / binHz));
    ctx.beginPath(); for (let i = 0; i < nb; i++) { const v = Math.max(0, (specBuf[i] + 100) / 100), x = i / nb * W, y = H - v * H * 0.92; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
    ctx.lineTo(nb / nb * W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fillStyle = 'rgba(103,119,182,.45)'; ctx.fill();
    let row = 0; const mark = (f, col, label) => { if (!(f > 0) || f > fmax) return; const x = f / fmax * W; ctx.strokeStyle = col; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.fillText(label, Math.max(fs * 1.5, Math.min(W - fs * 1.5, x)), fs * (1.1 + 1.15 * (row++ % 2))); };
    if (P.mode === 'paul') { const bx = beta(P.a, P.q), by = beta(-P.a, -P.q); if (isFinite(bx)) { mark(bx * frf / 2, PERI, 'ω_x'); } if (isFinite(by)) mark(by * frf / 2, ROSE, 'ω_y'); mark(frf, AMBER, 'Ω'); if (isFinite(bx)) { mark(frf - bx * frf / 2, GREYBLUE, 'Ω−ω'); mark(frf + bx * frf / 2, GREYBLUE, 'Ω+ω'); mark(2 * frf - bx * frf / 2, GREYBLUE, '2Ω−ω'); } }
    else { const R = P.R, disc = R * R / 4 - 0.5; if (disc > 0) { mark(fz * (R / 2 - Math.sqrt(disc)), AMBER, 'ω₋'); mark(fz * (R / 2 + Math.sqrt(disc)), PERI, 'ω₊'); } }
    ctx.fillStyle = INK; ctx.textAlign = 'right'; ctx.fillText(`0 … ${fmax.toFixed(0)} Hz`, W - fs * 0.5, H - fs * 0.4);
  }

  // ---------- caption ----------
  function caption() {
    const cap = $('caption');
    if (P.mode === 'paul') {
      const bx = beta(P.a, P.q), by = beta(-P.a, -P.q);
      if (!isFinite(bx) || !isFinite(by)) { cap.innerHTML = `<b>Unstable.</b> ${!isFinite(bx) ? 'x' : 'y'} runs away: the RF kicks add up faster than the trap can undo them. Lower q, or bring a back toward zero.`; return; }
      const fx_ = bx * frf / 2, fy_ = by * frf / 2, stray = Math.hypot(P.fx, P.fy) > 0.005;
      cap.innerHTML = `<b>Trapped.</b> Secular motion at β<sub>x</sub> = ${bx.toFixed(3)}, β<sub>y</sub> = ${by.toFixed(3)} of half the drive: ${fx_.toFixed(0)} Hz (${NOTE(fx_)}) in the left ear, ${fy_.toFixed(0)} Hz (${NOTE(fy_)}) in the right. Micromotion is the drive itself, ${(P.q / 2 * 100).toFixed(0)}% of the displacement, riding on top. ` + (stray ? `<b>A stray field</b> holds the ion off centre, so the carrier at ${frf} Hz now sounds through its own motion: excess micromotion.` : `Centred, the ion’s sound has no carrier, only the sidebands at Ω ± ω.`);
    } else {
      const R = P.R, disc = R * R / 4 - 0.5;
      if (disc <= 0) { cap.innerHTML = `<b>No trap.</b> The magnetic field is too weak for the DC hill: ω<sub>c</sub> must exceed √2 ω<sub>z</sub>.`; return; }
      const wp = R / 2 + Math.sqrt(disc), wm = R / 2 - Math.sqrt(disc);
      cap.innerHTML = `<b>Penning.</b> No RF at all: a static hill in the radial plane and a magnetic field that will not let the ion roll down it. Two circles at once, the fast modified cyclotron ω₊ = ${wp.toFixed(2)} ω<sub>z</sub> (${(wp * fz).toFixed(0)} Hz, ${NOTE(wp * fz)}) and the slow magnetron ω₋ = ${wm.toFixed(2)} ω<sub>z</sub> (${(wm * fz).toFixed(1)} Hz${wm * fz < 20 ? ', felt as a rotation in the stereo field rather than heard' : ', ' + NOTE(wm * fz)}). Ratio ${(wp / wm).toFixed(1)}.`;
    }
  }

  // ---------- the display clock ----------
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (!paused) {
      const rate = P.mode === 'paul' ? Math.PI * VIS.paul : 2 * Math.PI * VIS.penning; // dtau per second
      const h = rate * dt, sub = Math.max(1, Math.ceil(h / 0.02));
      for (let i = 0; i < sub; i++) {
        rk4(P, S, h / sub);
        if (lost(S)) { reload(S); trail = []; secular = []; lp = [S.s[0], S.s[1]]; lostAt = now; if (node) node.port.postMessage({ reload: true }); }
      }
      trail.push([S.s[0], S.s[1]]); if (trail.length > 900) trail.shift();
      // the secular path: a running mean over one drive period
      const k = P.mode === 'paul' ? Math.min(1, h / Math.PI) : 0.02;
      lp[0] += (S.s[0] - lp[0]) * k; lp[1] += (S.s[1] - lp[1]) * k;
      secular.push([lp[0], lp[1]]); if (secular.length > 900) secular.shift();
    }
    drawField(now); drawSaddle(); drawStab(); drawSpec();
    requestAnimationFrame(frame);
  }

  // ---------- sound: the same equation, per sample ----------
  let audio = null, node = null, analyser = null, specBuf = null, carrier = null, carrierOn = false;
  const WORKLET = PHYSICS + `
    class Trap extends AudioWorkletProcessor {
      constructor() { super(); this.p = { mode: 'paul', a: 0, q: 0.3, fx: 0, fy: 0, R: 5, frf: 900, fz: 120 }; this.S = { s: [0.5, 0.3, 0, 0], tau: 0 }; this.peak = 0.5;
        this.port.onmessage = e => { if (e.data.reload) reload(this.S); if (e.data.kick) { this.S.s[2] += e.data.kick[0]; this.S.s[3] += e.data.kick[1]; } Object.assign(this.p, e.data.p || {}); }; }
      process(inputs, outputs) {
        const out = outputs[0], L = out[0], R = out[1] || out[0], flat = outputs[1] || [], p = this.p;
        const h = p.mode === 'paul' ? Math.PI * p.frf / sampleRate : 2 * Math.PI * p.fz / sampleRate;
        for (let i = 0; i < L.length; i++) {
          rk4(p, this.S, h);
          if (lost(this.S)) { reload(this.S); this.port.postMessage({ lost: true }); }
          const m = Math.max(Math.abs(this.S.s[0]), Math.abs(this.S.s[1])); this.peak = Math.max(m, this.peak * 0.99995, 0.05); const g = 0.6 / this.peak;
          L[i] = this.S.s[0] * g; R[i] = this.S.s[1] * g; if (flat[1]) { flat[0][i] = this.S.s[0]; flat[1][i] = this.S.s[1]; }   // the second output is not levelled: the recorder reads it
        }
        return true;
      }
    }
    registerProcessor('trap', Trap);
  `;
  function send() { if (node) node.port.postMessage({ p: { mode: P.mode, a: P.a, q: P.q, fx: P.fx, fy: P.fy, R: P.R, frf, fz } }); if (carrier) carrier.frequency.setTargetAtTime(P.mode === 'paul' ? frf : fz * 0 + 1e-3, audio.currentTime, 0.02); }
  async function startAudio() {
    audio = new (window.AudioContext || window.webkitAudioContext)();
    try {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
      await audio.audioWorklet.addModule(url);
      node = new AudioWorkletNode(audio, 'trap', { numberOfOutputs: 2, outputChannelCount: [2, 2] }); document.body.dataset.audio = 'worklet';
      node.port.onmessage = e => { if (e.data.lost) lostAt = performance.now(); };
    } catch (err) {
      // No worklet (an old browser, or a file:// page): the same integrator on the main thread.
      const sp = audio.createScriptProcessor(2048, 0, 2), A = { s: [0.5, 0.3, 0, 0], tau: 0 }, Q = { mode: P.mode, a: P.a, q: P.q, fx: P.fx, fy: P.fy, R: P.R, frf, fz };
      const port = { postMessage(m) { if (m.reload) reload(A); if (m.kick) { A.s[2] += m.kick[0]; A.s[3] += m.kick[1]; } Object.assign(Q, m.p || {}); } };
      sp.onaudioprocess = ev => { const L = ev.outputBuffer.getChannelData(0), R = ev.outputBuffer.getChannelData(1), h = Q.mode === 'paul' ? Math.PI * Q.frf / audio.sampleRate : 2 * Math.PI * Q.fz / audio.sampleRate;
        for (let i = 0; i < L.length; i++) { rk4(Q, A, h); if (lost(A)) { reload(A); lostAt = performance.now(); } const m = Math.max(Math.abs(A.s[0]), Math.abs(A.s[1])); sp.peak = Math.max(m, (sp.peak || 0.5) * 0.99995, 0.05); const g = 0.6 / sp.peak; L[i] = A.s[0] * g; R[i] = A.s[1] * g; } };
      node = sp; node.port = port; document.body.dataset.audio = 'scriptprocessor';
    }
    bus = audio.createGain(); bus.connect(audio.destination); flatBus = audio.createGain();   // everything heard, and the same before levelling
    const gain = audio.createGain(); gain.gain.value = 0.5; node.connect(gain).connect(bus); if (node.numberOfOutputs > 1) node.connect(flatBus, 1); else node.connect(flatBus);
    analyser = audio.createAnalyser(); analyser.fftSize = 8192; analyser.smoothingTimeConstant = 0.6; specBuf = new Float32Array(analyser.frequencyBinCount);
    const split = audio.createChannelSplitter(2); node.connect(split); split.connect(analyser, 0);
    carrier = audio.createOscillator(); carrier.type = 'sine'; carrier.frequency.value = frf; carrierGain = audio.createGain(); carrierGain.gain.value = 0; carrier.connect(carrierGain).connect(bus); const same = audio.createGain(); same.gain.value = 2; carrierGain.connect(same).connect(flatBus); carrier.start();
    send(); if (paused) audio.suspend();
  }
  let carrierGain = null, bus = null, flatBus = null;
  const struck = (kind, ion, lead) => { if (window.ionRec) window.ionRec.strike(kind, ion, lead); };   // tells the recorder, js/ion-save.js
  function stopAudio() { if (audio) audio.close(); audio = null; node = null; analyser = null; carrier = null; carrierGain = null; }
  $('hear').onclick = async e => { const b = e.currentTarget; try { if (!audio) { await startAudio(); b.setAttribute('aria-pressed', 'true'); } else { stopAudio(); b.setAttribute('aria-pressed', 'false'); } } catch (err) { $('caption').textContent = 'Sound could not start in this viewer: ' + err.message; } };
  $('electrodes').onclick = e => { carrierOn = !carrierOn; e.currentTarget.setAttribute('aria-pressed', String(carrierOn)); if (carrierGain) carrierGain.gain.setTargetAtTime(carrierOn && P.mode === 'paul' ? 0.06 : 0, audio.currentTime, 0.03); };

  // ---------- controls ----------
  function syncSliders() { $('a').value = P.a; $('q').value = P.q; $('aval').textContent = P.a.toFixed(2); $('qval').textContent = P.q.toFixed(2); }
  function changed() { send(); caption(); if (carrierGain) carrierGain.gain.setTargetAtTime(carrierOn && P.mode === 'paul' ? 0.06 : 0, audio.currentTime, 0.03); }
  $('a').oninput = e => { P.a = +e.target.value; $('aval').textContent = P.a.toFixed(2); changed(); };
  $('q').oninput = e => { P.q = +e.target.value; $('qval').textContent = P.q.toFixed(2); changed(); };
  $('stray').oninput = e => { P.fx = +e.target.value * 0.12; P.fy = +e.target.value * 0.05; $('strayval').textContent = Math.abs(+e.target.value) < 0.01 ? 'none' : (+e.target.value).toFixed(2); changed(); };
  $('frf').oninput = e => { frf = Math.round(Math.pow(10, 2.3 + +e.target.value / 100 * 1.2)); $('frfval').textContent = frf + ' Hz'; changed(); };
  $('ratio').oninput = e => { P.R = +e.target.value; $('ratioval').textContent = P.R.toFixed(1); changed(); };
  $('fz').oninput = e => { fz = +e.target.value; $('fzval').textContent = fz + ' Hz'; changed(); };
  $('kick').onclick = () => { const k = [(Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.8]; S.s[2] += k[0]; S.s[3] += k[1]; if (node) { node.port.postMessage({ kick: k }); struck('kick', 0); } };
  $('reset').onclick = () => { reload(S); trail = []; secular = []; lp = [S.s[0], S.s[1]]; if (node) { node.port.postMessage({ reload: true }); struck('reload', 0); } };
  function setMode(m) {
    P.mode = m; document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
    document.querySelectorAll('.paul-only').forEach(el => el.style.display = m === 'paul' ? '' : 'none');
    document.querySelectorAll('.penning-only').forEach(el => el.style.display = m === 'penning' ? '' : 'none');
    reload(S); S.tau = 0; if (m === 'penning') { S.s[0] = 0.6; S.s[1] = 0; S.s[2] = 0; S.s[3] = -0.1; } trail = []; secular = []; lp = [S.s[0], S.s[1]];
    if (node) node.port.postMessage({ reload: true }); changed();
  }
  document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => setMode(b.dataset.mode));
  function setPaused(p) { paused = p; const b = $('pause'); b.setAttribute('aria-pressed', String(paused)); b.textContent = paused ? 'Play' : 'Pause'; if (audio) (paused ? audio.suspend() : audio.resume()); }
  $('pause').onclick = () => setPaused(!paused);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) setPaused(true);

  // what the recorder needs to know; js/ion-save.js does the rest. In the Paul trap frequencies are in units of an eighth of
  // the drive (w = 4 beta), in the Penning trap in units of its axial frequency. Nothing here dies away.
  window.ionHost = {
    async ready() { if (!audio) { await startAudio(); $('hear').setAttribute('aria-pressed', 'true'); } if (paused) setPaused(false); return { ctx: audio, heard: bus, raw: { node: flatBus } }; },
    modes() {
      let omega; const paul = P.mode === 'paul';
      if (paul) { const bx = beta(P.a, P.q), by = beta(-P.a, -P.q), one = b => isFinite(b) ? [b, 2 - b, 2 + b, 4 - b] : [0, 0, 0, 0]; omega = [...one(bx), ...one(by), 2].map(b => 4 * b); }
      else { const d = P.R * P.R / 4 - 0.5; omega = d > 0 ? [P.R / 2 - Math.sqrt(d), P.R / 2 + Math.sqrt(d)] : [0, 0]; }
      return { omega, map: { f0: paul ? frf / 8 : fz, gamma: 1, tau: 0, delta: 0, lift: 0 }, shape: (k, l, r) => [Math.abs(l), r, 0] };
    },
    about() { const paul = P.mode === 'paul'; return { tool: 'paul-trap', crystal: paul ? 'paul-trap' : 'penning-trap', N: 1, header: { f0: paul ? frf / 8 : fz, gamma: 1, tau: 4, delta: 0, lift: 0 }, camera: window.ionView, ions: [{ index: 0, xyz: [0.5, 0.3, 0] }], info: paul ? { drive: frf, a: P.a, q: P.q } : { axial: fz, ratio: P.R } }; },
  };

  syncSliders(); setMode('paul'); requestAnimationFrame(frame);
})();
