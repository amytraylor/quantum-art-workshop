// One student recording on one plate of the collective sphere.
// Host frame: right-handed, Y up, listener at the centre, forward along -Z (as agreed in the Student sphere handoff).
// Reads recordings with ioncloud-score.js and plays them with sphere-sound.js. Those two and worklet.js are the
// ion instruments' shared files, unchanged: edit them in the shared folder, not here.
// No code from AstroTour[AR] is used: placement below is ordinary spherical coordinates.
import * as THREE from '../../shared/vendor/three.module.min.js';
import { parseScore, MotionPlayer, scoreLength, crystalToHost } from '../../shared/js/ioncloud-score.js';
import { SphereSound } from '../../shared/sphere/sphere-sound.js';

const PAGE = 'https://claude.ai/artifact/7454bQLyxbcwmAs9iTUixx';
const RADIUS = 2.4;        // listener to plate
const PLATE = 0.62;        // plate radius: the crystal's farthest ion sits here
const SWING = 0.14;        // the largest drawn movement in any recording, as a share of the plate radius
const TRAIL = 3;           // seconds for a drawn line to fade to its faint resting state
const MAX_BYTES = 8e6, PART = 120000;
const $ = id => document.getElementById(id);
const rad = d => d * Math.PI / 180, wrap = d => ((d + 540) % 360) - 180;

let score = null, raw = '', isExample = true, shareId = null, unsub = null;
let sound = null, playing = false, motion = null, enlarge = 1;
const tune = { pitch: 220, spread: 1, ring: 3 };   // live: base pitch (Hz), spread (gamma), ring time (s); start at the recording's own values
const spot = { bearing: 0, height: 0 };

// ---------- placement ----------
/** Bearing (degrees, clockwise from forward) and height (degrees above the horizon) to a direction. */
const direction = (b, h) => new THREE.Vector3(Math.sin(rad(b)) * Math.cos(rad(h)), Math.sin(rad(h)), -Math.cos(rad(b)) * Math.cos(rad(h)));

// ---------- scene ----------
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x000000);
const inside = new THREE.PerspectiveCamera(62, 1, 0.01, 50), outside = new THREE.PerspectiveCamera(45, 1, 0.01, 50);
inside.rotation.order = 'YXZ';
const look = { yaw: 0, pitch: 0 }, orbit = { yaw: 0.7, pitch: 0.35 };
let fromOutside = false, tilt = null;

{ // the sphere: faint points, no plate layout implied because that is still undecided
  const n = 1400, p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), a = i * 2.399963; p.set([RADIUS * 1.25 * r * Math.cos(a), RADIUS * 1.25 * y, RADIUS * 1.25 * r * Math.sin(a)], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x6777b6, size: 0.016, transparent: true, opacity: 0.75 })));
}
const ear = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.28, 20), new THREE.MeshBasicMaterial({ color: 0xf3f0fa }));
ear.geometry.rotateX(-Math.PI / 2); ear.visible = false; scene.add(ear);

const plate = new THREE.Group(); scene.add(plate);
{ const pts = Array.from({ length: 97 }, (_, i) => new THREE.Vector3(Math.cos(i / 48 * Math.PI) * PLATE * 1.12, Math.sin(i / 48 * Math.PI) * PLATE * 1.12, 0));
  plate.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x92a2a6, transparent: true, opacity: 0.45 }))); }

