// WHERE THE PLATES SIT AND HOW THEY MOVE. Both are undecided, so everything about them is in this one file.
// To try another idea, add an entry: it appears in the page's menu, and the sound follows the plates.
//
// A layout gets the plate's place in line (0 to n-1) and how many there are. It returns
//   { bearing: degrees clockwise from straight ahead, height: degrees above ear level }.
// Plates shrink by themselves when a layout puts them close together.
const spread = (i, n) => (i % 2 ? -1 : 1) * Math.ceil(i / 2) * 360 / n;      // ahead first, then right and left in turn

export const layouts = {
  ring: { name: 'One ring', at: (i, n) => ({ bearing: spread(i, n), height: 0 }) },
  rings: { name: 'Two rings', at: (i, n) => { const up = i % 2, k = i >> 1, m = up ? Math.floor(n / 2) : Math.ceil(n / 2); return { bearing: spread(k, m) + (up ? 180 / Math.max(1, m) : 0), height: n < 2 ? 0 : up ? 32 : -12 }; } },
  around: { name: 'All around', at: (i, n) => { const y = 0.9 - 1.5 * (i + 0.5) / n; return { bearing: i * 137.508 % 360, height: Math.asin(y) * 180 / Math.PI }; } },
};

// A motion gets the plate's resting place and the seconds since Play, and returns where it is now.
export const motions = {
  still: { name: 'Plates stay still', at: p => p },
  turn: { name: 'Plates turn slowly', at: (p, t) => ({ bearing: p.bearing + t * 3, height: p.height }) },   // one turn in two minutes
};

// HOW THE LISTENER TRAVELS when it isn't the person walking. A path gets the seconds since it was chosen and the plates
// (each { bearing, height }), and returns { at: [right, up, forward], face: bearing to look toward, tilt: degrees up }.
// Distances are in units of the plates' distance: 0 is the centre, 1 is where the plates sit. Stay under 0.85.
const turnTo = (a, b) => ((b - a) % 360 + 540) % 360 - 180;        // the short way round
const ease = x => x * x * (3 - 2 * x), deg = 180 / Math.PI;
export const paths = {
  self: { name: 'Walk by yourself', at: null },
  circle: { name: 'Circle past the plates', at: t => { const a = t / 48 * 2 * Math.PI; return { at: [0.62 * Math.sin(a), 0, 0.62 * Math.cos(a)], face: a * deg + 90, tilt: 0 }; } },
  eight: { name: 'Weave through the middle', at: t => { const a = t / 56 * 2 * Math.PI, vx = 2 * Math.cos(2 * a), vz = Math.cos(a) * 1.3; return { at: [0.5 * Math.sin(2 * a), 0, 0.65 * Math.sin(a)], face: Math.atan2(vx, vz) * deg, tilt: 0 }; } },
  visit: { name: 'Visit each plate', at: (t, plates) => {
    if (!plates.length) return { at: [0, 0, 0], face: 0, tilt: 0 };
    const order = plates.map(p => ({ b: (p.bearing % 360 + 360) % 360, h: p.height })).sort((a, b) => a.b - b.b), n = order.length, leg = 9, k = Math.floor(t / leg);
    const to = order[k % n], from = k ? order[(k - 1) % n] : null, x = ease(Math.min(1, (t - k * leg) / 4.5));      // half the time travelling, half listening
    const stand = p => { const c = 0.64 * Math.cos(p.h / deg); return [c * Math.sin(p.b / deg), 0.64 * Math.sin(p.h / deg), c * Math.cos(p.b / deg)]; };
    const a = from ? stand(from) : [0, 0, 0], b = stand(to), f = from || { b: 0, h: 0 };
    return { at: a.map((v, i) => v + (b[i] - v) * x), face: f.b + turnTo(f.b, to.b) * x, tilt: f.h + (to.h - f.h) * x }; } },
};
