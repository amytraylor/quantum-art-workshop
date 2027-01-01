// node tests/hand-in.mjs : runs the sphere's laptop program with a temporary folder and hands recordings in to it.
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import http from 'node:http'; import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), SPHERE = path.resolve(ROOT, process.argv[2] || 'sphere'), PORT = 20000 + Math.floor(Math.random() * 20000), works = fs.mkdtempSync(path.join(os.tmpdir(), 'sphere-'));
const ok = (n, c) => { console.log(c ? 'pass' : 'FAIL', n); if (!c) process.exitCode = 1; };
const at = `http://localhost:${PORT}`, example = f => fs.readFileSync(path.join(SPHERE, 'data/examples', f + '.txt'), 'utf8');
const hand = (body, q = '') => fetch(at + '/hand-in' + q, { method: 'POST', body }).then(r => r.json()), plates = () => fetch(at + '/plates').then(r => r.json());
// a request that arrives under another name, as a phone's would
const asPhone = p => new Promise((done, bad) => http.get({ port: PORT, host: 'localhost', path: p, headers: { host: `192.168.1.10:${PORT}` } }, r => { r.resume(); done(r.statusCode); }).on('error', bad));
const run = spawn(process.execPath, [path.join(SPHERE, 'relay/sphere-relay.mjs'), '--port', PORT, '--works', works], { stdio: ['ignore', 'pipe', 'inherit'] });
try {
  await new Promise((done, bad) => { run.stdout.once('data', done); run.once('exit', () => bad(new Error('the laptop program stopped'))); });
  const a = await hand(example('ion-chain')), b = await hand(example('paul-trap'));
  ok(`two recordings become plates 1 and 2 (${a.about}; ${b.about})`, a.number === 1 && b.number === 2);
  ok('a sound file or other text is refused', /isn’t an ion recording/.test((await hand('not a recording')).error));
  const c = await hand(example('ion-cloud'), '?again=' + a.key); ok('a student can change their own plate', c.number === 1 && (await plates()).length === 2);
  ok('the plate list never gives away the key that allows a change', (await plates()).every(p => !('key' in p)));
  const page = await fetch(at + '/sphere').then(r => r.text()); ok('the laptop gets the sphere', page.includes('Collective sphere'));
  const js = await fetch(at + '/js/collective.js').then(r => r.text()), wanted = [...js.matchAll(/from '([^']+)'/g)].map(m => new URL(m[1], at + '/js/collective.js').href);
  ok('and every file it imports', wanted.length > 4 && (await Promise.all(wanted.map(u => fetch(u).then(r => r.ok)))).every(Boolean));
  ok('a phone gets the hand-in page', await asPhone('/') === 200);
  ok('a phone can’t open the sphere, the list or the recordings', (await Promise.all(['/sphere', '/plates', '/works/plate-1.txt', '/js/collective.js'].map(asPhone))).every(s => s === 403));
} finally { run.kill(); setTimeout(() => fs.rmSync(works, { recursive: true, force: true }), 200); }