const glow = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, '#fff'); g.addColorStop(0.25, 'rgba(255,255,255,.9)'); g.addColorStop(0.45, 'rgba(255,255,255,.25)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
let ions = null, ribbon = null, home = null, basis = null, inks = [];
const PERI = new THREE.Color(0xa5b3e8), HOT = new THREE.Color(0xffd9a8), ROSE = new THREE.Color(0xd17089), tmp = new THREE.Color();

/** The recording's own view turned toward the listener, so the plate shows what its maker saw while playing. */
function viewBasis(s) {
  if (!s.camera) return v => crystalToHost(v);
  const c = s.camera, V = a => new THREE.Vector3(...a);
  const back = V(c.position).sub(V(c.target)).normalize(), right = V(c.up).cross(back).normalize(), up = back.clone().cross(right);
  if (right.lengthSq() < 0.5) return v => crystalToHost(v);
  return v => { const p = V(v); return [p.dot(right), p.dot(up), p.dot(back)]; };
}
function dropMesh(m) { if (m) { plate.remove(m); m.geometry.dispose(); m.material.dispose(); } }
function buildPlate() {
  dropMesh(ions); dropMesh(ribbon); ions = ribbon = null; inks = [];
  basis = viewBasis(score);
  const n = score.ions.length; home = new Float32Array(n * 3);
  score.ions.forEach((o, i) => home.set(basis(o.xyz).map(v => v * PLATE), i * 3));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(home.slice(), 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(0.6), 3));
  ions = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.15, map: glow, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  ions.frustumCulled = false; plate.add(ions);
  // drawing: a soft ribbon in the plate, smoothed between the recorded points
  const pos = [];
  for (const st of score.strokes) {
    const pts = st.pts.filter(p => p.xyz); if (pts.length < 2) continue;
    const P = pts.map(p => new THREE.Vector3(...basis(p.xyz)).multiplyScalar(PLATE)), curve = new THREE.CatmullRomCurve3(P, false, 'centripetal'), m = Math.min(1500, (P.length - 1) * 6);
    let a = curve.getPoint(0);
    for (let k = 1; k <= m; k++) {
      const u = k / m * (P.length - 1), j = Math.min(P.length - 2, Math.floor(u)), b = curve.getPoint(k / m);
      const d = b.clone().sub(a), w = new THREE.Vector3(-d.y, d.x, 0).normalize().multiplyScalar(0.011);
      const q = [a.clone().add(w), a.clone().sub(w), b.clone().add(w), b.clone().sub(w)];
      for (const i of [0, 1, 2, 2, 1, 3]) pos.push(...q[i].toArray());
      inks.push(pts[j].t + (pts[j + 1].t - pts[j].t) * (u - j)); a = b;
    }
  }
  if (inks.length) {
    const r = new THREE.BufferGeometry(); r.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); r.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pos.length), 3));
    ribbon = new THREE.Mesh(r, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    ribbon.frustumCulled = false; plate.add(ribbon);
  }
}
function putPlate() {
  plate.position.copy(direction(spot.bearing, spot.height)).multiplyScalar(RADIUS); plate.lookAt(0, 0, 0);
  $('bearing').value = spot.bearing; $('height').value = spot.height;
  const b = Math.round(spot.bearing), h = Math.round(spot.height);
  $('bearing-o').textContent = b === 0 ? 'ahead' : Math.abs(b) === 180 ? 'behind' : `${Math.abs(b)}° ${b < 0 ? 'left' : 'right'}`;
  $('height-o').textContent = h === 0 ? 'ear level' : `${Math.abs(h)}° ${h < 0 ? 'down' : 'up'}`;
}

