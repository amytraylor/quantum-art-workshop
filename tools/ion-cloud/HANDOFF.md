> Written before this repository existed, so its paths are the old ones. The shared files (`ioncloud-score.js`, `ion-save.js`, `lame.js`, `worklet.js`, `sphere-sound.js`, three.js) are now in `shared/`, and the relay is in `relay/`.

# Ion Cloud — handoff notes

As of 2026-12-24. Context: Amy's ion-trap sonification project. Greg suggested computing eigenvectors and
eigenvalues of traps with thousands of ions to get enough complexity for music. This session surveyed the
existing Eigensound tools, computed Coulomb-crystal normal modes, and built an interactive web instrument.

## Where everything lives

| Thing | Where | Notes |
| --- | --- | --- |
| Ion Cloud web app (live) | https://claude.ai/artifact/F5ZPnwP5Dx9ikUSyDV3TbY | artifact slug `7202e112-e2f0-4ee0-98a9-03248b53b48b`, private to the owner until shared from its page |
| App source | artifact files: `index.html`, `css/site.css`, `js/*.js`, `vendor/*`, `data/*.json`, `chuck/*` | a Claude in another chat reads them with the artifact tools (`list_files`, `read_file`); the owner can download from the artifact page |
| Python pipeline | artifact files under `src/`: `ion_crystal.py`, `export_crystals.py`, `ion_scale.py`, `named_modes.py`, `tap_crystal.py` | copies of the session's scripts; see "Rebuilding" |
| Eigensound survey | artifact file `src/eigensound-survey.md` | what the existing Eigensound repo does and does not do |
| This document | artifact file `HANDOFF.md`, and a Claude Doc of the same content | |
| Original chat | https://claude.ai/code/session_013bZt6FKR2n8zf94BskURrw | the cloud container that held the working files is temporary; nothing outside the artifact and the doc survives |

## What the app does

Ion Cloud is a three.js point cloud of a real Coulomb crystal (ions in a harmonic trap, energy minimised, Hessian
diagonalised offline). Tapping an ion applies a velocity kick, which is projected onto the normal modes. Each mode
rings as a decaying sine at its frequency through an AudioWorklet modal bank, heard in stereo at two "ear" ions,
while the mode shapes move the dots. Features: five crystals (sphere 500, pancake 500, zigzag needle 500,
sphere 1000, 30-ion linear chain as the James reference), pitch mapping f = f0 * omega^gamma, decay tau with a
frequency-dependent exponent delta, kick direction, microphone choice, sweep (strum) mode, rain (random taps),
named-mode buttons (centre of mass, stretch, Egyptian, rocking, breathing, quadrupole), spectrum strip,
load readout, and a recorder that exports a text score replayable in the page or by a ChucK script.

## Rebuilding the data and republishing

1. Physics: `src/ion_crystal.py` (equilibrium by L-BFGS, dense Hessian, `numpy.linalg.eigh`). Units: in-plane
   trap frequency = 1; beta = (omega_z / omega_xy)^2. 1000 ions: about 25 s to minimise, 2 s to diagonalise.
2. Export: `python3 export_crystals.py [names]` builds the crystals listed in its `CRYSTALS` table and writes
   `ioncloud/data/<name>.json` plus `index.json`. Each file is base64 of: uint32 header length, JSON header
   (`name, N, beta, omega_min, omega_max, zero_modes, extent, aspect_z`), float32 pos[N*3] (scaled so max radius = 1),
   float32 omega[3N], float32 colscale[3N], int8 V[3N*3N] row-major (`V[row*3N+p] * colscale[p] / 127` is
   eigenvector p, component row). JSON rather than .bin because the artifact host serves unknown extensions as
   downloads, which shared viewers cannot fetch.
3. To add a crystal: add `(name, N, beta)` to `CRYSTALS`, run the export, add an `<option value="name">` in
   `index.html`. Keep 3N*3N bytes in mind: 1000 ions is 9 MB raw, 12 MB as JSON; 2000 ions would be 48 MB,
   over the artifact limit, so beyond that store fewer modes or quantise further.
4. Test locally: `cd ioncloud && python3 -m http.server 8765`, open `index.html`. Headless tests used
   Playwright with `--autoplay-policy=no-user-gesture-required`. ChucK replay was verified with
   `chuck --silent` on an exported score (ChucK 1.5.2 from apt).
