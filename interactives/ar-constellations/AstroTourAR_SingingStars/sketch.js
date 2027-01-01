/* ============================================================================
 *  AstroTour[AR] · Singing Stars  (twinkle shader + WebChucK)
 * ----------------------------------------------------------------------------
 *  Every star twinkles through a custom shader. The constellation you are
 *  LOOKING AT sings: its stars become ChucK synth voices, and each
 *  constellation has its own key, chord cycle and pace, so turning the phone
 *  from Cygnus to Lyra to Orion moves the music somewhere new, with the
 *  voices gliding into the new chord.
 *
 *  Loudness and tone follow the same twinkle curve the shader uses, so you
 *  hear what you see; a star that flares to full brightness rings a bell.
 *  Each voice is panned to where its star is on screen; a star behind you
 *  is muffled.
 *
 *  The score: slow, wide synth pads (two detuned saws per star, a breathing
 *  low-pass filter, long swells, glide between chords), a bass drone, and a
 *  big reverb.
 *
 *  Needs, from the Sketch menu:
 *   • Sketch ▸ Add Constellations…  (tick several; the more, the more to find)
 *
 *  CLICK / TAP the sketch to start the sound. Click again to pause it.
 *  Works in the editor preview (drag to look around) and in AR. Nothing here
 *  needs p5.sound — the ChucK engine is fetched by the sketch itself.
 * ============================================================================
 */

// --- tweak these ---------------------------------------------------------
const START_CONSTELLATION = 'Cygnus'; // where the preview camera looks first
const MAX_VOICES   = 8;      // ChucK pad voices (one per star of the focused figure)
const GLOW_SIZE    = 40;     // half-width of a star's glow (dome radius is 2000)
const TWINKLE_SPEED = 0.9;   // shared by eyes and ears
const STAR_TINT    = [0.75, 0.85, 1.0];
const SING_TINT    = [1.0, 0.85, 0.55]; // the singing constellation glows warm
const SKY_DIM      = 0.6;    // 0 = clear camera view, 1 = solid black behind the stars
const MASTER_VOLUME = 0.8;
const BASE_ROOT_HZ = 130.81; // C3; each constellation's key is built up from here
const CHORD_SECONDS_MIN = 12; // each constellation picks a pace in this range
const CHORD_SECONDS_MAX = 20;
const FOCUS_HOLD_MS = 2500;   // minimum time before the focus can change again

// --- state ---------------------------------------------------------------
let glowShader, starQuads, figureLines;
let groups = [];           // [{ name, index, stars: [star...] }] in catalog order
let focusIndex = -1;       // which group is singing
let focusScore = Infinity; // how centred it is (0 = dead centre)
let lastFocusChange = 0;
let singers = [];          // the focused group's stars: [{ star, screen }]
let audioCtx = null;       // Web Audio context
let chuck = null;          // WebChucK instance
let master = null;         // master gain, used for the pause fade
let audioState = 'loading';// loading | ready | starting | playing | paused | error
let lastSpatialSend = 0;
let lastTap = 0;

// --- the shader -----------------------------------------------------------
// Each star carries its constellation number; uFocus says which one sings.
const VERT = `
precision highp float;
attribute vec3  aPosition;
attribute vec2  aCorner;
attribute float aSeed;
attribute float aGroup;
uniform mat4  uModelViewMatrix;
uniform mat4  uProjectionMatrix;
uniform float uSize;
uniform float uTime;
uniform float uFocus;
varying vec2  vCorner;
varying float vTwinkle;
varying float vSings;
void main() {
  vec4 viewPos = uModelViewMatrix * vec4(aPosition, 1.0);
  float speed = 1.0 + 2.0 * aSeed;
  float phase = aSeed * 6.2831853;
  float tw = 0.65 + 0.35 * sin(uTime * speed + phase)
                  + 0.10 * sin(uTime * speed * 3.7 + phase * 2.0);
  vTwinkle = tw;
  vSings = abs(aGroup - uFocus) < 0.5 ? 1.0 : 0.0;
  viewPos.xy += aCorner * uSize * (0.75 + 0.5 * tw) * (1.0 + 0.35 * vSings);
  gl_Position = uProjectionMatrix * viewPos;
  vCorner = aCorner;
}
`;

