# AstroTour[AR] helpers: twinkle.js and starSynth.js

Two drop-in helper files for the AstroTour[AR] editor (xr.stemarts.com), in the same style as the
platform's own `helpers/skyTransforms.js` and `helpers/skyDraw.js`. They turn the "Twinkling Stars"
and "Singing Stars" sketches into a few lines a beginner can write.

## What they add

`helpers/twinkle.js`

| Call | What it does |
|---|---|
| `twinkleStars(options)` | Once in `setup()`. Bakes every star you added into one shader-drawn geometry. Options: `glowSize` (40), `speed` (0.9), `tint`, `focusTint`, `holdMs` (2500). |
| `drawTwinkleStars(name)` | In `draw()`, inside the `lockStarsToSky()` frame. Draws the stars; the named constellation glows warm and a third larger. Pass `null` for no highlight. |
| `dimSky(amount)` | At the top of `draw()`. A translucent black sheet over the camera view, 0 to 1. Survives the trip to the phone (unlike `background()`). |
| `focusedConstellation()` | Inside the frame. The constellation nearest the screen centre, with hysteresis so it does not flicker. Returns a name or `null`. |
| `lookAtConstellation(name)` | Preview only: points the camera there and widens the lens. Does nothing in AR. |
| `starSeed(name)`, `twinkleValue(seed, t)`, `constellationGroups()`, `starScreenPosition(star)`, `focusedConstellationScore()` | Building blocks other helpers and advanced sketches can use. |

If the phone's graphics chip rejects the shader, the stars are drawn as plain boxes and a message
is printed. Nothing goes blank.

`helpers/starSynth.js` (needs twinkle.js listed before it)

| Call | What it does |
|---|---|
| `singingStars(options)` | Once in `setup()`. Loads the ChucK engine (WebChucK from a CDN). Options: `voices` (8), `volume` (0.8), `baseRootHz` (130.81), `chordSecondsMin` (12), `chordSecondsMax` (20), `twinkleSpeed` (0.9, keep equal to twinkle's `speed`), `tapToToggle` (true), `engine` (`'auto'`, `'chuck'`, `'webaudio'`), `engineUrl`. |
| `singConstellation(name)` | In `draw()`, inside the frame, after `drawTwinkleStars`. The named constellation's stars sing; each constellation has its own key, chord cycle and pace. |
| `startSinging()`, `pauseSinging()`, `toggleSinging()`, `singingState()` | Manual control, if you turn `tapToToggle` off. |

If ChucK cannot load (old phone, blocked CDN), the same piece plays on the browser's built-in
oscillators. A message says which engine is in use. Sound always needs one tap first.

## Installing in a sketch

1. Sketch ▸ Add Constellations… and tick several.
2. In the file sidebar, open the `helpers` folder's menu, Create file, name it `twinkle.js`, paste
   the contents of `helpers/twinkle.js`. Repeat for `starSynth.js`.
   Watch where the editor puts the new file: it goes into whichever folder is currently
   selected, so check the sidebar and use the matching path in the next step.
3. In `index.html`, after the `skyDraw.js` script tag and before `sketch.js`, add:

```html
<script src="helpers/twinkle.js"></script>
<script src="helpers/starSynth.js"></script>
```

   If the files landed somewhere else (for example inside `constellations/`), use that path
   instead. A wrong path shows up as `"twinkleStars" is not defined` when you press Run.

4. Replace `sketch.js` with the example in this folder, press Run, then Save and press AR.

## Keeping a sketch on a phone

The QR code the AR button shows is a link of the form `https://stemarts-ar-viewer.web.app/?s=<id>`.
That id belongs to the sketch for good, and the phone always loads whatever was last published with
Run. So a student can bookmark the link, or use the browser's Add to Home Screen, and reopen the
piece whenever they like. It needs an internet connection each time (the viewer, p5 and the sound
engine are downloaded, and the sketch is read from the server); there is no offline mode without
changes to the viewer's hosting.

## Notes for phones

- Phone speakers lose everything below about 200 Hz and are effectively mono, so the bass and the
  left-right placement only exist on headphones. Raise `baseRootHz` to 261.63 for speakers.
- iPhones: the ringer switch is handled; a phone call or the lock screen pauses the sound and the
  next tap resumes it.
- The ChucK engine is a few megabytes from a CDN on each load; a network that blocks CDNs gets the
  Web Audio fallback automatically.
