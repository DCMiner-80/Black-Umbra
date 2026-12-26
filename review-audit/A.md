# Reviewer Gate A — Performance & Frame-Time Audit

Auditor: Reviewer Sub-Agent A
Scope: all Worker 1–4 changes (`shared/tuning.ts`, `shared/movement.ts`, `server/match.ts`, `src/game/engine.ts`, `models.ts`, `springs.ts`, `weaponRig.ts`, `ballistics.ts`, `shieldFeedback.ts`, `audio.ts`, `acoustics.ts`, `world.ts`, `postfx.ts`, `effects.ts`, `textures.ts`, `pbr/*`).
Evidence: static hot-function scans + runtime pool/cache/timing tests in `tests/reviewer-a-perf.test.ts` (23 tests).

## Verdict

**GATE A: PASS (final re-audit)** — no blocking performance defects found in the changed code, including the post-review remediation patches.
Caveat: high-quality GPU pass timings (GTAO, bloom, two shadow maps, FXAA) were not measured in a real browser/GPU in this audit; static budgets are bounded and low/medium fallbacks are clean.

## Checklist

| Item | Result | Notes |
|---|---|---|
| Zero-allocation hot update/render paths (new code) | **PASS** | `stepMovement`/mantle probe, `Spring.update`, `WeaponRig.update`, `BallisticSystem.onShot/update/spawnImpact/ejectShell`, `GameEngine.frame/updatePrediction/updateCameraAndViewmodel/updateRemotePlayers/updateVehicles/updateLiveSystems`, `SoundSystem.updateAcoustics`, `OcclusionCache.query`, `EnvironmentSampler.update`, `sampleEnvironment`, `Volumetrics.update`, `World.update`, `PostFX.update` contain no `new`, array literals, spread-into-array, `.slice/.filter/.map` (comments stripped). |
| Raycast & probe budgets | **PASS** | Occlusion cache is 64-entry fixed LRU with TTL 180 ms + per-entry ray gap 80 ms; environment reverb rays 1 up + ≤7 horizontal every 240 ms; viewmodel wall probe throttled to 80 ms; mantle/support probes are bounded O(colliders) sweeps (benchmarked). |
| Shader / pass / shadow budget | **PASS (static)** | Low: direct render, no composer/AO/shafts/dust. Medium: render + bloom + grade + output, 2 shafts. High: render + GTAO (0.75 scale, 4–24 samples) + bloom + grade/SSR shader + output + FXAA, 4 shafts, ≤160 dust, 2 shadow-casting directional lights (2048 + 1024). No extra full-scene `SSRPass`. GPU frame time not profiled. |
| Object pooling & recycling | **PASS** | Ballistic tracers (96), shells (48), decals (64), sparks (160) are preallocated, hard-capped, recycled by cursor and cleared/disposed. FxSystem SpritePools (220/240/340), LightPool (5), tracers (72), rings (20) bounded; projectiles removed from map. Audio spatial chains (16) created once, cursor-recycled, disconnected on dispose; reverb buffers built once. |
| Frame-time smoke (CPU) | **PASS** | 20k `stepMovement` frames ≈43 ms; 20k `WeaponRig` updates ≈44 ms; 5k acoustics frames (occlusion queries + throttled sampler) ≈5 ms in this VM. No NaN, no state growth. |
| Pool caps under saturation | **PASS** | 700 mixed shots saturate pools without increasing `root.children.length`; tracers/shells/sparks return to 0 after lifetimes; decals ring-buffer at cap; entity hits create zero decals. |

## Blockers

None.

## Non-blocking findings (pre-existing / low risk)

1. **Pre-existing per-frame allocations in `engine.ts` (baseline, not introduced):**
   - `src/game/engine.ts:1684` `samplePlayers()` returns a fresh `{pos,yaw,pitch,s}` object per remote player per frame; `findIndex((x) => …)` closure at `:1691`; `updateVehicles` `findIndex` closure at `:1824`.
   - `src/game/engine.ts:2160` `const info: HudLiveInfo = {…}` created every frame in `updateHudLive`.
   - Impact: small GC pressure at 10–16 players; unchanged from baseline. Fix if pursuing strict zero-GC: module-level result scratch + indexed loops + persistent `HudLiveInfo` scratch. Not a release blocker.
2. **Event-rate allocations (not per-frame):**
   - `src/game/engine.ts:892,896` shot handler allocates 2 `THREE.Vector3` (same pattern as baseline, now unconditional); `computeShotEnd`/`localShotOrigin` also return new vectors (baseline).
   - `src/game/shieldFeedback.ts:258–275` `runAnimation()` creates WAAPI `Animation` objects, options object and an `onfinish` closure per hit animation; `onHit` creates up to 16 on shield break. Event-rate, bounded compaction + `splice` release on finish. Fine at weapon fire rates.
3. **Minor string writes in shield overlay:**
   - `src/game/shieldFeedback.ts:191,208` fallback (non-WAAPI browsers) writes `String(...)` to `opacity`; `:286` `writeRechargeOpacity()` writes `String(q)` only when the quantized (0.01) value changes. No DOM node creation; non-blocking.