const FRAG = `
precision highp float;
uniform vec3 uStarColor;   // not "uTint": p5 reserves that name
uniform vec3 uSingColor;
varying vec2  vCorner;
varying float vTwinkle;
varying float vSings;
void main() {
  float d = length(vCorner);
  float core  = 1.0 - smoothstep(0.0, 0.22, d);
  float halo  = exp(-d * d * 5.0) * 0.55;
  float spike = pow(max(0.0, 1.0 - abs(vCorner.x) * 9.0), 2.0)
              + pow(max(0.0, 1.0 - abs(vCorner.y) * 9.0), 2.0);
  spike *= max(0.0, 1.0 - d) * 0.45;
  float a = clamp((core + halo + spike) * vTwinkle, 0.0, 1.0);
  vec3 tint = mix(uStarColor, uSingColor, vSings);
  vec3 col = mix(tint, vec3(1.0), core);
  gl_FragColor = vec4(col * a, a);
}
`;

// --- the ChucK score -----------------------------------------------------
// JS fills the globals and broadcasts "start". Whenever you look at a new
// constellation, JS updates seeds[], nVoices, rootHz, cycleIndex and
// chordSeconds; the pads read those live and glide to the new chord with no
// announcement. pans[] and behind[] are refreshed ten times a second while
// the sketch runs.
const CHUCK_CODE = `
global Event start;
global float seeds[${MAX_VOICES}];   // per-star random, 0..1
global float pans[${MAX_VOICES}];    // -1 left .. 1 right  (from JS, live)
global float behind[${MAX_VOICES}];  // 0 in front .. 1 behind (from JS, live)
global int   nVoices;
global float speedMul;
global float tOffset;
global float rootHz;
global float chordSeconds;
global int   cycleIndex;
global float focusWeight;            // 1 when the figure is on screen, less when not

start => now;   // wait until JS has filled the globals

// ---- four chord cycles, each 6 chords of 5 tones (semitones above root) --
[ [ [0, 7, 11, 14, 19], [-4, 3, 7, 10, 14], [5, 12, 16, 19, 23],
    [7, 14, 17, 19, 24], [-3, 4, 7, 11, 14], [5, 9, 12, 16, 19] ],    // 0 bright major
  [ [0, 7, 11, 18, 21], [2, 9, 14, 18, 21], [0, 7, 11, 14, 18],
    [-5, 2, 7, 11, 14], [0, 4, 7, 11, 18], [2, 7, 11, 14, 21] ],      // 1 lydian shimmer
  [ [0, 7, 10, 14, 17], [-2, 5, 10, 12, 17], [3, 10, 14, 17, 22],
    [-4, 3, 7, 10, 15], [0, 7, 10, 15, 19], [-2, 5, 8, 12, 17] ],     // 2 minor dusk
  [ [0, 7, 10, 16, 19], [-2, 5, 9, 12, 17], [-4, 3, 8, 12, 15],
    [0, 5, 10, 14, 17], [3, 10, 14, 17, 22], [-2, 5, 10, 14, 17] ] ]  // 3 mixolydian warm
@=> int cycles[][][];
cycles.size() => int nCycles;
0 => int chordIndex;

fun float semisToHz(float semis) { return rootHz * Math.pow(2.0, semis / 12.0); }

fun int[] currentChord() {
  cycleIndex % nCycles => int c;
  return cycles[c][chordIndex % cycles[c].size()];
}

// the note voice i sings in the current chord: chord tones spread upward,
// one octave higher for each full set of five
fun float voiceTarget(int i) {
  currentChord() @=> int tones[];
  tones[i % tones.size()] + 12 * (i / tones.size()) => int semis;
  return semisToHz(semis);
}

// ---- reverb bus (two mono reverbs = stereo) ------------------------------
NRev revL => dac.left;
NRev revR => dac.right;
0.32 => revL.mix => revR.mix;

// ---- a pad voice per star --------------------------------------------------
fun void pad(int i) {
  SawOsc s1 => LPF lp => ADSR env => Gain g => Pan2 p;
  SawOsc s2 => lp;
  p.left => revL;
  p.right => revR;

  0.5 => s1.gain => s2.gain;
  2.0 => lp.Q;
  env.set(4.0::second, 2.0::second, 0.8, 5.0::second);
  0.0 => g.gain;

  voiceTarget(i) => float freq;
  freq => float target;
  0.0 => float lastTw;
  0.0 => float level;
  env.keyOn();

  while (true) {
    seeds[i] => float seed;                   // live: changes with the focus
    1.0 + 2.0 * seed => float speed;
    seed * 6.2831853 => float phase;
    1.0 + 0.004 * (0.5 + seed) => float detune;

    (now / second + tOffset) * speedMul => float t;
    0.65 + 0.35 * Math.sin(t * speed + phase)
         + 0.10 * Math.sin(t * speed * 3.7 + phase * 2.0) => float tw;
    Math.max(0.0, tw) => tw;

    // glide slowly toward the current chord tone
    voiceTarget(i) => target;
    freq + (target - freq) * 0.008 => freq;
    freq => s1.freq;
    freq * detune => s2.freq;

    // brightness opens the filter and lifts the level; "behind" muffles;
    // voices past nVoices fade out instead of stopping dead
    behind[i] => float b;
    1.0 => float active;
    if (i >= nVoices) 0.0 => active;
    (350.0 + 2400.0 * tw * tw) * (1.0 - 0.75 * b) => lp.freq;
    (0.035 + 0.09 * tw * tw) * (1.0 - 0.6 * b) * active * focusWeight => float want;
    level + (want - level) * 0.03 => level;
    level => g.gain;
    pans[i] => p.pan;

    // a flare to full brightness rings a bell two octaves up
    if (active > 0.5 && tw > 0.97 && lastTw <= 0.97) spork ~ bell(target * 4.0, pans[i], b, 0.09);
    tw => lastTw;

    10::ms => now;
  }
}

// ---- the bell ---------------------------------------------------------------
fun void bell(float hz, float pan, float b, float vol) {
  SinOsc m => SinOsc c => ADSR env => Pan2 p;
  2 => c.sync;                       // FM: a little inharmonic shimmer
  p.left => revL;
  p.right => revR;
  hz => c.freq;
  hz * 3.01 => m.freq;
  hz * 0.6 => m.gain;
  vol * (1.0 - 0.6 * b) => env.gain;
  pan => p.pan;
  env.set(5::ms, 400::ms, 0.25, 2.5::second);
  env.keyOn();
  500::ms => now;
  env.keyOff();
  3::second => now;
}

// ---- bass drone on the root of each chord --------------------------------
fun void bass() {
  SawOsc s => LPF lp => ADSR env => Gain g => dac;
  SinOsc sub => g;
  0.5 => s.gain;
  0.6 => sub.gain;
  420.0 => lp.freq;
  1.0 => lp.Q;
  env.set(4::second, 1::second, 0.9, 5::second);
  0.07 => g.gain;
  semisToHz(currentChord()[0] - 12) => float freq;
  env.keyOn();
  while (true) {
    semisToHz(currentChord()[0] - 12) => float target;
    freq + (target - freq) * 0.006 => freq;
    freq => s.freq;
    freq * 0.5 => sub.freq;
    420.0 + 180.0 * Math.sin(now / second * 0.1) => lp.freq;   // a slow breath
    10::ms => now;
  }
}

// ---- the conductor: advance the chord cycle at the figure's own pace -----
fun void conductor() {
  while (true) {
    chordSeconds::second => now;
    chordIndex + 1 => chordIndex;
  }
}

for (0 => int i; i < ${MAX_VOICES}; i++) spork ~ pad(i);
spork ~ bass();
spork ~ conductor();
while (true) 1::second => now;
`;

