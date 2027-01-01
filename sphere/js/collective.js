// The collective sphere: many recordings at once, one plate per student, each still adjustable while it plays.
// Host frame: right-handed, Y up, listener at the centre, forward along -Z.
// ioncloud-score.js, worklet.js and sphere-sound.js are the ion instruments' shared files, unchanged.
// layout.js decides where plates sit and how they move. Plates are only numbered: names are undecided.
import * as THREE from '../../shared/vendor/three.module.min.js';
import { MotionPlayer, crystalToHost } from '../../shared/js/ioncloud-score.js';
import { SphereSound } from '../../shared/sphere/sphere-sound.js';
import { readRecording, describe, swingScale, ownTune, tuneRange, asKnobs, neverFades, MAX_BYTES } from './recording.js';
import { layouts, motions, paths } from './layout.js';

const RADIUS = 2.4, PLATE = 0.62, TRAIL = 3, EDGE = 0.85;    // EDGE: how near the plates the listener may go, as a share of RADIUS
// listener to plate; largest plate radius; seconds for a line to fade
const RELAY = location.pathname === '/sphere';               // served by relay/sphere-relay.mjs on a laptop
const EXAMPLES = ['ion-cloud-sphere', 'ion-chain', 'ion-trap', 'paul-trap', 'sway-and-breathing', 'ion-drumhead', 'joints-ions', 'ion-cloud'];
const $ = id => document.getElementById(id), rad = d => d * Math.PI / 180;
const note = m => { $('note').textContent = m; };
const direction = (b, h) => new THREE.Vector3(Math.sin(rad(b)) * Math.cos(rad(h)), Math.sin(rad(h)), -Math.cos(rad(b)) * Math.cos(rad(h)));

const plates = [];         // in order of arrival
let chosen = null, soloed = null, layout = 'ring', moving = 'still', path = 'self', pathFrom = 0;
const here = new THREE.Vector3(), base = { yaw: 0, pitch: 0 }, keys = new Set();   // where the listener is; which way its path faces; walking keys held down
let sound = null, playing = false, started = 0, nextNumber = 1, made = 0;

// ---------- scene ----------
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true }); renderer.setPixelRatio(Math.min(2, devicePixelRatio));
const scene = new THREE.Scene(); scene.background = new THREE.Color(0x000000);
const inside = new THREE.PerspectiveCamera(62, 1, 0.01, 50), outside = new THREE.PerspectiveCamera(45, 1, 0.01, 50);
inside.rotation.order = 'YXZ';
const look = { yaw: 0, pitch: 0 }, orbit = { yaw: 0.7, pitch: 0.35 };
let fromOutside = false;
{ const n = 1400, p = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), a = i * 2.399963; p.set([RADIUS * 1.25 * r * Math.cos(a), RADIUS * 1.25 * y, RADIUS * 1.25 * r * Math.sin(a)], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x6777b6, size: 0.016, transparent: true, opacity: 0.75 }))); }
const ear = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.28, 20), new THREE.MeshBasicMaterial({ color: 0xf3f0fa }));
ear.geometry.rotateX(-Math.PI / 2); ear.visible = false; scene.add(ear);
const glow = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, '#fff'); g.addColorStop(0.25, 'rgba(255,255,255,.9)'); g.addColorStop(0.45, 'rgba(255,255,255,.25)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
const rim = new THREE.BufferGeometry().setFromPoints(Array.from({ length: 97 }, (_, i) => new THREE.Vector3(Math.cos(i / 48 * Math.PI) * PLATE * 1.12, Math.sin(i / 48 * Math.PI) * PLATE * 1.12, 0)));
const disc = new THREE.CircleGeometry(PLATE * 1.12, 24), unseen = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
const PERI = new THREE.Color(0xa5b3e8), HOT = new THREE.Color(0xffd9a8), ROSE = new THREE.Color(0xd17089), tmp = new THREE.Color();

/** The recording's own view turned toward the listener, so the plate shows what its maker saw while playing. */
function viewBasis(s) {
  if (!s.camera) return crystalToHost;
  const c = s.camera, V = a => new THREE.Vector3(...a);
  const back = V(c.position).sub(V(c.target)).normalize(), right = V(c.up).cross(back).normalize(), up = back.clone().cross(right);
  if (right.lengthSq() < 0.5) return crystalToHost;
  return ([x, y, z]) => [x * right.x + y * right.y + z * right.z, x * up.x + y * up.y + z * up.z, x * back.x + y * back.y + z * back.z];
}
function numberSprite(n) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 64; const x = c.getContext('2d');
  x.font = '600 44px system-ui,sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#f3f0fa'; x.fillText(n, 64, 34);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false })); s.scale.set(0.3, 0.15, 1); s.position.set(0, -PLATE * 1.12 - 0.1, 0); return s;
}

