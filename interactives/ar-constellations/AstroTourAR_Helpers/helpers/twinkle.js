// twinkle.js — glowing, twinkling stars drawn by one shader, a dimming layer
// for the camera view, and "which constellation am I looking at?".
//
// AstroTour[AR] helper. Needs the Sketch-menu helpers (skyTransforms.js,
// skyDraw.js) and at least one constellation. Add to index.html AFTER those
// and BEFORE sketch.js:
//     <script src="helpers/twinkle.js"></script>
//
// In your sketch:
//     function setup() {
//       createCanvas(600, 600, WEBGL);
//       twinkleStars();                 // once, after constellations are loaded
//     }
//     function draw() {
//       dimSky(0.6);                    // 0 = clear camera, 1 = black
//       push();
//       lockStarsToSky();
//       let looking = focusedConstellation();   // name, or null
//       drawTwinkleStars(looking);              // the named one glows warm
//       pop();
//     }
//
// Works the same in the editor preview and in AR. If the phone's graphics
// chip rejects the shader, the stars are drawn as plain boxes instead and a
// message is printed, so nothing ever goes blank.
//
// Also exported for other helpers: starSeed(name), twinkleValue(seed, t),
// constellationGroups(), starScreenPosition(star), focusedConstellationScore().
(function () {
  function p5ctx() { return window.__stemartsP5 || window; }

  var VERT = [
    'precision highp float;',
    'attribute vec3  aPosition;',
    'attribute vec2  aCorner;',
    'attribute float aSeed;',
    'attribute float aGroup;',
    'uniform mat4  uModelViewMatrix;',
    'uniform mat4  uProjectionMatrix;',
    'uniform float uSize;',
    'uniform float uTime;',
    'uniform float uFocus;',
    'varying vec2  vCorner;',
    'varying float vTwinkle;',
    'varying float vSings;',
    'void main() {',
    '  vec4 viewPos = uModelViewMatrix * vec4(aPosition, 1.0);',
    '  float speed = 1.0 + 2.0 * aSeed;',
    '  float phase = aSeed * 6.2831853;',
    '  float tw = 0.65 + 0.35 * sin(uTime * speed + phase)',
    '                  + 0.10 * sin(uTime * speed * 3.7 + phase * 2.0);',
    '  vTwinkle = tw;',
    '  vSings = abs(aGroup - uFocus) < 0.5 ? 1.0 : 0.0;',
    '  viewPos.xy += aCorner * uSize * (0.75 + 0.5 * tw) * (1.0 + 0.35 * vSings);',
    '  gl_Position = uProjectionMatrix * viewPos;',
    '  vCorner = aCorner;',
    '}'
  ].join('\n');

  // mediump: some older phone GPUs refuse highp in fragment shaders
  var FRAG = [
    'precision mediump float;',
    'uniform vec3 uStarColor;',
    'uniform vec3 uSingColor;',
    'varying vec2  vCorner;',
    'varying float vTwinkle;',
    'varying float vSings;',
    'void main() {',
    '  float d = length(vCorner);',
    '  float core  = 1.0 - smoothstep(0.0, 0.22, d);',
    '  float halo  = exp(-d * d * 5.0) * 0.55;',
    '  float spike = pow(max(0.0, 1.0 - abs(vCorner.x) * 9.0), 2.0)',
    '              + pow(max(0.0, 1.0 - abs(vCorner.y) * 9.0), 2.0);',
    '  spike *= max(0.0, 1.0 - d) * 0.45;',
    '  float a = clamp((core + halo + spike) * vTwinkle, 0.0, 1.0);',
    '  vec3 tint = mix(uStarColor, uSingColor, vSings);',
    '  vec3 col = mix(tint, vec3(1.0), core);',
    '  gl_FragColor = vec4(col * a, a);',
    '}'
  ].join('\n');

  var opts = { glowSize: 40, speed: 0.9, tint: [0.75, 0.85, 1.0], focusTint: [1.0, 0.85, 0.55], holdMs: 2500 };
  var S = { ready: false, shader: null, quads: null, boxes: null, groups: [], byName: {}, warned: false };
  var F = { index: -1, score: Infinity, lastChange: 0, frame: -1, name: null };

  // ---- small shared tools -----------------------------------------------------
  // A stable 0..1 number from a name: the same on every run and every phone.
  window.starSeed = function (name) {
    var h = 2166136261;
    name = String(name || '');
    for (var i = 0; i < name.length; i++) { h ^= name.charCodeAt(i); h = Math.imul(h, 16777619); }
    return ((h >>> 0) % 1000) / 1000;
  };

  // The twinkle curve (0..1.1) of a star with this seed at time t seconds.
  // Exactly what the shader computes, so sound can follow the picture.
  window.twinkleValue = function (seed, t) {
    var speed = 1.0 + 2.0 * seed, phase = seed * 6.2831853;
    var tw = 0.65 + 0.35 * Math.sin(t * speed + phase) + 0.10 * Math.sin(t * speed * 3.7 + phase * 2.0);
    return Math.max(0, tw);
  };

  // Where a point in the current frame lands on screen, with isVisible.
  window.starScreenPosition = function (v) {
    if (typeof window.worldToScreenDepth === 'function') return window.worldToScreenDepth(v);
    var s = p5ctx().worldToScreen(v);
    return { x: s.x, y: s.y, isVisible: true };
  };

  // [{ name, index, stars }] for every constellation you added, stars west to east.
  window.constellationGroups = function () { return S.groups; };

  function say(msg) { console.log('twinkle.js: ' + msg); }

  function buildGroups() {
    var all = window.constellations || {};
    S.groups = Object.keys(all).map(function (name, index) {
      var stars = Object.keys(all[name]).map(function (k) { var st = all[name][k]; if (!st.name) st.name = k; return st; });
      stars.sort(function (a, b) { return a.ra - b.ra; });
      return { name: name, index: index, stars: stars };
    });
    S.byName = {};
    S.groups.forEach(function (g) { S.byName[g.name] = g; });
  }

  // Ask the GPU directly whether it accepts our GLSL, before p5 ever tries.
  function shaderCompiles(p) {
    try {
      var gl = p._renderer && p._renderer.GL;
      if (!gl) return true;
      var ok = true;
      [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]].forEach(function (pair) {
        var sh = gl.createShader(pair[0]);
        gl.shaderSource(sh, pair[1]);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { ok = false; say('shader rejected: ' + gl.getShaderInfoLog(sh)); }
        gl.deleteShader(sh);
      });
      return ok;
    } catch (e) { return true; }
  }

  function buildQuads(p) {
    var corners = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
    return p.buildGeometry(function () {
      S.groups.forEach(function (g) {
        g.stars.forEach(function (star) {
          var seed = window.starSeed(star.name);
          p.beginShape(p.TRIANGLES);
          corners.forEach(function (c) {
            p.vertexProperty('aCorner', c);
            p.vertexProperty('aSeed', seed);
            p.vertexProperty('aGroup', g.index);
            p.vertex(star.pos.x, star.pos.y, star.pos.z);
          });
          p.endShape();
        });
      });
    });
  }

  function buildBoxes(p) {
    return p.buildGeometry(function () {
      S.groups.forEach(function (g) {
        g.stars.forEach(function (star) {
          p.push(); p.translate(star.pos.x, star.pos.y, star.pos.z); p.box(12); p.pop();
        });
      });
    });
  }

  // ---- public: set up ------------------------------------------------------------
  window.twinkleStars = function (options) {
    var p = p5ctx();
    if (options) Object.keys(options).forEach(function (k) { opts[k] = options[k]; });
    if (!window.constellations || !Object.keys(window.constellations).length) {
      say('no constellations found. Use Sketch ▸ Add Constellations… first.');
      return false;
    }
    if (typeof window.setConstellationsPositions !== 'function') {
      say('helpers/skyDraw.js is missing. Use Sketch ▸ Add Helpers… ▸ Star & constellation drawing.');
      return false;
    }
    window.setConstellationsPositions();
    if (typeof window.setStarsNames === 'function') window.setStarsNames();
    buildGroups();
    S.shader = null; S.quads = null; S.boxes = null;
    try {
      if (typeof p.vertexProperty === 'function' && shaderCompiles(p)) {
        S.shader = p.createShader(VERT, FRAG);
        S.quads = buildQuads(p);
      } else {
        say('this device cannot run the glow shader; drawing plain stars instead.');
      }
    } catch (e) {
      say('could not build the glow stars (' + e + '); drawing plain stars instead.');
      S.shader = null; S.quads = null;
    }
    if (!S.quads) S.boxes = buildBoxes(p);
    S.ready = true;
    return true;
  };

  // ---- public: draw (inside the lockStarsToSky frame) -------------------------------
  window.drawTwinkleStars = function (focusName) {
    var p = p5ctx();
    if (!S.ready) return;
    var g = focusName ? S.byName[focusName] : null;
    var focusIndex = g ? g.index : -1;
    p.fill(255);          // noFill() elsewhere would make p5 skip the stars
    p.noStroke();
    if (S.quads && S.shader) {
      try {
        p.blendMode(p.ADD);
        p.shader(S.shader);
        S.shader.setUniform('uTime', p.millis() / 1000 * opts.speed);
        S.shader.setUniform('uSize', opts.glowSize);
        S.shader.setUniform('uFocus', focusIndex);
        S.shader.setUniform('uStarColor', opts.tint);
        S.shader.setUniform('uSingColor', opts.focusTint);
        p.model(S.quads);
        p.resetShader();
        p.blendMode(p.BLEND);
        return;
      } catch (e) {
        p.resetShader(); p.blendMode(p.BLEND);
        say('glow shader failed while drawing (' + e + '); switching to plain stars.');
        S.quads = null; S.boxes = buildBoxes(p);
      }
    }
    p.fill(opts.tint[0] * 255, opts.tint[1] * 255, opts.tint[2] * 255);
    p.model(S.boxes);
  };

  // ---- public: a translucent black sheet over the camera view -----------------------
  // background() would do this in the preview, but it is removed on the way to
  // the phone; a screen-space rectangle survives the trip.
  window.dimSky = function (amount) {
    var p = p5ctx();
    if (amount == null) amount = 0.6;
    if (amount <= 0 || typeof window.resetCamera !== 'function') return;
    p.push();
    window.resetCamera();
    p.noStroke();
    p.fill(0, 0, 0, amount * 255);
    p.rect(0, 0, p.width, p.height);
    p.pop();
    if (typeof p.clearDepth === 'function') p.clearDepth();
  };

  // ---- public: which constellation is nearest the centre of the screen? ------------
  // Call inside the lockStarsToSky frame. Returns a name or null. Changes only
  // when another figure is clearly more central, and not more often than
  // opts.holdMs, so a wobble of the phone does not flicker the result.
  window.focusedConstellation = function () {
    var p = p5ctx();
    if (!S.ready) return null;
    if (F.frame === p.frameCount) return F.name;
    F.frame = p.frameCount;
    var best = -1, bestScore = Infinity, cur = Infinity;
    S.groups.forEach(function (g) {
      var sx = 0, sy = 0, seen = 0;
      g.stars.forEach(function (star) {
        var sc = window.starScreenPosition(star.pos);
        if (!sc.isVisible) return;
        sx += sc.x; sy += sc.y; seen++;
      });
      if (!seen) return;
      var dx = (sx / seen - p.width / 2) / p.width, dy = (sy / seen - p.height / 2) / p.height;
      var score = Math.sqrt(dx * dx + dy * dy) + (1 - seen / g.stars.length) * 0.6;
      if (g.index === F.index) cur = score;
      if (score < bestScore) { bestScore = score; best = g.index; }
    });
    F.score = cur;
    var now = p.millis();
    if (best >= 0 && best !== F.index && now - F.lastChange >= opts.holdMs &&
        (cur === Infinity || bestScore < cur * 0.7)) {
      F.index = best; F.score = bestScore; F.lastChange = now;
      F.name = S.groups[best].name;
    } else if (F.index < 0 && best >= 0) {
      F.index = best; F.score = bestScore; F.lastChange = now; F.name = S.groups[best].name;
    }
    return F.name;
  };

  // 0 when the focused figure is dead centre, larger as it drifts; Infinity if off screen.
  window.focusedConstellationScore = function () { return F.score; };

  // Preview only: point the camera at a constellation and widen the lens.
  // In AR the phone owns the camera, so this does nothing there.
  window.lookAtConstellation = function (name) {
    var p = p5ctx();
    if (window.__arViewer) return;
    var g = S.byName[name] || S.groups[0];
    if (!g || typeof window.starDirection !== 'function') return;
    var lat = (window.arLocation && window.arLocation.lat != null) ? window.arLocation.lat : 36.41;
    var lon = (window.arLocation && window.arLocation.lon != null) ? window.arLocation.lon : -105.57;
    var lst = window.siderealAngleRad(new Date(), lon);
    var ax = 0, ay = 0, az = 0;
    g.stars.forEach(function (s) { var d = window.starDirection(s.ra, s.dec, lst, lat); ax += d.x; ay += d.y; az += d.z; });
    var m = Math.sqrt(ax * ax + ay * ay + az * az) || 1;
    p.perspective(70 * Math.PI / 180, p.width / p.height, 1, 100000);
    p.camera(0, 0, 0, ax / m * 100, ay / m * 100, az / m * 100, 0, 1, 0);
  };
})();
