// Record and save, shared by every ion instrument. Four things a student can keep:
//   For the sphere   a text recording (IONCLOUD 2, see FORMAT.md) whose pitch, spread and ring can still be changed live
//   Sound            an MP3 of what was heard
//   Video            the drawing, with the sound
//   Picture          the drawing as it is now
// Plain ES module. MP3 encoding is lamejs (js/lame.js, LGPL-3.0), loaded only when a recording is made.
import { formatScore } from './ioncloud-score.js';

const HERE = new URL('.', import.meta.url);
export const MAX_SECONDS = 180;

// ---------- giving the file to the person ----------
let savesP = null;
const inClaude = () => !!(window.claude && typeof window.claude.use === 'function');
const saves = () => savesP ||= inClaude() ? Promise.resolve(window.claude.use('downloads')).catch(() => null) : Promise.resolve(null);
// Claude's viewer doesn't pass on .wav or .mid files, so there they travel inside a .zip, uncompressed.
const ZIPPED = /\.(wav|mid)$/i;
async function zipOne(name, blob) {
  const d = new Uint8Array(await blob.arrayBuffer()), n = new TextEncoder().encode(name), T = Uint32Array.from({ length: 256 }, (_, i) => { for (let k = 0; k < 8; k++) i = i & 1 ? 0xEDB88320 ^ (i >>> 1) : i >>> 1; return i; });
  let c = -1; for (let i = 0; i < d.length; i++) c = T[(c ^ d[i]) & 255] ^ (c >>> 8); c = ~c >>> 0;
  const u = (...p) => { const b = new DataView(new ArrayBuffer(p.reduce((s, q) => s + q[0], 0))); let o = 0; for (const [w, v] of p) { w === 2 ? b.setUint16(o, v, true) : b.setUint32(o, v, true); o += w; } return b.buffer; };
  const same = [[2, 20], [2, 0], [2, 0], [2, 0], [2, 33], [4, c], [4, d.length], [4, d.length], [2, n.length], [2, 0]];
  const local = u([4, 0x04034b50], ...same), central = u([4, 0x02014b50], [2, 20], ...same, [2, 0], [2, 0], [2, 0], [4, 0], [4, 0]), at = 30 + n.length + d.length;
  return new Blob([local, n, d, central, n, u([4, 0x06054b50], [2, 0], [2, 0], [2, 1], [2, 1], [4, 46 + n.length], [4, at], [2, 0])], { type: 'application/zip' });
}
/** Returns a sentence to show. Call it from a click. */
export async function saveFile(filename, blob) {
  if (inClaude()) {
    const d = await Promise.race([saves(), new Promise(r => setTimeout(r, 8000, 'wait'))]);
    if (d === 'wait') return 'Saving isn’t ready yet. Try again in a moment.';
    if (!d) return 'This view can’t save files. Open the page signed in to Claude, or from its own website.';
    if (ZIPPED.test(filename)) { blob = await zipOne(filename, blob); filename += '.zip'; }
    try { await d.save({ filename, data: blob }); return `Saved ${filename}.`; }
    catch (e) { const c = String(e && (e.code || e.message) || ''); return /declin|cancel|abort/i.test(c) ? 'Not saved.' : /rate/i.test(c) ? 'Too many saves at once. Wait a moment and try again.' : `Couldn’t save ${filename}${c ? ' (' + c + ')' : ''}.`; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return `Saved ${filename}.`;
}

// ---------- sound ----------
const TAP = `class IonTap extends AudioWorkletProcessor {
  constructor() { super(); this.b = [0, 1, 2, 3].map(() => new Float32Array(2048)); this.n = 0; }
  process(ins) {
    const h = ins[0], r = ins[1], src = [h[0], h[1] || h[0], r && r[0], r && (r[1] || r[0])];
    if (!this.n) this.at = currentFrame;
    for (let c = 0; c < 4; c++) if (src[c]) this.b[c].set(src[c], this.n); else this.b[c].fill(0, this.n, this.n + 128);
    this.n += 128;
    if (this.n >= 2048) { this.port.postMessage({ at: this.at, ch: this.b }); this.n = 0; }
    return true;
  }
}
registerProcessor('ion-tap', IonTap);`;
const tapped = new WeakSet();
async function openTap(ctx, heard, raw, onChunk) {
  if (!tapped.has(ctx)) { await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([TAP], { type: 'application/javascript' }))); tapped.add(ctx); }
  const node = new AudioWorkletNode(ctx, 'ion-tap', { numberOfInputs: 2, numberOfOutputs: 1 });
  node.port.onmessage = e => onChunk(e.data);
  heard.connect(node, 0, 0); if (raw) raw.node.connect(node, raw.output || 0, 1);
  node.connect(ctx.destination);                       // silent; it only keeps the tap running
  return () => { node.port.onmessage = null; for (const f of [() => heard.disconnect(node), () => raw && raw.node.disconnect(node), () => node.disconnect()]) try { f(); } catch (_) { /* already closed */ } };
}
let lameP = null;
const loadLame = () => lameP ||= new Promise((ok, no) => { const s = document.createElement('script'); s.src = new URL('lame.js', HERE); s.onload = () => ok(window.lamejs); s.onerror = () => { lameP = null; no(new Error('the MP3 encoder did not load')); }; document.head.appendChild(s); });
const breathe = () => new Promise(r => setTimeout(r));
async function encodeMp3(chunks, rate, onPart) {
  const lame = await loadLame(), enc = new lame.Mp3Encoder(2, rate, 192), out = [];
  for (let i = 0; i < chunks.length; i++) {
    for (let k = 0; k < chunks[i][0].length; k += 1152) { const p = enc.encodeBuffer(chunks[i][0].subarray(k, k + 1152), chunks[i][1].subarray(k, k + 1152)); if (p.length) out.push(p); }
    if (i % 24 === 23) { onPart && onPart(i / chunks.length); await breathe(); }
  }
  const p = enc.flush(); if (p.length) out.push(p);
  return new Blob(out, { type: 'audio/mpeg' });
}