5. Republish: `publish_files` with the artifact slug and the live `base_version` from `get_artifact`; files not
   listed are kept. three.js 0.160 and OrbitControls are vendored (no CDN).

## Audio engine details (js/worklet.js, js/synth.js)

- Per tap: a_p = v_p . kick (3 rows of V); microphone weight per mode = v_p . ear direction at each ear ion;
  gains gL = a * micL, gR = a * micR; top K modes by |gL|+|gR| (K slider, default 384); frequency
  f = f0 * omega^gamma clamped 20 Hz to 0.45 fs; rate = (1/tau) * (omega/omega_max)^delta.
- Loudness normalised per tap to RMS 0.35, with the coherent onset peak capped at 2.5 before a tanh soft clip.
- Worklet: one complex rotation per mode per sample; modes sorted by lifetime and culled when under 1e-5;
  global oscillator budget (start 2400, adapts to measured load between 256 and 3200); oldest voice fades over one
  block when a new tap would exceed it; 2 ms attack ramp; exceptions clear voices instead of killing the processor.
- Visual ripple: top min(K, 160000/N) modes per voice, animated at omega * 2*pi*0.6 rad/s with the audio tau.

## Performance score format and ChucK

Text, whitespace separated. Header `IONCLOUD 1`, then `crystal N beta f0 gamma tau delta`, then the number of
events, then per event `t kind ion K` followed by K lines `freq_hz rate_per_s gainL gainR`, loudest first.
`kind` is `tap` or `named:<pattern>`; ion is -1 for named patterns. Save as `performance.txt` beside
`chuck/ioncloud_replay.ck`; run `chuck ioncloud_replay.ck` or `chuck ioncloud_replay.ck:file.txt:64` to cap modes.
The script makes a SinOsc bank per event with per-mode exponential decay at a 2 ms control rate, stereo gains,
a Dyno limiter per channel, and exits when the last ring dies. Export is clipboard-only (the page cannot save
files); recordings exist only in the open page.

## Physics results worth keeping

- James (1998) chain ladder, omega_p / omega_z: 1, 1.732, 2.408, 3.051, 3.670, 4.272. Centre of mass and
  stretch are exact for all N; higher rungs drift up with N (mode 3 by 13 cents from N=3 to 50, modes 8+ by 42).
  As a microtonal scale the chains are nested: N ions is N-1 ions plus one note on top; N-dependence lives in beats.
- Transverse chain modes: omega_t^2 = alpha^2 - (mu_axial - 1)/2 with alpha = omega_x/omega_z. Spectrum inverted,
  centre of mass on top; lowest mode goes soft at the zigzag transition (alpha_c = 3.366 for N=7).
- 3D crystals (1000 ions): band from near 0 to the breathing mode at sqrt(3) omega_0 in a sphere, about 6700 cents;
  about 830 distinguishable pitches at 5-cent resolution out of 3000 modes. Centre of mass exactly at the trap
  frequencies; breathing u = r exact at 1.732; quadrupole family (5 modes) at 1.095 = sqrt(6/5), Dubin's l=2
  cold-fluid value; the chain's Egyptian pattern has no single counterpart in a sphere.
- The 500-ion needle at beta = 0.02 is a zigzag helix, not a chain: its axial ladder is softer than James's
  (stretch 1.56 instead of 1.73, Egyptian 2.04 instead of 2.41). The 30-ion chain at beta = 0.0025 is linear.
- Planar 500-ion crystal has 34 modes localised on the rim near 2.6 omega_0; the sphere has almost none.
- Excitation location is timbre: centre vs edge vs sideways taps excite 230 to 480 effective modes at different
  mean pitches.
- Eigensound (sandner-art/VST-Eigensound-Lite, Apache 2.0 code, CC BY-SA text): no solver, 6x6 matrices via
  math.js, Lite uses closed-form levels; its Hermitian toggle zeroes the imaginary parts the pitch mapping uses.

## Spectrum strip interaction and low-end lift (added 2026-12-29)

- The strip is interactive: hover names the nearest mode; click auditions that single mode (`exciteMode(p)`:
  a = e_p, so the mode shape animates and its sine plays); drag sets a mode window [omega_lo, omega_hi] that
  `excite()` applies to every later tap, strum, rain tap and named-mode kick; double-click or Esc clears it.