// ---------- one plate ----------
class Plate {
  constructor({ id, number, text, example = false, stamp = '' }) {
    this.id = id; this.number = number; this.example = example; this.stamp = stamp;
    const s = this.score = readRecording(text);
    this.about = describe(s); this.motion = new MotionPlayer(s); this.enlarge = swingScale(s); this.held = neverFades(s);
    this.tune = ownTune(s); this.loud = 1; this.muted = false; this.at = null; this.size = 0.01;
    this.byIon = s.ions.map(o => s.events.filter(e => e.ion === o.index).map(e => e.t));
    this.build();
  }
  build() {
    const s = this.score, basis = this.basis = viewBasis(s), n = s.ions.length, g = this.group = new THREE.Group();
    this.rim = new THREE.Line(rim, new THREE.LineBasicMaterial({ color: 0x92a2a6, transparent: true, opacity: 0.45 }));
    this.disc = new THREE.Mesh(disc, unseen); this.disc.userData.plate = this; this.label = numberSprite(this.number); g.add(this.rim, this.disc, this.label);
    this.home = new Float32Array(n * 3); s.ions.forEach((o, i) => this.home.set(basis(o.xyz).map(v => v * PLATE), i * 3));
    const q = new THREE.BufferGeometry(); q.setAttribute('position', new THREE.BufferAttribute(this.home.slice(), 3)); q.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    this.ions = new THREE.Points(q, new THREE.PointsMaterial({ size: 0.15, map: glow, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); this.ions.frustumCulled = false; g.add(this.ions);
    const pos = []; this.inks = [];
    for (const st of s.strokes) {
      const pts = st.pts.filter(p => p.xyz); if (pts.length < 2) continue;
      const P = pts.map(p => new THREE.Vector3(...basis(p.xyz)).multiplyScalar(PLATE)), curve = new THREE.CatmullRomCurve3(P, false, 'centripetal'), m = Math.min(1500, (P.length - 1) * 6);
      let a = curve.getPoint(0);
      for (let k = 1; k <= m; k++) {
        const u = k / m * (P.length - 1), j = Math.min(P.length - 2, Math.floor(u)), b = curve.getPoint(k / m), d = b.clone().sub(a), w = new THREE.Vector3(-d.y, d.x, 0).normalize().multiplyScalar(0.011);
        const c = [a.clone().add(w), a.clone().sub(w), b.clone().add(w), b.clone().sub(w)]; for (const i of [0, 1, 2, 2, 1, 3]) pos.push(...c[i].toArray());
        this.inks.push(pts[j].t + (pts[j + 1].t - pts[j].t) * (u - j)); a = b;
      }
    }
    if (this.inks.length) {
      const r = new THREE.BufferGeometry(); r.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); r.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pos.length), 3));
      this.ribbon = new THREE.Mesh(r, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })); this.ribbon.frustumCulled = false; g.add(this.ribbon);
    }
    scene.add(g);
  }
  get heard() { return !this.muted && (!soloed || soloed === this); }
  clock() { const w = playing && sound && sound.work(this.id); return w && w.scoreStart ? (performance.now() - w.scoreStart) / 1000 : -1; }
  play() { if (!sound.work(this.id)) sound.addWork({ id: this.id, kind: 'ion-score', gain: 1 }); sound.mute(this.id, this.muted); sound.playScore(this.id, this.score, { loop: true }); this.retune(); }
  retune() { this.motion.tune(asKnobs(this.tune)); if (sound && sound.work(this.id)) sound.tune(this.id, asKnobs(this.tune)); }
  animate(t) {
    const { home, basis, enlarge } = this, p = this.ions.geometry.attributes.position, c = this.ions.geometry.attributes.color, move = t >= 0 ? this.motion.at(t) : null, dim = this.heard ? 1 : 0.28;
    for (let i = 0; i < this.score.ions.length; i++) {
      let x = 0, y = 0, z = 0, struck = 0; if (move) { [x, y, z] = basis([move[3 * i], move[3 * i + 1], move[3 * i + 2]]); x *= enlarge; y *= enlarge; z *= enlarge; }
      p.setXYZ(i, home[3 * i] + x * PLATE, home[3 * i + 1] + y * PLATE, home[3 * i + 2] + z * PLATE);
      if (t >= 0) for (const at of this.byIon[i]) if (t >= at) struck = Math.max(struck, Math.exp(-(t - at) / 0.7));
      tmp.copy(PERI).multiplyScalar(0.62).lerp(HOT, Math.min(1, Math.hypot(x, y, z) * 9)); if (struck > 0.02) tmp.lerp(ROSE, struck).multiplyScalar(1 + struck);
      c.setXYZ(i, tmp.r * dim, tmp.g * dim, tmp.b * dim);
    }
    p.needsUpdate = c.needsUpdate = true;
    if (this.ribbon) { const k = this.ribbon.geometry.attributes.color;
      this.inks.forEach((at, i) => { const v = dim * (t < 0 ? 0.55 : t < at ? 0 : 0.16 + 0.84 * Math.exp(-(t - at) / TRAIL)); for (let j = 0; j < 6; j++) k.setXYZ(i * 6 + j, 0.88 * v, 0.56 * v, 0.24 * v); }); k.needsUpdate = true; }
    const on = this === chosen; this.rim.material.color.set(on ? 0xe1903e : 0x92a2a6); this.rim.material.opacity = on ? 1 : this.heard ? 0.45 : 0.18; this.label.material.opacity = this.heard ? 1 : 0.35;
  }
  remove() {
    if (sound) sound.removeWork(this.id); scene.remove(this.group);
    for (const o of [this.ions, this.ribbon]) if (o) { o.geometry.dispose(); o.material.dispose(); }
    this.rim.material.dispose(); this.label.material.map.dispose(); this.label.material.dispose();
  }
}