// --- setup ---------------------------------------------------------------
async function setup() {
  createCanvas(600, 600, WEBGL);
  if (!checkHelpers()) return;     // says exactly what is missing, then stops

  glowShader = createShader(VERT, FRAG);
  setConstellationsPositions();
  setStarsNames();
  groups = buildGroups();
  starQuads   = buildStarBillboards();
  figureLines = buildConstellationsLinesDefaultGeometry();

  const start = groups.findIndex(g => g.name === START_CONSTELLATION);
  setFocus(start >= 0 ? start : 0, Infinity);
  aimPreviewAtSingers();           // preview only: start by looking at them
  window.addEventListener('pointerup', onTap);   // click or tap toggles the sound

  try {
    await loadChuck();
    audioState = 'ready';
    console.log('ChucK ready. Click or tap the sketch to start the sound; again to pause.');
  } catch (e) {
    audioState = 'error';
    console.log('ChucK could not load: ' + e);
  }
}

// The helper files are added by the Sketch menu. If one is missing, p5's own
// error points at the wrong file, so check here and say what to do.
function checkHelpers() {
  const needed = {
    'helpers/skyTransforms.js (Sketch ▸ Add Helpers… ▸ Sky math & transforms)':
      ['lockStarsToSky', 'applyGeoLock', 'worldToScreenDepth'],
    'helpers/skyDraw.js (Sketch ▸ Add Helpers… ▸ Star & constellation drawing)':
      ['setConstellationsPositions', 'setStarsNames', 'buildConstellationsLinesDefaultGeometry', 'resetCamera'],
    'constellations/*.js (Sketch ▸ Add Constellations…)': ['constellations']
  };
  let ok = true;
  for (const file of Object.keys(needed)) {
    const missing = needed[file].filter(name => typeof window[name] === 'undefined');
    if (missing.length) {
      ok = false;
      console.log('Missing ' + file + ': ' + missing.join(', ') +
        '. Check index.html lists it with a <script> tag before sketch.js.');
    }
  }
  return ok;
}

