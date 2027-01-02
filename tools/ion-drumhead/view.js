// The crystal picture: the same glowing ions, colors, camera and gestures as Ion Cloud (tools/ion-cloud/js/main.js).
import * as THREE from 'three';
import { OrbitControls } from '../../shared/vendor/OrbitControls.js';

function dot() {
  const s = 64, c = document.createElement('canvas'); c.width = c.height = s; const g = c.getContext('2d'), r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.25, 'rgba(255,255,255,0.75)'); r.addColorStop(0.6, 'rgba(255,255,255,0.18)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, s, s); return new THREE.CanvasTexture(c);
}
/** canvas; N ions; tap(i) when one is clicked. */
export class CrystalView {
  constructor(canvas, N, tap) {
    this.canvas = canvas; this.N = N; this.base = new Float32Array(3 * N); this.flash = new Float64Array(N).fill(-9);
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true }); r.setPixelRatio(Math.min(2, devicePixelRatio || 1)); r.setClearColor(0x05070d, 1);
    this.scene = new THREE.Scene(); this.scene.fog = new THREE.FogExp2(0x05070d, 0.12);
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.01, 100); this.camera.up.set(0, 0, 1); this.camera.position.set(0, -2.05, 1.4);      // the near edge of the crystal is the bottom row of pads
    const o = this.controls = new OrbitControls(this.camera, canvas); o.enableDamping = true; o.dampingFactor = 0.08; o.rotateSpeed = 0.7; o.minDistance = 0.8; o.maxDistance = 8; o.enableZoom = false; o.enablePan = false; o.update();
    const g = this.geo = new THREE.BufferGeometry(); this.pos = new Float32Array(3 * N); this.col = new Float32Array(3 * N);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.24, map: dot(), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); pts.frustumCulled = false; this.scene.add(pts);
    let down = null; const v = new THREE.Vector3();
    canvas.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; });
    canvas.addEventListener('pointerup', e => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return; down = null;
      const b = canvas.getBoundingClientRect(); let best = -1, near = 28;
      for (let i = 0; i < N; i++) { v.fromArray(this.pos, 3 * i).project(this.camera); const d = Math.hypot((v.x + 1) / 2 * b.width - (e.clientX - b.left), (1 - v.y) / 2 * b.height - (e.clientY - b.top)); if (d < near) { near = d; best = i; } }
      if (best >= 0) tap(best);
    });
  }
  /** Where the ions rest: [[x, y], …], with the whole crystal about 1 across from its middle. */
  place(xy) { xy.forEach((p, i) => { this.base[3 * i] = p[0]; this.base[3 * i + 1] = p[1]; }); }
  hit(i) { this.flash[i] = performance.now() / 1000; }
  /** z: height of each ion now. */
  draw(z) {
    const { canvas, pos, col, base } = this, w = canvas.clientWidth, h = canvas.clientHeight, now = performance.now() / 1000; if (!w) return;
    if (w !== this.w || h !== this.h) { this.w = w; this.h = h; this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }
    for (let i = 0; i < this.N; i++) {
      const k = 3 * i, m = Math.min(1, Math.abs(z[i]) * 14), g = Math.max(0, 1 - (now - this.flash[i]) / 0.6);
      pos[k] = base[k]; pos[k + 1] = base[k + 1]; pos[k + 2] = z[i];
      col[k] = Math.min(1, 0.22 + 0.78 * m + g); col[k + 1] = Math.min(1, 0.36 + 0.5 * m + 0.9 * g); col[k + 2] = Math.min(1, 0.62 + 0.15 * m + 0.6 * g);
    }
    this.geo.attributes.position.needsUpdate = this.geo.attributes.color.needsUpdate = true; this.controls.update(); this.renderer.render(this.scene, this.camera);
  }
}
