"""Axial and transverse normal-mode spectra of N ions in a linear Paul trap (James, Appl. Phys. B 66, 181 (1998)),
expressed as microtonal scales in cents above the COM mode."""
import numpy as np
from scipy.optimize import fsolve

def equilibrium(N):
    # dimensionless positions u_m: u_m - sum_{n<m} 1/(u_m-u_n)^2 + sum_{n>m} 1/(u_m-u_n)^2 = 0
    def F(u):
        d = u[:, None] - u[None, :]
        np.fill_diagonal(d, np.inf)
        return u - np.sum(np.sign(d) / d**2, axis=1)
    u0 = np.linspace(-1, 1, N) * 0.5 * N**0.56   # James's scaling for the chain length
    u = fsolve(F, u0, xtol=1e-12)
    return np.sort(u)

def axial_hessian(u):
    N = len(u)
    d = np.abs(u[:, None] - u[None, :])
    np.fill_diagonal(d, np.inf)
    A = -2.0 / d**3
    np.fill_diagonal(A, 1.0 + 2.0 * np.sum(1.0 / d**3, axis=1))
    return A

def spectra(N, alpha):
    u = equilibrium(N)
    A = axial_hessian(u)
    mu_ax = np.sort(np.linalg.eigvalsh(A))               # omega^2 / omega_z^2, COM = 1
    mu_tr = np.sort(alpha**2 - (mu_ax - 1.0) / 2.0)      # transverse, in units of omega_z^2
    return u, mu_ax, mu_tr

cents = lambda r: 1200.0 * np.log2(r)

if __name__ == "__main__":
    print("AXIAL modes, cents above COM (omega_p / omega_z), by N")
    print("  N  " + "".join(f"{p:>8d}" for p in range(1, 13)))
    for N in list(range(2, 13)) + [20, 50]:
        _, mu, _ = spectra(N, 10.0)
        c = cents(np.sqrt(mu))
        print(f"{N:3d}  " + "".join(f"{x:8.0f}" for x in c[:12]))
    print("\nSpread of each mode's pitch across N=2..50 (cents):")
    allc = {N: cents(np.sqrt(spectra(N, 10.0)[1])) for N in range(2, 51)}
    for p in range(12):
        vals = [allc[N][p] for N in range(max(p + 1, 2), 51) if len(allc[N]) > p]
        print(f"  mode {p+1:2d}: {min(vals):7.1f} .. {max(vals):7.1f}  (range {max(vals)-min(vals):5.1f} cents)")
    print("\nTRANSVERSE modes for N=7, cents below the transverse COM, vs anisotropy alpha = omega_x/omega_z")
    for alpha in [10.0, 5.0, 3.0, 2.5, 2.2]:
        _, mu_ax, mu_tr = spectra(7, alpha)
        crit = np.sqrt((mu_ax[-1] - 1) / 2)
        if mu_tr[0] <= 0:
            print(f"  alpha={alpha:4.1f}: zigzag (lowest mode soft); critical alpha = {crit:.3f}")
            continue
        c = cents(np.sqrt(mu_tr) / alpha)
        print(f"  alpha={alpha:4.1f} (crit {crit:.3f}): " + " ".join(f"{x:6.0f}" for x in c))
    print("\nEquilibrium spacings for N=7 (dimensionless):", np.round(np.diff(equilibrium(7)), 3))
