#!/usr/bin/env node
// Runs the collective sphere on one laptop and takes recordings from students' own devices on the same network.
// No accounts, no internet, no other packages. Needs Node 18 or newer.
//
//   node relay/sphere-relay.mjs                 port 8787, recordings kept in ./works beside this folder
//   node relay/sphere-relay.mjs --port 9000 --works /some/folder
//
// On the laptop:   http://localhost:8787/sphere    the sphere (sound only works at "localhost" or https)
// On a phone:      http://<laptop address>:8787/   the hand-in page
//
// Other devices can only hand in. The sphere, the recordings and removal answer this laptop alone.
// Kept: the recording's text, its plate number and when it arrived. Not kept: names, file names, addresses.
// Follows Ion Cloud's relay (ioncloud-relay.mjs); its "Send to sphere" also works here, on this laptop.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readRecording, describe, MAX_BYTES } from '../js/recording.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.dirname(HERE);
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : d; };
const PORT = parseInt(arg('port', '8787'), 10), WORKS = path.resolve(arg('works', path.join(ROOT, 'works'))), INDEX = path.join(WORKS, 'index.json');
const MAX_PLATES = 60;
fs.mkdirSync(path.join(WORKS, 'removed'), { recursive: true });
let index = { format: 'sphere-plates/1', next: 1, plates: [] };
if (fs.existsSync(INDEX)) index = JSON.parse(fs.readFileSync(INDEX, 'utf8'));      // stop rather than start over if it is damaged
const save = () => { fs.writeFileSync(INDEX + '.new', JSON.stringify(index, null, 2)); fs.renameSync(INDEX + '.new', INDEX); };
const file = p => path.join(WORKS, p.id + '.txt'), hash = k => crypto.createHash('sha256').update(k).digest('hex');
const setAside = p => fs.renameSync(file(p), path.join(WORKS, 'removed', `${p.id}-${p.stamp}.txt`));
const listeners = new Set(), tell = () => { for (const l of listeners) l.write('data: changed\n\n'); };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };

const send = (res, code, body, type = 'application/json') => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
const sendFile = (res, f) => fs.readFile(f, (e, b) => e ? send(res, 404, { error: 'not found' }) : send(res, 200, b, MIME[path.extname(f)] || 'application/octet-stream'));
/** This laptop's own browser, at localhost: checks both the connection and the name used, so another site can't pass itself off as it. */
const isHost = req => /^(::1$|127\.|::ffff:127\.)/.test(req.socket.remoteAddress || '') && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '');
const addresses = () => { const rank = a => /^192\.168\./.test(a) ? 0 : /^10\./.test(a) ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(a) ? 2 : 3;
  return Object.values(os.networkInterfaces()).flat().filter(a => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map(a => a.address).sort((a, b) => rank(a) - rank(b)).map(a => `http://${a}:${PORT}/`); };
const body = (req, res, done) => { const parts = []; let n = 0, over = false;
  req.on('data', d => { n += d.length; if (n > MAX_BYTES * 1.1) over = true; else parts.push(d); });
  req.on('end', () => over ? send(res, 413, { error: 'This file is too large for the sphere.' }) : done(Buffer.concat(parts).toString('utf8'))); };

function handIn(text, again) {
  const score = readRecording(text.replace(/^\uFEFF/, '')), key = crypto.randomBytes(12).toString('hex'), stamp = Date.now().toString(36) + crypto.randomBytes(2).toString('hex');
  let p = again && index.plates.find(x => x.key === hash(again));
  if (p) setAside(p); else { if (index.plates.length >= MAX_PLATES) throw new Error('The sphere is full. Ask someone at the laptop to make room.'); const number = index.next++; p = { id: 'plate-' + number, number }; index.plates.push(p); }
  Object.assign(p, { stamp, received: new Date().toISOString(), about: describe(score), key: hash(key) });
  fs.writeFileSync(file(p), text.replace(/^\uFEFF/, '')); save(); tell(); console.log(`${p.received.slice(11, 19)}  plate ${p.number}  ${p.about}`);
  return { ok: true, number: p.number, about: p.about, key };
}

http.createServer((req, res) => {
  let url; try { url = new URL(req.url, 'http://x'); } catch { return send(res, 400, { error: 'bad address' }); }
  const at = url.pathname, get = req.method === 'GET', post = req.method === 'POST';
  if (get && at === '/') return sendFile(res, path.join(HERE, 'hand-in.html'));
  if (post && at === '/hand-in') return body(req, res, t => { try { send(res, 200, handIn(t, url.searchParams.get('again'))); } catch (e) { send(res, 400, { error: e.message }); } });
  if (at === '/score' && (post || req.method === 'OPTIONS')) {     // Ion Cloud's own "Send to sphere"
    res.setHeader('access-control-allow-origin', '*'); res.setHeader('access-control-allow-headers', 'content-type'); if (!post) return send(res, 200, {});
    return body(req, res, t => { try { const r = handIn(String(JSON.parse(t).score || '')); send(res, 200, { ok: true, work: 'plate-' + r.number, count: index.plates.length }); } catch (e) { send(res, 400, { error: e.message }); } });
  }
  if (!isHost(req)) return send(res, 403, { error: 'Only the laptop running the sphere can open this.' });
  if (get && at === '/sphere') return sendFile(res, path.join(ROOT, 'collective.html'));
  if (get && at === '/plates') return send(res, 200, index.plates.map(({ key, ...p }) => p));
  if (get && at === '/address') return send(res, 200, addresses());
  if (get && at === '/events') { res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); res.write('data: hello\n\n'); listeners.add(res); const ping = setInterval(() => res.write(': still here\n\n'), 20000); req.on('close', () => { listeners.delete(res); clearInterval(ping); }); return; }
  if (post && at === '/remove') { if (req.headers['x-sphere'] !== '1') return send(res, 403, { error: 'no' });
    return body(req, res, id => { const i = index.plates.findIndex(p => p.id === id); if (i < 0) return send(res, 404, { error: 'no such plate' }); setAside(index.plates[i]); index.plates.splice(i, 1); save(); tell(); send(res, 200, { ok: true }); }); }
  const w = at.match(/^\/works\/(plate-\d+)\.txt$/); if (get && w) return sendFile(res, path.join(WORKS, w[1] + '.txt'));
  if (get && /^\/(js|sphere|vendor|data)\/[\w./-]+$/.test(at) && !at.includes('..')) return sendFile(res, path.join(ROOT, at));
  // in the repository the common files sit beside the sphere folder; a standalone copy has its own in js, sphere and vendor
  if (get && /^\/shared\/[\w./-]+$/.test(at) && !at.includes('..')) return sendFile(res, path.join(ROOT, '..', at));
  send(res, 404, { error: 'not found' });
}).on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Is the sphere already running? Or add: --port ${PORT + 1}` : e.message); process.exit(1); })
  .listen(PORT, () => { const a = addresses(); console.log(`\nSphere, on this laptop:   http://localhost:${PORT}/sphere\nHand-in, for students:    ${a.length ? a.join('\n                          ') : 'join a network first'}\n\n${index.plates.length} recordings here already. Leave this window open. Ctrl+C stops it.\n`); });
