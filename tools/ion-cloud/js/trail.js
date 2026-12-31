// Glowing pointer trail, drawn by a fragment shader: a full-screen quad over the crystal that computes, per pixel,
// the distance to the recent pointer path (a polyline of timed points) and lights it with a soft additive glow that
// fades with age. No geometry is rebuilt per frame: the points go in as a uniform array.
import * as THREE from 'three';

const MAX_PTS = 64;

const VERT = /* glsl */`
  void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const FRAG = /* glsl */`
  precision highp float;
  uniform vec4 uPts[${MAX_PTS}];     // x, y in pixels (y up), t in seconds, w = 1 when this point starts a new stroke
  uniform int uCount;
  uniform float uTime, uFade, uWidth;
  uniform vec3 uColorA, uColorB;      // fresh colour, old colour
  uniform vec2 uRes;

  // distance from p to segment ab, and where along it (0..1) the nearest point lies
  vec2 seg(vec2 p, vec2 a, vec2 b) {
    vec2 ab = b - a, ap = p - a;
    float h = clamp(dot(ap, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
    return vec2(length(ap - ab * h), h);
  }

  void main() {
    vec2 p = gl_FragCoord.xy;
    float glow = 0.0, core = 0.0, ageAcc = 0.0, wsum = 0.0;
    for (int i = 0; i < ${MAX_PTS} - 1; i++) {
      if (i >= uCount - 1) break;
      vec4 a = uPts[i], b = uPts[i + 1];
      if (b.w > 0.5) continue;                           // no segment across a stroke boundary
      vec2 d = seg(p, a.xy, b.xy);
      float t = mix(a.z, b.z, d.y);                     // time the path passed the nearest point
      float age = uTime - t;
      float life = exp(-age / uFade);                    // envelope: 1 when fresh, 0 when old
      float w = uWidth * (0.55 + 0.45 * life);             // the line thins as it fades
      float g = exp(-d.x * d.x / (w * w)) * life;        // soft glow
      float c = exp(-d.x * d.x / (w * w * 0.08)) * life; // bright core
      glow = max(glow, g); core = max(core, c);
      ageAcc += age * g; wsum += g;
    }
    if (glow < 0.002) discard;
    float age = wsum > 0.0 ? ageAcc / wsum : 0.0;
    vec3 col = mix(uColorA, uColorB, clamp(age / uFade, 0.0, 1.0));
    vec3 rgb = col * glow * 1.6 + vec3(1.0, 0.98, 0.9) * core * 1.1;
    gl_FragColor = vec4(rgb, 1.0);
  }
`;

export class Trail {
  constructor(renderer) {
    this.renderer = renderer;
    this.pts = [];            // {x, y, t, brk} in CSS pixels, t in seconds, brk marks the start of a stroke
    this.drawing = false;
    this.fade = 1.8;          // seconds to 1/e
    this.width = 14;          // glow radius in pixels
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.uniforms = {
      uPts: { value: Array.from({ length: MAX_PTS }, () => new THREE.Vector4()) },
      uCount: { value: 0 }, uTime: { value: 0 }, uFade: { value: this.fade }, uWidth: { value: this.width },
      uColorA: { value: new THREE.Color(0xffd27a) }, uColorB: { value: new THREE.Color(0x4a7cff) },
      uRes: { value: new THREE.Vector2(1, 1) },
    };
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: this.uniforms,
      transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
  }

  now() { return performance.now() / 1000; }

  /** Pointer went down: start a fresh stroke at (x, y) in CSS pixels of the canvas. */
  begin(x, y) { this.drawing = true; this.add(x, y, true, true); }

  /** Pointer moved while down. */
  add(x, y, force, brk) {
    if (!this.drawing) return;
    const last = this.pts[this.pts.length - 1];
    if (!force && last && Math.hypot(x - last.x, y - last.y) < 2) return;
    this.pts.push({ x, y, t: this.now(), brk: !!brk });
    if (this.pts.length > MAX_PTS) this.pts.shift();
  }

  /** Pointer up: the stroke stops growing and fades out. */
  end() { this.drawing = false; }

  /** Render the trail over the current frame. Call after the main render. */
  render() {
    const t = this.now();
    // drop points that are too old to be visible
    while (this.pts.length && t - this.pts[0].t > this.fade * 5) this.pts.shift();
    if (!this.pts.length) return;
    const dpr = this.renderer.getPixelRatio();
    const size = this.renderer.getSize(new THREE.Vector2());
    const h = size.y;
    const u = this.uniforms;
    for (let i = 0; i < this.pts.length; i++) u.uPts.value[i].set(this.pts[i].x * dpr, (h - this.pts[i].y) * dpr, this.pts[i].t, this.pts[i].brk ? 1 : 0);
    u.uCount.value = this.pts.length;
    u.uTime.value = t; u.uFade.value = this.fade; u.uWidth.value = this.width * dpr;
    u.uRes.value.set(size.x * dpr, h * dpr);
    const auto = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.renderer.render(this.scene, this.camera);
    this.renderer.autoClear = auto;
  }
}