// ---------- picture ----------
function compose(cv, list, background, over) {
  const vis = list.map(c => ({ c, r: c.getBoundingClientRect() })).filter(o => o.r.width > 1 && o.r.height > 1); if (!vis.length) return false;
  const x0 = Math.min(...vis.map(o => o.r.left)), y0 = Math.min(...vis.map(o => o.r.top)), x1 = Math.max(...vis.map(o => o.r.right)), y1 = Math.max(...vis.map(o => o.r.bottom));
  const g = cv.getContext('2d');
  if (!cv.fixed) { const s = Math.min(2, cv.most / Math.max(x1 - x0, y1 - y0)); cv.width = Math.round((x1 - x0) * s / 2) * 2; cv.height = Math.round((y1 - y0) * s / 2) * 2; cv.fixed = true; }
  const s = Math.min(cv.width / (x1 - x0), cv.height / (y1 - y0));
  g.fillStyle = background; g.fillRect(0, 0, cv.width, cv.height);
  for (const { c, r } of vis) if (c.width && c.height) g.drawImage(c, (r.left - x0) * s, (r.top - y0) * s, r.width * s, r.height * s);
  if (over) over(g, x => (x - x0) * s, y => (y - y0) * s, s);
  return true;
}
const videoType = () => typeof MediaRecorder === 'undefined' ? null : ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].find(t => MediaRecorder.isTypeSupported(t)) || null;

