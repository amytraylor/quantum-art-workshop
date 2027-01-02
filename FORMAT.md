# The recording format shared by the ion instruments and the sphere

A recording is plain text. It holds numbers, not audio: which notes sounded, when, how strongly, and how the ions moved. That is why pitch, spread and ring can still be changed while the sphere plays it. Sound, picture and video files are for keeping; the sphere never plays from them.

`shared/js/ioncloud-score.js` is the only reader and writer. Tools: ion-cloud, ion-chain, ion-trap, paul-trap, sway, ion-drumhead, timeline.

## The text

Words separated by spaces or new lines. No word contains a space.

```
IONCLOUD 2
<crystal> <N> <beta> <f0> <gamma> <tau> <delta> <lift>     settings when recording began
WORK <work id> <class>                                     optional
FRAME crystal-z-up unit=max-radius
CAMERA <position 3> <target 3> <up 3> <fov> <aspect>       what the maker saw
EARS <ion> <ion>                                           -1 -1 when unused
IONS <count>
<index> <x> <y> <z>                                        one line per ion
<number of events>
<t> <kind> <ion> <kick x y z> <number of modes>            then, for each mode:
<freq> <rate> <gain left> <gain right>
STROKES <count>                                            optional, drawn lines
<end> <points>  then  <t> <u> <v> <x> <y> <z> <ion>
MOTION <count>                                             optional
<event> <modes>  then  <freq> <dx dy dz for every ion>
LIVE <number of events> <omegaRef>                         added 2026-12-31
<event> <voice> <glide> <hold> <f0> <gamma> <tau> <delta> <lift>
SOURCE <tool> <pairs>                                      added 2026-12-31
<name> <value>
```

LIVE and SOURCE come last and are optional. Older files play as before. A reader ignores anything it does not know after the events.

## Changing a recording live

Every frequency was made as `freq = f0 * w^gamma` and every decay as `rate = (w / omegaRef)^delta / tau`, where `w` is the mode's frequency in the trap's own units. LIVE keeps the settings each event was played with, so `w` can be worked back out and the sound remade.

A knob starts at the header's value. Turning it changes every event by the same ratio (`f0`, `tau`) or the same difference (`gamma`, `delta`, `lift`).

- `retune(score, { f0: 110, tau: 8 })` gives a changed copy.
- `sound.tune(id, { f0: 110, tau: 8 })` in `shared/sphere/sphere-sound.js` changes it while it plays, ringing notes included.
- `new MotionPlayer(score)` moves the ions to match: `.tune({...})`, `.at(seconds)`.

## Voices

- `voice -1`: a struck note that rings and dies away. Ion Cloud and the timeline use this.
- `voice 0` or more: a continuing sound. A later event with the same number moves it to new values over `glide` seconds. Modes are matched by their place in the list. The small traps use this.
- The drumhead uses one continuing voice for each 2 by 2 block of pads. A `hit` adds to whatever that block is still doing. A `bend` carries ringing sounds to new pitches after the trap, ring time or arrangement changes. `scale crystal` in SOURCE means the 64-ion crystal; other values are the tuned blocks.
- `hold`: seconds until the sound is released, or -1 to ring freely.
- `tau 0` with `rate 0`: does not die away. The ring knob has no effect on it.

## Literal, scaled and left out

- Frequencies come from each instrument's own trap equations, moved into hearing range by `f0`.
- In the small traps, how strong each mode is comes from measuring the instrument's sound about 12 times a second. A new event is written only when the modes stop doing what the last event said. Singing or tickling is therefore kept as what the ions did, not as a voice.
- The small traps level their own loudness on the page. The recording keeps the true rise and fall instead.
- In the drumhead, a hit on a note that is still ringing adds energies, not waves. Its ions stay where they sat when recording began, even if the blocks are moved closer. It is shown at a slant, because its ions move out of the plane.
- When a sound plays the drumhead, its wave is the force on the ions. A seventeenth voice holds what the 64 modes did, as `sound` events measured on the page. The incoming sound itself is not in the file, and only the 32 modes it moved most, in order of appearance, are kept.
- MOTION is enlarged to be seen, and slowed 300 times from the sounding pitch.
- Below 20 Hz a mode is kept as movement only.
- The timeline's file holds its ion traps and chords as pure tones. Instrument timbres, audio clips, body movement and poses are in the full mix and video, not in this file.
- `tools/ion-cloud/chuck/ioncloud_replay.ck` plays Ion Cloud recordings. It does not read LIVE, so it would strike a continuing voice again at each event.

## Files

In `shared/`: `js/ioncloud-score.js` format, `js/worklet.js` tone bank, `sphere/sphere-sound.js` sphere sound, `js/ion-save.js` record and save controls, `js/lame.js` MP3 encoder (lamejs 1.2.7, @breezystack/lamejs, LGPL-3.0, unmodified). `sphere/data/examples/` has recordings from each tool. `tests/format.mjs` checks the format and the tone bank.
