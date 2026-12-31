// node scripts/bundle.mjs : copies each page into dist/<name>/ together with the shared files it uses, so that a
// page can be published on its own (as a claude.ai artifact, for example). Edit the sources, never dist/.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), DIST = path.join(ROOT, 'dist');
const ALSO = {   // shared files that a shared file loads by itself
  'js/ion-save.js': ['js/ioncloud-score.js', 'js/lame.js'],
  'sphere/sphere-sound.js': ['js/ioncloud-score.js', 'js/worklet.js'],
  'vendor/three.module.min.js': ['vendor/THREE-LICENSE'],
};
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
fs.rmSync(DIST, { recursive: true, force: true });
for (const src of [...fs.readdirSync(path.join(ROOT, 'tools')).map(t => 'tools/' + t), 'sphere']) {
  const out = path.join(DIST, path.basename(src)), used = new Set();
  const use = f => { if (!used.has(f)) { used.add(f); (ALSO[f] || []).forEach(use); } };
  fs.cpSync(path.join(ROOT, src), out, { recursive: true });
  for (const file of walk(out).filter(f => /\.(html|js)$/.test(f))) {
    const text = fs.readFileSync(file, 'utf8');
    const depth = path.relative(out, path.dirname(file)).split(path.sep).filter(Boolean).length;
    // an address given to fetch() is relative to the page, an import is relative to the file it is written in
    const next = text.replace(/(fetch\(')?(?:\.\.\/)+shared\/([\w./-]+)/g, (_, fetching, f) => { use(f); return fetching ? fetching + f : (depth ? '../'.repeat(depth) : './') + f; });
    if (next !== text) fs.writeFileSync(file, next);
  }
  for (const f of used) { const to = path.join(out, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(ROOT, 'shared', f), to); }
  console.log(path.relative(ROOT, out), '+', [...used].sort().join(' '));
}