// ---------- from a moving sound to numbers ----------
/** Strengths of known frequencies in a stretch of sound, by least squares; they may be dying away at given rates. */
export function fitTones(L, R, freqs, rates, sr) {
  const n = L.length, K = freqs.length, D = 2 * K + 1, A = Array.from({ length: D }, () => new Float64Array(D + 2)), b = new Float64Array(D);
  const re = new Float64Array(K).fill(1), im = new Float64Array(K), c = freqs.map((f, k) => Math.cos(2 * Math.PI * f / sr) * Math.exp(-rates[k] / sr)), s = freqs.map((f, k) => Math.sin(2 * Math.PI * f / sr) * Math.exp(-rates[k] / sr));
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / n);
    for (let k = 0; k < K; k++) { b[2 * k] = re[k]; b[2 * k + 1] = im[k]; const t = re[k] * c[k] - im[k] * s[k]; im[k] = re[k] * s[k] + im[k] * c[k]; re[k] = t; }
    b[D - 1] = 1;
    for (let r = 0; r < D; r++) { const q = b[r] * w, row = A[r]; for (let j = r; j < D; j++) row[j] += q * b[j]; row[D] += q * L[i]; row[D + 1] += q * R[i]; }
  }
  for (let r = 0; r < D; r++) { for (let j = 0; j < r; j++) A[r][j] = A[j][r]; A[r][r] += n * 1e-5; }
  for (let p = 0; p < D; p++) for (let r = p + 1; r < D; r++) { const f = A[r][p] / A[p][p]; if (f) for (let j = p; j < D + 2; j++) A[r][j] -= f * A[p][j]; }
  const x = [new Float64Array(D), new Float64Array(D)];
  for (let r = D - 1; r >= 0; r--) for (const q of [0, 1]) { let v = A[r][D + q]; for (let j = r + 1; j < D; j++) v -= A[r][j] * x[q][j]; x[q][r] = v / A[r][r]; }
  return freqs.map((_, k) => {
    const [lr, li, rr, ri] = [x[0][2 * k], x[0][2 * k + 1], x[1][2 * k], x[1][2 * k + 1]], l = Math.hypot(lr, li), r = Math.hypot(rr, ri);
    return [l, r * (lr * rr + li * ri < 0 ? -1 : 1)];     // a minus sign: the two sides move against each other
  });
}
const EMPTY = { omega: [], map: { f0: 1, gamma: 1, tau: 0, delta: 0, lift: 0 } };
/**
 * Listens to an instrument's unlevelled sound and writes what its modes are doing as events of one continuing voice.
 * The frequencies come from the instrument's physics; how strong each one is comes from the sound itself, so singing,
 * tickling, plucking and moved sliders are all caught the same way. A new event is written only when the modes stop
 * doing what the last one said they would.
 */
