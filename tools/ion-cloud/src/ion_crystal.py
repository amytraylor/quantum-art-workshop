"""Equilibrium and normal modes of an N-ion Coulomb crystal in a 3D harmonic trap.
Dimensionless: V = sum_i (x_i^2 + y_i^2 + beta z_i^2)/2 + sum_{i<j} 1/r_ij.  In-plane trap frequency = 1.
beta = (omega_z/omega_xy)^2.  beta=1 spherical (shells); beta large -> planar pancake crystal."""
import numpy as np, time, sys
from scipy.optimize import minimize

def energy_grad(flat, N, beta):
    r = flat.reshape(N, 3)
    d = r[:, None, :] - r[None, :, :]
    dist = np.sqrt(np.sum(d**2, axis=2)); np.fill_diagonal(dist, np.inf)
    w = np.array([1.0, 1.0, beta])
    E = 0.5 * np.sum(w * r**2) + 0.5 * np.sum(1.0 / dist)
    g = w * r - np.sum(d / dist[:, :, None]**3, axis=1)
    return E, g.ravel()

def hessian(r, beta):
    N = len(r)
    d = r[:, None, :] - r[None, :, :]
    dist = np.sqrt(np.sum(d**2, axis=2)); np.fill_diagonal(dist, np.inf)
    inv3 = 1.0 / dist**3; inv5 = 1.0 / dist**5
    # d2(1/r)/dr_ia dr_jb = delta_ab/r^3 - 3 d_a d_b/r^5 for i!=j; diagonal block = -(sum of row blocks) + trap
    H = np.zeros((N, 3, N, 3))
    for a in range(3):
        for b in range(3):
            blk = (a == b) * inv3 - 3.0 * d[:, :, a] * d[:, :, b] * inv5   # off-diagonal block i!=j
            np.fill_diagonal(blk, 0.0)
            H[:, a, :, b] = blk
            diag = -np.sum(blk, axis=1) + (a == b) * (beta if a == 2 else 1.0)
            H[np.arange(N), a, np.arange(N), b] = diag
    return H.reshape(3 * N, 3 * N)

def crystal(N, beta, seed=0):
    rng = np.random.default_rng(seed)
    L = (N) ** (1 / 3) * 1.2
    r0 = rng.uniform(-L, L, (N, 3)); r0[:, 2] /= np.sqrt(beta)
    t = time.time()
    res = minimize(energy_grad, r0.ravel(), args=(N, beta), jac=True, method="L-BFGS-B",
                   options=dict(maxiter=20000, maxfun=40000, gtol=1e-9, ftol=1e-15))
    r = res.x.reshape(N, 3); t_min = time.time() - t
    t = time.time(); H = hessian(r, beta); w2, V = np.linalg.eigh(H); t_eig = time.time() - t
    return r, w2, V, t_min, t_eig, res

if __name__ == "__main__":
    N = int(sys.argv[1]); beta = float(sys.argv[2])
    r, w2, V, t_min, t_eig, res = crystal(N, beta)
    om = np.sqrt(np.clip(w2, 0, None))
    print(f"N={N} beta={beta}: minimize {t_min:.1f}s ({res.nit} it, |grad|max={np.abs(res.jac).max():.1e}), hessian+eigh {t_eig:.1f}s")
    print(f"  crystal extent: xy radius {np.max(np.hypot(r[:,0],r[:,1])):.2f}, z half-thickness {np.max(np.abs(r[:,2])):.2f}")
    print(f"  near-zero modes (w2<1e-6): {np.sum(w2 < 1e-6)}  (negative w2 would mean saddle: min w2 = {w2.min():.2e})")
    pos = om[w2 > 1e-6]
    cents = 1200 * np.log2(pos / pos.min())
    print(f"  band: omega from {pos.min():.3f} to {pos.max():.3f} (x in-plane trap freq) = {cents.max():.0f} cents span")
    hist, edges = np.histogram(om, bins=16, range=(0, om.max()))
    print("  density of states (16 bins, 0..omega_max):", " ".join(f"{h:4d}" for h in hist))
    # distinct pitches at 5-cent resolution
    q = np.unique(np.round(cents / 5)); print(f"  distinct pitches at 5-cent resolution: {len(q)} of {len(pos)}")
    # participation ratio: PR = (sum |v_i|^2)^2 / (N sum |v_i|^4) with v_i the 3-vector on ion i
    v2 = np.sum(V.reshape(N, 3, 3 * N) ** 2, axis=1)       # (N, modes)
    PR = 1.0 / (N * np.sum(v2**2, axis=0))
    print(f"  participation ratio: median {np.median(PR):.2f}, min {PR.min():.3f}, modes with PR<0.1 (localized on <10% of ions): {np.sum(PR<0.1)}")
    # where do the most localized modes live?
    rad = np.hypot(r[:, 0], r[:, 1]); rmax = rad.max()
    loc = np.argsort(PR)[:5]
    for m in loc:
        wts = v2[:, m]; rbar = np.sum(wts * rad) / np.sum(wts)
        print(f"    localized mode omega={om[m]:.3f}  PR={PR[m]:.3f}  mean radius of its energy = {rbar/rmax:.2f} of crystal radius")
    # center of mass modes should sit exactly at trap frequencies
    com = np.array([np.linalg.norm(np.sum(V.reshape(N,3,3*N)[:, a, :], axis=0))/np.sqrt(N) for a in range(3)])
    print(f"  top of band / sqrt(beta): {om.max()/np.sqrt(beta):.3f}  (1.000 means the z COM mode is the highest)")
    np.savez(f"crystal_N{N}_beta{beta:g}.npz", r=r, w2=w2, V=V)
