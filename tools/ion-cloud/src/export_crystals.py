"""Build N-ion crystals for several trap shapes and export modes compactly for the web app.
Per crystal: <name>.json = {"b64": base64 of [header JSON length (uint32) + JSON + float32 pos[N*3] + float32 omega[3N] + float32 colscale[3N] + int8 V[3N*3N] (row-major, V[i,p])]}"""
import numpy as np, json, sys, struct, time
import ion_crystal as ic

def export(name, N, beta, seed=0):
    t = time.time()
    r, w2, V, t_min, t_eig, res = ic.crystal(N, beta, seed)
    om = np.sqrt(np.clip(w2, 0, None)).astype(np.float32)
    # center and scale positions so the crystal fits in a unit-ish box
    r = r - r.mean(axis=0)
    scale = np.max(np.linalg.norm(r, axis=1))
    pos = (r / scale).astype(np.float32)
    colmax = np.max(np.abs(V), axis=0); colmax[colmax == 0] = 1
    Vq = np.round(V / colmax * 127).astype(np.int8)
    meta = dict(name=name, N=N, beta=beta, omega_min=float(om[om > 1e-3].min()), omega_max=float(om.max()),
                zero_modes=int(np.sum(w2 < 1e-6)), extent=float(scale), aspect_z=float(np.max(np.abs(r[:, 2])) / np.max(np.hypot(r[:, 0], r[:, 1]))))
    hdr = json.dumps(meta).encode()
    raw = struct.pack("<I", len(hdr)) + hdr + pos.tobytes() + om.tobytes() + colmax.astype(np.float32).tobytes() + Vq.tobytes()
    import base64
    json.dump({"format": "ioncloud-modes-v1", "b64": base64.b64encode(raw).decode()}, open(f"ioncloud/data/{name}.json", "w"))
    print(f"{name}: N={N} beta={beta} minimize {t_min:.1f}s eig {t_eig:.1f}s, zero modes {meta['zero_modes']}, band {meta['omega_min']:.3f}..{meta['omega_max']:.3f}, aspect {meta['aspect_z']:.2f}, file {(4+len(hdr)+pos.nbytes+om.nbytes*2+Vq.nbytes)/1e6:.2f} MB", flush=True)
    return meta

CRYSTALS = [("sphere", 500, 1.0), ("planar", 500, 16.0), ("cigar", 500, 0.02), ("sphere1000", 1000, 1.0), ("chain", 30, 0.0025)]

if __name__ == "__main__":
    only = sys.argv[1:]                      # names to (re)build; none = all
    metas = {}
    try: metas = {m["name"]: m for m in json.load(open("ioncloud/data/index.json"))}
    except Exception: pass
    for name, N, beta in CRYSTALS:
        if only and name not in only: continue
        metas[name] = export(name, N, beta)
    json.dump([metas[n] for n, _, _ in CRYSTALS if n in metas], open("ioncloud/data/index.json", "w"), indent=1)
