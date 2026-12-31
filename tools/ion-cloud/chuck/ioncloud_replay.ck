// ioncloud_replay.ck - replays a performance recorded in the Ion Cloud page.
//
//   chuck ioncloud_replay.ck                          plays performance.txt next to this script
//   chuck ioncloud_replay.ck:myrec.txt                another file
//   chuck ioncloud_replay.ck:myrec.txt:64             at most 64 modes per event (default 128)
//   chuck ioncloud_replay.ck:myrec.txt:64:6449        OSC port for the drawing strokes (default 6449, 0 = off)
//
// File format (whitespace separated tokens):
//   IONCLOUD 1
//   <crystal> <N> <beta> <f0> <gamma> <tau> <delta>
//   <nEvents>
//   then per event:  <t seconds> <kind> <ion> <K>
//                    K lines of  <freq Hz> <decay rate 1/s> <gainL> <gainR>
//   then, optionally, the drawing strokes made while recording:
//   STROKES <nStrokes>
//   per stroke:      <t end seconds> <nPoints>
//                    nPoints lines of  <t seconds> <x> <y>     x, y as fractions of the canvas, y down
// IONCLOUD 2 adds, for hosts that rebuild the used ions: <lift> at the end of the header line; FRAME, CAMERA,
// EARS and IONS blocks before the event count; a kick direction <kx ky kz> after each event's ion; three
// crystal-frame coordinates and an ion index after each stroke point; and a trailing MOTION block. This script
// plays both versions and skips what sound does not need (see js/ioncloud-score.js for a full reader).
// Modes within an event are sorted by loudness, so truncating to the first n keeps the strongest.
// Each mode is a sine that starts at phase zero (a velocity kick) and decays as exp(-rate t).
// Strokes make no sound here. They are replayed in time as OSC messages so another program can draw them:
//   /ioncloud/stroke/begin  i:index f:t f:x f:y
//   /ioncloud/stroke/point  i:index f:t f:x f:y
//   /ioncloud/stroke/end    i:index f:t

me.dir() + "/performance.txt" => string path;
128 => int maxModes;
if (me.args() > 0) me.dir() + "/" + me.arg(0) => path;
if (me.args() > 1) me.arg(1) => Std.atoi => maxModes;
6449 => int oscPort;
if (me.args() > 2) me.arg(2) => Std.atoi => oscPort;
OscOut osc;
if (oscPort > 0) osc.dest("localhost", oscPort);

// output chain: a limiter per channel so piled-up rings never clip
Dyno limL => dac.left;  limL.limit();
Dyno limR => dac.right; limR.limit();
0.8 => limL.gain => limR.gain;

FileIO fin;
fin.open(path, FileIO.READ);
if (!fin.good()) { <<< "ioncloud: cannot open", path >>>; me.exit(); }

fin => string magic; fin => int version;
if (magic != "IONCLOUD") { <<< "ioncloud: not a performance file:", path >>>; me.exit(); }
fin => string crystal; fin => int nIons; fin => float beta; fin => float f0; fin => float gamma; fin => float tau; fin => float delta;
0.0 => float lift; if (version >= 2) fin => lift;
// version 2 puts labelled blocks before the event count: FRAME, CAMERA, EARS, IONS. Sound does not need them, so skip.
fin => string tok;
while (tok == "WORK" || tok == "FRAME" || tok == "CAMERA" || tok == "EARS" || tok == "IONS") {
    if (tok == "WORK" || tok == "FRAME") { fin => string a; fin => string b; }
    else if (tok == "CAMERA") { for (0 => int k; k < 11; k++) { fin => float f; } }
    else if (tok == "EARS") { fin => int a; fin => int b; }
    else { fin => int n; for (0 => int k; k < n; k++) { fin => int idx; fin => float x; fin => float y; fin => float z; } }
    fin => tok;
}
tok => Std.atoi => int nEvents;
<<< "ioncloud: replaying", nEvents, "events on", crystal, "(", nIons, "ions ), up to", maxModes, "modes each" >>>;

now => time endAt;   // when the last ring will have died away

