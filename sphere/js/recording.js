// Checks a recording and describes it. Used by the collective sphere, and by the laptop relay when a file is handed in.
import { parseScore, MotionPlayer, scoreLength } from '../../shared/js/ioncloud-score.js';

export const MAX_BYTES = 8e6;
const SWING = 0.14;        // the largest drawn movement in any recording, as a share of the plate radius
const TOOLS = { 'ion-cloud': 'Ion Cloud', 'ion-chain': 'Ion Chain', 'ion-trap': 'Ion Trap', 'paul-trap': 'Paul Trap', sway: 'Sway and Breathing', 'ion-drumhead': 'Ion drumhead', timeline: 'Timeline' };
const sounding = e => e.modes.some(m => m.gL || m.gR);

/** Text to a score, or an Error whose message can be shown to a student. */
export function readRecording(text) {
  if (text.length > MAX_BYTES) throw new Error('This file is too large for the sphere.');
  if (!/^\s*IONCLOUD\s/.test(text)) throw new Error('This isn’t an ion recording. Choose the text file you saved for the sphere, not the sound, picture or video.');
  let s; try { s = parseScore(text); } catch (e) { throw new Error('This recording can’t be read: ' + e.message + '. Try saving it again.'); }
  if (s.header.version < 2 || !s.ions.length) throw new Error('This recording doesn’t say where its ions were. Record it again in the current version of the tool.');
  if (!(s.header.f0 > 0 && s.header.gamma > 0 && s.header.tau > 0)) throw new Error('This recording is missing its pitch, spread or ring settings. Try saving it again.');
  if (!s.events.some(sounding)) throw new Error('This recording has no sound in it.');
  if (s.motion.some(b => !s.events[b.event])) throw new Error('This recording’s movement doesn’t match its sound. Try saving it again.');
  return s;
}
export const toolName = s => s.source ? TOOLS[s.source.tool] || 'another tool' : 'Ion Cloud';
export function describe(s) {
  const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
  return `${toolName(s)}: ${n(s.ions.length, 'ion')}, ${n(s.events.filter(sounding).length, 'sound')}${s.strokes.length ? ', ' + n(s.strokes.length, 'drawn line') : ''}`;
}
/** Tools record movement at different sizes, so each recording is scaled to the same largest swing. */
export function swingScale(s) {
  const m = new MotionPlayer(s), end = Math.min(120, scoreLength(s)), n = 300; let top = 0;
  for (let k = 0; k <= n; k++) { const d = m.at(end * k / n); for (let i = 0; i < d.length; i += 3) top = Math.max(top, Math.hypot(d[i], d[i + 1], d[i + 2])); }
  return top > 1e-6 ? SWING / top : 1;
}

// ---------- the live knobs ----------
const RANGE = { pitch: [55, 880], spread: [0.25, 2], ring: [0.1, 10] };
export const ownTune = s => ({ pitch: s.header.f0, spread: s.header.gamma, ring: s.header.tau });
/** Knob limits, stretched where needed so the recording's own value is always inside. */
export function tuneRange(s, k) { const [a, b] = RANGE[k], v = ownTune(s)[k]; return k === 'spread' ? [Math.min(a, v), Math.max(b, v)] : [Math.min(a, v / 2), Math.max(b, v * 2)]; }
/** The shared files' names for the knobs. */
export const asKnobs = t => ({ f0: t.pitch, gamma: t.spread, tau: t.ring });
/** True when no sound dies away by itself, so the ring knob has nothing to change. */
export const neverFades = s => s.events.every(e => e.modes.every(m => !m.rate));