// One entry per constellation you added. Stars sorted west to east so the
// chord tones climb across the figure.
function buildGroups() {
  const all = window.constellations || {};
  return Object.keys(all).map((name, index) => ({
    name, index,
    stars: Object.values(all[name]).sort((a, b) => a.ra - b.ra)
  }));
}

// --- focus: which constellation are you looking at? ----------------------
// Called every frame from inside the lockStarsToSky() frame. Each group gets
// a score: how far its visible stars' centre is from the screen centre, plus
// a penalty for stars behind you. The best becomes the focus, but only if it
// is clearly better than the current one, and not more often than
// FOCUS_HOLD_MS, so a slight turn of the phone does not flicker the music.
function updateFocus() {
  let bestIndex = -1, bestScore = Infinity, currentScore = Infinity;
  for (const g of groups) {
    let sx = 0, sy = 0, seen = 0;
    for (const star of g.stars) {
      const sc = screenPosition(star.pos);
      if (!sc.isVisible) continue;
      sx += sc.x; sy += sc.y; seen++;
    }
    if (seen === 0) continue;
    const dx = (sx / seen - width / 2) / width;
    const dy = (sy / seen - height / 2) / height;
    const score = Math.sqrt(dx * dx + dy * dy) + (1 - seen / g.stars.length) * 0.6;
    if (g.index === focusIndex) currentScore = score;
    if (score < bestScore) { bestScore = score; bestIndex = g.index; }
  }
  focusScore = currentScore;
  if (bestIndex < 0 || bestIndex === focusIndex) return;
  const held = millis() - lastFocusChange;
  if (held < FOCUS_HOLD_MS) return;
  if (currentScore !== Infinity && bestScore > currentScore * 0.7) return;
  setFocus(bestIndex, bestScore);
}

function setFocus(index, score) {
  focusIndex = index;
  focusScore = score;
  lastFocusChange = millis();
  const g = groups[index];
  singers = g.stars.slice(0, MAX_VOICES).map(star => ({ star, screen: null }));
  if (audioState === 'playing' || audioState === 'paused') sendFocusToChuck();
  console.log('Looking at ' + g.name + ': ' + musicFor(g).describe);
}

// Each constellation's music, derived from its name so it is the same on
// every run and every phone: a key, one of the four chord cycles, a pace.
function musicFor(g) {
  const seed = seedFromName(g.name);
  const semis = Math.floor(seed * 12);                    // key: C .. B
  const cycle = Math.floor((seed * 97) % 4);              // chord cycle 0..3
  const chordSeconds = CHORD_SECONDS_MIN + (seed * 31 % 1) * (CHORD_SECONDS_MAX - CHORD_SECONDS_MIN);
  const names = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const moods = ['bright major', 'lydian shimmer', 'minor dusk', 'mixolydian warm'];
  return {
    rootHz: BASE_ROOT_HZ * Math.pow(2, semis / 12),
    cycle, chordSeconds,
    describe: names[semis] + ' ' + moods[cycle] + ', a chord every ' + chordSeconds.toFixed(0) + ' s'
  };
}

function sendFocusToChuck() {
  const g = groups[focusIndex];
  const m = musicFor(g);
  sendArray('seeds', singers.map(s => seedFromName(s.star.name)));
  chuck.setInt('nVoices', singers.length);
  chuck.setFloat('rootHz', m.rootHz);
  chuck.setInt('cycleIndex', m.cycle);
  chuck.setFloat('chordSeconds', m.chordSeconds);
}

