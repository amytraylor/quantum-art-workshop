/* ============================================================================
 *  AstroTour[AR] · Twinkling glow stars (custom shader)
 * ----------------------------------------------------------------------------
 *  Every star is a small camera-facing square ("billboard") drawn by one
 *  shader. The shader paints a soft glow with four faint spikes, and makes
 *  each star breathe at its own rhythm. All stars are baked into ONE piece of
 *  geometry in setup(), so the whole sky is a single draw call per frame
 *  (cheap on a phone).
 *
 *  Needs, from the Sketch menu:
 *   • Sketch ▸ Add Constellations…  (pick any; this also adds the helpers)
 *
 *  Works in the editor preview (planetarium) and in AR. Angles are radians,
 *  background() is only for the preview, and nothing here uses the mouse.
 * ============================================================================
 */

let glowShader;   // the custom shader
let starQuads;    // baked billboards, one per star
let figureLines;  // the constellation lines

// --- tweak these ---------------------------------------------------------
const GLOW_SIZE    = 40;    // half-width of a star's glow, in sketch units
                            // (stars sit on a dome of radius 2000)
const TWINKLE_SPEED = 1.2;  // 1 = slow breathing, 3 = fast flicker
const STAR_TINT    = [0.75, 0.85, 1.0]; // r g b in 0..1 (bluish white)

// --- the shader ----------------------------------------------------------
// Vertex shader: each star's six vertices share the SAME position (the star),
// plus a per-vertex corner offset. We push the corner out in *camera space*,
// so the square always faces the viewer no matter how the sky is rotated.
const VERT = `
precision highp float;

attribute vec3  aPosition;   // the star's position (same for all 6 corners)
attribute vec2  aCorner;     // which corner of the square: -1..1
attribute float aSeed;       // a random number per star, 0..1

uniform mat4  uModelViewMatrix;
uniform mat4  uProjectionMatrix;
uniform float uSize;
uniform float uTime;

varying vec2  vCorner;
varying float vTwinkle;

void main() {
  // the star, moved into camera space
  vec4 viewPos = uModelViewMatrix * vec4(aPosition, 1.0);

  // each star twinkles with its own speed and phase
  float speed = 1.0 + 2.0 * aSeed;
  float phase = aSeed * 6.2831853;
  float tw = 0.65 + 0.35 * sin(uTime * speed + phase)
                  + 0.10 * sin(uTime * speed * 3.7 + phase * 2.0);
  vTwinkle = tw;

  // grow the square in camera space so it always faces us
  viewPos.xy += aCorner * uSize * (0.75 + 0.5 * tw);

  gl_Position = uProjectionMatrix * viewPos;
  vCorner = aCorner;
}
`;

// Fragment shader: distance from the centre of the square decides brightness.
// A bright core, a soft halo, and four faint diffraction spikes.
const FRAG = `
precision highp float;

uniform vec3 uStarColor;   // NOTE: not "uTint" — p5 reserves that name

varying vec2  vCorner;
varying float vTwinkle;

void main() {
  float d = length(vCorner);              // 0 at centre, ~1.4 at a corner

  float core  = 1.0 - smoothstep(0.0, 0.22, d);     // hard bright centre
  float halo  = exp(-d * d * 5.0) * 0.55;            // soft glow
  float spike = pow(max(0.0, 1.0 - abs(vCorner.x) * 9.0), 2.0)
              + pow(max(0.0, 1.0 - abs(vCorner.y) * 9.0), 2.0);
  spike *= max(0.0, 1.0 - d) * 0.45;                // spikes fade outward

  float a = (core + halo + spike) * vTwinkle;
  a = clamp(a, 0.0, 1.0);

  vec3 col = mix(uStarColor, vec3(1.0), core);      // white-hot centre
  gl_FragColor = vec4(col * a, a);                   // premultiplied alpha
}
`;

// --- build the sky -------------------------------------------------------
function setup() {
  createCanvas(600, 600, WEBGL);
  if (!checkHelpers()) return;     // says exactly what is missing, then stops

  glowShader = createShader(VERT, FRAG);

  setConstellationsPositions();   // gives every star a .pos on the dome
  setStarsNames();

  starQuads   = buildStarBillboards();
  figureLines = buildConstellationsLinesDefaultGeometry();
}

// The helper files are added by the Sketch menu. If one is missing, p5's own
// error points at the wrong file, so check here and say what to do.
function checkHelpers() {
  const needed = {
    'helpers/skyTransforms.js (Sketch ▸ Add Helpers… ▸ Sky math & transforms)':
      ['lockStarsToSky', 'applyGeoLock'],
    'helpers/skyDraw.js (Sketch ▸ Add Helpers… ▸ Star & constellation drawing)':
      ['setConstellationsPositions', 'setStarsNames', 'flattenStars', 'buildConstellationsLinesDefaultGeometry'],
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

// Six vertices per star (two triangles), all at the star's position, each
// tagged with its corner and the star's random seed. The vertex shader does
// the rest.
function buildStarBillboards() {
  const corners = [[-1, -1], [1, -1], [1, 1],   [-1, -1], [1, 1], [-1, 1]];
  const stars = flattenStars(constellations);

  return buildGeometry(() => {
    for (const star of stars) {
      const seed = seedFromName(star.name || '');
      beginShape(TRIANGLES);
      for (const [cx, cy] of corners) {
        vertexProperty('aCorner', [cx, cy]);
        vertexProperty('aSeed', seed);
        vertex(star.pos.x, star.pos.y, star.pos.z);
      }
      endShape();
    }
  });
}

// A stable "random" number from the star's name, so the twinkle pattern is
// the same every run and on every phone.
function seedFromName(name) {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

// --- draw ----------------------------------------------------------------
function draw() {
  background(5, 8, 20);      // preview only: removed automatically in AR
  orbitControl();            // preview only: removed automatically in AR
  if (!starQuads) return;    // helpers were missing; the message is in the console

  push();
  lockStarsToSky();          // aim the dome at the real sky (planetarium in preview)

  // the figure lines, drawn with p5's normal shader
  noFill();
  stroke(90, 130, 200, 140);
  strokeWeight(2);
  model(figureLines);

  // the glowing stars, drawn with our shader, added onto whatever is behind
  fill(255);                 // IMPORTANT: noFill() above would skip the stars entirely
  noStroke();
  blendMode(ADD);
  shader(glowShader);
  glowShader.setUniform('uTime', millis() / 1000 * TWINKLE_SPEED);
  glowShader.setUniform('uSize', GLOW_SIZE);
  glowShader.setUniform('uStarColor', STAR_TINT);
  model(starQuads);
  resetShader();
  blendMode(BLEND);

  pop();
}
