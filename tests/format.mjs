// node tests/format.mjs : checks the recording format and the tone bank. No dependencies, no browser.
import fs from 'node:fs'; import * as S from '../shared/js/ioncloud-score.js';
const read = f => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const ok = (n, c) => { console.log(c ? 'pass' : 'FAIL', n); if (!c) process.exitCode = 1; };
const near = (a, b, e = 1e-3) => Math.abs(a - b) <= e * Math.max(1e-9, Math.abs(b));
const EX = 'sphere/data/examples/', files = [...fs.readdirSync(new URL('../' + EX, import.meta.url)).map(f => EX + f), 'tools/ion-cloud/chuck/example_performance.txt', 'tools/ion-cloud/chuck/example_performance_v2.txt'];
for (const f of files) {
  const t = read(f), a = S.parseScore(t); ok('reads ' + f, a.events.length > 0 && a.events.every(e => e.modes.length > 0));
  if (a.header.version === 2) { let back = S.formatScore(a); if (!/\nLIVE /.test(t)) back = back.split('\nLIVE ')[0]; back = back.trim().split(/\s+/); const was = t.trim().split(/\s+/); ok('  and writes it back with the same layout and values', back.length === was.length && back.every((x, i) => x === was[i] || near(+x, +was[i], 2e-4) || Math.abs(+x - +was[i]) < 1e-9)); }
}
const cloud = S.parseScore(read('sphere/data/examples/ion-cloud.txt'));
console.log('  strokes', cloud.strokes.length, 'points', cloud.strokes.map(s => s.pts.length).join());
ok('settings moved while recording are kept per event', cloud.events[0].map.f0 === 220 && cloud.events.at(-1).map.f0 === 330);
{ // retune equals playing it with the new settings in the first place
  const w = [1, 1.7, 2.5], mk = (m, ref) => w.map(o => { const f = m.f0 * o ** m.gamma, g = 0.1 * (m.lift > 0 ? Math.max(1, Math.min(6, (1000 / f) ** m.lift)) : 1); return { freq: f, rate: (o / ref) ** m.delta / m.tau, gL: g, gR: -g }; });
  const h = { version: 2, crystal: 'x', N: 3, beta: 1, f0: 220, gamma: 1, tau: 3, delta: 0, lift: 0.5 }, m2 = { f0: 330, gamma: 1.2, tau: 2, delta: 0.3, lift: 0.5 };
  const base = { header: h, ions: [], events: [h, m2].map((m, t) => ({ t, kind: 'tap', ion: 0, modes: mk(m, 2.5), map: { f0: m.f0, gamma: m.gamma, tau: m.tau, delta: m.delta, lift: m.lift }, voice: -1, glide: 0, hold: -1 })), omegaRef: 2.5 };
  const s = S.parseScore(S.formatScore(base)), r = S.retune(s, { f0: 110, gamma: 1.5, tau: 6, delta: 0.5, lift: 0.2 });
  const want = [mk({ f0: 110, gamma: 1.5, tau: 6, delta: 0.5, lift: 0.2 }, 2.5), mk({ f0: 165, gamma: 1.7, tau: 4, delta: 0.8, lift: 0.2 }, 2.5)];
  ok('pitch, spread, ring, damping and lift can all be changed afterwards', r.events.every((e, i) => e.modes.every((m, k) => near(m.freq, want[i][k].freq, 2e-3) && near(m.rate, want[i][k].rate, 3e-3) && near(m.gL, want[i][k].gL, 3e-3))));
}
for (const [n, t] of [['cut-off file', S.formatScore(cloud).slice(0, 400)], ['huge count', 'IONCLOUD 2 x 1 0 220 1 3 0 0 IONS 0 999999999']]) { let e = ''; const t0 = Date.now(); try { S.parseScore(t); } catch (x) { e = x.message; } ok(`${n} is refused at once (${e})`, e && Date.now() - t0 < 200); }
ok('unknown later block is ignored', S.parseScore(S.formatScore(cloud) + 'FUTURE 1 2 3').events.length === cloud.events.length);
// the worklet, run here: pitch, ring, glide, hold
globalThis.sampleRate = 48000; globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage: m => { if (m.type === 'error') console.log('ERR', m.message); } }; } }; let Bank; globalThis.registerProcessor = (_, c) => { Bank = c; };
(0, eval)(read('shared/js/worklet.js'));
const run = (bank, sec) => { const out = new Float32Array(Math.round(sec * 375) * 128); for (let i = 0; i < out.length; i += 128) { const L = new Float32Array(128), R = new Float32Array(128); bank.process([], [[L, R]]); out.set(L, i); } return out; };
const hz = a => { let n = 0; for (let i = 1; i < a.length; i++) if (a[i - 1] < 0 && a[i] >= 0) n++; return n / (a.length / 48000); }, rms = a => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length), jump = a => { let m = 0; for (let i = 1; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - a[i - 1])); return m; };
const say = (b, d) => b.port.onmessage({ data: d }), map = { f0: 220, gamma: 1, tau: 1, delta: 0, lift: 0 }, one = (x = {}) => ({ type: 'voice', freq: [440], rate: [1], gL: [0.4], gR: [0.4], map, omegaRef: 2, ...x });
{ const b = new Bank(); say(b, one()); const a = run(b, 0.5); ok('plays 440 Hz', near(hz(a), 440, 0.01));
  say(b, { type: 'tune', shift: { f0: 2, tau: 4 } }); const c = run(b, 1), r = rms(c.slice(-4800)) / rms(c.slice(0, 4800)); ok(`ringing note moves to 880 Hz (${hz(c).toFixed(0)}) with a four times longer ring (${r.toFixed(3)} against ${Math.exp(-0.9 / 4).toFixed(3)}), no click`, near(hz(c), 880, 0.01) && near(r, Math.exp(-0.9 / 4), 0.02) && jump(c) < 0.03);
  run(b, 60); ok('  and it ends', b.voices.length === 0); }
{ const b = new Bank(); say(b, one({ id: 0, rate: [0] })); const a = run(b, 1); say(b, one({ id: 0, rate: [0], freq: [660], glide: 0.2 })); run(b, 0.3); const c = run(b, 1); ok(`held voice glides to 660 Hz (${hz(c).toFixed(0)}) and holds its level, one voice`, near(hz(c), 660, 0.01) && near(rms(c), rms(a), 0.02) && b.held.length === 1 && jump(c) < 0.03);
  say(b, { type: 'release' }); run(b, 0.1); ok('release ends it', b.held.length === 0 && rms(run(b, 0.1)) === 0); }
{ const b = new Bank(); say(b, one({ hold: 0.5, rate: [0] })); run(b, 0.4); ok('hold sounds, then stops', b.held.length === 1 && (run(b, 0.3), rms(run(b, 0.1)) === 0)); }
{ const m = new S.MotionPlayer(cloud); let j = 0, prev = m.at(0.5); for (let t = 0.51; t < 2; t += 0.01) { if (Math.abs(t - 1.2) < 0.005) m.tune({ f0: 440, tau: 1 }); const q = m.at(t); q.forEach((v, i) => { j = Math.max(j, Math.abs(v - prev[i])); }); prev = q; } ok(`ions don't jump when pitch changes (largest step ${j.toFixed(5)})`, j > 0 && j < 0.02); }