// ---------- the collection ----------
function add(entry) { const p = new Plate(entry); plates.push(p); nextNumber = Math.max(nextNumber, p.number + 1); recall(p); if (playing) p.play(); return p; }
function drop(p) { p.remove(); plates.splice(plates.indexOf(p), 1); if (soloed === p) setSolo(null); if (chosen === p) chosen = plates[0] || null; }
function changed() { if (!plates.includes(chosen)) chosen = plates[0] || null; fillList(); fillPanel(); $('play').disabled = !plates.length; if (!plates.length) stop();
  $('about').textContent = plates.length ? `${plates.length} ${plates.length === 1 ? 'recording' : 'recordings'}${plates.every(p => p.example) ? ', all examples' : ''}. Choose a plate to change its sound.` : RELAY ? 'Waiting for the first recording.' : 'Open recordings to begin.'; }
function setSolo(p) { soloed = p; if (sound) sound.solo(p ? p.id : null); }
// On the laptop, each plate's settings survive a reload.
const memo = p => 'sphere:' + p.id + ':' + p.stamp;
function remember(p) { if (RELAY) try { localStorage.setItem(memo(p), JSON.stringify({ tune: p.tune, loud: p.loud, muted: p.muted })); } catch { /* private window */ } }
function recall(p) { if (RELAY) try { const m = JSON.parse(localStorage.getItem(memo(p))); if (m) { Object.assign(p.tune, m.tune); p.loud = m.loud; p.muted = m.muted; p.retune(); } } catch { /* nothing kept */ } }