- Low-end lift slider: after normalisation, each mode below 1 kHz is multiplied by min(6, (1000/f)^lift),
  default lift 0.5. Volume slider now goes to 200% (drives the tanh soft clip). Recordings store lifted gains.

## Drawing feature, step 1: pointer trail (added 2026-12-29)

- `js/trail.js`: a full-screen quad rendered after the main scene (autoClear off, additive blending) with a GLSL
  fragment shader. Up to 64 timed pointer points go in as a `vec3` uniform array (x, y in device pixels, t in s);
  per pixel the shader takes the distance to each segment, interpolates the time along it, and lights a soft glow
  exp(-d²/w²)·exp(-age/fade) plus a bright core; colour runs gold (fresh) to blue (old). fade 1.8 s, width 14 px.
- Wiring in main.js: `trail.begin` on pointerdown, `trail.add` on pointermove with the primary button, `trail.end`
  on pointerup/pointercancel on window, `trail.render()` after `renderer.render`. The trail draws during any press
  (orbit drags included); later steps of the drawing feature will give it a mode and make the stroke do something.
- Strokes are recorded: `recorder.stroke(phase, x, y)` stores each press as `{pts: [[t, x/w, y/h], ...], end}` in
  canvas fractions; single-point presses (plain taps) are dropped. Replay here schedules `trail.begin/add/end` at
  the recorded times alongside the audio events, so a replay redraws the strokes. Each point carries a stroke-start
  flag that the shader uses to skip the segment between consecutive strokes.
