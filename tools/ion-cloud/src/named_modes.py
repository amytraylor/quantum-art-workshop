"""Where James's named chain modes live in a 3D crystal. For each ideal displacement pattern we take its
projection onto the eigenvectors and report which modes carry it and at what frequency."""
import numpy as np, sys
np.set_printoptions(precision=3, suppress=True)

def analyse(npz, label, axis_label='z'):
    z = np.load(npz); r, w2, V = z['r'], z['w2'], z['V']
    N = len(r); om = np.sqrt(np.clip(w2, 0, None))
    r = r - r.mean(axis=0)
    def field(fn):
        u = np.zeros((N, 3))
        for i in range(N): u[i] = fn(r[i])
        u = u.ravel(); return u / np.linalg.norm(u)
    def report(name, fns, predicted=None):
        # overlap of each eigenvector with the subspace spanned by the pattern fields
        U = np.stack([field(f) for f in fns], axis=1)
        Q, _ = np.linalg.qr(U)
        ov = np.sum((Q.T @ V) ** 2, axis=0)             # fraction of each mode inside the subspace
        top = np.argsort(ov)[::-1][:len(fns) + 2]
        tot = ov.sum()
        s = ", ".join(f"ω={om[m]:.3f} ({ov[m]*100:.0f}%)" for m in top if ov[m] > 0.05)
        pred = f"   James/Dubin: {predicted}" if predicted else ""
        print(f"  {name:<34} dim {len(fns)}: {s}{pred}")
    print(f"=== {label}: N={N}")
    x, y, zz = (lambda p: p[0]), (lambda p: p[1]), (lambda p: p[2])
    report("centre of mass x, y, z", [lambda p: [1,0,0], lambda p: [0,1,0], lambda p: [0,0,1]], "ω_x, ω_y, ω_z exactly")
    report("breathing u = r", [lambda p: p], "√3 ω₀ for a sphere; √3 ω_z for the chain's axial stretch")
    report("quadrupole u = A r (traceless)", [lambda p: [p[0],-p[1],0], lambda p: [p[0],p[1],-2*p[2]], lambda p: [p[1],p[0],0], lambda p: [p[2],0,p[0]], lambda p: [0,p[2],p[1]]], "l=2 surface mode ω=√(6/5) ω₀=1.095 (sphere)")
    report("'Egyptian' u_z ∝ z² − ⟨z²⟩", [lambda p: [0,0,p[2]**2 - np.mean(r[:,2]**2)]], "chain: √(29/5) ω_z = 2.408 ω_z; sphere: l=3 family near √(9/7)=1.134")
    report("axial-tilt / rocking u_x ∝ z", [lambda p: [p[2],0,0], lambda p: [0,p[2],0]], "chain: transverse 'rocking' mode")
    report("zigzag-like u_x ∝ sign-alternating", [lambda p: [np.cos(np.pi*p[2]/0.06),0,0]], "chain: softest transverse mode")
    print()

analyse('crystal_N1000_beta1.npz', 'sphere, β=1 (ω_z = ω₀ = 1)')
# the 500-ion needle from the app data (base64 json): rebuild r, omega, V from the file
import json, base64, struct
raw = base64.b64decode(json.load(open('ioncloud/data/cigar.json'))['b64'])
hl = struct.unpack('<I', raw[:4])[0]; meta = json.loads(raw[4:4+hl]); off = 4+hl; N = meta['N']; M = 3*N
pos = np.frombuffer(raw[off:off+N*12], dtype=np.float32).reshape(N,3)*meta['extent']; off += N*12
om = np.frombuffer(raw[off:off+M*4], dtype=np.float32); off += M*4
cs = np.frombuffer(raw[off:off+M*4], dtype=np.float32); off += M*4
V = np.frombuffer(raw[off:off+M*M], dtype=np.int8).reshape(M,M).astype(np.float64) * cs[None,:]/127
V /= np.linalg.norm(V, axis=0, keepdims=True)
np.savez('/tmp/claude-0/s/462804619170/scratchpad/cigar_tmp.npz', r=pos, w2=om**2, V=V)
print("needle: ω_z = √β = %.3f, so James's axial ladder predicts COM %.3f, breathing %.3f, Egyptian %.3f, 4th %.3f" % (0.02**0.5, 0.02**0.5, 0.02**0.5*3**0.5, 0.02**0.5*(29/5)**0.5, 0.02**0.5*9.308**0.5))
analyse('/tmp/claude-0/s/462804619170/scratchpad/cigar_tmp.npz', 'needle, β=0.02')
