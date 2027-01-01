/* ============================================================================
 *  AstroTour[AR] · Singing Stars, the short version
 * ----------------------------------------------------------------------------
 *  The constellation you look at glows warm and sings. Everything hard lives
 *  in two helper files; this sketch just calls them.
 *
 *  Setup (once):
 *   1. Sketch ▸ Add Constellations…  — tick several.
 *   2. In the file sidebar, create helpers/twinkle.js and helpers/starSynth.js
 *      and paste the two helper files into them.
 *   3. In index.html, add these two lines AFTER the skyDraw.js line and
 *      BEFORE the sketch.js line:
 *        <script src="helpers/twinkle.js"></script>
 *        <script src="helpers/starSynth.js"></script>
 *
 *  Press Run. Click or tap the sketch to start the sound; again to pause.
 *  In the preview, drag to look around. In AR, just turn.
 * ============================================================================
 */

let figureLines;

function setup() {
  createCanvas(600, 600, WEBGL);

  twinkleStars({ glowSize: 40 });        // the shader stars
  singingStars({ volume: 0.8 });         // the sound engine (a tap starts it)

  figureLines = buildConstellationsLinesDefaultGeometry();
  lookAtConstellation('Cygnus');         // preview only: start by looking here
}

function draw() {
  background(5, 8, 20);      // preview only: removed automatically in AR
  orbitControl();            // preview only: removed automatically in AR
  dimSky(0.6);               // darken the camera view so the stars stand out

  push();
  lockStarsToSky();                      // aim the dome at the real sky

  let looking = focusedConstellation();  // the figure nearest the screen centre

  noFill();
  stroke(90, 130, 200, 140);
  strokeWeight(2);
  model(figureLines);

  drawTwinkleStars(looking);             // the named one glows warm and larger
  singConstellation(looking);            // and sings
  pop();
}