/** Where every plate should be now, and how large it can be without touching its neighbour. */
function arrange(dt) {
  const n = plates.length, t = playing ? (performance.now() - started) / 1000 : 0; if (!n) return;
  const spots = plates.map((_, i) => motions[moving].at(layouts[layout].at(i, n), t)), goal = spots.map(p => direction(p.bearing, p.height));
  let near = 2; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) near = Math.min(near, goal[i].distanceTo(goal[j]));
  const size = Math.min(1, near * RADIUS * 0.47 / (PLATE * 1.12)), k = 1 - Math.exp(-dt / 0.35);
  plates.forEach((p, i) => {
    const g = spots[i]; if (!p.spot) p.spot = { ...g };      // glide around the sphere the short way, so a plate can cross to the far side
    p.spot.bearing += (((g.bearing - p.spot.bearing) % 360 + 540) % 360 - 180) * k; p.spot.height += (g.height - p.spot.height) * k; p.at = direction(p.spot.bearing, p.spot.height);
    p.size += (size - p.size) * k; p.group.position.copy(p.at).multiplyScalar(RADIUS); p.group.scale.setScalar(p.size); p.ions.material.size = 0.15 * Math.sqrt(p.size); const l = Math.sqrt(p.size); p.label.scale.set(0.3 / l, 0.15 / l, 1); p.label.position.y = -PLATE * 1.12 - 0.1 / l; p.group.lookAt(0, 0, 0);
  });
}
// ---------- the listener ----------
function within(v) { const r = Math.hypot(v.x, v.z), m = EDGE * RADIUS; if (r > m) { v.x *= m / r; v.z *= m / r; } return v; }
/** Stop following a path, staying where it left off and looking the same way. */
function leavePath() { if (path === 'self') return; look.yaw += base.yaw; look.pitch += base.pitch; base.yaw = base.pitch = 0; path = 'self'; $('path').value = 'self'; }
function takePath(k) { leavePath(); if (k === 'self') return; path = k; pathFrom = performance.now(); base.yaw = look.yaw; base.pitch = look.pitch; look.yaw = look.pitch = 0; $('path').value = k; }
function walk(forward, right) { leavePath(); const y = look.yaw; here.x += -Math.sin(y) * forward + Math.cos(y) * right; here.z += -Math.cos(y) * forward - Math.sin(y) * right; here.y *= 0.9; within(here); }
function travel(dt) {
  const go = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0), side = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  if (go || side) walk(go * dt * 1.1, side * dt * 1.1);
  else if (path !== 'self') {
    const p = paths[path].at((performance.now() - pathFrom) / 1000, plates.filter(p => p.spot).map(p => p.spot)), k = 1 - Math.exp(-dt / 0.6), yaw = -rad(p.face), d = ((yaw - base.yaw) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
    here.lerp(new THREE.Vector3(p.at[0], p.at[1], -p.at[2]).multiplyScalar(RADIUS), k); base.yaw += d * k; base.pitch += (rad(p.tilt) - base.pitch) * k;
  }
  $('centre').hidden = path === 'self' && here.length() < 0.02;
}
function toCentre() { leavePath(); here.set(0, 0, 0); }
// The map: the sphere from above, straight ahead at the top.
const map = $('map'), ink = map.getContext('2d');
function drawMap() {
  const w = map.clientWidth, q = Math.min(2, devicePixelRatio); if (map.width !== Math.round(w * q)) map.width = map.height = Math.round(w * q);
  ink.setTransform(q, 0, 0, q, 0, 0); ink.clearRect(0, 0, w, w); const c = w / 2, s = c / (RADIUS * 1.22);
  ink.strokeStyle = '#4a4a58'; ink.lineWidth = 1; ink.beginPath(); ink.arc(c, c, RADIUS * s, 0, 7); ink.stroke(); ink.beginPath(); ink.moveTo(c - 4, c); ink.lineTo(c + 4, c); ink.moveTo(c, c - 4); ink.lineTo(c, c + 4); ink.stroke();
  const small = plates.length > 14; ink.font = '600 11px system-ui,sans-serif'; ink.textAlign = 'center'; ink.textBaseline = 'middle';
  for (const p of plates) { const o = p.group.position, x = c + o.x * s, y = c + o.z * s; ink.globalAlpha = p.heard ? 1 : 0.4; ink.fillStyle = p === chosen ? '#e1903e' : '#a5b3e8'; ink.beginPath(); ink.arc(x, y, small ? 3 : 8, 0, 7); ink.fill(); if (!small) { ink.fillStyle = '#0b0b10'; ink.fillText(p.number, x, y + 0.5); } }
  ink.globalAlpha = 1; ink.save(); ink.translate(c + here.x * s, c + here.z * s); ink.rotate(-(look.yaw + base.yaw)); ink.fillStyle = '#f3f0fa'; ink.strokeStyle = '#000'; ink.beginPath(); ink.moveTo(0, -9); ink.lineTo(6, 7); ink.lineTo(0, 4); ink.lineTo(-6, 7); ink.closePath(); ink.stroke(); ink.fill(); ink.restore();
}
let onMap = false;
const mapTo = e => { const b = map.getBoundingClientRect(), s = b.width / 2 / (RADIUS * 1.22); leavePath(); here.set((e.clientX - b.left - b.width / 2) / s, 0, (e.clientY - b.top - b.height / 2) / s); within(here); };
map.addEventListener('pointerdown', e => { onMap = true; map.setPointerCapture(e.pointerId); mapTo(e); }); map.addEventListener('pointermove', e => { if (onMap) mapTo(e); });
for (const n of ['pointerup', 'pointercancel']) map.addEventListener(n, () => { onMap = false; });
$('centre').onclick = toCentre;
// Walking keys work wherever the focus is, except while typing or choosing from a menu.
const typing = e => e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('textarea,select,dialog');
addEventListener('keydown', e => { if (/^Key[WASD]$/.test(e.code) && !typing(e)) { e.preventDefault(); keys.add(e.code); } });
addEventListener('keyup', e => keys.delete(e.code)); addEventListener('blur', () => keys.clear());
canvas.addEventListener('wheel', e => { if (fromOutside || e.ctrlKey) return; e.preventDefault(); walk(Math.max(-0.25, Math.min(0.25, -e.deltaY * (e.deltaMode ? 0.05 : 0.002))), 0); }, { passive: false });