// ---------- live sound parameters ----------
// The recording is numbers, not audio, so its pitch, spread and ring can change while it plays, for notes already ringing too.
const own = () => { const h = score.header; return { pitch: h.f0, spread: h.gamma, ring: h.tau }; };
const RANGE = { pitch: [55, 880], spread: [0.25, 2], ring: [0.1, 10] };
/** Knob limits, stretched where needed so the recording's own value is always well inside. */
const range = k => { const [a, b] = RANGE[k], v = own()[k]; return k === 'spread' ? [Math.min(a, v), Math.max(b, v)] : [Math.min(a, v / 2), Math.max(b, v * 2)]; };
const toKnob = (k, v) => k === 'spread' ? v : Math.log2(v), fromKnob = (k, v) => k === 'spread' ? v : 2 ** v;
const knobs = () => ({ f0: tune.pitch, gamma: tune.spread, tau: tune.ring });   // the shared files' names for them
const allHeld = () => score.events.every(e => e.modes.every(m => !m.rate));      // Paul Trap: notes don't die away by themselves
function applyTune() {
  const o = own(), held = allHeld();
  for (const k in tune) { const [a, b] = range(k); $(k).min = toKnob(k, a); $(k).max = toKnob(k, b); $(k).value = toKnob(k, tune[k]); }
  $('pitch-o').textContent = `${Math.round(tune.pitch)} Hz`; $('spread-o').textContent = tune.spread.toFixed(2);
  $('ring-o').textContent = held ? 'held' : `${tune.ring < 1 ? tune.ring.toFixed(2) : tune.ring.toFixed(1)} s`; $('ring').disabled = held;
  $('reset').disabled = Object.keys(o).every(k => Math.abs(o[k] - tune[k]) < 0.005 * o[k]);
  if (motion) motion.tune(knobs());
  if (sound && sound.work('plate')) sound.tune('plate', knobs());
}
const tuned = f => tune.pitch * Math.pow(f / score.header.f0, tune.spread / score.header.gamma);
// ---------- time ----------
const clock = () => { const w = playing && sound && sound.work('plate'); return w && w.scoreStart ? (performance.now() - w.scoreStart) / 1000 : -1; };
function animate(t) {
  if (!ions) return;
  const n = score.ions.length, p = ions.geometry.attributes.position, c = ions.geometry.attributes.color, move = t >= 0 ? motion.at(t) : null;
  for (let i = 0; i < n; i++) {
    let x = 0, y = 0, z = 0;
    if (move) [x, y, z] = basis([move[3 * i], move[3 * i + 1], move[3 * i + 2]]);
    p.setXYZ(i, home[3 * i] + x * PLATE * enlarge, home[3 * i + 1] + y * PLATE * enlarge, home[3 * i + 2] + z * PLATE * enlarge);
    let hot = Math.min(1, Math.hypot(x, y, z) * enlarge * 9), struck = 0;
    if (t >= 0) for (const e of score.events) if (e.ion === score.ions[i].index && t >= e.t) struck = Math.max(struck, Math.exp(-(t - e.t) / 0.7));
    tmp.copy(PERI).multiplyScalar(0.62).lerp(HOT, hot); if (struck > 0.02) tmp.lerp(ROSE, struck).multiplyScalar(1 + struck);
    c.setXYZ(i, tmp.r, tmp.g, tmp.b);
  }
  p.needsUpdate = c.needsUpdate = true;
  if (ribbon) {
    const k = ribbon.geometry.attributes.color;
    inks.forEach((at, i) => { const v = t < 0 ? 0.55 : t < at ? 0 : 0.16 + 0.84 * Math.exp(-(t - at) / TRAIL); for (let j = 0; j < 6; j++) k.setXYZ(i * 6 + j, 0.88 * v, 0.56 * v, 0.24 * v); });
    k.needsUpdate = true;
  }
}
const f = new THREE.Vector3(), u = new THREE.Vector3();
function frame() {
  requestAnimationFrame(frame);
  const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return;
  const s = renderer.getSize(new THREE.Vector2()); if (s.x !== w || s.y !== h) renderer.setSize(w, h, false);
  if (tilt && tilt.q) inside.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), tilt.offset).multiply(tilt.q); else inside.rotation.set(look.pitch, look.yaw, 0);
  inside.fov = w < h ? 76 : 62;
  outside.position.set(Math.sin(orbit.yaw) * Math.cos(orbit.pitch), Math.sin(orbit.pitch), Math.cos(orbit.yaw) * Math.cos(orbit.pitch)).multiplyScalar(w < h ? 13 : 9); outside.lookAt(0, 0, 0);
  const cam = fromOutside ? outside : inside; cam.aspect = w / h; cam.updateProjectionMatrix();
  ear.visible = fromOutside; ear.quaternion.copy(inside.quaternion);
  animate(clock());
  if (sound && sound.ready) {
    inside.getWorldDirection(f); u.set(0, 1, 0).applyQuaternion(inside.quaternion);
    sound.setListener({ position: [0, 0, 0], forward: f.toArray(), up: u.toArray() });
    sound.place([{ id: 'plate', xyz: plate.position.toArray(), speed: 0, gain: 1 }]);   // the plate itself is still, so no Air
  }
  renderer.render(scene, cam);
}

