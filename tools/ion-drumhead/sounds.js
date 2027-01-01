// Made-up sounds for trying the sound input without a microphone. Each fills a loop of mono samples at rate sr.
// They imitate what a contact mic or an instrument would send. None is a recording.
const loop = (sr, seconds, play) => { const d = new Float32Array(Math.round(sr * seconds)); play(d); let m = 1e-9; for (const v of d) m = Math.max(m, Math.abs(v)); return d.map(v => v * 0.6 / m); };
const noise = () => Math.random() * 2 - 1;
export const SOUNDS = {
  /** Knuckles on a table: a click, then a few heavily damped wood resonances. */
  knock: sr => loop(sr, 4, d => { for (const [t, v, k] of [[.1, 1, 1], [.55, .7, 1.12], [.8, .8, 1.12], [1.5, 1, .9], [2.1, .6, 1.3], [2.3, .7, 1.3], [2.5, .9, 1.3], [3.2, 1, 1]])
    for (let i = 0, a = Math.round(t * sr); i < .25 * sr && a + i < d.length; i++) { const s = i / sr; let x = .5 * noise() * Math.exp(-s / .002); for (const [f, r, g] of [[172, 38, 1], [391, 55, .7], [655, 80, .5], [1180, 120, .3]]) x += g * Math.sin(2 * Math.PI * f * k * s) * Math.exp(-r * s); d[a + i] += v * x; } }),
  /** A fingernail drawn over a rough surface: noise in short slips that speed up and slow down. */
  scrape: sr => loop(sr, 4, d => { let y = 0, z = 0, ph = 0, e = 0; for (let i = 0; i < d.length; i++) { const s = i / sr, draw = Math.max(0, Math.sin(Math.PI * s)) ** .5 * (s % 2 < 1 ? 1 : .6), slips = 35 + 90 * Math.sin(Math.PI * (s % 1)); ph += slips / sr; if (ph >= 1) { ph -= 1; e = .5 + .5 * Math.random(); } e *= 1 - 220 / sr; const x = noise() * e * draw; y += .25 * (x - y); z += .02 * (y - z); d[i] = y - z; } }),
  /** A plucked string, after Karplus and Strong: a burst of noise going round a loop that softens it. */
  string: sr => loop(sr, 6, d => { [130.81, 196, 261.63, 329.63, 392, 220, 293.66, 440].forEach((f, n) => { const size = sr / f, M = Math.floor(size - .5), part = size - .5 - M, b = Float64Array.from({ length: M + 1 }, noise), a = Math.round((.05 + n * .72) * sr); let last = 0;
    for (let i = 0; i < 1.6 * sr && a + i < d.length; i++) { const p = i % (M + 1), q = (p + 1) % (M + 1), now = b[p], x = (1 - part) * b[q] + part * now; d[a + i] += now * Math.min(1, (1.6 * sr - i) / (.2 * sr)); b[p] = .998 * .5 * (x + last); last = x; } }); }),
  /** Someone sliding on "ah": harmonics of a moving pitch, shaped by three resonances of the mouth. */
  voice: sr => loop(sr, 6, d => { let ph = 0; for (let i = 0; i < d.length; i++) { const s = i / sr, f = 131 * 2 ** ((1 - Math.cos(2 * Math.PI * s / 6)) / 2 * 1.5) * (1 + .006 * Math.sin(2 * Math.PI * 5.3 * s)); ph += f / sr; let x = 0; for (let h = 1; h <= 16; h++) { const g = h * f; x += Math.sin(2 * Math.PI * h * ph) / h * (.15 + Math.exp(-(((g - 730) / 180) ** 2)) * 2 + Math.exp(-(((g - 1090) / 200) ** 2)) * 1.4 + Math.exp(-(((g - 2440) / 300) ** 2))); } d[i] = x * Math.min(1, s * 8, (6 - s) * 8); } }),
};