const f = new THREE.Vector3(), u = new THREE.Vector3(); let before = performance.now();
function frame() {
  requestAnimationFrame(frame);
  const now = performance.now(), dt = Math.min(0.1, (now - before) / 1000); before = now;
  const w = canvas.clientWidth, h = canvas.clientHeight; if (!w || !h) return;
  const s = renderer.getSize(new THREE.Vector2()); if (s.x !== w || s.y !== h) renderer.setSize(w, h, false);
  arrange(dt); travel(dt);
  inside.position.copy(here); inside.rotation.set(Math.max(-1.5, Math.min(1.5, look.pitch + base.pitch)), look.yaw + base.yaw, 0); inside.fov = w < h ? 76 : 62;
  outside.position.set(Math.sin(orbit.yaw) * Math.cos(orbit.pitch), Math.sin(orbit.pitch), Math.cos(orbit.yaw) * Math.cos(orbit.pitch)).multiplyScalar(w < h ? 13 : 8); outside.lookAt(0, 0, 0);
  const cam = fromOutside ? outside : inside; cam.aspect = w / h; cam.updateProjectionMatrix(); ear.visible = fromOutside; ear.quaternion.copy(inside.quaternion); ear.position.copy(here);
  inside.updateMatrixWorld(); drawMap(); for (const p of plates) p.animate(p.clock());
  if (sound && sound.ready) {
    inside.getWorldDirection(f); u.set(0, 1, 0).applyQuaternion(inside.quaternion); sound.setListener({ position: here.toArray(), forward: f.toArray(), up: u.toArray() });
    sound.place(plates.map(p => ({ id: p.id, xyz: p.group.position.toArray(), speed: 0, gain: p.loud })));      // speed 0: no added wind noise, only the recordings
  }
  renderer.render(scene, cam);
}

