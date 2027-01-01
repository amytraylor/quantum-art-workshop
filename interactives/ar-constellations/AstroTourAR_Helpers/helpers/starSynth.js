// starSynth.js — the constellation you look at sings.
//
// AstroTour[AR] helper. Needs helpers/twinkle.js (for starSeed, twinkleValue,
// constellationGroups, starScreenPosition). Add to index.html AFTER
// twinkle.js and BEFORE sketch.js:
//     <script src="helpers/starSynth.js"></script>
//
// In your sketch:
//     function setup() {
//       createCanvas(600, 600, WEBGL);
//       twinkleStars();
//       singingStars();                  // loads the sound engine; a tap starts it
//     }
//     function draw() {
//       push();
//       lockStarsToSky();
//       let looking = focusedConstellation();
//       drawTwinkleStars(looking);
//       singConstellation(looking);      // inside the same frame as the stars
//       pop();
//     }
//
// Each constellation gets its own key, chord cycle and pace (from its name,
// so it is the same on every phone). Each star is a slow synth pad whose
// level and tone follow its twinkle; a star that flares rings a bell. Voices
// are panned to where the star is on screen and muffled when it is behind
// you. CLICK or TAP starts the sound; the next tap pauses it.
//
// The engine is ChucK (WebChucK, fetched from a CDN). If the phone cannot
// run it, the same piece plays on the browser's built-in oscillators, so
// there is always sound. A message says which engine is in use.
//
// Options for singingStars({...}): voices (8), volume (0.8), baseRootHz
// (130.81), chordSecondsMin (12), chordSecondsMax (20), twinkleSpeed (0.9,
// keep equal to twinkleStars' speed), tapToToggle (true), engine
// ('auto' | 'chuck' | 'webaudio'), engineUrl.
(function () {
  function p5ctx() { return window.__stemartsP5 || window; }
  function say(msg) { console.log('starSynth.js: ' + msg); }

  var MAXV = 8;
  var opts = { voices: 8, volume: 0.8, baseRootHz: 130.81, chordSecondsMin: 12, chordSecondsMax: 20,
               twinkleSpeed: 0.9, tapToToggle: true, engine: 'auto',
               engineUrl: 'https://cdn.jsdelivr.net/npm/webchuck/+esm' };

  // four chord cycles, each 6 chords of 5 tones (semitones above the root)
  var CYCLES = [
    [[0, 7, 11, 14, 19], [-4, 3, 7, 10, 14], [5, 12, 16, 19, 23], [7, 14, 17, 19, 24], [-3, 4, 7, 11, 14], [5, 9, 12, 16, 19]],
    [[0, 7, 11, 18, 21], [2, 9, 14, 18, 21], [0, 7, 11, 14, 18], [-5, 2, 7, 11, 14], [0, 4, 7, 11, 18], [2, 7, 11, 14, 21]],
    [[0, 7, 10, 14, 17], [-2, 5, 10, 12, 17], [3, 10, 14, 17, 22], [-4, 3, 7, 10, 15], [0, 7, 10, 15, 19], [-2, 5, 8, 12, 17]],
    [[0, 7, 10, 16, 19], [-2, 5, 9, 12, 17], [-4, 3, 8, 12, 15], [0, 5, 10, 14, 17], [3, 10, 14, 17, 22], [-2, 5, 10, 14, 17]]
  ];
  var MOODS = ['bright major', 'lydian shimmer', 'minor dusk', 'mixolydian warm'];
  var KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

  var CHUCK_CODE = [
    'global Event start;',
    'global float seeds[8];',
    'global float pans[8];',
    'global float behind[8];',
    'global int   nVoices;',
    'global float speedMul;',
    'global float tOffset;',
    'global float rootHz;',
    'global float chordSeconds;',
    'global int   cycleIndex;',
    'global float focusWeight;',
    'start => now;',
    '[ [ [0, 7, 11, 14, 19], [-4, 3, 7, 10, 14], [5, 12, 16, 19, 23], [7, 14, 17, 19, 24], [-3, 4, 7, 11, 14], [5, 9, 12, 16, 19] ],',
    '  [ [0, 7, 11, 18, 21], [2, 9, 14, 18, 21], [0, 7, 11, 14, 18], [-5, 2, 7, 11, 14], [0, 4, 7, 11, 18], [2, 7, 11, 14, 21] ],',
    '  [ [0, 7, 10, 14, 17], [-2, 5, 10, 12, 17], [3, 10, 14, 17, 22], [-4, 3, 7, 10, 15], [0, 7, 10, 15, 19], [-2, 5, 8, 12, 17] ],',
    '  [ [0, 7, 10, 16, 19], [-2, 5, 9, 12, 17], [-4, 3, 8, 12, 15], [0, 5, 10, 14, 17], [3, 10, 14, 17, 22], [-2, 5, 10, 14, 17] ] ]',
    '@=> int cycles[][][];',
    'cycles.size() => int nCycles;',
    '0 => int chordIndex;',
    'fun float semisToHz(float semis) { return rootHz * Math.pow(2.0, semis / 12.0); }',
    'fun int[] currentChord() { cycleIndex % nCycles => int c; return cycles[c][chordIndex % cycles[c].size()]; }',
    'fun float voiceTarget(int i) { currentChord() @=> int tones[]; tones[i % tones.size()] + 12 * (i / tones.size()) => int semis; return semisToHz(semis); }',
    'NRev revL => dac.left;',
    'NRev revR => dac.right;',
    '0.32 => revL.mix => revR.mix;',
    'fun void pad(int i) {',
    '  SawOsc s1 => LPF lp => ADSR env => Gain g => Pan2 p;',
    '  SawOsc s2 => lp;',
    '  p.left => revL; p.right => revR;',
    '  0.5 => s1.gain => s2.gain;',
    '  2.0 => lp.Q;',
    '  env.set(4.0::second, 2.0::second, 0.8, 5.0::second);',
    '  0.0 => g.gain;',
    '  voiceTarget(i) => float freq;',
    '  freq => float target;',
    '  0.0 => float lastTw;',
    '  0.0 => float level;',
    '  env.keyOn();',
    '  while (true) {',
    '    seeds[i] => float seed;',
    '    1.0 + 2.0 * seed => float speed;',
    '    seed * 6.2831853 => float phase;',
    '    1.0 + 0.004 * (0.5 + seed) => float detune;',
    '    (now / second + tOffset) * speedMul => float t;',
    '    0.65 + 0.35 * Math.sin(t * speed + phase) + 0.10 * Math.sin(t * speed * 3.7 + phase * 2.0) => float tw;',
    '    Math.max(0.0, tw) => tw;',
    '    voiceTarget(i) => target;',
    '    freq + (target - freq) * 0.008 => freq;',
    '    freq => s1.freq;',
    '    freq * detune => s2.freq;',
    '    behind[i] => float b;',
    '    1.0 => float active;',
    '    if (i >= nVoices) 0.0 => active;',
    '    (350.0 + 2400.0 * tw * tw) * (1.0 - 0.75 * b) => lp.freq;',
    '    (0.035 + 0.09 * tw * tw) * (1.0 - 0.6 * b) * active * focusWeight => float want;',
    '    level + (want - level) * 0.03 => level;',
    '    level => g.gain;',
    '    pans[i] => p.pan;',
    '    if (active > 0.5 && tw > 0.97 && lastTw <= 0.97) spork ~ bell(target * 4.0, pans[i], b, 0.09);',
    '    tw => lastTw;',
    '    20::ms => now;',
    '  }',
    '}',
    'fun void bell(float hz, float pan, float b, float vol) {',
    '  SinOsc m => SinOsc c => ADSR env => Pan2 p;',
    '  2 => c.sync;',
    '  p.left => revL; p.right => revR;',
    '  hz => c.freq; hz * 3.01 => m.freq; hz * 0.6 => m.gain;',
    '  vol * (1.0 - 0.6 * b) => env.gain;',
    '  pan => p.pan;',
    '  env.set(5::ms, 400::ms, 0.25, 2.5::second);',
    '  env.keyOn(); 500::ms => now; env.keyOff(); 3::second => now;',
    '}',
    'fun void bass() {',
    '  SawOsc s => LPF lp => ADSR env => Gain g => dac;',
    '  SinOsc sub => g;',
    '  0.5 => s.gain; 0.6 => sub.gain; 420.0 => lp.freq; 1.0 => lp.Q;',
    '  env.set(4::second, 1::second, 0.9, 5::second);',
    '  0.07 => g.gain;',
    '  semisToHz(currentChord()[0] - 12) => float freq;',
    '  env.keyOn();',
    '  while (true) {',
    '    semisToHz(currentChord()[0] - 12) => float target;',
    '    freq + (target - freq) * 0.006 => freq;',
    '    freq => s.freq; freq * 0.5 => sub.freq;',
    '    420.0 + 180.0 * Math.sin(now / second * 0.1) => lp.freq;',
    '    20::ms => now;',
    '  }',
    '}',
    'fun void conductor() { while (true) { chordSeconds::second => now; chordIndex + 1 => chordIndex; } }',
    'for (0 => int i; i < 8; i++) spork ~ pad(i);',
    'spork ~ bass();',
    'spork ~ conductor();',
    'while (true) 1::second => now;'
  ].join('\n');

  var S = { state: 'off', engine: null, ctx: null, chuck: null, master: null, wa: null,
            focusName: null, singers: [], lastSend: 0, lastTap: 0, t0: 0 };

  // ---- the music of a constellation, from its name ------------------------------------
  function musicFor(name) {
    var seed = window.starSeed(name);
    var semis = Math.floor(seed * 12);
    var cycle = Math.floor((seed * 97) % 4);
    var chordSeconds = opts.chordSecondsMin + ((seed * 31) % 1) * (opts.chordSecondsMax - opts.chordSecondsMin);
    return { rootHz: opts.baseRootHz * Math.pow(2, semis / 12), cycle: cycle, chordSeconds: chordSeconds,
             describe: KEYS[semis] + ' ' + MOODS[cycle] + ', a chord every ' + chordSeconds.toFixed(0) + ' s' };
  }

  function padTo(arr) { var out = arr.slice(0, MAXV); while (out.length < MAXV) out.push(0); return out; }

  // Send a global float array to ChucK one element at a time, only the
  // elements that changed. WebChucK's setFloatArray works but throws a
  // harmless "_free is not a function" error on every call; this path does not.
  var sent = {};
  function sendArray(name, arr) {
    var last = sent[name] || (sent[name] = []);
    for (var i = 0; i < MAXV; i++) {
      var v = i < arr.length ? arr[i] : 0;
      if (last[i] !== v) { S.chuck.setFloatArrayValue(name, i, v); last[i] = v; }
    }
  }

  // ---- public: set up --------------------------------------------------------------
  window.singingStars = function (options) {
    if (options) Object.keys(options).forEach(function (k) { opts[k] = options[k]; });
    if (typeof window.starSeed !== 'function' || typeof window.constellationGroups !== 'function') {
      say('helpers/twinkle.js is missing or must be listed before starSynth.js in index.html.');
      return S;
    }
    S.state = 'loading';
    load();
    if (opts.tapToToggle) window.addEventListener('pointerup', onTap);
    return S;
  };

  window.startSinging = function () { if (S.state === 'ready') start(); else if (S.state === 'paused') resume(); };
  window.pauseSinging = function () { if (S.state === 'playing') pause(); };
  window.toggleSinging = function () { if (S.state === 'playing') pause(); else window.startSinging(); };
  window.singingState = function () { return S.state; };
  window.singingDebug = function () { return S; };   // for poking at it from the console

  function onTap() {
    var t = Date.now();
    if (t - S.lastTap < 500) return;    // the AR viewer's double-tap counts once
    S.lastTap = t;
    window.toggleSinging();
  }

  // ---- engine loading, with fallback -------------------------------------------------
  async function load() {
    var want = opts.engine;
    if (want !== 'webaudio') {
      try {
        if (!window.AudioWorklet) throw new Error('no AudioWorklet');
        var mod = await import(opts.engineUrl);
        S.ctx = new (window.AudioContext || window.webkitAudioContext)();
        S.chuck = await mod.Chuck.init([], S.ctx, 2);
        S.chuck.disconnect();
        S.master = S.ctx.createGain();
        S.master.gain.value = 0;
        S.chuck.connect(S.master);
        S.master.connect(S.ctx.destination);
        S.engine = 'chuck';
      } catch (e) {
        if (want === 'chuck') { S.state = 'error'; say('ChucK could not load: ' + e); return; }
        say('ChucK unavailable (' + e + '); using the built-in Web Audio voices instead.');
        S.chuck = null;
      }
    }
    if (!S.engine) {
      try {
        S.ctx = S.ctx || new (window.AudioContext || window.webkitAudioContext)();
        S.master = S.ctx.createGain();
        S.master.gain.value = 0;
        S.master.connect(S.ctx.destination);
        S.engine = 'webaudio';
      } catch (e) { S.state = 'error'; say('no audio available: ' + e); return; }
    }
    S.state = 'ready';
    say('ready (' + S.engine + '). Click or tap the sketch to start the sound; again to pause.');
  }

  function fadeMaster(level, seconds) {
    var t = S.ctx.currentTime;
    S.master.gain.cancelScheduledValues(t);
    S.master.gain.setValueAtTime(S.master.gain.value, t);
    S.master.gain.linearRampToValueAtTime(level, t + seconds);
  }

  // iPhones mute Web Audio while the ringer switch is off, unless an <audio>
  // element is also playing. A tiny silent clip is enough.
  function unlockIosSilentSwitch() {
    if (window.__silentUnlock) return;
    var a = document.createElement('audio');
    a.setAttribute('x-webkit-airplay', 'deny');
    a.loop = true;
    a.src = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
    a.play().catch(function () {});
    window.__silentUnlock = a;
  }

  async function start() {
    S.state = 'starting';
    try {
      unlockIosSilentSwitch();
      await S.ctx.resume();
      if (S.ctx.state !== 'running') { S.state = 'ready'; say('audio did not start; tap again.'); return; }
      S.t0 = p5ctx().millis() / 1000 - S.ctx.currentTime;
      if (S.engine === 'chuck') {
        await S.chuck.runCode(CHUCK_CODE);
        sent = {};
        sendFocus();
        sendArray('pans', []);
        sendArray('behind', []);
        S.chuck.setFloat('speedMul', opts.twinkleSpeed);
        S.chuck.setFloat('tOffset', S.t0);
        S.chuck.setFloat('focusWeight', 1);
        S.chuck.broadcastEvent('start');
      } else {
        waStart();
      }
      fadeMaster(opts.volume, 2);
      S.state = 'playing';
      // if the phone interrupts us (a call, the lock screen), fall back to paused
      S.ctx.onstatechange = function () { if (S.ctx.state !== 'running' && S.state === 'playing') S.state = 'paused'; };
      say('singing ' + (S.focusName || '') + ': ' + S.singers.map(function (s) { return s.star.name; }).join(', '));
    } catch (e) { S.state = 'error'; say('could not start: ' + e); }
  }

  function pause() {
    fadeMaster(0, 0.6);
    S.state = 'paused';
    setTimeout(function () { if (S.state === 'paused') S.ctx.suspend(); }, 700);
  }

  async function resume() {
    await S.ctx.resume();
    fadeMaster(opts.volume, 1.0);
    S.state = 'playing';
  }

  // ---- focus: which constellation sings -------------------------------------------------
  function setFocus(name) {
    S.focusName = name;
    var g = null;
    window.constellationGroups().forEach(function (x) { if (x.name === name) g = x; });
    S.singers = g ? g.stars.slice(0, Math.min(opts.voices, MAXV)).map(function (star) { return { star: star, screen: null }; }) : [];
    if (S.state === 'playing' || S.state === 'paused') sendFocus();
    if (name) say('looking at ' + name + ': ' + musicFor(name).describe);
  }

  function sendFocus() {
    if (!S.focusName) return;
    var m = musicFor(S.focusName);
    if (S.engine === 'chuck') {
      sendArray('seeds', S.singers.map(function (s) { return window.starSeed(s.star.name); }));
      S.chuck.setInt('nVoices', S.singers.length);
      S.chuck.setFloat('rootHz', m.rootHz);
      S.chuck.setInt('cycleIndex', m.cycle);
      S.chuck.setFloat('chordSeconds', m.chordSeconds);
    } else if (S.wa) {
      S.wa.music = m; S.wa.chordStart = S.ctx.currentTime;
    }
  }

  // ---- public: call every frame inside the lockStarsToSky frame --------------------------
  window.singConstellation = function (name) {
    if (name !== S.focusName) setFocus(name || null);
    if (S.state !== 'playing') return;
    var p = p5ctx();
    var now = p.millis();
    if (now - S.lastSend < 100) return;
    S.lastSend = now;
    var pans = [], behind = [];
    S.singers.forEach(function (s) {
      var sc = window.starScreenPosition(s.star.pos);
      var x = (sc.x - p.width / 2) / (p.width / 2);
      if (!sc.isVisible) x = -x;
      pans.push(Math.max(-1, Math.min(1, x)));
      behind.push(sc.isVisible ? 0 : 1);
    });
    var score = typeof window.focusedConstellationScore === 'function' ? window.focusedConstellationScore() : 0;
    var weight = (score === Infinity || !S.focusName) ? 0.4 : Math.max(0.4, 1 - score);
    if (S.engine === 'chuck') {
      sendArray('pans', pans.map(function (v) { return Math.round(v * 50) / 50; }));
      sendArray('behind', behind);
      S.chuck.setFloat('focusWeight', weight);
    } else {
      waUpdate(pans, behind, weight);
    }
  };

  // ---- the Web Audio fallback: the same piece on plain oscillators ----------------------
  function waStart() {
    var c = S.ctx;
    var wa = { voices: [], music: null, chordStart: c.currentTime, chordIndex: 0, lastTw: [] };
    for (var i = 0; i < MAXV; i++) {
      var o1 = c.createOscillator(), o2 = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain(), pan = c.createStereoPanner();
      o1.type = 'sawtooth'; o2.type = 'sawtooth'; o2.detune.value = 4 + 4 * i;
      f.type = 'lowpass'; f.Q.value = 2; f.frequency.value = 500;
      g.gain.value = 0;
      o1.connect(f); o2.connect(f); f.connect(g); g.connect(pan); pan.connect(S.master);
      o1.start(); o2.start();
      wa.voices.push({ o1: o1, o2: o2, f: f, g: g, pan: pan, freq: 220 });
      wa.lastTw.push(0);
    }
    var b = c.createOscillator(), bf = c.createBiquadFilter(), bg = c.createGain();
    b.type = 'sawtooth'; bf.type = 'lowpass'; bf.frequency.value = 420; bg.gain.value = 0.06;
    b.connect(bf); bf.connect(bg); bg.connect(S.master); b.start();
    wa.bass = { o: b, f: bf, freq: 65 };
    S.wa = wa;
    sendFocus();
  }

  function waChord() {
    var wa = S.wa, m = wa.music || musicFor('Cygnus');
    var cycle = CYCLES[m.cycle];
    var elapsed = S.ctx.currentTime - wa.chordStart;
    var idx = Math.floor(elapsed / m.chordSeconds) % cycle.length;
    return { tones: cycle[idx], rootHz: m.rootHz };
  }

  function waUpdate(pans, behind, weight) {
    var wa = S.wa; if (!wa) return;
    var c = S.ctx, t = c.currentTime, ch = waChord();
    var tsec = (p5ctx().millis() / 1000) * opts.twinkleSpeed;
    for (var i = 0; i < MAXV; i++) {
      var v = wa.voices[i], active = i < S.singers.length;
      var seed = active ? window.starSeed(S.singers[i].star.name) : 0;
      var tw = active ? window.twinkleValue(seed, tsec) : 0;
      var semis = ch.tones[i % ch.tones.length] + 12 * Math.floor(i / ch.tones.length);
      var target = ch.rootHz * Math.pow(2, semis / 12);
      v.o1.frequency.setTargetAtTime(target, t, 1.2);
      v.o2.frequency.setTargetAtTime(target, t, 1.2);
      var b = active ? behind[i] : 0;
      v.f.frequency.setTargetAtTime((350 + 2400 * tw * tw) * (1 - 0.75 * b), t, 0.1);
      var want = active ? (0.03 + 0.08 * tw * tw) * (1 - 0.6 * b) * weight : 0;
      v.g.gain.setTargetAtTime(want, t, 0.4);
      v.pan.pan.setTargetAtTime(active ? pans[i] : 0, t, 0.1);
      if (active && tw > 0.97 && wa.lastTw[i] <= 0.97) waBell(target * 4, pans[i]);
      wa.lastTw[i] = tw;
    }
    var bassHz = ch.rootHz * Math.pow(2, (ch.tones[0] - 12) / 12);
    wa.bass.o.frequency.setTargetAtTime(bassHz, t, 2);
    wa.bass.f.frequency.setTargetAtTime(420 + 180 * Math.sin(t * 0.1), t, 0.2);
  }

  function waBell(hz, pan) {
    var c = S.ctx, t = c.currentTime;
    var o = c.createOscillator(), g = c.createGain(), pn = c.createStereoPanner();
    o.type = 'sine'; o.frequency.value = hz; pn.pan.value = pan;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.08, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0005, t + 2.5);
    o.connect(g); g.connect(pn); pn.connect(S.master);
    o.start(t); o.stop(t + 2.6);
  }
})();