// In the editor preview there is no phone to point, so point the camera at
// the singing constellation and widen the view. Never in AR: there the
// viewer owns the camera and this would fight it. Drag to look elsewhere.
function aimPreviewAtSingers() {
  if (window.__arViewer || singers.length === 0) return;
  if (typeof starDirection !== 'function' || typeof siderealAngleRad !== 'function') return;
  const lat = (window.arLocation && window.arLocation.lat != null) ? window.arLocation.lat : 36.41;
  const lon = (window.arLocation && window.arLocation.lon != null) ? window.arLocation.lon : -105.57;
  const lst = siderealAngleRad(new Date(), lon);
  const aim = createVector(0, 0, 0);
  for (const s of singers) aim.add(starDirection(s.star.ra, s.star.dec, lst, lat));
  aim.normalize();
  perspective(radians(70), width / height, 1, 100000);
  camera(0, 0, 0, aim.x * 100, aim.y * 100, aim.z * 100, 0, 1, 0);
}

// --- audio ---------------------------------------------------------------
// Fetch the WebChucK engine (ChucK compiled to WebAssembly). ChucK's stereo
// output goes through one master gain to the speakers.
async function loadChuck() {
  const webchuck = await import('https://cdn.jsdelivr.net/npm/webchuck/+esm');
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  chuck = await webchuck.Chuck.init([], audioCtx, 2);
  chuck.disconnect();
  master = audioCtx.createGain();
  master.gain.value = 0;
  chuck.connect(master);
  master.connect(audioCtx.destination);
}

// A click or tap starts the sound; the next one pauses it. Taps closer than
// half a second apart count once, so the AR viewer's double-tap (re-align)
// does not flip the sound twice.
function onTap() {
  const t = millis();
  if (t - lastTap < 500) return;
  lastTap = t;
  if (audioState === 'ready') startAudio();
  else if (audioState === 'playing') pauseAudio();
  else if (audioState === 'paused') resumeAudio();
}

async function startAudio() {
  if (!chuck) return;
  audioState = 'starting';
  try {
    unlockIosSilentSwitch();
    await audioCtx.resume();
    if (audioCtx.state !== 'running') { audioState = 'ready'; return; }

    await chuck.runCode(CHUCK_CODE);
    for (const k of Object.keys(sentArrays)) delete sentArrays[k];
    sendFocusToChuck();
    sendArray('pans', []);
    sendArray('behind', []);
    chuck.setFloat('speedMul', TWINKLE_SPEED);
    chuck.setFloat('tOffset', millis() / 1000 - audioCtx.currentTime);
    chuck.setFloat('focusWeight', 1);
    chuck.broadcastEvent('start');
    fadeMaster(MASTER_VOLUME, 2);
    audioState = 'playing';
    console.log('Singing: ' + singers.map(s => s.star.name).join(', '));
  } catch (e) {
    audioState = 'error';
    console.log('Could not start ChucK: ' + e);
  }
}

function pauseAudio() {
  fadeMaster(0, 0.6);
  audioState = 'paused';
  setTimeout(() => { if (audioState === 'paused') audioCtx.suspend(); }, 700);
}

async function resumeAudio() {
  await audioCtx.resume();
  fadeMaster(MASTER_VOLUME, 1.0);
  audioState = 'playing';
}

function fadeMaster(level, seconds) {
  const t = audioCtx.currentTime;
  master.gain.cancelScheduledValues(t);
  master.gain.setValueAtTime(master.gain.value, t);
  master.gain.linearRampToValueAtTime(level, t + seconds);
}

function padTo(arr) {
  const out = arr.slice(0, MAX_VOICES);
  while (out.length < MAX_VOICES) out.push(0);
  return out;
}

// Send a global float array to ChucK one element at a time, only the elements
// that changed. WebChucK's setFloatArray works but logs a harmless
// "_free is not a function" error on every call; this path does not.
const sentArrays = {};
function sendArray(name, arr) {
  const last = sentArrays[name] || (sentArrays[name] = []);
  const vals = padTo(arr);
  for (let i = 0; i < MAX_VOICES; i++) {
    if (last[i] !== vals[i]) { chuck.setFloatArrayValue(name, i, vals[i]); last[i] = vals[i]; }
  }
}

// iPhones mute Web Audio while the ringer switch is off, unless an <audio>
// element is also playing. A tiny silent clip is enough.
function unlockIosSilentSwitch() {
  if (window.__silentUnlock) return;
  const a = document.createElement('audio');
  a.setAttribute('x-webkit-airplay', 'deny');
  a.loop = true;
  a.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
  a.play().catch(() => {});
  window.__silentUnlock = a;
}