4. **Hard-coded pool caps not in `TUNING_CONFIG`:**
   - `src/game/effects.ts:750–753` (220 smoke, 240 fire, 340 sparks, 5 lights), `:945` (72 tracers), `:1194` (20 rings); `src/game/ballistics.ts:226` (`MAX_SPARKS = 160`); `src/game/audio.ts:28` (`SPATIAL_CHAIN_COUNT = 16`, while `audio.maxVoices` default is 36). All pools are bounded and safe; some caps (e.g. 16 spatial chains) may throttle dense 8v8 firefights more than `maxVoices` suggests. Consider exposing in tuning (Lead / Worker 4).
5. **Occlusion cache misses for continuously moving emitters:**
   - Cache key includes the emitter's quantized 0.5 m cell, so a player strafing continuously produces a miss per cell change (measured 3249 raycasts / 5000 frames in a moving-emitter probe, 12 ms total). Still bounded and cheap; no action needed unless profiling shows otherwise.
6. **High-tier GPU frame time unverified:**
   - `src/game/postfx.ts:340` GTAO and `src/game/world.ts:770` second shadow-casting directional light are enabled only on `high`; `PostFX.render` catches composer errors and falls back to direct render, so a runtime failure cannot black-screen, but it could silently disable post-fx if GTAO throws. Needs one in-browser high-quality frame-time check. (Worker 3 / Lead)
7. **High-quality cascade shadow is a second static map, not camera-following:**
   - `src/game/world.ts:767–787` near shadow light covers a fixed arena region (`nExt = min(34, halfSize*0.72)`), splitting sun energy 0.6/0.4. Bounded cost (+1 shadow pass), visually intentional per Worker 3; monitor on integrated GPUs.

## Coverage details

- **Static scan:** custom brace-matching extractor + comment-stripped regex scans for `new`, array literals, `Array.from`, `.slice/.filter/.map`, spread arrays in the hot bodies listed above.
- **Audio cache tests:** steady emitter 300 queries @16 ms → rayCount ≤ ceil(duration/TTL)+2 and >85% cache hits; TTL=20 ms + interval=500 ms → only 1 ray over 0–390 ms with repeated throttleHits; 200 unique emitters → exactly 136 LRU evictions at capacity 64; reverb sampler 5000 frames @16 ms → bounded samples/rays; `maxRays` clamped to 5–12.
- **Pool tests:** runtime `BallisticSystem` saturation/clear/dispose with parent/child node count invariance; config-driven cap test (12 tracers, 6 shells, 5 decals); static contract checks for FxSystem/audio pools.
- **Timing tests:** generous thresholds (2.5 s) to avoid CI flakiness; actual measured times were 43 ms, 44 ms, and 5 ms respectively.

## Commands and results

- `npx tsc --noEmit` → exit 0.
- `npx vitest run tests/reviewer-a-perf.test.ts` → **23 passed / 23** (≈0.23 s).
- Baseline Worker tests (run by Lead before review): 94 passed / 94.

## Final re-audit after remediation (Gate A still PASS)

Re-audited the changes made after the first Gate A sign-off:
- `shared/movement.ts`: jump-vs-mantle guard refinement and mantle start-step timer (`advanceMantle`). The comment-stripped hot-body scan for `stepMovement` and `tryStartMantle` still finds no `new`, array literal, spread, `.slice`, `.filter`, `.map` or `Array.from`; the 20k-step timing smoke still passes.
- `src/game/engine.ts` + `src/game/weaponRig.ts`: new viewmodel wall-clip guard. The probe stays inside the existing throttled branch (`wallProbeTimer <= 0`, reset to `0.08 s`) and calls a local height-aware `raycastColliders` that scans colliders with scalar math only (no arrays, closures or objects). `computeWallClipBlock` and `resolveWallClipTuck` write into the preallocated `wallClipPose` scratch object. Live FOV reads and the removed audio/PostFX casts add no per-frame allocations. Static `updateCameraAndViewmodel` and `frame` allocation scans still pass.
- `shared/combatCollision.ts` + `server/match.ts` + `server/bots.ts`: server-side combat helpers only; they do not run in the client render/update loop. `raycastColliders3D` and `segmentBlocked3D` allocate nothing; `resolveCircleAtHeight` returns one small result object only on a melee/blade lunge event, not per frame. Collider scans remain O(colliders) and bounded.
- `shared/weapons.ts` / `shared/tuning.ts` / `src/app/storage.ts` / `src/app/Modals.tsx`: data and settings-range changes only; no hot-path impact. Pool caps and pass budgets are unchanged.

Re-audit commands:
- `npx tsc --noEmit` → exit 0.
- `npx vitest run tests/reviewer-a-perf.test.ts` → **23 passed / 23** (≈0.22 s). No test changes were needed; no budgets were weakened.
- Final re-audit verdict: **GATE A PASS — 100%**.

## Files owned/written

- `tests/reviewer-a-perf.test.ts` (new; unchanged in re-audit)
- `review-audit/A.md` (this report; updated with re-audit section)