// ---------- sound ----------
async function play() {
  $('play').disabled = true;
  try { if (!sound) sound = await SphereSound.start({ listener: 'inside', hrtfCount: 16, nearBudget: 256, farBudget: 128, air: 0, room: 0.3 });
    if (sound.ctx.state !== 'running') await sound.ctx.resume();
    playing = true; started = performance.now(); for (const p of plates) p.play(); setSolo(soloed); $('play').textContent = 'Stop'; note('');
  } catch (e) { console.error(e); sound = null; playing = false; note('Sound couldn’t start in this browser. Try Chrome or Safari.'); }
  $('play').disabled = !plates.length;
}
function stop() { if (sound) for (const p of plates) sound.stopWork(p.id); playing = false; $('play').textContent = 'Play all'; }

// ---------- list and knobs ----------
function fillList() {
  $('list').replaceChildren(...plates.map(p => { const b = document.createElement('button'); b.textContent = p.number; b.className = 'chip' + (p.heard ? '' : ' off'); b.setAttribute('aria-pressed', p === chosen);
    b.setAttribute('aria-label', `Plate ${p.number}, ${p.about}${p.muted ? ', muted' : ''}${soloed === p ? ', playing alone' : ''}`); b.onclick = () => choose(p, true); return b; }));
}
const toKnob = (k, v) => k === 'spread' ? v : Math.log2(v), fromKnob = (k, v) => k === 'spread' ? v : 2 ** v;
function fillPanel() {
  $('panel').hidden = !chosen; if (!chosen) return; const p = chosen, t = p.tune, o = ownTune(p.score);
  $('which').textContent = `Plate ${p.number}`; $('what').textContent = `${p.example ? 'Example, ' : ''}${p.about}`;
  for (const k in t) { const [a, b] = tuneRange(p.score, k); $(k).min = toKnob(k, a); $(k).max = toKnob(k, b); $(k).value = toKnob(k, t[k]); }
  $('pitch-o').textContent = `${Math.round(t.pitch)} Hz`; $('spread-o').textContent = t.spread.toFixed(2); $('ring-o').textContent = p.held ? 'held' : `${t.ring.toFixed(t.ring < 1 ? 2 : 1)} s`; $('ring').disabled = p.held;
  $('loud').value = p.loud; $('loud-o').textContent = `${Math.round(p.loud * 100)}%`;
  $('solo').setAttribute('aria-pressed', soloed === p); $('mute').setAttribute('aria-pressed', p.muted);
  $('reset').disabled = p.loud === 1 && Object.keys(o).every(k => Math.abs(o[k] - t[k]) < 0.005 * o[k]);
}
function choose(p, turnTo) { chosen = p; if (turnTo && p.at) { const d = p.group.position.clone().sub(here).normalize(); look.yaw = Math.atan2(-d.x, -d.z) - base.yaw; look.pitch = Math.asin(d.y) - base.pitch; } fillList(); fillPanel(); }
for (const k of ['pitch', 'spread', 'ring']) { $(k).oninput = e => { chosen.tune[k] = fromKnob(k, +e.target.value); chosen.retune(); fillPanel(); }; $(k).onchange = () => remember(chosen); }
$('loud').oninput = e => { chosen.loud = +e.target.value; fillPanel(); }; $('loud').onchange = () => remember(chosen);
$('solo').onclick = () => { setSolo(soloed === chosen ? null : chosen); fillList(); fillPanel(); };
$('mute').onclick = () => { chosen.muted = !chosen.muted; if (sound) sound.mute(chosen.id, chosen.muted); remember(chosen); fillList(); fillPanel(); };
$('reset').onclick = () => { Object.assign(chosen.tune, ownTune(chosen.score)); chosen.loud = 1; chosen.retune(); remember(chosen); fillPanel(); };
$('remove').onclick = () => { $('sure').textContent = `Take plate ${chosen.number} off the sphere?`; $('sure-note').textContent = RELAY ? 'Its recording moves to the “removed” folder on this laptop.' : 'The file it came from isn’t changed.'; $('dlg-sure').showModal(); };
$('sure-yes').onclick = async () => { const p = chosen; $('dlg-sure').close(); if (RELAY && !p.example) { try { await ask('/remove', { method: 'POST', headers: { 'x-sphere': '1' }, body: p.id }); await sync(); } catch { note('The laptop program didn’t answer, so the plate is still there.'); } } else { drop(p); changed(); } };

