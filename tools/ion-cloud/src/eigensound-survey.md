# Eigensound survey (for the ion-trap sonification plan)

Source: sandner-art/VST-Eigensound-Lite, cloned 2026-12-24. Code Apache 2.0, text CC BY-SA 4.0.

## What the repo is
A Jekyll site plus ~10 single-file browser apps (HTML + Web Audio API), each with many
versioned copies, plus paper drafts (P1-P4). No build, no tests, no shared library.
The only eigen-solver anywhere is math.js `eigs` (dense, pure JS).

## Per app

### Eigensound Lite (eigensound_lite.html, the headline "quantum sonification" app)
- No eigenproblem is solved. Energy levels are closed-form: particle-in-box n^2,
  harmonic oscillator n+1/2, "double well" = box levels with an ad hoc splitting
  0.1*E*exp(-barrier). Hard-coded to 8 levels.
- Wavefunctions are evaluated analytically on 200 points for drawing only.
- energyToFrequency: linear (f0*E/E1), "log" (identical to linear in effect),
  octave (f0*2^(normalized E)), normalize (f0..4f0 linear). One sine per level.
- Superposition / entanglement / tunneling / decoherence "modes" are hand-written
  audio behaviours (beats, random jumps, detuning), not simulation output.
- Sequencer: quantum walk, spin chain, thermal sampling -> note events.

### eigensound|vector (eigensound-vector_v98.html; the eigensound-vector/ folder is an unfinished refactor stub)
- The only app that diagonalizes anything. User edits a 6x6 complex matrix H,
  presets diagonal / tridiagonal / circulant. math.eigs on every edit.
- Mapping (modal mode): f_k = (200 + 100*|Im lambda_k|) * (1 + 0.1 k) Hz, clamped 80-8000.
  Decay time constant from -Re lambda. Amplitude from exp(2 Re lambda) and |Im lambda|.
- Other synthesis modes (harmonic, inharmonic, FM, additive) use only lambda_1 as a
  fundamental and ignore the rest of the spectrum.
- Excitation: project excitation vector with inv(V) (correct for dx/dt = Hx).
- Eigen-filter: one biquad bandpass per eigenvalue, Q = 5 + 20|Re lambda|, plus
  waveshaper; gains from a heuristic of Re/Im lambda.
- "Quantum uncertainty" = random pitch jitter; "gravitational curvature" = global
  pitch multiplier; cosmetic.
- Verified bug: Hermitian toggle defaults ON, and the presets store frequency in the
  imaginary part of the diagonal, so setHermitian zeros it. Default state has all six
  eigenvalues = -0.1 and pitches 200,220,...,300 Hz independent of H. A real Hermitian
  Hamiltonian (real eigenvalues) produces no eigenvalue-dependent pitch in this app.

### Eigensound GR/QM (eigensound-v030-complete.html, P2)
- Parameter-mapping synth: up to 8 harmonics, sliders labelled uncertainty, redshift,
  time dilation, coherence. No matrices. MIT per its README (inside an Apache repo).

### P5 scientific_music_visualizer
- Audio in -> visuals out. "Phonon dispersion" preset is a 15x15 grid of dots driven
  by FFT bins with a spring force. Not a lattice dynamics calculation.

### Others (Archimedea, Euclid, Foucault, Geometrical, Inversion, MolecularSynth, Quantum-Orbital)
- Geometry/visualization or data-to-timbre mapping. MolecularSynth maps atom type to
  timbre, no normal modes. Nothing in the repo touches Coulomb crystals, Hessians,
  trapped ions or normal-mode analysis.

## Scaling measurement (math.js 11.11.2, node 22, real symmetric dense)
n=6: 1 ms | n=25: 15 ms | n=50: 35 ms | n=100: 323 ms | n=200: 4.2 s
Roughly n^3: 3N=3000 (N=1000 ions, 3D) extrapolates to hours. Not a browser job.
The P3 paper draft itself says the exact method is real-time only for n < 100.

## Implications
- Eigensound supplies a sonification vocabulary (eigenvalue -> pitch, Re -> decay,
  eigenvector projection -> excitation amplitudes, per-mode resonant filter bank) and a
  UI pattern. It supplies no solver and no physics for ion crystals.
- Reusable idea worth keeping: excite(v) = project a spatial kick onto the modes via
  V^-1 (V^T for the symmetric Hessian), play each mode at its frequency with that
  amplitude. For an ion crystal this is literally "tap the crystal here, hear it ring".
- Pipeline that fits Greg's suggestion: compute equilibrium + Hessian + modes offline
  (numpy/scipy eigh or C++ LAPACK; N=1000 in 3D is a 3000x3000 symmetric eigh,
  seconds), export frequencies + mode vectors, sonify in a separate audio layer.
- Perceptual budget: 3N modes is far more partials than anyone hears as structure.
  Complexity will come from the mode *shapes* (which ions move together) and from
  time-varying excitation, not from counting partials.
