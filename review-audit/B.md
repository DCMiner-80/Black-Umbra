# Reviewer Sub-Agent B — Netcode, Determinism & Collision Guard

**Final gate status: PASS** (re-audit after remediation of B1 and B2).
No production code was edited by this reviewer.

Files owned/written by this reviewer:
- `tests/reviewer-b-netcode.test.ts` — 26 tests, 26 passed
- `review-audit/B.md`

Final commands and results:
- `npx tsc --noEmit` → exit 0
- `npx vitest run tests/reviewer-b-netcode.test.ts` → **26 passed / 26**, exit 0

---

## Final checklist

| Area | Result | Evidence |
|---|---|---|
| Tick determinism (`stepMovement`) | **PASS** | Bit-identical movement across two runs with mixed 16/33/50 ms ticks (jump, air strafe, slide, clamber). No randomness or wall-clock reads in `shared/movement.ts`. |
| Client prediction vs 30 Hz server | **PASS** | 60 Hz substeps vs 30 Hz server stays close over open-ground jump-strafe. Auto-mantle onto a 2.4 m crate now advances the mantle arc on its start tick (`advanceMantle`), keeping server and client in phase; alignment test passes. |
| Speed multipliers (infected / ball / flag) | **PASS** | Server and client prediction agree within 0.05 m/s for all multiplier combinations. |
| Snapshot compatibility | **PASS** | `sliding`, `mantling`, bolt `kind: 'bolt'` and `weapon: 'sniper'` serialize and typecheck. Engine and `BallisticSystem` skip instant sniper tracers; `FxSystem` renders the bolt. |
| Authoritative `MoveState` sync | **PASS** | Respawn, melee/void-blade lunges, and vehicle enter/exit all keep `p.move` aligned with player fields. |
| Sniper bolt netcode & swept collision | **PASS** | 5/5 tests: one shot event, later swept hit/kill, no double hits, 50 ms max-tick sweep across 12 m, wall stop, low-cover fly-over, tall-cover stop, teammate pass-through, dead-target ignore, outside bubble block, vehicle damage, range expiry, no owner damage, no explosion. |
| Slide / bounds / mantle geometry | **PASS** | Slide into walls/corners/edge has no penetration or sticking; 3.2 m geometry is still refused with `mantle.maxHeight = 2.8`; covered landing spots abort; clamber stays in bounds; jump at a 2.4 m crate jumps and later auto-clambers. |
| Combat collision on standable tops (B1) | **PASS — fixed** | `shared/combatCollision.ts` (`raycastColliders3D`, `segmentBlocked3D`, `resolveCircleAtHeight`) wired into hitscan, rocket world hits, blade/melee LOS and lunges; bots use eye-to-eye 3D sight for combat. All four original B1 reproductions now pass. |
| First-person viewmodel clipping (B2) | **PASS — fixed** | Per-weapon solver in `weaponRig.ts` + height-aware, throttled engine probe active on platforms. Stronger invariant test passes for every weapon reach. |
| N1 — jump pre-empts clamber | **PASS — fixed** | Forward + jump inside clamber range jumps (`jumped=true`, `mantling=false`); a crouched jump that cannot execute still permits clamber after a slide. New regression test passes. |
| N2 — clamber prediction residual | **PASS — fixed** | Mantle progress advances on the start step in shared movement, used by server and client. Auto-mantle alignment test passes. |

---

## Remediation verification

### B1 — Height-aware combat collision (Worker 1)
Original failures: pulse hitscan missed on/onto crate tops, ground shots were blocked by low cover, blade/melee could not hit on the same crate top, and a rocket fired while standing on a crate exploded at the owner's feet (0.81 m from eye).

Verified now by the original tests, unchanged in their assertions:
1. `lets pulse-rifle hitscan hit a target on the same 2.4 m crate top` — PASS
2. `lets ground hitscan hit an enemy standing on a crate top and shoot over low cover` — PASS
3. `lets void-blade and regular melee hit an enemy on the same crate top` — PASS
4. `does not detonate a rocket at the feet of a player standing on a crate top` — PASS

The sniper bolt's existing 3D swept collision tests remain 5/5 passing; `Match.endMatch` now clears in-flight projectiles/bubbles.

### B2 — Viewmodel wall-clip guard (Worker 2)
Original failures: fixed 0.34 m tuck could not keep a 1.21 m sniper muzzle behind a wall at 0.42 m player clearance, and the probe was disabled whenever `pred.y > 0.15`.

The stale static regex expecting `rp.z + block * <const>` was replaced with a test of the real solver from `src/game/weaponRig.ts`:
`createWallClipPose`, `wallClipWorstOriginZ`, `wallClipSafeDistance`, `wallClipZeroReach`, `wallClipProbeMax`, `wallClipMaxRetract`, `computeWallClipBlock`, `resolveWallClipTuck`, `resolveWallClip`.

Verified for every viewmodel muzzle reach (pulse 0.915, sidearm 0.29, shotgun 0.86, sniper 1.21, rocket 0.84, void blade 0.95, turret 0.86):
- At touching clearance (`wallDist = playerRadius`) and any closer distance, `block = 1` and `muzzleZ >= -(playerRadius - wallClipMargin)` (`-0.36` with default radius 0.42 / margin 0.06). Sniper muzzle sits at camera-space `z = -0.36`, behind the wall plane at `-0.42`.
- Across 160 sampled distances from open space (`probeMax`) to touching clearance, wall pressure is monotonic in `[0, 1]` and `muzzleZ >= -wallDist` at every sample — the muzzle never crosses the wall plane at any approach distance.
- Open space beyond `probeMax` gives `block = 0`, zero retract and zero tilt.
- Engine source uses `resolveWallClipTuck`, `clip.retractZ`, `clip.tilt`, and active weapon `Math.abs(model.muzzle.z)` reach; the old `rp.z + block * <literal>` tuck is gone.
- Probe runs from barrel height (`pred.y + eye - 0.08`), passes `probeY` to the local height-aware `raycastColliders`, skips colliders with `top <= probeY + 0.06` (crate the player stands on, low cover) and overhead geometry, and is throttled to 80 ms. The `pred.y > 0.15 ? probeMax : ...` bypass is gone.
- Viewmodels remain unscaled in camera space (`viewGroup.scale.set` / per-model scale absent).

### Non-blocking findings
- Bot navigation path adjacency checks remain 2D by design; bot combat sight now uses eye-to-eye 3D visibility.
- B2 is verified by geometry solver tests and engine source assertions, not by an in-browser WebGL screenshot. A visual spot-check of the lowered viewmodel near walls is still recommended before release.
- Real-world latency/packet-loss playtests were not run; netcode checks use deterministic synthetic clocks and direct `Match` ticks.

---

## Coverage summary (26 tests)

- 5 determinism/prediction/snapshot tests
- 3 authoritative `MoveState` sync tests (respawn, lunges, vehicles)
- 5 sniper bolt netcode and swept collision tests
- 7 geometry tests (slide wall/corner, 3.2 m refusal, blocked landing, bounds, jump-then-clamber, N1 jump priority)
- 4 B1 combat collision tests
- 2 B2 viewmodel wall-clip tests