// ---------- opening files here ----------
function openTexts(items, example = false) {
  const bad = [], shown = plates.filter(p => p.example); let first = null; if (!example && shown.length) nextNumber = 1;      // the examples give up their numbers
  for (const [name, text, number] of items) try { const p = add({ id: 'local-' + ++made, number: number || nextNumber, text, example }); first ||= p; } catch (e) { bad.push(`${name}: ${e.message}`); }
  if (first && !example) { for (const p of shown) drop(p); chosen = first; }
  else if (!example && shown.length) nextNumber = shown.length + 1;
  changed(); $('open-err').textContent = bad.join(' '); $('open-err').hidden = !bad.length; if (bad.length && !$('dlg-open').open) $('dlg-open').showModal(); if (!bad.length && $('dlg-open').open) $('dlg-open').close();
}
async function readFiles(list) { const out = []; for (const x of list) out.push([x.name, x.size > MAX_BYTES ? ' '.repeat(MAX_BYTES + 1) : await x.text()]); if (!out.length) return;
  if (RELAY) { const bad = []; for (const [n, t] of out) { const r = await fetch('/hand-in', { method: 'POST', body: t }).then(r => r.json()).catch(() => ({ error: 'The laptop program didn’t answer.' })); if (r.error) bad.push(`${n}: ${r.error}`); }
    await sync().catch(() => {}); $('open-err').textContent = bad.join(' '); $('open-err').hidden = !bad.length; if (!bad.length) $('dlg-open').close(); else if (!$('dlg-open').open) $('dlg-open').showModal(); }
  else openTexts(out); }
async function openExamples() { const got = await Promise.all(EXAMPLES.map(async n => [n, await fetch('data/examples/' + n + '.txt').then(r => { if (!r.ok) throw new Error('The examples didn’t load.'); return r.text(); })])); openTexts(got, true); }
$('open').onclick = () => { $('open-err').hidden = true; $('dlg-open').showModal(); };
$('pick').onclick = () => $('file').click(); $('file').onchange = async e => { const l = [...e.target.files]; e.target.value = ''; await readFiles(l); };
$('use').onclick = async () => { const t = $('paste').value; await readFiles([new File([t], 'Pasted text')]); if ($('open-err').hidden) $('paste').value = ''; };
addEventListener('dragover', e => e.preventDefault()); addEventListener('drop', e => { e.preventDefault(); readFiles([...e.dataTransfer.files]); });