export class ModeListener {
  constructor(sr) { this.sr = sr; this.win = Math.round(sr * 0.085); this.L = []; this.R = []; this.base = null; this.pos = null; this.states = []; this.strikes = []; this.events = []; this.now = null; this.top = 0; }
  state(frame, m) { this.states.push({ frame, m }); }
  strike(frame, kind, ion = -1, lead = 0.015) { this.strikes.push({ frame, kind, ion, lead: Math.round(lead * this.sr) }); }
  push(at, l, r) {
    if (this.base === null) { this.base = this.pos = at; }
    for (let i = 0; i < l.length; i++) { this.L.push(l[i]); this.R.push(r[i]); }
    while (this.base + this.L.length >= this.pos + this.win + this.sr * 0.12) this.step();
    const old = this.pos - this.base; if (old > 48000) { this.L.splice(0, old); this.R.splice(0, old); this.base = this.pos; }
  }
  step() {
    const { sr } = this; let pos = this.pos, len = this.win, hit = null;
    while (this.strikes.length && this.strikes[0].frame <= pos) hit = this.strikes.shift();
    const nxt = this.strikes[0];
    if (nxt && nxt.frame < pos + len) { if (nxt.frame - pos < len * 0.6 && !hit) { this.pos = nxt.frame; return; } len = Math.max(Math.round(len * 0.35), Math.min(len, nxt.frame - pos)); }
    while (this.states.length > 1 && this.states[1].frame <= pos + len / 2) this.states.shift();
    const m = this.states.length ? this.states[0].m : EMPTY, lead = hit ? hit.lead : 0, a = pos - this.base + lead;    // a strike lands within a few ms of the click; measure just after it
    this.pos = pos + len;
    const map = m.map, freq = m.omega.map(w => map.f0 * Math.pow(w, map.gamma)), rate = freq.map((_, k) => map.tau > 0 && !(m.driven >= 0 && k >= m.driven) ? 1 / map.tau : 0);
    const good = freq.map((f, k) => k).filter(k => freq[k] > 0 && freq[k] < sr * 0.45 && !freq.some((g, j) => j < k && Math.abs(g - freq[k]) < 3));
    const amp = freq.map(() => [0, 0]);
    if (good.length) fitTones(this.L.slice(a, a + len), this.R.slice(a, a + len), good.map(k => freq[k]), good.map(k => rate[k]), sr).forEach((v, j) => { const back = Math.exp(rate[good[j]] * lead / sr); amp[good[j]] = [v[0] * back, v[1] * back]; });
    const size = v => Math.hypot(v[0], v[1]), total = Math.sqrt(amp.reduce((s, v) => s + v[0] ** 2 + v[1] ** 2, 0)); this.top = Math.max(this.top, total);
    const was = this.now; let news = !!hit || !was;
    if (was && !news) {
      if (was.freq.length !== freq.length || freq.some((f, k) => Math.abs(f - was.freq[k]) > 5e-4 * f) || was.map.tau !== map.tau) news = true;
      else { let off = 0, ref = 0; amp.forEach((v, k) => { const p = size(was.amp[k]) * Math.exp(-rate[k] * (pos - was.frame) / sr), q = size(v); off += (p - q) ** 2; ref += Math.max(p, q) ** 2; }); news = Math.sqrt(off) > 0.18 * Math.sqrt(ref) && Math.sqrt(ref) > 0.012 * this.top; }
    }
    if (!was && total < 1e-9 && !hit) return;
    if (news) { this.now = { frame: pos, freq, rate, amp, map, m, kind: hit ? hit.kind : was ? 'move' : 'start', ion: hit ? hit.ion : -1, glide: hit || !was ? 0.004 : len / sr }; this.events.push(this.now); }
  }
}
const voiceless = e => !e.modes.some(m => m.gL || m.gR);
/** Listener events to a score. inst: { tool, crystal, N, beta, header, ions, camera, info }. */
export function scoreFromListener(ear, t0, seconds, inst) {
  const evs = ear.events, sr = ear.sr, peak = Math.max(1e-12, ...evs.map(e => Math.sqrt(e.amp.reduce((s, v, k) => s + (e.freq[k] >= 20 ? v[0] ** 2 + v[1] ** 2 : 0), 0)))), scale = 0.35 / peak;
  const header = { ...inst.header }, events = [], motion = []; let lastMove = -9, moving = 1e-12;
  for (const e of evs) {
    const t = Math.max(0, (e.frame - t0) / sr);
    // below 20 Hz nothing is heard, so it is kept as movement only
    events.push({ t, kind: e.kind, ion: e.ion, kick: [0, 0, 0], voice: 0, glide: e.glide, hold: -1, map: e.map, modes: e.freq.map((f, k) => ({ freq: f, rate: e.rate[k], gL: f >= 20 ? e.amp[k][0] * scale : 0, gR: f >= 20 ? e.amp[k][1] * scale : 0 })) });
    if (e.kind !== 'move' || t - lastMove > 0.5) {
      lastMove = t; const modes = e.freq.map((f, k) => ({ freq: f, disp: e.m.shape(k, e.amp[k][0], e.amp[k][1]) })), n = inst.ions.length;
      for (let i = 0; i < n; i++) moving = Math.max(moving, Math.hypot(...[0, 1, 2].map(d => modes.reduce((s, m) => s + Math.abs(m.disp[3 * i + d]), 0))));
      motion.push({ event: events.length - 1, modes });
    }
  }
  for (const b of motion) for (const m of b.modes) for (let j = 0; j < m.disp.length; j++) m.disp[j] *= 0.15 / moving;     // the largest swing drawn about as large as a tap in Ion Cloud
  const last = events[events.length - 1];
  if (last && !voiceless(last) && !(last.map.tau > 0)) events.push({ ...last, t: seconds, kind: 'rest', ion: -1, glide: 0.05, modes: last.modes.map(m => ({ ...m, gL: 0, gR: 0 })) });
  return { header: { version: 2, crystal: inst.crystal, N: inst.N, beta: inst.beta || 0, ...header }, work: null, camera: inst.camera, ears: [-1, -1], ions: inst.ions, events, strokes: [], motion, omegaRef: inst.omegaRef || null, source: { tool: inst.tool, info: inst.info || {} } };
}
/** The recording's view for a chain drawn left to right, or for a trap seen along its axis. */
export const VIEW = { chain: { position: [0, 3, 0], target: [0, 0, 0], up: [1, 0, 0], fov: 42, aspect: 2 }, axis: { position: [0, 0, 3], target: [0, 0, 0], up: [0, 1, 0], fov: 42, aspect: 1.3 } };