// --- geometry ------------------------------------------------------------
function buildStarBillboards() {
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
  return buildGeometry(() => {
    for (const g of groups) {
      for (const star of g.stars) {
        const seed = seedFromName(star.name || '');
        beginShape(TRIANGLES);
        for (const [cx, cy] of corners) {
          vertexProperty('aCorner', [cx, cy]);
          vertexProperty('aSeed', seed);
          vertexProperty('aGroup', g.index);
          vertex(star.pos.x, star.pos.y, star.pos.z);
        }
        endShape();
      }
    }
  });
}

function seedFromName(name) {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

// Where a point in the current frame lands on screen. Uses the helper when
// it exists; older helper files only have p5's worldToScreen, which cannot
// tell front from back, so everything counts as "in front".
function screenPosition(v) {
  if (typeof worldToScreenDepth === 'function') return worldToScreenDepth(v);
  const s = worldToScreen(v);
  return { x: s.x, y: s.y, isVisible: true };
}

// --- draw ----------------------------------------------------------------
function draw() {
  background(5, 8, 20);      // preview only: removed automatically in AR
  orbitControl();            // preview only: removed automatically in AR
  if (!starQuads) return;    // helpers were missing; the message is in the console

  dimTheSky();

  push();
  lockStarsToSky();

  // who are you looking at, and where are the singers on screen? (inside this frame)
  updateFocus();
  for (const s of singers) s.screen = screenPosition(s.star.pos);

  noFill();
  stroke(90, 130, 200, 140);
  strokeWeight(2);
  model(figureLines);

  fill(255);                 // noFill() above would skip the stars entirely
  noStroke();
  blendMode(ADD);
  shader(glowShader);
  glowShader.setUniform('uTime', millis() / 1000 * TWINKLE_SPEED);
  glowShader.setUniform('uSize', GLOW_SIZE);
  glowShader.setUniform('uFocus', focusIndex);
  glowShader.setUniform('uStarColor', STAR_TINT);
  glowShader.setUniform('uSingColor', SING_TINT);
  model(starQuads);
  resetShader();
  blendMode(BLEND);
  pop();

  sendSpatial();
  drawTapHint();
}

// A translucent black sheet over the camera view, so the stars stand out.
// background() would do this in the preview, but the AR converter removes
// background() on the way to the phone, so this is drawn as a screen-space
// rectangle instead, which survives the trip.
function dimTheSky() {
  if (SKY_DIM <= 0) return;
  push();
  resetCamera();
  noStroke();
  fill(0, 0, 0, SKY_DIM * 255);
  rect(0, 0, width, height);
  pop();
  clearDepth();              // so the sheet never hides the stars behind it
}

// Ten times a second, tell ChucK where each singing star is (pan from its
// screen x, whether it is behind you) and how centred the figure is.
function sendSpatial() {
  if (!chuck || audioState !== 'playing') return;
  if (millis() - lastSpatialSend < 100) return;
  lastSpatialSend = millis();
  const pans = [], behind = [];
  for (const s of singers) {
    const sc = s.screen;
    if (!sc) { pans.push(0); behind.push(0); continue; }
    let x = (sc.x - width / 2) / (width / 2);          // -1 .. 1 across the screen
    if (!sc.isVisible) x = -x;                          // behind you: mirrored
    pans.push(Math.max(-1, Math.min(1, x)));
    behind.push(sc.isVisible ? 0 : 1);
  }
  sendArray('pans', pans.map(v => Math.round(v * 50) / 50));
  sendArray('behind', behind);
  // full voice while the figure is near the centre, down to 40% when you
  // have turned away and nothing has taken its place yet
  const weight = focusScore === Infinity ? 0.4 : Math.max(0.4, 1 - focusScore);
  chuck.setFloat('focusWeight', weight);
}

// A small pulsing ring in the corner while the sound is off.
function drawTapHint() {
  if (audioState === 'playing' || audioState === 'error') return;
  push();
  resetCamera();
  noFill();
  stroke(255, 200, 120, audioState === 'loading' ? 80 : 200);
  strokeWeight(3);
  const r = 18 + 6 * Math.sin(millis() / 300);
  circle(width - 40, height - 40, r * 2);
  pop();
}
