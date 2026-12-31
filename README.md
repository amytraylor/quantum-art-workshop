# Quantum Art Workshop

Ion trap instruments, a collective sphere, and the recording format that lets them work together. Made by Amy Traylor and Greg as art practice as research, for young people to play with.

A student plays an instrument and saves a recording "for the sphere". The recording is text, not audio, so its pitch, spread and ring can still be changed live when the sphere plays it. The format is described in [FORMAT.md](FORMAT.md).

## What is here

| Folder | What it is |
| --- | --- |
| `tools/ion-chain` | Two to seven ions in a line: pluck, tickle or sing to them |
| `tools/ion-trap` | Several species in one trap, each with its own note |
| `tools/paul-trap` | One ion, whose path is the waveform |
| `tools/sway-and-breathing` | The modes of a small trap |
| `tools/ion-cloud` | Crystals of 30 to 1000 ions: tap, drag and draw. Also holds the ChucK player and the Python that computes the crystals |
| `tools/timeline` | Traps, chords, audio and movement on tracks |
| `sphere` | Opens one recording, places it around you and plays it. `data/examples` has recordings from each tool |
| `shared` | The one copy of every file the pages have in common: the format, the recorder, the tone bank, the sphere's sound engine and three.js |
| `relay` | A small server for a room: serves the tools to phones and collects students' recordings |
| `tests` | Checks for the format and the tone bank |
| `scripts` | `bundle.mjs` makes a standalone copy of each page |

## Running it

The pages need a web server; opening the files directly will not work. With [Node](https://nodejs.org) 18 or later, from this folder:

```
node relay/ioncloud-relay.mjs --serve .
```

Then open http://localhost:8787/. Recordings that students send arrive in `works/`, which git ignores. Anyone on the same network can reach this server while it runs.

## Changing it

- Edit common files in `shared/` only. Every tool and the sphere use that copy, so check more than one page after a change.
- A change to the format goes in `shared/js/ioncloud-score.js` and `FORMAT.md` together. Older recordings must still open.
- Run `node tests/format.mjs` before you commit.
- `node scripts/bundle.mjs` writes each page and its shared files to `dist/<name>/`, ready to publish on its own. Don't edit `dist/`.

## Not checked yet

- The sphere's sound has been tested in software, but nobody has listened to it yet.
- The sphere's phone link has not been tried on a real phone. It relies on the page's claude.ai version, so a copy hosted elsewhere can't send a recording to a phone yet.

## Other people's work

- three.js: MIT licence, in `shared/vendor/THREE-LICENSE`.
- lamejs 1.2.7 (`shared/js/lame.js`): LGPL-3.0, unmodified.
- The QR code script in `sphere/vendor/qrcode.js` keeps its own notice.
- The timeline loads soundfont-player from a CDN when it needs instrument sounds.