// ---------- recordings ----------
function check(text) {
  if (text.length > MAX_BYTES) throw new Error('This file is too large for the sphere.');
  if (!/^\s*IONCLOUD\s/.test(text)) throw new Error('This isn’t an ion recording. The first word should be IONCLOUD.');
  let s; try { s = parseScore(text); } catch (e) { throw new Error('This recording can’t be read: ' + e.message + '. Try saving it again.'); }
  if (s.header.version < 2 || !s.ions.length) throw new Error('This recording doesn’t say where its ions were. Record it again in the current version of the tool.');
  if (!(s.header.f0 > 0 && s.header.gamma > 0 && s.header.tau > 0)) throw new Error('This recording is missing its pitch, spread or ring settings. Try saving it again.');
  if (!s.events.some(e => e.modes.some(m => m.gL || m.gR))) throw new Error('This recording has no sound in it.');
  if (s.motion.some(b => !s.events[b.event])) throw new Error('This recording’s movement doesn’t match its sound. Try saving it again.');
  return s;
}
/** Tools record movement at different sizes, so each recording is scaled to the same largest swing. */
function swing(s) {
  const m = new MotionPlayer(s), end = Math.min(120, scoreLength(s)), n = 600; let top = 0;
  for (let k = 0; k <= n; k++) { const d = m.at(end * k / n); for (let i = 0; i < d.length; i += 3) top = Math.max(top, Math.hypot(d[i], d[i + 1], d[i + 2])); }
  return top > 1e-6 ? SWING / top : 1;
}
const TOOLS = { 'ion-cloud': 'Ion Cloud', 'ion-chain': 'Ion Chain', 'ion-trap': 'Ion Trap', 'paul-trap': 'Paul Trap', sway: 'Sway and Breathing', 'ion-drumhead': 'Ion drumhead', timeline: 'the timeline' };
function load(text, example) {
  const s = check(text);
  stop(); score = s; raw = text; isExample = example; shareId = null; if (unsub) { unsub(); unsub = null; }
  buildPlate(); putPlate(); motion = new MotionPlayer(s); enlarge = swing(s); Object.assign(tune, own()); applyTune();
  const h = s.header, plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const tool = s.source ? TOOLS[s.source.tool] || s.source.tool : 'Ion Cloud', crystal = h.crystal.replace(/\d+$/, ''), whole = h.N > s.ions.length ? ` of the ${h.N} in a ${crystal}` : '';
  $('about').textContent = `${example ? 'Example' : 'Recording'} from ${tool}${s.work ? ` (${s.work.id})` : ''}: ${plural(s.ions.length, 'ion')}${whole}, ${plural(s.events.filter(e => e.modes.some(m => m.gL || m.gR)).length, 'sound')}${s.strokes.length ? ', ' + plural(s.strokes.length, 'drawn line') : ''}.`;
  $('play').disabled = false; note('Press Play and wear headphones. Drag to look around.');
}
const note = m => { $('note').textContent = m; };
async function getExample(name = 'ion-cloud-sphere') { const r = await fetch('data/examples/' + name + '.txt'); if (!r.ok) throw new Error('The example didn’t load.'); return r.text(); }

// ---------- sound ----------
async function play() {
  $('play').disabled = true;
  try {
    if (!sound) { sound = await SphereSound.start({ listener: 'inside', hrtfCount: 16, air: 0.45, room: 0.3 }); sound.addWork({ id: 'plate', kind: 'ion-score', gain: 1 }); }
    if (sound.ctx.state !== 'running') await sound.ctx.resume();
    sound.playScore('plate', score, { loop: true }); applyTune(); playing = true; $('play').textContent = 'Stop'; note('');
  } catch (e) { console.error(e); sound = null; note('Sound couldn’t start in this browser. Try Chrome or Safari.'); }
  $('play').disabled = false;
}
function stop() { if (sound) sound.stopWork('plate'); playing = false; $('play').textContent = 'Play'; }

// ---------- sharing one plate with a phone ----------
// A shared plate is a small document (where it sits) plus the recording's text in parts, since one document holds 256 KB.
let dbP = null;
const getDb = () => dbP ||= (async () => { try { return window.claude ? await Promise.race([window.claude.use('db'), new Promise(r => setTimeout(r, 12000, null))]) : null; } catch { return null; } })();
async function share() {
  if (isExample) return null;
  if (shareId) return shareId;
  const db = await getDb(); if (!db) { dbP = null; throw new Error('This copy of the page can’t save recordings. Open it from its own link while signed in, then try again.'); }
  const id = Array.from(crypto.getRandomValues(new Uint8Array(10)), b => (b % 36).toString(36)).join(''), text = raw, parts = Math.ceil(text.length / PART);
  for (let k = 0; k < parts; k++) await db.doc(`plates/${id}/parts/${k}`).set({ text: text.slice(k * PART, (k + 1) * PART) });
  await db.doc(`plates/${id}`).set({ ...spot, ...tune, parts });
  if (raw === text) shareId = id; return id;
}
let saving = false, again = false;
async function savePlace() {   // moving or retuning a shared plate changes it on every phone that has it open
  if (!shareId) return; if (saving) { again = true; return; } saving = true;
  try { const db = await getDb(); if (db) await db.doc(`plates/${shareId}`).update({ ...spot, ...tune }); } catch { note('The change wasn’t sent to the phone.'); }
  saving = false; if (again) { again = false; savePlace(); }
}
const place = d => { if (Number.isFinite(d.bearing) && Number.isFinite(d.height)) { spot.bearing = wrap(d.bearing); spot.height = Math.max(-80, Math.min(80, d.height)); putPlate(); }
  if (d.pitch > 0 && d.spread > 0 && d.ring > 0) { for (const k in tune) { const [a, b] = range(k); tune[k] = Math.min(b, Math.max(a, d[k])); } applyTune(); } };
