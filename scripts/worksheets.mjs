// node scripts/worksheets.mjs : turns docs/worksheets/*.md into printable pages in worksheets/. Edit the .md files, not the pages.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHEETS = [   // file, title, what it is for, tool address (from the site's root)
  ['ion-crystal', 'Ion crystal', 'Tap and drag in Ion Cloud, then change how it answers.', 'tools/ion-cloud/', 'Open Ion Cloud'],
  ['timeline', 'Timeline', 'One trap, then many things in time.', 'tools/timeline/', 'Open the timeline'],
  ['connecting', 'Connecting to the collective sphere', 'Hand in your recording and get a plate number.', 'sphere/', 'Open the one-plate sphere'],
  ['experiencing', 'Experiencing the collective sphere', 'Listen together, then change one thing.', 'sphere/collective.html', 'Open the collective sphere'],
];
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = s => esc(s).replace(/(\\_)+/g, '<span class="fill">&nbsp;</span>').replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>').replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
function html(md) {
  return md.replace(/\r/g, '').split(/\n{2,}/).map(b => b.trim()).filter(b => b && !b.startsWith('> ')).map(b => {
    const lines = b.split('\n'); let m;
    if ((m = b.match(/^(#{1,2}) (.+)$/))) return `<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`;
    if (b.startsWith('|')) { const rows = lines.filter(l => !/^\|[\s|:-]+\|$/.test(l) || /^\|\s+\|/.test(l)).map(l => l.slice(1, -1).split('|').map(c => inline(c.trim())));
      return `<table><thead><tr>${rows[0].map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>\n${rows.slice(1).map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('\n')}\n</tbody></table>`; }
    if (/^\d+\. /.test(b)) return `<ol>${lines.map(l => `<li>${inline(l.replace(/^\d+\. /, ''))}</li>`).join('')}</ol>`;
    if (b.startsWith('- ')) return `<ul>${lines.map(l => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>`;
    if ((m = b.match(/^\*DRAFT attunement[^*]*\*\s*(.+)$/s))) return `<p><span class="draft">Draft</span>${inline(m[1])}</p>`;
    return `<p>${inline(b.replace(/\n/g, ' '))}</p>`;
  }).join('\n');
}
const page = (title, css, body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Quantum Art Workshop</title>
<link rel="icon" href="data:,">
${css}
</head>
<body>
${body}
</body>
</html>
`;
const put = (f, text) => { const to = path.join(ROOT, 'worksheets', f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, text); };
for (const [id, title, , tool, label] of SHEETS) {
  const md = fs.readFileSync(path.join(ROOT, 'docs/worksheets', id + '.md'), 'utf8');
  put(id + '/index.html', page(title, '<link rel="stylesheet" href="../../site/course.css">\n<link rel="stylesheet" href="../../site/worksheet.css">',
    `<nav class="bar noprint" aria-label="Course"><a href="../../">Quantum Art Workshop</a><a href="../">All worksheets</a></nav>
<main>
<p class="noprint"><a class="button" href="../../${tool}">${label}</a></p>
${html(md)}
</main>`));
}
put('index.html', page('Worksheets', '<link rel="stylesheet" href="../site/course.css">', `<nav class="bar" aria-label="Course"><a href="../">Quantum Art Workshop</a><a href="../session-1/">First session</a><a href="../#instruments">Instruments</a><a href="../#sphere">Sphere</a><a href="./" aria-current="page">Worksheets</a></nav>
<main>
<header class="open">
  <h1>Worksheets</h1>
  <p>Read them on screen, or print them from your browser. Write, draw, or leave a space empty.</p>
</header>
<ul class="rows plain">
${SHEETS.map(([id, t, what]) => `  <li><div><h3><a href="${id}/">${t}</a></h3><p>${what}</p></div></li>`).join('\n')}
  <li><div><h3><a href="../interactives/ion-sims/testing-protocol.html">Testing protocol</a></h3><p>For a small trap. Fill it in on screen while you explore Spatial listening.</p></div></li>
</ul>
</main>`));