// one ringing event: a bank of sines with per-mode exponential decay, stereo gains baked in
fun void ring(float freq[], float rate[], float gl[], float gr[], int n) {
    SinOsc s[n]; Gain outL[n]; Gain outR[n];
    0.0 => float life;
    for (0 => int i; i < n; i++) {
        freq[i] => s[i].freq;
        s[i] => outL[i] => limL; s[i] => outR[i] => limR;
        0.0 => outL[i].gain => outR[i].gain;
        Math.max(Math.fabs(gl[i]), Math.fabs(gr[i])) => float g;
        if (g > 1e-5) Math.max(life, Math.log(g / 1e-5) / Math.max(rate[i], 1e-3)) => life;
    }
    Math.min(life, 30.0) => life;
    if (now + life::second > endAt) now + life::second => endAt;
    // 2 ms control rate: a short linear attack, then exponential decay per mode
    0.002 => float dt; dt::second => dur step;
    float env[n]; for (0 => int i; i < n; i++) 1.0 => env[i];
    float dec[n]; for (0 => int i; i < n; i++) Math.exp(-rate[i] * dt) => dec[i];
    0 => int alive;
    for (0.0 => float t; t < life; t + dt => t) {
        Math.min(1.0, t / 0.004) => float attack;
        for (0 => int i; i < n; i++) {
            env[i] * dec[i] => env[i];
            gl[i] * env[i] * attack => outL[i].gain;
            gr[i] * env[i] * attack => outR[i].gain;
        }
        step => now;
    }
    for (0 => int i; i < n; i++) { s[i] =< outL[i]; s[i] =< outR[i]; outL[i] =< limL; outR[i] =< limR; }
}

// read every event into memory (the strokes come after them in the file)
float evT[nEvents]; string evKind[nEvents]; int evIon[nEvents]; int evN[nEvents];
float evFreq[nEvents][0]; float evRate[nEvents][0]; float evGl[nEvents][0]; float evGr[nEvents][0];
for (0 => int e; e < nEvents; e++) {
    fin => evT[e]; fin => evKind[e]; fin => evIon[e];
    if (version >= 2) { fin => float kx; fin => float ky; fin => float kz; }   // kick direction, not needed for sound
    fin => int K;
    K => int n; if (maxModes < n) maxModes => n; n => evN[e];
    new float[n] @=> evFreq[e]; new float[n] @=> evRate[e]; new float[n] @=> evGl[e]; new float[n] @=> evGr[e];
    for (0 => int i; i < K; i++) {
        fin => float f; fin => float r; fin => float a; fin => float b;
        if (i < n) { f => evFreq[e][i]; r => evRate[e][i]; a => evGl[e][i]; b => evGr[e][i]; }
    }
}

// optional strokes block
0 => int nStrokes;
float stEnd[0]; float stT[0][0]; float stX[0][0]; float stY[0][0];
if (fin.more()) {
    fin => string tag;
    if (tag == "STROKES") {
        fin => nStrokes;
        stEnd.size(nStrokes); stT.size(nStrokes); stX.size(nStrokes); stY.size(nStrokes);
        for (0 => int k; k < nStrokes; k++) {
            fin => stEnd[k]; fin => int nPts;
            new float[nPts] @=> stT[k]; new float[nPts] @=> stX[k]; new float[nPts] @=> stY[k];
            for (0 => int i; i < nPts; i++) {
                fin => stT[k][i]; fin => stX[k][i]; fin => stY[k][i];
                if (version >= 2) { fin => float x; fin => float y; fin => float z; fin => int ion; }   // crystal-frame point and ion, for drawing hosts
            }
        }
    }
}
if (nStrokes > 0) <<< "ioncloud:", nStrokes, "drawing strokes; sending OSC to port", oscPort >>>;

fun void send(string addr, int k, float t, float x, float y, int withXY) {
    if (oscPort <= 0) return;
    osc.start(addr); k => osc.add; t => osc.add;
    if (withXY) { x => osc.add; y => osc.add; }
    osc.send();
}

// one stroke, replayed in time: begin, points, end
fun void stroke(int k, time t0) {
    for (0 => int i; i < stT[k].size(); i++) {
        t0 + stT[k][i]::second => time when;
        if (when > now) when => now;
        if (i == 0) send("/ioncloud/stroke/begin", k, stT[k][i], stX[k][i], stY[k][i], 1);
        else send("/ioncloud/stroke/point", k, stT[k][i], stX[k][i], stY[k][i], 1);
    }
    t0 + stEnd[k]::second => time when;
    if (when > now) when => now;
    send("/ioncloud/stroke/end", k, stEnd[k], 0.0, 0.0, 0);
    <<< "  stroke", k, "ended at", stEnd[k], "s," , stT[k].size(), "points" >>>;
    if (now > endAt) now => endAt;
}

now => time t0;
for (0 => int k; k < nStrokes; k++) spork ~ stroke(k, t0);
for (0 => int e; e < nEvents; e++) {
    t0 + evT[e]::second => time when;
    if (when > now) when => now;
    <<< "  ", evT[e], evKind[e], evIon[e], evN[e], "modes" >>>;
    spork ~ ring(evFreq[e], evRate[e], evGl[e], evGr[e], evN[e]);
}
// let the last ring and the last stroke finish
do { 100::ms => now; } while (now < endAt);