// ---------- the controls ----------
const CSS = `.ion-save{display:flex;flex-wrap:wrap;gap:.35rem;align-items:center}.ion-save button[data-live="1"]{border-color:#e5484d;color:#e5484d;font-weight:600}.ion-save button:disabled{opacity:.45;cursor:default}.ion-save .say{font-size:12px;opacity:.8;min-width:0}.ion-save .ion-first{font-weight:600}`;
/**
 * Puts Record, Picture and the save buttons into `into`.
 *   name        file name stem
 *   canvases()  the canvases to picture, as laid out on the page       background  colour behind them
 *   ready()     makes sure sound is on; returns { ctx, heard, raw } where raw = { node, output } is the unlevelled sound, if any
 *   modes()     what the modes are now: { omega, map, shape(k, l, r), driven } (with raw); modes from `driven` on don't die away     about()  the inst for scoreFromListener
 *   begin/end   optional calls around a recording        score(seconds)  makes the score instead of listening
 *   over(g, x, y, s)  draws on top of the picture; x and y turn page positions into picture positions
 *   scoreAnytime  the sphere file needs no recording first        ownFrames  the page calls frame() right after it draws
 */
export function attachSave(o) {
  if (!document.getElementById('ion-save-css')) { const s = document.createElement('style'); s.id = 'ion-save-css'; s.textContent = CSS; document.head.appendChild(s); }
  const box = document.createElement('div'); box.className = 'ion-save'; o.into.appendChild(box);
  const button = (text, title, fn) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.title = title; b.onclick = fn; box.appendChild(b); return b; };
  const bg = o.background || '#000';
  let rec = null, done = null, wantPicture = null, busy = false;
  const bRec = button(o.recordLabel || 'Record', 'Record what you play, up to 3 minutes', () => rec ? stop() : start());
  const bText = button('Save for the sphere', 'A text recording. The sphere plays from it, and its pitch, spread and ring can still be changed there.', () => give(o.scoreAnytime ? 'text-now' : 'text')); bText.classList.add('ion-first');
  const bSound = button('Save sound', 'An MP3 to keep', () => give('sound'));
  const bVideo = button('Save video', 'The drawing with its sound, to keep', () => give('video'));
  const bPic = button('Save picture', 'The drawing as it is now', async () => { say(''); const b = await new Promise(r => { wantPicture = r; if (!o.ownFrames) frame(); }); if (b) say(await saveFile(`${o.name}.png`, b)); else say('Nothing to picture yet.'); });
  const line = document.createElement('span'); line.className = 'say'; line.setAttribute('role', 'status'); box.appendChild(line);
  const say = t => { line.textContent = t; };
  const show = () => { bRec.dataset.live = rec ? '1' : ''; bRec.disabled = busy; if (!rec) bRec.textContent = done ? (o.againLabel || 'Record again') : (o.recordLabel || 'Record'); bText.disabled = !!rec || busy || !(o.scoreAnytime || (done && done.text)); bSound.disabled = !!rec || !(done && done.sound); bVideo.disabled = !!rec || !(done && done.video); };
  async function give(what) {
    try {
      if (what === 'text-now') { const s = await o.score(); if (!s || !s.events.length) { say(o.emptyText || 'There is no ion sound to save yet.'); return; } say(await saveFile(`${o.name}.ioncloud.txt`, new Blob([formatScore(s)], { type: 'text/plain' })) + (o.afterText ? ' ' + o.afterText() : '')); return; }
      const f = done && done[what]; if (f) say(await saveFile(f.name, f.blob));
    } catch (e) { console.error(e); say('Couldn’t save: ' + e.message); }
  }
  function frame() {
    if (wantPicture) { const r = wantPicture; wantPicture = null; const cv = document.createElement('canvas'); cv.most = 2400; if (compose(cv, o.canvases(), bg, o.over)) cv.toBlob(r, 'image/png'); else r(null); }
    if (rec && rec.cv) compose(rec.cv, o.canvases(), bg, o.over);
  }
  async function start() {
    busy = true; show(); say('');
    try {
      const s = await o.ready(); if (!s) { say('Turn the sound on first.'); busy = false; show(); return; }
      const { ctx } = s; if (ctx.state === 'suspended' && !o.maySuspend) await ctx.resume();
      const r = { ctx, pcm: [], frames: 0, t0: null, ear: s.raw ? new ModeListener(ctx.sampleRate) : null };
      r.closeTap = await openTap(ctx, s.heard, s.raw, ({ at, ch }) => {
        if (r.t0 === null) r.t0 = at;
        r.pcm.push([0, 1].map(c => Int16Array.from(ch[c], v => Math.max(-1, Math.min(1, v)) * 32767))); r.frames += ch[0].length;
        if (r.ear) r.ear.push(at, ch[2], ch[3]);
      });
      const type = videoType();
      if (type) try {
        r.cv = document.createElement('canvas'); r.cv.most = 1280; r.dest = ctx.createMediaStreamDestination(); s.heard.connect(r.dest); r.heard = s.heard;
        rec = r; if (o.ownFrames) await new Promise(q => requestAnimationFrame(() => requestAnimationFrame(q))); else frame();
        const stream = new MediaStream([...r.cv.captureStream(30).getVideoTracks(), ...r.dest.stream.getAudioTracks()]);
        r.parts = []; r.mr = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 5e6 }); r.mr.ondataavailable = e => { if (e.data.size) r.parts.push(e.data); }; r.mr.start(1000);
      } catch (e) { console.warn('no video here', e); r.mr = null; }
      rec = r; done = null; r.began = performance.now();
      if (r.ear) { r.look = () => r.ear.state(Math.round(ctx.currentTime * ctx.sampleRate), o.modes()); r.look(); r.lookTimer = setInterval(r.look, 40); r.about = o.about(); }
      r.clock = setInterval(() => { const t = (performance.now() - r.began) / 1000; bRec.textContent = `Stop ${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`; if (t > (o.maxSeconds || MAX_SECONDS) || ctx.state === 'closed') stop(); }, 200);
      if (!o.ownFrames) { const loop = () => { if (rec === r) { frame(); requestAnimationFrame(loop); } }; loop(); }
      if (o.begin) o.begin(stop);
    } catch (e) { console.error(e); if (rec) { rec.closeTap && rec.closeTap(); clearInterval(rec.clock); clearInterval(rec.lookTimer); } rec = null; say('Recording couldn’t start: ' + e.message); }
    busy = false; show(); if (rec) bRec.textContent = 'Stop 0:00';
  }
  async function stop() {
    const r = rec; if (!r || busy) return; busy = true; clearInterval(r.clock); clearInterval(r.lookTimer); bRec.disabled = true; say('Preparing your files…');
    try {
      if (o.end) o.end();
      if (r.ctx.state === 'running') await new Promise(q => setTimeout(q, 180));       // let the last sound arrive
      const seconds = (performance.now() - r.began) / 1000;
      const video = r.mr && r.mr.state !== 'inactive' ? await new Promise(q => { r.mr.onstop = () => q(new Blob(r.parts, { type: r.mr.mimeType })); r.mr.stop(); }) : r.mr && r.parts.length ? new Blob(r.parts, { type: r.mr.mimeType }) : null;
      r.closeTap(); if (r.dest) try { r.heard.disconnect(r.dest); } catch (_) { /* closed */ }
      rec = null; done = {};
      if (video && video.size) done.video = { name: `${o.name}.${/mp4/.test(video.type) ? 'mp4' : 'webm'}`, blob: video };
      let s = null; try { s = r.ear ? scoreFromListener(r.ear, r.t0, r.frames / r.ctx.sampleRate, r.about) : o.score && !o.scoreAnytime ? o.score(seconds) : null; } catch (e) { console.error(e); }
      if (s && s.events.some(e => !voiceless(e))) { done.score = s; done.text = { name: `${o.name}.ioncloud.txt`, blob: new Blob([formatScore(s)], { type: 'text/plain' }) }; }
      show(); bRec.disabled = true;
      if (r.pcm.length) try { done.sound = { name: `${o.name}.mp3`, blob: await encodeMp3(r.pcm, r.ctx.sampleRate, p => say(`Preparing the sound… ${Math.round(p * 100)}%`)) }; } catch (e) { console.error(e); say('The sound file couldn’t be made: ' + e.message); }
      if (done.sound) say(done.text || o.scoreAnytime ? `${seconds.toFixed(0)} seconds recorded. Choose what to save.` : 'Sound and video are ready. No ion movement was heard, so there is nothing for the sphere.');
    } catch (e) { console.error(e); rec = null; say('Recording stopped: ' + e.message); }
    busy = false; show();
  }
  saves(); show();
  return { frame, start, stop, get recording() { return !!rec; }, get files() { return done; }, say, refresh: show,
    /** Tell the listener that something was plucked, kicked or reloaded just now. */
    strike(kind, ion, lead) { if (rec && rec.ear) rec.ear.strike(Math.round(rec.ctx.currentTime * rec.ctx.sampleRate), kind, ion, lead); } };
}