async function openShared(id) {
  note('Opening the shared recording…');
  const db = await getDb(); if (!db) throw new Error('Sign in to Claude in this browser to open the shared recording. This is the example.');
  const snap = await db.doc(`plates/${id}`).get(); if (!snap.exists) throw new Error('That recording isn’t here, or you don’t have access. This is the example.');
  const d = snap.data(); let text = '';
  for (let k = 0; k < Math.min(100, d.parts | 0); k++) { const p = await db.doc(`plates/${id}/parts/${k}`).get(); if (!p.exists) throw new Error('Part of that recording is missing. This is the example.'); text += p.data().text; }
  load(text, false); shareId = id; place(d); face();
  unsub = db.doc(`plates/${id}`).onSnapshot(s => { if (s.exists && !s.metadata.hasPendingWrites && !saving) place(s.data()); }, () => {});
}
function drawQr(url) {
  const q = qrcode(0, 'M'); q.addData(url); q.make(); const n = q.getModuleCount(), c = $('qr'), x = c.getContext('2d'); c.width = c.height = (n + 8) * 8;
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.width); x.fillStyle = '#000'; for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) x.fillRect((k + 4) * 8, (r + 4) * 8, 8, 8);
}
async function phone() {
  for (const i of ['qr', 'link', 'copy']) $(i).hidden = true;
  $('phone-msg').className = ''; $('phone-msg').textContent = 'Saving the recording for the phone…'; $('dlg-phone').showModal(); $('phone').disabled = true;
  try {
    const id = await share(), url = PAGE + (id ? '#p-' + id : ''); drawQr(url); $('link').textContent = url;
    $('phone-msg').textContent = 'Scan this and open it in the phone’s browser. This page is private at first, so sign in with the same Claude account, or share the page first.';
    for (const i of ['qr', 'link', 'copy']) $(i).hidden = false;
  } catch (e) { $('phone-msg').className = 'err'; $('phone-msg').textContent = e.code ? 'The recording couldn’t be saved. You may not have permission to add to this page.' : e.message; }
  $('phone').disabled = false;
}

// ---------- looking ----------
function face() {
  const d = direction(spot.bearing, spot.height); look.yaw = Math.atan2(-d.x, -d.z); look.pitch = Math.asin(d.y);
  if (tilt && tilt.q) { const g = new THREE.Vector3(0, 0, -1).applyQuaternion(tilt.q); tilt.offset = look.yaw - Math.atan2(-g.x, -g.z); }
}
let drag = null;
canvas.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', e => { if (!drag) return; turn((e.clientX - drag[0]) * 0.005, (e.clientY - drag[1]) * 0.005); drag = [e.clientX, e.clientY]; });
for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, () => { drag = null; });
function turn(dx, dy) {
  if (fromOutside) { orbit.yaw -= dx; orbit.pitch = Math.max(-1.4, Math.min(1.4, orbit.pitch + dy)); }
  else if (tilt && tilt.q) tilt.offset += dx;
  else { look.yaw += dx; look.pitch = Math.max(-1.5, Math.min(1.5, look.pitch + dy)); }
}
canvas.addEventListener('keydown', e => { const k = { ArrowLeft: [0.12, 0], ArrowRight: [-0.12, 0], ArrowUp: [0, 0.12], ArrowDown: [0, -0.12] }[e.key]; if (k) { e.preventDefault(); turn(...k); } });
// Phone orientation to a camera rotation (the standard W3C device angles, corrected for how the screen is held).
const Z = new THREE.Vector3(0, 0, 1), BACK = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
function onTilt(e) {
  if (e.alpha == null || !tilt) return; const first = !tilt.q;
  tilt.q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(e.beta), rad(e.alpha), -rad(e.gamma), 'YXZ')).multiply(BACK).multiply(new THREE.Quaternion().setFromAxisAngle(Z, -rad(screen.orientation?.angle ?? window.orientation ?? 0)));
  if (first) { face(); $('tilt').textContent = 'Look by dragging'; note('Turn with the phone to look around.'); }
}
async function toggleTilt() {
  if (tilt) { removeEventListener('deviceorientation', onTilt); tilt = null; $('tilt').textContent = 'Look by moving the phone'; note(''); return; }
  try {
    const p = window.claude ? await window.claude.use('permissions') : null; if (p) await p.request(['motion']);
    if (window.DeviceOrientationEvent?.requestPermission && await DeviceOrientationEvent.requestPermission() !== 'granted') throw 0;
    tilt = { q: null, offset: 0 }; addEventListener('deviceorientation', onTilt);
    setTimeout(() => { if (tilt && !tilt.q) { removeEventListener('deviceorientation', onTilt); tilt = null; note('Movement isn’t available here. Open the link in Safari or Chrome, or drag to look around.'); } }, 1500);
  } catch { tilt = null; note('Movement isn’t available here. Open the link in Safari or Chrome, or drag to look around.'); }
}