- IONCLOUD 2 (2026-12-31), for the collective sphere, where each plate rebuilds only the ions a recording used:
      IONCLOUD 2
      <crystal> <N> <beta> <f0> <gamma> <tau> <delta> <lift>
      FRAME crystal-z-up unit=max-radius
      CAMERA <px py pz> <tx ty tz> <ux uy uz> <fovDeg> <aspect>       camera at the start of the recording
      EARS <ionL> <ionR>                                               -1 -1 when the mic was the tapped ion
      IONS <n>  then  <index> <x> <y> <z>                              used ions: taps, ears, stroke hits, and for a
                                                                       named kick the 24 ions it moves most (Amy's cap)
      <nEvents>  then  <t> <kind> <ion> <kx> <ky> <kz> <K>  + K mode lines as before
      STROKES ... each point  <t> <u> <v> <x> <y> <z> <ion>            x y z = pointer ray on the view plane through the
                                                                       crystal centre; ion = nearest under pointer or -1
      MOTION <nEvents>  then per event  <event> <m>  and m lines  <freq> <dx dy dz> x n   (16 modes, ions in IONS order)
  `js/ioncloud-score.js` parses v1 and v2 (parseScore, motionAt, crystalToHost: crystal z -> host Y as [x, z, -y]).
  The ChucK script plays both versions and skips the blocks sound does not need. Recording stops if the crystal
  is changed mid-recording; MOTION and IONS are written only when the current crystal is the recorded one.
  A v2 example is chuck/example_performance_v2.txt (2 events, 32 ions, 41 KB at 64 modes per event).
- Score format v1: strokes follow the events as an optional block, so an older reader that stops after the events
  still works:
      STROKES <nStrokes>
      <t end seconds> <nPoints>                 per stroke
      <t seconds> <x> <y>                       nPoints lines, x and y as fractions of the canvas, y down
- ChucK: the script now reads all events into memory, then the STROKES block if present, and sporks one shred per
  stroke alongside the rings. ChucK cannot draw, so strokes are replayed in time as OSC to localhost:
  /ioncloud/stroke/begin (i index, f t, f x, f y), /ioncloud/stroke/point (same), /ioncloud/stroke/end (i, f t).
  Third script argument is the OSC port (default 6449, 0 disables). Verified with a UDP listener: 5 messages for
  the example stroke. Inner arrays must be allocated with `new float[n] @=> arr[k]`; `.size()` on a row of a
  `float a[n][0]` array null-pointers in ChucK 1.5.2.

## Getting recordings to the collective sphere (added 2026-12-31)

- Per-student link: the host mints `index.html?work=cc1-07&class=cc1&crystal=sphere&f0=220&gamma=1&tau=3&delta=0&lift=0.5&sphere=http://host:8787`.
  `LINK` in main.js parses it; link settings override the saved snapshot so every student records on the class
  trap; the score gets a `WORK <id> <class>` line after the header (reader: `score.work`; ChucK skips it).
- Send section in the panel: Share as file (Web Share with a File, falls back to text, then to copy) and Send to
  sphere (POST JSON {work, class, crystal, score} to `<sphere>/score`). Status shows the relay's count.
- `relay/ioncloud-relay.mjs`: zero-dependency Node server. POST /score stores works/<class>/<work>/score.txt and
  updates works/index.json as a sphere-works/1 manifest fragment with kind "ion-score"; GET /events is
  server-sent events ("score" per arrival); GET /scores returns the index; GET /works/... serves files;
  `--serve <dir>` also serves the Ion Cloud page, which is the workshop setup: phones open the laptop's http
  address, so there is no https-to-http block. Tested: curl, SSE, Playwright send through the relay, ChucK on
  the stored file.
- Mixed content: the artifact page is https; a plain-http relay on another machine is refused by browsers.
  Options: serve Ion Cloud from the relay (above), localhost (allowed), or give the relay https.
- Host side: EventSource(`<relay>/events`), then fetch the entry and parseScore it; or load works/index.json at
  start like any manifest.

## Sphere sound engine (added 2026-12-31)

- `sphere/sphere-sound.js`: the sound half of the collective sphere, built on the modal-bank worklet. API:
  `SphereSound.start(opts)` (owns the AudioContext; call from a click), `setPlate(classId, {N, alpha, f0, tau})`
  (solves the class chain in JS: Newton equilibrium, Jacobi eigensolver, James's transverse formula; alpha
  defaults to 1.3 × alpha_c), `addWork(work)` → io {ctx, out (mono), outL, outR, clock()}, `tone(id, {ion, level,
  set})` ion-mode tone re-kicked every ~4 s with jitter and a few cents of per-work detune, `playScore(id, text,
  {loop})` plays an IONCLOUD recording through the work's own bank keeping its L/R, `setListener({position,
  forward, up})`, `place([{id, xyz, speed, gain}])`, `solo`, `mute`, `setAir`, `setRoom`, `setMaster`, `stats()`, `stop()`.
- Placement: two PannerNodes per work (left and right of the position, a plate's width apart, perpendicular to
  the line of sight) so a stereo recording keeps its image while being placed; the `hrtfCount` works nearest the
  gaze (rank = 1 − forward·dir + 0.25·dist) use HRTF, the rest equalpower; per-bank oscillator budget 512 near,
  128 far (new `budget` message in worklet.js). Air: shared noise → per-work bandpass → gain following
  speed^1.5. Room: one convolver with a synthetic 1.6 s tail, 0.35 send per work. Loudness matching every 300 ms
  toward RMS 0.1 at the work bus, slew 0.15, clamp 0.25–4, silent works untouched. Master: compressor (−12 dB,
  12:1) then tanh.
- `sphere/index.html`: test page. 16 tones on a ring for a 16-ion class, drag to turn, WASD to walk, click to
  solo, shift-click to mute, buttons to add a mono p5-style work and to loop the example recording on work 5.
  Measured headless: 16 banks, 375–1300 oscillators, worst bank 2–5 % of the audio thread, master peak 0.69.
  `window.sphereSound` is exposed for the console.
- Not yet: ambisonic output for the dome; WebChucK for ChucK works; a per-work oscillator cap for p5 works
  (they are the student's own nodes and cannot be capped from here).

## Open threads and ideas

- A crystal solver in the page (WASM eigh) so the trap anisotropy becomes a live knob; currently offline only.
- Thousands of ions: fewer stored modes (e.g. the 1024 most participating) or int4 quantisation.
- Microphone placement as a performance parameter; more than two ears; listening to a region rather than an ion.
- Mode-shape driven spatialisation, participation ratio as a filter, time-varying excitation paths.
- Metastable crystals: same N and trap from different seeds give different spectra (seed argument in `crystal()`).
- Score format could carry mode indices too, so a replayer with the crystal data can animate.
- Known limits: export via clipboard only; recordings lost on reload; audio starts on first click; the
  1000-ion file takes a few seconds to load.
- Speakers: default f0 is 220 Hz because small speakers reproduce little under 200 Hz (the sphere's band at
  110 Hz topped out at 190 Hz). On iOS a looping silent <audio> element is played on the first gesture so the
  page counts as media playback and the ringer mute switch does not silence Web Audio on the speaker; the
  AudioContext is resumed on every gesture and on tab return. Not verified on a real iPhone in the session.
