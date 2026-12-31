// Loads a crystal file and does the mode arithmetic.
// Decoded layout (little-endian): uint32 headerLen, JSON header, float32 pos[N*3], float32 omega[3N],
// float32 colscale[3N], int8 V[3N*3N] row-major: V[row*3N + p] * colscale[p] / 127 is eigenvector p, component row.
export async function loadCrystal(name) {
  // modes are shipped base64-encoded inside JSON so that every viewer's browser can fetch them
  const j = await fetch(`data/${name}.json`).then(r => { if (!r.ok) throw new Error(`fetch ${name}: ${r.status}`); return r.json(); });
  const bin = atob(j.b64);
  const bytes = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
  const buf = bytes.buffer;
  const dv = new DataView(buf);
  const hlen = dv.getUint32(0, true);
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hlen)));
  const N = meta.N, M = 3 * N;
  let off = 4 + hlen;
  const pos = new Float32Array(buf.slice(off, off + N * 3 * 4)); off += N * 3 * 4;
  const omega = new Float32Array(buf.slice(off, off + M * 4)); off += M * 4;
  const colscale = new Float32Array(buf.slice(off, off + M * 4)); off += M * 4;
  const V = new Int8Array(buf, off, M * M);
  // dequantisation factor per mode
  const cs = new Float32Array(M);
  for (let p = 0; p < M; p++) cs[p] = colscale[p] / 127;
  return new Crystal(meta, N, pos, omega, cs, V);
}

export class Crystal {
  constructor(meta, N, pos, omega, cs, V) {
    Object.assign(this, { meta, N, M: 3 * N, pos, omega, cs, V });
    this.liveMask = new Uint8Array(this.M);
    for (let p = 0; p < this.M; p++) this.liveMask[p] = omega[p] > 1e-3 ? 1 : 0; // drop zero modes (rotations)
    this.radial = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const x = pos[3 * i], y = pos[3 * i + 1], z = pos[3 * i + 2];
      const r = Math.hypot(x, y, z) || 1;
      this.radial[3 * i] = x / r; this.radial[3 * i + 1] = y / r; this.radial[3 * i + 2] = z / r;
    }
  }

  /** Projection of a displacement/velocity pattern concentrated on ion i with direction (dx,dy,dz)
   *  onto every mode: a_p = sum_d dir_d * V[3i+d, p]. */
  project(i, dir) {
    const { M, V, cs } = this;
    const a = new Float32Array(M);
    for (let d = 0; d < 3; d++) {
      const w = dir[d]; if (w === 0) continue;
      const row = (3 * i + d) * M;
      for (let p = 0; p < M; p++) a[p] += w * V[row + p];
    }
    for (let p = 0; p < M; p++) a[p] *= cs[p] * this.liveMask[p];
    return a;
  }

  /** Indices of the K modes with largest |weight| */
  topK(weight, K) {
    const M = weight.length;
    const idx = new Int32Array(M);
    for (let p = 0; p < M; p++) idx[p] = p;
    const w = weight;
    const arr = Array.from(idx).filter(p => w[p] !== 0).sort((a, b) => Math.abs(w[b]) - Math.abs(w[a]));
    return Int32Array.from(arr.slice(0, K));
  }

  /** Microphone weights: mode p heard at ion m along direction n: sum_d n_d V[3m+d,p] (dequantised) */
  micRow(m, dir) { return this.project(m, dir); }

  nearestIon(x, y, z) {
    let best = 0, bd = Infinity;
    for (let i = 0; i < this.N; i++) {
      const d = (this.pos[3 * i] - x) ** 2 + (this.pos[3 * i + 1] - y) ** 2 + (this.pos[3 * i + 2] - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  /** Ions with extreme coordinate along axis (0,1,2): [min, max] indices — used as default "ears". */
  extremes(axis) {
    let lo = 0, hi = 0;
    for (let i = 0; i < this.N; i++) {
      if (this.pos[3 * i + axis] < this.pos[3 * lo + axis]) lo = i;
      if (this.pos[3 * i + axis] > this.pos[3 * hi + axis]) hi = i;
    }
    return [lo, hi];
  }

  /** Participation ratio of each mode: 1/(N * sum_i |v_i|^4), v_i the 3-vector on ion i (normalised). */
  participation() {
    const { N, M, V, cs } = this;
    const pr = new Float32Array(M);
    for (let p = 0; p < M; p++) {
      let s2 = 0, s4 = 0;
      for (let i = 0; i < N; i++) {
        const a = V[(3 * i) * M + p], b = V[(3 * i + 1) * M + p], c = V[(3 * i + 2) * M + p];
        const q = a * a + b * b + c * c; s2 += q; s4 += q * q;
      }
      pr[p] = s2 > 0 ? (s2 * s2) / (N * s4) : 0;
    }
    return pr;
  }
}