// ---------- controls ----------
$('play').onclick = () => playing ? stop() : play();
$('face').onclick = () => { if (fromOutside) $('mode').click(); face(); };
$('mode').onclick = () => { fromOutside = !fromOutside; $('mode').textContent = fromOutside ? 'See from inside' : 'See from outside'; $('mode').setAttribute('aria-pressed', fromOutside); note(fromOutside ? 'You are the white arrow. Sound still plays as heard from there.' : ''); };
for (const k of ['bearing', 'height']) { $(k).oninput = e => { spot[k] = +e.target.value; putPlate(); }; $(k).onchange = savePlace; }
for (const k of ['pitch', 'spread', 'ring']) { $(k).oninput = e => { tune[k] = fromKnob(k, +e.target.value); applyTune(); }; $(k).onchange = savePlace; }
$('reset').onclick = () => { Object.assign(tune, own()); applyTune(); savePlace(); };
$('open').onclick = () => { $('open-err').hidden = true; $('dlg-open').showModal(); };
$('phone').onclick = phone; $('phone').hidden = !window.claude;   // it keeps the recording in Claude's storage, which the website doesn't have
 $('tilt').onclick = toggleTilt; $('tilt').hidden = !matchMedia('(pointer: coarse)').matches || !('DeviceOrientationEvent' in window);
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();
const openText = (text, ex) => { try { load(text, ex); $('dlg-open').close(); $('paste').value = ''; return true; } catch (e) { $('open-err').textContent = e.message; $('open-err').hidden = false; if (!$('dlg-open').open) $('dlg-open').showModal(); return false; } };
$('use').onclick = () => openText($('paste').value, false);
$('pick').onclick = () => $('file').click();
$('file').onchange = async e => { const x = e.target.files[0]; e.target.value = ''; if (x) openText(x.size > MAX_BYTES ? ' '.repeat(MAX_BYTES + 1) : await x.text(), false); };
$('example').onchange = async e => { const v = e.target.value; e.target.value = ''; if (v) try { openText(await getExample(v), true); } catch (e) { $('open-err').textContent = e.message; $('open-err').hidden = false; } };
addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', async e => { e.preventDefault(); const x = e.dataTransfer.files[0]; if (x) openText(x.size > MAX_BYTES ? ' '.repeat(MAX_BYTES + 1) : await x.text(), false); });
$('copy').onclick = async () => { try { await navigator.clipboard.writeText($('link').textContent); $('copy').textContent = 'Copied'; } catch { $('copy').textContent = 'Select the link to copy'; } setTimeout(() => { $('copy').textContent = 'Copy link'; }, 1800); };

async function start(saved) {
  const id = (location.hash.match(/^#p-([a-z0-9]{6,20})$/) || [])[1];
  try {
    if (saved && saved.raw) { load(saved.raw, saved.isExample); shareId = saved.shareId || null; place({ ...saved.spot, ...saved.tune }); face(); return; }
    load(await getExample(), true);
    if (id) await openShared(id);
  } catch (e) { note(e.message || 'The recording couldn’t be opened.'); if (!score) $('about').textContent = 'Open a recording to begin.'; }
}
frame();
const hot = window.claude?.hot; hot?.snapshot?.(() => ({ raw, isExample, shareId, spot: { ...spot }, tune: { ...tune } }));
addEventListener('hashchange', () => start());
if (hot?.ready) hot.ready(start); else start(hot?.data);
window.__plate = { tune, get sound() { return sound; }, clock, get score() { return score; }, plate, spot, get ions() { return ions; } };   // for checking in the console
