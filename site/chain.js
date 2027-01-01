// Seven ions in a line, worked out as you watch. Each ion is pulled to the middle of the trap and pushed away by every
// other ion (classical motion, slowed down, with a little friction so it settles). No sound: the instruments do that.
const canvas = document.querySelector('.chain canvas'), ctx = canvas.getContext('2d');
const N = 7, SIDEWAYS = 20, FRICTION = 0.06, DT = 0.01, SPEED = 2.4, HALF = 3.1;   // SIDEWAYS: how much stiffer the trap is across the line
const ions = Array.from({ length: N }, (_, i) => ({ x: (i - 3) * 0.8, y: 0, vx: 0, vy: 0 }));
let held = null, hand = null, W = 0, H = 0, unit = 1, last = 0, owed = 0, running = false;

function step(friction) {
  const f = ions.map(a => {
    let fx = -a.x - friction * a.vx, fy = -SIDEWAYS * a.y - friction * a.vy;
    for (const b of ions) if (b !== a) { const dx = a.x - b.x, dy = a.y - b.y, r3 = Math.pow(dx * dx + dy * dy + 1e-3, 1.5); fx += dx / r3; fy += dy / r3; }
    return [fx, fy];
  });
  ions.forEach((a, i) => {
    if (a === held) { const k = 0.12, nx = a.x + (hand.x - a.x) * k, ny = a.y + (hand.y - a.y) * k; a.x = nx; a.y = ny; a.vx = a.vy = 0; return; }
    a.vx += f[i][0] * DT; a.vy += f[i][1] * DT; a.x += a.vx * DT; a.y += a.vy * DT;
  });
}
for (let k = 0; k < 6000; k++) step(2);          // let them find their places first
for (const a of ions) a.vx = a.vy = 0;
const rest = ions.map(a => a.x);

const px = a => [W / 2 + a.x * unit, H / 2 + a.y * unit * 1.6];
function draw() {
  ctx.clearRect(0, 0, W, H);
  ctx.strokeStyle = '#34343f'; ctx.beginPath(); ctx.moveTo(W / 2 - HALF * unit, H / 2); ctx.lineTo(W / 2 + HALF * unit, H / 2); ctx.stroke();
  const size = Math.max(16, unit * 0.34);
  ions.forEach((a, i) => {
    const [x, y] = px(a), x0 = W / 2 + rest[i] * unit, g = ctx.createRadialGradient(x, y, 0, x, y, size);
    ctx.strokeStyle = '#e1903e'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x0, H / 2); ctx.lineTo(x, y); ctx.stroke(); ctx.lineWidth = 1;
    g.addColorStop(0, '#fff'); g.addColorStop(0.2, '#e8ebff'); g.addColorStop(0.42, 'rgba(165,179,232,.5)'); g.addColorStop(1, 'rgba(165,179,232,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, size, 0, 7); ctx.fill();
  });
}
function frame(now) {
  owed += Math.min(0.05, (now - last) / 1000) * SPEED; last = now;
  while (owed > DT) { step(FRICTION); owed -= DT; }
  draw();
  running = !!held || ions.some((a, i) => Math.abs(a.vx) + Math.abs(a.vy) + Math.abs(a.x - rest[i]) + Math.abs(a.y) > 0.004);
  if (running) requestAnimationFrame(frame);
}
function wake() { if (!running) { running = true; last = performance.now(); requestAnimationFrame(frame); } }
function resize() { const d = Math.min(2, devicePixelRatio || 1); W = canvas.clientWidth; H = canvas.clientHeight; canvas.width = W * d; canvas.height = H * d; ctx.setTransform(d, 0, 0, d, 0, 0); unit = W / 2 / (HALF + 0.3); draw(); }

const at = e => { const b = canvas.getBoundingClientRect(); return { x: Math.max(-HALF, Math.min(HALF, (e.clientX - b.left - W / 2) / unit)), y: Math.max(-0.4, Math.min(0.4, (e.clientY - b.top - H / 2) / unit / 1.6)) }; };
canvas.addEventListener('pointerdown', e => { hand = at(e); held = ions.reduce((m, a) => Math.hypot(a.x - hand.x, a.y - hand.y) < Math.hypot(m.x - hand.x, m.y - hand.y) ? a : m); canvas.setPointerCapture(e.pointerId); wake(); });
canvas.addEventListener('pointermove', e => { if (held) hand = at(e); });
for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, () => { held = null; });
canvas.addEventListener('keydown', e => { const d = { ArrowLeft: [0, 'vx', -1.2], ArrowRight: [N - 1, 'vx', 1.2], ArrowUp: [3, 'vy', -2], ArrowDown: [3, 'vy', 2] }[e.key]; if (d) { e.preventDefault(); ions[d[0]][d[1]] += d[2]; wake(); } });
new ResizeObserver(resize).observe(canvas); resize();
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) { ions[0].vx = -1.3; wake(); }   // one push, so it arrives already moving
