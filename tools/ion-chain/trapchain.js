/* =============================================================================
 *  Ion chain as instrument: the modes are the notes.
 *
 *  N ions of mixed species on the axis of a linear trap. Axial confinement is
 *  a static well, so there is no RF here. In units of the calcium axial
 *  frequency omega_z, with mu_i = m_i / 40 and lengths in the Coulomb length:
 *      mu_i x_i'' = -x_i + sum_j sign(x_i - x_j) / (x_i - x_j)^2 - gamma mu_i x_i' + F_i(t)
 *  Equal charges: the equilibrium does not depend on mass. The modes do: they
 *  are the eigenvectors of the mass-weighted Hessian, computed on the page,
 *  and the audio thread integrates the full nonlinear chain per sample.
 *
 *  Tickle: "push" is the same field on every ion (both endcaps together), and
 *  couples only to the sway; "squeeze" is a field gradient (one endcap), and
 *  couples to the breathing. Click an ion to pluck it: every mode at once.
 *  Readout: the image current on the left endcap is the left channel, the
 *  right endcap the right. A sway arrives out of phase, a breathing in phase.
 * ========================================================================== */
(() => {
  "use strict";
  const SPECIES = [
    { name: 'Be⁺', m: 9,   col: '#E1903E' }, { name: 'Mg⁺', m: 24,  col: '#EFCE7B' }, { name: 'Ca⁺', m: 40,  col: '#CBD183' },
    { name: 'Sr⁺', m: 88,  col: '#6777B6' }, { name: 'Ba⁺', m: 138, col: '#D17089' }, { name: 'Yb⁺', m: 171, col: '#D3C2CD' },
  ];
  const MREF = 40, NAMES = ['sway', 'breathing', 'third', 'fourth', 'fifth', 'sixth', 'seventh'];
  const INK = '#b6b2a8', AMBER = '#E1903E', PERI = '#6777B6', ROSE = '#D17089';
  const TICK = 0.03, MIC = 0.15; // in these units tau runs at 2 pi f_z per second, hundreds, not tens of thousands

  // ---------- physics shared with the audio thread ----------
  const PHYSICS = `
    function forces(p, x, v, tick, out) { // out: accelerations
      const N = x.length;
      for (let i = 0; i < N; i++) {
        let f = -x[i] - p.gamma * p.mu[i] * v[i];
        for (let j = 0; j < N; j++) if (j !== i) { const d = x[i] - x[j]; f += Math.sign(d) / (d * d); }
        f += p.shape === 1 ? tick * x[i] * 0.6 : tick;
        out[i] = f / p.mu[i];
      }
    }
    function rk4(p, S, h, tick) {
      const N = S.x.length, x = S.x, v = S.v;
      const a1 = new Array(N), a2 = new Array(N), a3 = new Array(N), a4 = new Array(N), xt = new Array(N), vt = new Array(N);
      forces(p, x, v, tick, a1);
      for (let i = 0; i < N; i++) { xt[i] = x[i] + 0.5 * h * v[i]; vt[i] = v[i] + 0.5 * h * a1[i]; }
      forces(p, xt, vt, tick, a2); const v2 = vt.slice();
      for (let i = 0; i < N; i++) { xt[i] = x[i] + 0.5 * h * v2[i]; vt[i] = v[i] + 0.5 * h * a2[i]; }
      forces(p, xt, vt, tick, a3); const v3 = vt.slice();
      for (let i = 0; i < N; i++) { xt[i] = x[i] + h * v3[i]; vt[i] = v[i] + h * a3[i]; }
      forces(p, xt, vt, tick, a4); const v4 = vt.slice();
      for (let i = 0; i < N; i++) { x[i] += h / 6 * (v[i] + 2 * v2[i] + 2 * v3[i] + v4[i]); v[i] += h / 6 * (a1[i] + 2 * a2[i] + 2 * a3[i] + a4[i]); }
    }
    function melted(S) { for (let i = 1; i < S.x.length; i++) if (!(S.x[i] > S.x[i - 1]) || !isFinite(S.x[i])) return true; return false; }
  `;
  const WORKLET = PHYSICS + `
    class Chain extends AudioWorkletProcessor {
      constructor() {
        super();
        this.p = { fz: 220, gamma: 0.01, mu: [1, 1, 1], shape: 0, micGain: 0, tickF: 0, tickA: 0 };
        this.S = { x: [-1.08, 0, 1.08], v: [0, 0, 0] }; this.u = this.S.x.slice(); this.t = 0; this.peak = 0.1; this.count = 0; this.micLevel = 0; this.melt = false;
        this.port.onmessage = e => { const d = e.data;
          if (d.p) Object.assign(this.p, d.p);
          if (d.chain) { this.u = d.chain.u.slice(); this.p.mu = d.chain.mu.slice(); this.S = { x: this.u.slice(), v: this.u.map(() => 0) }; this.melt = false; }
          if (d.reload) { this.S.x = this.u.slice(); this.S.v = this.u.map(() => 0); this.melt = false; }
          if (d.pluck !== undefined) { if (this.S.v[d.pluck] !== undefined) this.S.v[d.pluck] += d.amount / this.p.mu[d.pluck]; }
          if (d.kick) this.S.v = this.S.v.map((vi, i) => vi + d.kick * (Math.random() - 0.5) / this.p.mu[i]);
        };
      }
      process(inputs, outputs) {
        const out = outputs[0], L = out[0], R = out[1] || out[0], flat = outputs[1] || [], p = this.p, mic = inputs[0] && inputs[0][0];
        const h = 2 * Math.PI * p.fz / sampleRate, dt = 1 / sampleRate, SUB = h > 0.06 ? 2 : 1;
        const S = this.S, N = S.x.length, zl = this.u[0] - 1.6, zr = this.u[N - 1] + 1.6;
        for (let i = 0; i < L.length; i++) {
          let tick = 0;
          if (mic) { const m = mic[i] * p.micGain; tick += m; this.micLevel = Math.max(Math.abs(m), this.micLevel * 0.9995); }
          if (p.tickA > 0 && p.tickF > 0) tick += p.tickA * Math.sin(2 * Math.PI * p.tickF * this.t);
          if (!this.melt) { for (let k = 0; k < SUB; k++) rk4(p, S, h / SUB, tick); if (melted(S)) { this.melt = true; this.port.postMessage({ melt: true }); } }
          this.t += dt;
          // image current on the two endcaps: each ion's velocity, weighted by how near it is to that end
          let l = 0, r = 0;
          for (let k = 0; k < N; k++) { const dl = S.x[k] - zl, dr = zr - S.x[k]; l -= S.v[k] / (dl * dl); r += S.v[k] / (dr * dr); }
          const m = Math.max(Math.abs(l), Math.abs(r)); this.peak = Math.max(m, this.peak * 0.99998, 0.005);
          const g = 0.5 / this.peak; L[i] = l * g; R[i] = r * g; if (flat[1]) { flat[0][i] = l; flat[1][i] = r; }   // the second output is not levelled: the recorder reads it
          if (++this.count >= 1024) { this.count = 0; this.port.postMessage({ x: S.x.slice(), v: S.v.slice(), mic: this.micLevel, melt: this.melt }); }
        }
        return true;
      }
    }
    registerProcessor('chain', Chain);
  `;

  // ---------- equilibrium and modes, on the page ----------
  function solve(A, b) { const n = b.length, M = A.map((r, i) => [...r, b[i]]); for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; [M[c], M[p]] = [M[p], M[c]]; for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; } } return M.map((r, i) => r[n] / r[i]); }
  function hessian(u) { const N = u.length, A = Array.from({ length: N }, () => new Array(N).fill(0)); for (let i = 0; i < N; i++) { let s = 1; for (let k = 0; k < N; k++) if (k !== i) { const w = 2 / Math.pow(Math.abs(u[i] - u[k]), 3); s += w; A[i][k] = -w; } A[i][i] = s; } return A; }
  function equilibrium(N) { let u = Array.from({ length: N }, (_, i) => (i - (N - 1) / 2) * 1.4); for (let it = 0; it < 200; it++) { const g = u.map((ui, i) => { let f = ui; for (let j = 0; j < N; j++) if (j !== i) { const d = ui - u[j]; f -= Math.sign(d) / (d * d); } return f; }); const dx = solve(hessian(u), g); let mx = 0; for (let i = 0; i < N; i++) { u[i] -= dx[i]; mx = Math.max(mx, Math.abs(dx[i])); } if (mx < 1e-13) break; } return u; }
  function jacobi(A) { const n = A.length, a = A.map(r => r.slice()), V = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => +(i === j)));
    for (let sweep = 0; sweep < 100; sweep++) { let off = 0; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += a[i][j] * a[i][j]; if (off < 1e-22) break;
      for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) { if (Math.abs(a[p][q]) < 1e-14) continue; const th = 0.5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]), c = Math.cos(th), s = Math.sin(th);
        for (let k = 0; k < n; k++) { const akp = a[k][p], akq = a[k][q]; a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq; }
        for (let k = 0; k < n; k++) { const apk = a[p][k], aqk = a[q][k]; a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk; }
        for (let k = 0; k < n; k++) { const vkp = V[k][p], vkq = V[k][q]; V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq; } } }
    return a.map((_, i) => ({ w: Math.sqrt(Math.max(a[i][i], 0)), e: V.map(r => r[i]) })); }
  function modesOf(u, mu) { // mass-weighted: K_ij / sqrt(mu_i mu_j); displacement shape = e_i / sqrt(mu_i)
    const K = hessian(u), N = u.length, A = K.map((r, i) => r.map((v, j) => v / Math.sqrt(mu[i] * mu[j])));
    const ms = jacobi(A).map(m => ({ w: m.w, e: m.e.map((v, i) => v / Math.sqrt(mu[i])) })); ms.sort((x, y) => x.w - y.w);
    for (const m of ms) { const nm = Math.max(...m.e.map(Math.abs)) || 1; m.e = m.e.map(v => v / nm); if (m.e[N - 1] < 0) m.e = m.e.map(v => -v); m.nodes = m.e.filter(v => Math.abs(v) < 1e-6).length; }
    return ms;
  }

  // ---------- state ----------
  let kinds = [2, 2, 2, 2, 2], N = 5, u, mu, modes, sel = 0, fz = 220, gamma = 0.01, shape = 0, micGain = 0, tickF = 0, tickA = 0;
  let view = { x: null, v: null, mic: 0, melt: false }, paused = false;
  const $ = id => document.getElementById(id);
  const NOTE = f => { if (!(f > 0)) return ''; const n = ['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B']; const k = Math.round(12 * Math.log2(f / 440)) + 57; return k < 0 ? '' : n[((k % 12) + 12) % 12] + Math.floor(k / 12); };
  function build() {
    N = kinds.length; u = equilibrium(N); mu = kinds.map(k => SPECIES[k].m / MREF); modes = modesOf(u, mu); if (sel >= N) sel = 0;
    view = { x: u.slice(), v: u.map(() => 0), mic: 0, melt: false };
    if (node) node.port.postMessage({ chain: { u, mu } });
    const box = $('ions'); box.querySelectorAll('button').forEach(b => b.remove());
    kinds.forEach((k, i) => { const b = document.createElement('button'); const sp = SPECIES[k]; b.innerHTML = `<span style="color:${sp.col}">${sp.name}</span>`; b.title = 'click to change this ion’s species'; b.onclick = () => { kinds[i] = (kinds[i] + 1) % SPECIES.length; build(); }; box.appendChild(b); });
    const mb = $('modes'); mb.querySelectorAll('button').forEach(b => b.remove());
    modes.forEach((m, i) => { const b = document.createElement('button'); b.innerHTML = `${NAMES[i]}<span class="w">${(m.w * fz).toFixed(0)}</span>`; b.setAttribute('aria-pressed', String(i === sel)); b.onclick = () => { sel = i; refresh(); }; mb.appendChild(b); });
    refresh();
  }
  function refresh() {
    document.querySelectorAll('#modes button').forEach((b, i) => { b.setAttribute('aria-pressed', String(i === sel)); b.querySelector('.w').textContent = (modes[i].w * fz).toFixed(0); });
    const m = modes[sel], f = m.w * fz, mixed = new Set(kinds).size > 1;
    $('caption').innerHTML = `<b>${NAMES[sel][0].toUpperCase() + NAMES[sel].slice(1)}.</b> ${m.w.toFixed(3)} × ω<sub>z</sub> = ${f.toFixed(0)} Hz, ${NOTE(f)}; ${m.nodes} node${m.nodes === 1 ? '' : 's'}. `
      + (sel === 0 ? (mixed ? 'With mixed masses the sway is no longer pure: the light ions lead and it is no longer exactly ω<sub>z</sub>.' : 'The whole chain as one body, exactly ω<sub>z</sub>. A push reaches it; a squeeze cannot.')
        : sel === 1 ? (mixed ? 'Mixed masses pull the breathing off √3 and give it a dipole, so a push now reaches it a little.' : 'Exactly √3 ω<sub>z</sub>, no dipole: a push cannot reach it, a squeeze can.')
        : 'Neighbours against each other. A pluck on one ion rings it with all the others.')
      + (view.melt ? ' <b style="color:#D17089">The chain has melted: reload.</b>' : '');
  }

  // ---------- canvases ----------
  const cvs = { chain: $('chain'), shape: $('shape'), spec: $('spec') }, ctxs = {}; for (const k in cvs) ctxs[k] = cvs[k].getContext('2d');
  function fit(cv) { const r = cv.getBoundingClientRect(), d = Math.min(devicePixelRatio || 1, 2); const w = Math.max(2, Math.round(r.width * d)), h = Math.max(2, Math.round(r.height * d)); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } }
  function fitAll() { for (const k in cvs) fit(cvs[k]); }
  if (window.ResizeObserver) { const ro = new ResizeObserver(fitAll); for (const k in cvs) ro.observe(cvs[k].parentElement); } else addEventListener('resize', fitAll);
  fitAll();
  const geom = cv => { const W = cv.width, H = cv.height, span = (u[N - 1] - u[0]) + 3.6, m0 = W * 0.05; return { W, H, sx: x => W / 2 + x / span * (W - 2 * m0), m0, span }; };
  let flashUntil = 0, flashIon = -1;
  function drawChain(now) {
    const cv = cvs.chain, ctx = ctxs.chain, { W, H, sx, m0, span } = geom(cv), yChain = H * 0.5, fs = Math.max(9, Math.min(W, H) * 0.06);
    ctx.clearRect(0, 0, W, H); ctx.font = `500 ${fs}px "Segoe UI", system-ui, sans-serif`;
    // the well
    ctx.beginPath(); ctx.strokeStyle = 'rgba(146,162,166,.35)'; ctx.lineWidth = Math.max(1, W * 0.002);
    for (let px = m0; px <= W - m0; px += 4) { const x = (px - W / 2) / (W - 2 * m0) * span, y = yChain + H * 0.12 - 0.5 * x * x * H * 0.05; px === m0 ? ctx.moveTo(px, y) : ctx.lineTo(px, y); } ctx.stroke();
    // endcaps
    ctx.fillStyle = AMBER; ctx.globalAlpha = 0.8; ctx.fillRect(m0 * 0.4, yChain - H * 0.14, m0 * 0.25, H * 0.28); ctx.fillRect(W - m0 * 0.65, yChain - H * 0.14, m0 * 0.25, H * 0.28); ctx.globalAlpha = 1;
    ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.fillText('L', m0 * 0.3, yChain + H * 0.24); ctx.textAlign = 'right'; ctx.fillText('R', W - m0 * 0.3, yChain + H * 0.24);
    // rest positions
    ctx.strokeStyle = 'rgba(146,162,166,.3)'; ctx.lineWidth = Math.max(1, W * 0.0015); u.forEach(ui => { ctx.beginPath(); ctx.moveTo(sx(ui), yChain - H * 0.09); ctx.lineTo(sx(ui), yChain + H * 0.09); ctx.stroke(); });
    // ions: audio positions if the sound is on, else the selected mode shape, slowly
    const x = view.x && audio ? view.x : u.map((ui, i) => ui + 0.35 * modes[sel].e[i] * Math.cos(now / 1000 * 2 * Math.PI * 0.5 * modes[sel].w));
    const R = Math.max(10, W * 0.03), r = Math.max(3, W * 0.008);
    x.forEach((xi, i) => { const sp = SPECIES[kinds[i]], px = sx(xi), sc = Math.pow(mu[i], 0.33);
      const g = ctx.createRadialGradient(px, yChain, 1, px, yChain, R * sc); g.addColorStop(0, sp.col); g.addColorStop(0.35, sp.col.replace(')', '')); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = i === flashIon && now < flashUntil ? 1 : 0.55; ctx.fillStyle = g; ctx.beginPath(); ctx.arc(px, yChain, R * sc, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
      ctx.fillStyle = '#f3f0fa'; ctx.beginPath(); ctx.arc(px, yChain, r * sc, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(225,144,62,.6)'; ctx.lineWidth = Math.max(1.5, W * 0.003); ctx.beginPath(); ctx.moveTo(sx(u[i]), yChain); ctx.lineTo(px, yChain); ctx.stroke();
      ctx.fillStyle = sp.col; ctx.textAlign = 'center'; ctx.fillText(sp.name, sx(u[i]), yChain - H * 0.16); });
    ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.fillText(audio ? 'the chain, as the sound has it · click an ion to pluck it' : 'the chosen mode, slowed · press Hear it', m0 * 0.3, fs * 1.3);
    ctx.textAlign = 'right'; ctx.fillStyle = view.melt ? ROSE : INK; ctx.fillText(view.melt ? 'melted' : audio && micGain > 0 ? `mic ${(20 * Math.log10(Math.max(1e-4, view.mic))).toFixed(0)} dB` : '', W - m0 * 0.3, fs * 1.3);
  }
  cvs.chain.addEventListener('pointerdown', e => { const r = cvs.chain.getBoundingClientRect(), { sx } = geom(cvs.chain), px = (e.clientX - r.left) / r.width * cvs.chain.width; let best = 0, bd = 1e9; u.forEach((ui, i) => { const d = Math.abs(sx(ui) - px); if (d < bd) { bd = d; best = i; } }); pluck(best); });
  function pluck(i) { flashIon = i; flashUntil = performance.now() + 250; if (node) { node.port.postMessage({ pluck: i, amount: 0.8 }); struck('pluck', i); } }

  function drawShape() {
    const cv = cvs.shape, ctx = ctxs.shape, { W, H, sx, m0 } = geom(cv), yBase = H * 0.62, bh = H * 0.34, fs = Math.max(9, Math.min(W, H) * 0.09);
    ctx.clearRect(0, 0, W, H); ctx.font = `500 ${fs}px "Segoe UI", system-ui, sans-serif`;
    ctx.strokeStyle = 'rgba(146,162,166,.3)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(m0, yBase); ctx.lineTo(W - m0, yBase); ctx.stroke();
    const m = modes[sel], bw = Math.max(5, W * 0.02);
    m.e.forEach((v, i) => { const x = sx(u[i]), h = v * bh; if (Math.abs(v) < 1e-6) { ctx.fillStyle = ROSE; ctx.beginPath(); ctx.arc(x, yBase, bw * 0.6, 0, Math.PI * 2); ctx.fill(); return; } ctx.fillStyle = v >= 0 ? AMBER : PERI; ctx.fillRect(x - bw / 2, Math.min(yBase, yBase - h), bw, Math.abs(h)); });
    ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.fillText(`${NAMES[sel]}: how far each ion moves`, m0 * 0.3, fs * 1.3);
  }

  let analyser = null, specBuf = null; const FMAX = () => fz * 5.5;
  function drawSpec() {
    const cv = cvs.spec, ctx = ctxs.spec, W = cv.width, H = cv.height, fmax = FMAX(); ctx.clearRect(0, 0, W, H);
    const fs = Math.max(9, H * 0.16); ctx.font = `500 ${fs}px "Segoe UI", system-ui, sans-serif`;
    if (analyser) { analyser.getFloatFrequencyData(specBuf); const binHz = audio.sampleRate / analyser.fftSize, nb = Math.min(specBuf.length, Math.floor(fmax / binHz));
      ctx.beginPath(); for (let i = 0; i < nb; i++) { const v = Math.max(0, (specBuf[i] + 100) / 100), x = i / nb * W, y = H - v * H * 0.92; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); } ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fillStyle = 'rgba(146,162,166,.35)'; ctx.fill(); }
    modes.forEach((m, i) => { const x = m.w * fz / fmax * W, col = i === sel ? AMBER : 'rgba(182,178,168,.7)'; ctx.strokeStyle = col; ctx.setLineDash([3, 4]); ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.fillText(NAMES[i], Math.max(fs * 2, Math.min(W - fs * 2, x)), fs * (1.1 + 1.1 * (i % 2))); });
    if (tickA > 0 && tickF > 0) { const x = tickF / fmax * W; ctx.strokeStyle = '#f3f0fa'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); ctx.lineWidth = 1; ctx.fillStyle = '#f3f0fa'; ctx.textAlign = 'center'; ctx.fillText(`tickle ${tickF.toFixed(0)} Hz`, Math.max(fs * 3, Math.min(W - fs * 3, x)), fs * 3.3); }
    ctx.fillStyle = INK; ctx.textAlign = 'left'; ctx.fillText(analyser ? 'image current on the endcaps · drag here to tickle' : 'drag here to set the tickle tone', fs * 0.6, H - fs * 0.4);
    ctx.textAlign = 'right'; ctx.fillText(`0 … ${fmax.toFixed(0)} Hz`, W - fs * 0.5, H - fs * 0.4);
  }
  (() => { let down = false; const set = e => { const r = cvs.spec.getBoundingClientRect(); tickF = Math.max(10, (e.clientX - r.left) / r.width * FMAX()); tickA = +$('tick').value / 100 * TICK; send(); };
    cvs.spec.addEventListener('pointerdown', e => { down = true; cvs.spec.setPointerCapture(e.pointerId); if (+$('tick').value === 0) $('tick').value = 40; set(e); }); cvs.spec.addEventListener('pointermove', e => { if (down) set(e); });
    const up = () => { down = false; if ($('hold').getAttribute('aria-pressed') !== 'true') { tickA = 0; send(); } }; cvs.spec.addEventListener('pointerup', up); cvs.spec.addEventListener('pointercancel', up); })();

  // ---------- sound ----------
  let audio = null, node = null, micStream = null, bus = null;
  const struck = (kind, ion, lead) => { if (window.ionRec) window.ionRec.strike(kind, ion, lead); };   // tells the recorder, js/ion-save.js
  function send() { if (node) node.port.postMessage({ p: { fz, gamma, shape, micGain, tickF, tickA } }); }
  async function startAudio() {
    audio = new (window.AudioContext || window.webkitAudioContext)();
    await audio.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' })));
    node = new AudioWorkletNode(audio, 'chain', { numberOfInputs: 1, numberOfOutputs: 2, outputChannelCount: [2, 2] });
    node.port.onmessage = e => { if (e.data.x) view = e.data; if (e.data.melt && !view.melt) { view.melt = true; refresh(); } };
    const gain = bus = audio.createGain(); gain.gain.value = 0.6; node.connect(gain).connect(audio.destination);
    analyser = audio.createAnalyser(); analyser.fftSize = 8192; analyser.smoothingTimeConstant = 0.7; specBuf = new Float32Array(analyser.frequencyBinCount);
    const split = audio.createChannelSplitter(2); node.connect(split); split.connect(analyser, 0);
    node.port.postMessage({ chain: { u, mu } }); send(); if (paused) audio.suspend();
  }
  function stopAudio() { if (micStream) micStream.getTracks().forEach(t => t.stop()); micStream = null; if (audio) audio.close(); audio = null; node = null; analyser = null; micGain = 0; $('mic').setAttribute('aria-pressed', 'false'); view = { x: null, v: null, mic: 0, melt: false }; }
  $('hear').onclick = async e => { const b = e.currentTarget; try { if (!audio) { await startAudio(); b.setAttribute('aria-pressed', 'true'); } else { stopAudio(); b.setAttribute('aria-pressed', 'false'); } } catch (err) { $('caption').textContent = 'Sound could not start here: ' + err.message; } };
  $('mic').onclick = async e => { const b = e.currentTarget; try { if (!audio) { await startAudio(); $('hear').setAttribute('aria-pressed', 'true'); }
      if (!micStream) { micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); audio.createMediaStreamSource(micStream).connect(node); micGain = +$('micgain').value / 100 * MIC; b.setAttribute('aria-pressed', 'true'); }
      else { micStream.getTracks().forEach(t => t.stop()); micStream = null; micGain = 0; b.setAttribute('aria-pressed', 'false'); } send(); } catch (err) { $('caption').textContent = 'No microphone: ' + err.message; } };

  // ---------- controls ----------
  $('n').oninput = e => { const n = +e.target.value; $('nval').textContent = n; while (kinds.length < n) kinds.push(2); kinds.length = n; build(); };
  $('fz').oninput = e => { fz = +e.target.value; $('fzval').textContent = fz + ' Hz'; refresh(); send(); };
  $('cool').oninput = e => { const v = +e.target.value / 100; gamma = v * v * 0.4; const T = 2 / (gamma * 2 * Math.PI * fz); $('coolval').textContent = v === 0 ? 'none' : T > 1 ? T.toFixed(1) + ' s' : (T * 1000).toFixed(0) + ' ms'; send(); };
  document.querySelectorAll('[data-shape]').forEach(b => b.onclick = () => { shape = +b.dataset.shape; document.querySelectorAll('[data-shape]').forEach(c => c.setAttribute('aria-pressed', String(c === b))); send(); });
  $('tick').oninput = () => { if ($('hold').getAttribute('aria-pressed') === 'true') { tickA = +$('tick').value / 100 * TICK; send(); } };
  $('hold').onclick = e => { const h = e.currentTarget.getAttribute('aria-pressed') !== 'true'; e.currentTarget.setAttribute('aria-pressed', String(h)); tickA = h ? +$('tick').value / 100 * TICK : 0; if (h && !tickF) tickF = modes[sel].w * fz; send(); };
  $('micgain').oninput = e => { if (micStream) { micGain = +e.target.value / 100 * MIC; send(); } };
  $('pluckend').onclick = () => pluck(N - 1);
  $('kick').onclick = () => { if (node) { node.port.postMessage({ kick: 0.3 }); struck('kick'); } };
  $('reload').onclick = () => { if (node) { node.port.postMessage({ reload: true }); struck('reload'); } view.melt = false; refresh(); };
  function setPaused(p) { paused = p; const b = $('pause'); b.setAttribute('aria-pressed', String(paused)); b.textContent = paused ? 'Play' : 'Pause'; if (audio) (paused ? audio.suspend() : audio.resume()); }
  $('pause').onclick = () => setPaused(!paused);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) setPaused(true);
  window.trap = { set(o) { if (o.fz) fz = o.fz; if (o.gamma !== undefined) gamma = o.gamma; if (o.shape !== undefined) shape = o.shape; refresh(); send(); }, tickle(hz, amp) { tickF = hz; tickA = Math.max(0, Math.min(1, amp)) * TICK; send(); }, pluck, chain(arr) { kinds = arr.slice(); $('n').value = kinds.length; $('nval').textContent = kinds.length; build(); }, state: () => ({ fz, gamma, shape, kinds: kinds.slice(), modes: modes.map(m => ({ w: m.w, hz: m.w * fz, e: m.e })), x: view.x, v: view.v, melt: view.melt }) };

  // what the recorder needs to know; js/ion-save.js does the rest
  window.ionHost = {
    async ready() { if (!audio) { await startAudio(); $('hear').setAttribute('aria-pressed', 'true'); } if (paused) setPaused(false); return { ctx: audio, heard: bus, raw: { node, output: 1 } }; },
    modes() {
      const ms = modes.slice(), zl = u[0] - 1.6, zr = u[N - 1] + 1.6, tau = gamma > 0 ? 2 / (gamma * 2 * Math.PI * fz) : 0;
      if (tickA > 0 && tickF > 0) {     // under a steady tickle every ion also moves at the tickle's own pitch, in a mixture of the modes
        const w = tickF / fz, e = u.map((_, i) => ms.reduce((s, m) => { const n = m.e.reduce((q, v, j) => q + mu[j] * v * v, 0), F = m.e.reduce((q, v, j) => q + v * (shape === 1 ? u[j] * 0.6 : 1), 0), d = m.w * m.w - w * w; return s + m.e[i] * F / n * d / (d * d + (gamma * w) ** 2 + 1e-6); }, 0)), top = Math.max(...e.map(Math.abs)) || 1;
        ms.push({ w, e: e.map(v => v / top) });
      }
      const driven = ms.length > modes.length ? modes.length : -1;
      const unit = ms.map(m => { let l = 0, r = 0; m.e.forEach((e, i) => { l -= e / (u[i] - zl) ** 2; r += e / (zr - u[i]) ** 2; }); return m.w * Math.hypot(l, r); });   // the current one mode makes when its farthest-moving ion swings by 1
      return { driven, omega: ms.map(m => m.w), map: { f0: fz, gamma: 1, tau, delta: 0, lift: 0 }, shape: (k, l, r) => { const a = Math.hypot(l, r) / Math.max(unit[k], 1e-9); return ms[k].e.flatMap(e => [0, 0, e * a]); } };
    },
    about() {
      const far = u[N - 1] || 1, tau = gamma > 0 ? 2 / (gamma * 2 * Math.PI * fz) : 4;
      return { tool: 'ion-chain', crystal: 'ion-chain', N, header: { f0: fz, gamma: 1, tau, delta: 0, lift: 0 }, omegaRef: modes[N - 1].w, camera: window.ionView, ions: u.map((x, i) => ({ index: i, xyz: [0, 0, x / far] })), info: { species: kinds.map(k => SPECIES[k].m).join(',') } };
    },
  };

  function frame(now) { drawChain(now); drawShape(); drawSpec(); requestAnimationFrame(frame); }
  build(); requestAnimationFrame(frame);
})();
