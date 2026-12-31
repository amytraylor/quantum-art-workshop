"""Tap one ion of a stored crystal, project onto the normal modes, report what gets excited, render audio.
x(t) = sum_p a_p v_p cos(omega_p t) exp(-t/tau), a_p = v_p . kick.  Pitch scale: in-plane trap frequency -> F0 Hz."""
import numpy as np, sys
from scipy.io import wavfile

def load(name):
    z = np.load(name); return z["r"], z["w2"], z["V"]

def analyze(r, w2, V, ion, direction, label):
    N = len(r); om = np.sqrt(np.clip(w2, 0, None))
    kick = np.zeros(3 * N); kick[3 * ion + direction] = 1.0
    a = V.T @ kick
    p = a**2 / np.sum(a**2)
    live = om > 1e-3
    n_eff = 1.0 / np.sum(p**2)
    cent = np.sum(p[live] * 1200 * np.log2(om[live] / om[live].min()))
    top = np.argsort(p)[::-1][:5]
    print(f"{label}: effective number of modes excited {n_eff:.0f} of {3*N}; energy-weighted mean pitch {cent:.0f} cents above band bottom")
    print("   strongest modes (omega, share):", ", ".join(f"({om[m]:.3f}, {p[m]*100:.1f}%)" for m in top))
    return a

def render(r, w2, V, a, mic_ion, fname, F0=110.0, seconds=6.0, tau=2.5, sr=44100):
    N = len(r); om = np.sqrt(np.clip(w2, 0, None)); live = om > 1e-3
    t = np.arange(int(seconds * sr)) / sr
    # microphone = displacement of mic_ion along all three axes, summed; chunk over time
    rows = V[3 * mic_ion:3 * mic_ion + 3, :][:, live]          # (3, modes)
    weights = (rows * a[live]).sum(axis=0)                       # (modes,)
    f = om[live] * F0
    keep = f < sr / 2 * 0.9
    out = np.zeros_like(t)
    for s in range(0, len(t), 8192):
        tt = t[s:s + 8192]
        out[s:s + 8192] = np.cos(2 * np.pi * np.outer(tt, f[keep])) @ weights[keep]
    out *= np.exp(-t / tau)
    out /= np.max(np.abs(out)) + 1e-12
    wavfile.write(fname, sr, (out * 0.9 * 32767).astype(np.int16))
    print(f"   wrote {fname}  (trap frequency -> {F0} Hz, band top -> {om.max()*F0:.0f} Hz)")

if __name__ == "__main__":
    for name, tag in [("crystal_N1000_beta1.npz", "sphere"), ("crystal_N1000_beta16.npz", "planar")]:
        r, w2, V = load(name)
        rad = np.hypot(r[:, 0], r[:, 1]) if tag == "planar" else np.linalg.norm(r, axis=1)
        center, edge = int(np.argmin(rad)), int(np.argmax(rad))
        print(f"\n=== {tag} crystal, N=1000 ===")
        a = analyze(r, w2, V, center, 2, f"tap center ion along z")
        render(r, w2, V, a, center, f"tap_{tag}_center_z.wav")
        a = analyze(r, w2, V, edge, 2, f"tap edge ion along z  ")
        render(r, w2, V, a, edge, f"tap_{tag}_edge_z.wav")
        a = analyze(r, w2, V, edge, 0, f"tap edge ion along x  ")
        render(r, w2, V, a, edge, f"tap_{tag}_edge_x.wav")
