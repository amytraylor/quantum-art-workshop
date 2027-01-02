# The drumhead's crystal: 64 equal ions in one flat layer, held in a round harmonic trap.
# Finds the lowest-energy arrangement from many starts, gives each pad an ion, and writes ../crystal64.js.
# Units: in-plane trap frequency, mass and Coulomb constant are 1.   python3 flat_crystal.py
import pathlib, numpy as np
from scipy.optimize import minimize, linear_sum_assignment
N = 64
def energy(q):
    p = q.reshape(N, 2); d = p[:, None] - p[None]; r = np.sqrt((d**2).sum(-1)) + np.eye(N)
    inv = 1/r - np.eye(N)
    return .5*(p**2).sum() + .5*inv.sum(), (p - (d*(inv/r**2)[..., None]).sum(1)).ravel()
rng, best = np.random.default_rng(1), None
for _ in range(40):
    s = minimize(energy, rng.normal(size=2*N)*2.5, jac=True, method='L-BFGS-B', options=dict(maxiter=4000, ftol=1e-15, gtol=1e-9))
    if best is None or s.fun < best.fun: best = s
p = best.x.reshape(N, 2)
# out-of-plane stiffness is w_z^2 - L, where L is the graph Laplacian with weights 1/d^3
d = np.linalg.norm(p[:, None]-p[None], axis=-1) + np.eye(N); W = d**-3. - np.eye(N); L = np.diag(W.sum(1)) - W
lam = np.linalg.eigvalsh(L)
# pads (row 0 nearest the player) pressed into a disc, then matched to ions so that no one is far from its pad
g = (np.arange(8)-3.5)/3.5; u, v = np.meshgrid(g, g); pad = np.stack([u*np.sqrt(1-v**2/2), v*np.sqrt(1-u**2/2)], -1).reshape(N, 2)
R = np.linalg.norm(p, axis=1).max(); q = None
for a in np.linspace(0, 2*np.pi, 180, endpoint=False):       # the crystal may be turned freely
    c = p @ np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])/R; D = ((pad[:, None]-c[None])**2).sum(-1); i, j = linear_sum_assignment(D)
    if q is None or D[i, j].sum() < q[0]: q = (D[i, j].sum(), c[j]*R)
print('energy', best.fun, 'largest force', abs(best.jac).max(), 'lambda', lam[:3], lam[-1], 'mean pad miss / R', np.sqrt(q[0]/N), 'radius', R)
out = ','.join('%.5f' % x for x in q[1].ravel())
pathlib.Path(__file__).parent.parent.joinpath('crystal64.js').write_text('// Made by src/flat_crystal.py. x, y of the ion under each pad, row by row from the bottom left.\nself.CRYSTAL64=[%s];\n' % out)
