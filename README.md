# Quantum Art Workshop

Ion trap instruments, a collective sphere, and the recording format that lets them work together. Made by Amy Traylor and Greg as art practice as research, for young people to play with.

A student plays an instrument and saves a recording "for the sphere". The recording is text, not audio, so its pitch, spread and ring can still be changed live when the sphere plays it. The format is described in [FORMAT.md](FORMAT.md).

## The course website

The repository is also the website: GitHub Pages serves `main` as it is, at https://amytraylor.github.io/quantum-art-workshop/. Anything merged into `main` goes live within a few minutes.

| Page | What it is |
| --- | --- |
| `index.html` | The course home: sessions, instruments, the sphere |
| `session-1/` | Light as Material, step by step. Copy this folder to start another session |
| `worksheets/` | Printable pages made from `docs/worksheets/*.md`. Edit those, then run `npm run worksheets` |
| `interactives/index.html` | The list of earlier interactives |
| `site/` | The style of the course pages, the moving ions on the home page, and the pictures |

## What is here

| Folder | What it is |
| --- | --- |
| `tools/ion-chain` | Two to seven ions in a line: pluck, tickle or sing to them |
| `tools/ion-trap` | Several species in one trap, each with its own note |
| `tools/paul-trap` | One ion, whose path is the waveform |
| `tools/sway-and-breathing` | The modes of a small trap |
| `tools/ion-cloud` | Crystals of 30 to 1000 ions: tap, drag and draw. Also holds the ChucK player and the Python that computes the crystals |
| `tools/ion-drumhead` | A flat crystal of 64 ions played from an 8 by 8 grid of pads, or 16 tuned blocks: for the screen, a Launchpad X, or a sound from a microphone, contact mic or file. **In development:** tried on a real Launchpad, not with a real contact mic yet |
| `tools/timeline` | Traps, chords, audio and movement on tracks |
| `sphere/collective.html` | The collective sphere: one numbered plate for each student's recording, with a listener who can walk among them. `js/layout.js` holds the ways plates sit and move, which are still undecided |
| `sphere/index.html` | One recording on one plate, for listening alone |
| `sphere/relay` | The laptop program for a workshop: students scan a code and hand in their recordings |
| `sphere/data/examples` | Recordings from each tool |
| `interactives` | Earlier interactives, kept as they were: ion motion, spatial listening, the trap modes explainer, sphere studies and the AR constellations. [What each one is](interactives/README.md) |
| `shared` | The one copy of every file the pages have in common: the format, the recorder, the tone bank, the sphere's sound engine and three.js |
| `relay` | A small server for the whole collection: opens every page on your computer and takes recordings from Ion Cloud |
| `docs` | Copies of the student worksheets and the room sound comparison. The live documents are the ones to edit |
| `tests` | Checks for the format, the tone bank and the hand-in |
| `scripts` | `bundle.mjs` makes a standalone copy of each page |

## Running it

### Everything, on your own computer

The pages need a web server; opening the files directly will not work. With [Node](https://nodejs.org) 18 or later, from this folder:

```
npm start
```

Then open http://localhost:8787/. Recordings that students send arrive in `works/`, which git ignores. Anyone on the same network can reach this server while it runs.

### The sphere, in a workshop

```
npm run sphere
```

Or double-click `sphere/start-sphere.bat` on Windows. Then open http://localhost:8787/sphere and press **Hand in** to show the code. Phones on the same network can only hand in. Recordings are kept in `sphere/works`, which git ignores, with a plate number and arrival time but no names. Full steps are in [sphere/relay/README.txt](sphere/relay/README.txt).

Both programs use port 8787, so run one at a time, or add a port: `npm run sphere -- --port 8788`.

To put only the sphere on a workshop laptop, run `npm run bundle` and copy the `dist/sphere` folder.

## Changing it

- Edit common files in `shared/` only. Every tool and the sphere use that copy, so check more than one page after a change.
- A change to the format goes in `shared/js/ioncloud-score.js` and `FORMAT.md` together. Older recordings must still open.
- Run `npm test` before you commit.
- `npm run bundle` writes each page and its shared files to `dist/<name>/`, ready to publish on its own. Don't edit `dist/`.

## Not checked yet

- The sphere has been heard once and sounded good. Many plates on the real laptop and speakers have not been tried.
- The drumhead has been played on a real Launchpad X (2027-01-02). Its sound input has only been tried with simulated sounds.
- Handing in from a real phone has not been tried. Rehearse it on the room's Wi-Fi.
- **Open on a phone**, on the one-recording page, has not been tried on a real phone. It relies on the page's claude.ai version, so the button is hidden on the website.

## Other people's work

- three.js: MIT licence, in `shared/vendor/THREE-LICENSE`.
- lamejs 1.2.7 (`shared/js/lame.js`): LGPL-3.0, unmodified.
- The QR code script in `sphere/vendor/qrcode.js` keeps its own notice.
- The timeline loads soundfont-player from a CDN when it needs instrument sounds.
