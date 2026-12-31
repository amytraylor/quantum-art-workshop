#!/usr/bin/env node
// Ion Cloud relay: receives students' scores and hands them to the collective sphere. No dependencies, Node 18+.
//
//   node ioncloud-relay.mjs                       port 8787, scores under ./works
//   node ioncloud-relay.mjs --port 9000 --works /path/to/works
//   node ioncloud-relay.mjs --serve ../           also serve the tools from that folder (the repository), so phones
//                                                 on the room's network open http://<this laptop>:8787/ and can
//                                                 send without https trouble
//
//   POST /score     {work, class, crystal, score}  stores works/<class>/<work>/score.txt, updates works/index.json,
//                                                  answers {ok, work, class, entry, count}, and notifies listeners
//   GET  /events    server-sent events: "score" {work, class, crystal, entry, bytes, received} on every new score
//   GET  /scores    works/index.json: every stored score as a sphere-works manifest fragment (kind "ion-score")
//   GET  /works/... the stored files
//   anything else   static files from --serve, when given
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const arg = (name, dflt) => { const i = process.argv.indexOf('--' + name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt; };
const PORT = parseInt(arg('port', '8787'), 10);
const WORKS = path.resolve(arg('works', './works'));
const SERVE = arg('serve', '') ? path.resolve(arg('serve', '')) : '';
fs.mkdirSync(WORKS, { recursive: true });
const INDEX = path.join(WORKS, 'index.json');
const tok = v => String(v || '').trim().replace(/[^A-Za-z0-9_.-]+/g, '-').replace(/^[.-]+/, '').slice(0, 64) || '-';
const readIndex = () => { try { return JSON.parse(fs.readFileSync(INDEX, 'utf8')); } catch { return { format: 'sphere-works/1', classes: [], works: [] }; } };
const listeners = new Set();
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.ck': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' };

function cors(res) { res.setHeader('access-control-allow-origin', '*'); res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS'); res.setHeader('access-control-allow-headers', 'content-type'); }
function json(res, code, obj) { cors(res); res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); }
function sendFile(res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { cors(res); res.writeHead(404); res.end('not found'); return; }
    cors(res); res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'content-length': st.size });
    fs.createReadStream(file).pipe(res);
  });
}
function safeJoin(root, urlPath) { const p = path.normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, ''); const f = path.join(root, p); return f.startsWith(root) ? f : null; }

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (req.method === 'OPTIONS') { cors(res); res.writeHead(204); res.end(); return; }

  if (req.method === 'POST' && url.pathname === '/score') {
    let body = ''; req.on('data', d => { body += d; if (body.length > 8e6) req.destroy(); });
    req.on('end', () => {
      let j; try { j = JSON.parse(body); } catch { return json(res, 400, { error: 'body is not JSON' }); }
      const score = String(j.score || '');
      if (!score.startsWith('IONCLOUD ')) return json(res, 400, { error: 'score is not an IONCLOUD text' });
      const work = tok(j.work), cls = tok(j.class), crystal = tok(j.crystal);
      const dir = path.join(WORKS, cls, work); fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'score.txt'), score);
      const entry = `works/${cls}/${work}/score.txt`, received = new Date().toISOString();
      const idx = readIndex();
      if (!idx.classes.some(c => c.id === cls)) idx.classes.push({ id: cls, name: cls });
      const rec = { id: work, class: cls, label: work, kind: 'ion-score', entry, crystal, gain: 1, received, bytes: score.length };
      const k = idx.works.findIndex(w => w.id === work && w.class === cls); if (k >= 0) idx.works[k] = rec; else idx.works.push(rec);
      fs.writeFileSync(INDEX, JSON.stringify(idx, null, 2));
      for (const l of listeners) l.write(`event: score\ndata: ${JSON.stringify(rec)}\n\n`);
      console.log(`${received}  ${cls}/${work}  ${score.length} bytes  (${crystal})  listeners ${listeners.size}`);
      json(res, 200, { ok: true, work, class: cls, entry, count: idx.works.length });
    });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/events') {
    cors(res); res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    res.write(`event: hello\ndata: ${JSON.stringify({ count: readIndex().works.length })}\n\n`);
    listeners.add(res); const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => { listeners.delete(res); clearInterval(ping); });
    return;
  }
  if (req.method === 'GET' && url.pathname === '/scores') return json(res, 200, readIndex());
  if (req.method === 'GET' && url.pathname.startsWith('/works/')) { const f = safeJoin(WORKS, url.pathname.slice('/works/'.length)); return f ? sendFile(res, f) : json(res, 400, { error: 'bad path' }); }
  if (req.method === 'GET' && SERVE && !/(^|[\\/])\./.test(decodeURIComponent(url.pathname))) {   // hidden files such as .git are never served
    const f = safeJoin(SERVE, url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname); return f ? sendFile(res, f) : json(res, 400, { error: 'bad path' }); }
  json(res, 404, { error: 'not found' });
});
server.listen(PORT, () => {
  console.log(`ioncloud relay on http://0.0.0.0:${PORT}  scores in ${WORKS}${SERVE ? `  serving ${SERVE}` : ''}`);
  console.log('student link: http://<this machine>:' + PORT + '/tools/ion-cloud/?work=cc1-07&class=cc1&crystal=sphere&f0=220&sphere=http://<this machine>:' + PORT);
});