// ---------- hand-in from students' own devices, through the laptop ----------
const ask = async (url, o) => { const r = await fetch(url, o); if (!r.ok) throw new Error(url + ' ' + r.status); return r; };
let syncing = null, more = false;
function sync() { if (syncing) { more = true; return syncing; } return syncing = (async () => { try { do { more = false; await syncOnce(); } while (more); } finally { syncing = null; } })(); }
async function syncOnce() {
  const list = await (await ask('/plates')).json(), key = p => p.id + ':' + p.stamp, there = new Set(list.map(key)); let latest = null;
  for (const e of list) if (!plates.some(p => key(p) === key(e))) { const text = await (await ask('/works/' + e.id + '.txt')).text(), old = plates.find(p => p.id === e.id), i = plates.indexOf(old), was = chosen === old; if (old) drop(old);
    try { latest = add({ ...e, text }); if (old) { plates.splice(plates.indexOf(latest), 1); plates.splice(i, 0, latest); if (was) chosen = latest; } } catch (x) { console.warn(e.id, x.message); } }
  for (const p of plates.slice()) if (!there.has(key(p))) drop(p);
  changed(); if (latest) note(`Plate ${latest.number} arrived.`);
}
function drawQr(url) { const q = qrcode(0, 'M'); q.addData(url); q.make(); const n = q.getModuleCount(), c = $('qr'), x = c.getContext('2d'); c.width = c.height = (n + 8) * 8; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.width); x.fillStyle = '#000'; for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) x.fillRect((k + 4) * 8, (r + 4) * 8, 8, 8); $('link').textContent = url; }
$('hand').onclick = async () => { const urls = await ask('/address').then(r => r.json()).catch(() => []); $('no-net').hidden = urls.length > 0; $('qr').hidden = $('link').hidden = !urls.length; $('net-row').hidden = urls.length < 2;
  if (urls.length) { $('net').replaceChildren(...urls.map(v => new Option(v, v))); drawQr(urls[0]); } $('dlg-hand').showModal(); };
$('net').onchange = e => drawQr(e.target.value);

// ---------- looking and choosing ----------
let drag = null; const ray = new THREE.Raycaster();
canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, far: 0 }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', e => { if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.far += Math.hypot(dx, dy); if (drag.far > 6) turn(dx * 0.005, dy * 0.005); drag.x = e.clientX; drag.y = e.clientY; });
canvas.addEventListener('pointercancel', () => { drag = null; });
canvas.addEventListener('pointerup', e => { const tap = drag && drag.far <= 6; drag = null; if (!tap) return; const b = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2), fromOutside ? outside : inside); const hit = ray.intersectObjects(plates.map(p => p.disc))[0]; if (hit) choose(hit.object.userData.plate, false); });
function turn(dx, dy) { if (fromOutside) { orbit.yaw -= dx; orbit.pitch = Math.max(-1.4, Math.min(1.4, orbit.pitch + dy)); } else { look.yaw += dx; look.pitch = Math.max(-1.5, Math.min(1.5, look.pitch + dy)); } }
canvas.addEventListener('keydown', e => { const k = { ArrowLeft: [0.12, 0], ArrowRight: [-0.12, 0], ArrowUp: [0, 0.12], ArrowDown: [0, -0.12] }[e.key]; if (k) { e.preventDefault(); turn(...k); } });
$('play').onclick = () => playing ? stop() : play();
$('mode').onclick = () => { fromOutside = !fromOutside; $('mode').textContent = fromOutside ? 'See from inside' : 'See from outside'; note(fromOutside ? 'You are the white arrow. The sound is what you hear from there.' : ''); };
for (const [id, set, use] of [['layout', layouts, v => { layout = v; }], ['moving', motions, v => { moving = v; started = performance.now(); }], ['path', paths, takePath]]) { $(id).replaceChildren(...Object.entries(set).map(([k, v]) => new Option(v.name, k))); $(id).onchange = e => use(e.target.value); }
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close();

$('hand').hidden = !RELAY; frame();
if (RELAY) { changed(); note('Press “Hand in” to show the code students scan.'); const es = new EventSource('/events'); es.onmessage = () => sync().catch(() => note('The laptop program stopped answering.')); es.onerror = () => note('The laptop program isn’t answering. Is it still running?'); es.onopen = () => note(plates.length ? '' : 'Press “Hand in” to show the code students scan.'); }
else openExamples().then(() => note('These are examples. Wear headphones, press Play all, drag to look, and scroll or use W A S D to walk.')).catch(e => note(e.message));
window.__sphere = { plates, get sound() { return sound; }, look, here, base, choose };   // for checking in the console
