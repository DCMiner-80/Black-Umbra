# Tactical Movement / Sprint & Feel Review

Reviewer: Read-only gameplay/architecture sub-agent
Scope: `shared/movement.ts`, `shared/tuning.ts`, `server/bots.ts`, `server/match.ts`, `src/game/engine.ts`, `src/game/weaponRig.ts`, `tests/movement-swarm.test.ts`, `tests/tactical-feel-swarm.test.ts`, `tests/developer-mode-swarm.test.ts`, and reviewer regression tests.
Date: 2026-12-26 (re-review after T1/T2 fixes)

## Verdict: **PASS**

Both prior blockers are fixed and verified in source, by regression tests, and by an independent runtime probe against the real `Match` class. The shared movement core, client prediction, FOV, weapon carry pose, slide/mantle integration, bot sprint gates, and prior reviewer suites still pass with no new gameplay blocker.

## Re-review of prior blockers

### T1 — Server sprint authority while firing / aiming / reloading / crouched: FIXED

Changes verified:
- `server/match.ts:565-566`: `applyIncoming()` derives `fire`, `zoom`, `reload`, `crouch` from the raw input and stores `sprint = Boolean(raw.sprint) && !fire && !zoom && !reload && !crouch`.
- `server/match.ts:837-838`: `movePlayer()` gates the committed command with `cmd.sprint = Boolean(inp.sprint) && !inp.fire && !inp.zoom && !inp.reload && !p.reloading && !inp.crouch && inp.forward > 0.1`.
- `shared/movement.ts` is unchanged: it still cancels sprint on jump, crouch/slide, mantle, missing forward input, and walking off an edge.
- A malicious client that asks for sprint while firing cannot shoot and sprint: `tryFire()` only runs when `p.input.fire` is true, and that same flag forces `sprint` false and `cmd.sprint` false. The same applies to zoom, reload and crouch.

Independent runtime probe (`/tmp/gameplay-probe.ts`, outside the repo, real `Match` with 60 Hz ticks, 45 ticks per hostile case):

| Hostile input (with `forward:1, sprint:true`) | Server stored `sprint` | Ever `move.sprinting` | Max speed | Snapshot `sprinting` |
| --- | --- | --- | --- | --- |
| `fire:true` | false | false | 7.10 m/s (walk) | false |
| `zoom:true` | false | false | 7.10 m/s | false |
| `reload:true` | false | false | 7.10 m/s | false |
| `crouch:true` | false | false | 4.40 m/s (crouch) | false |
| `fire:true, zoom:true` | false | false | 7.10 m/s | false |
| `fire+zoom+reload+crouch` | false | false | 4.40 m/s | false |

Legitimate baseline on the same probe: forward + sprint starts sprinting on tick 14 (0.233 s at 60 Hz, matching the 0.22 s windup within one tick), speed 9.60 m/s, snapshot `sprinting:true`. Early speed at tick 12 was 7.10 m/s (no boost during windup).

### T2 — Sprint during an active reload: FIXED

Changes verified:
- `src/game/engine.ts:1501-1502`: `wantsSprint()` now returns false when `this.local?.reloading` is true, in addition to `!this.keys.has('KeyR')`, `!this.isZoomActive()` and `!this.fireHeld`. Both `buildInput()` (line 1534) and `updatePrediction()` (line 1685) use this predicate. `this.local` is the local snapshot player (`engine.ts:454`), and the server snapshot sends `reloading` for every player (`server/match.ts:2681`).
- `server/bots.ts:396`: bot sprint now requires `!input.reload && !self.reloading` (plus `!input.zoom && !input.fire && !input.crouch` and `forward > 0.55`). Bot reload inputs are set at `bots.ts:344-346` before this line.
- `server/match.ts:837-838`: the server also cancels sprint whenever authoritative `p.reloading` is true, even when the raw client input has `reload:false` and `sprint:true`.
- `server/match.ts:565-566`: pressing reload drops sprint on the same input tick.

Independent runtime probe (5 ammo, press reload, then release R and send `sprint:true, forward:1, reload:false` every tick):
- Reload started: true. Sprint on the reload-press tick: false.
- During the full 1.9 s reload (114 ticks): `move.sprinting` never became true; max speed stayed 7.10 m/s (walk). Snapshot `sprinting:false` throughout.
- After the reload finished: ammo refilled to 36; holding forward + sprint engaged normally and reached 9.60 m/s; snapshot then showed `sprinting:true, reloading:false`.
- Regression test `'rejects client sprint requests while firing, aiming, reloading or crouched'` in `tests/developer-mode-swarm.test.ts` covers hostile raw inputs and live `movePlayer` cancellation. `tests/tactical-feel-swarm.test.ts` covers the updated engine/bot/server wiring regexes.

### Live sprint cancel checks (runtime probe)

- Sprint at 9.60 m/s → fire input: `sprinting:false`, `input.sprint:false` on the same tick; speed decays from 9.60 to 8.10 m/s immediately; releasing fire and re-running 45 ticks resumes sprint at 9.60 m/s.
- Sprint → zoom input: `sprinting:false`, `input.sprint:false`; releasing zoom resumes sprint.
- Sprint → jump: `sprinting:false`, airborne; after landing and re-running 45 ticks resumes sprint on ground.
- Sprint → crouch/slide: `sliding:true`, `sprinting:false` immediately; peak slide speed 12.03 m/s, below the Reviewer D cap `walkSpeed * 1.75 + 1.5 = 13.925 m/s`.

## Checks that passed

- **Windup and speed:** sprint winds up for 0.22 s, reaches 9.6 m/s on forward ground input, and leaves walk speed (7.1 m/s) unchanged without the sprint flag. Live tuning of `movement.sprint.speed` and `.enabled` works and is deterministic.
- **Core cancel cases:** jump, crouch, slide start, mantle, walking off a ledge, no forward input, and releasing the sprint request all clear `sprinting` and reset `sprintTime`. Slide-from-sprint stays within the Reviewer D cap. No sprint+jump, sprint+slide, or crouch-toggle speed exploit was found in the core.
- **Client/server core parity for normal input:** both call the same `stepMovement()` with the same tuning and speed multipliers; both reset sprint state on respawn and server movement snapshots expose `sprinting`. No reconciliation jitter was found from windup, because `resetMoveState()` clears both sprint fields on teleport/respawn and windup is deterministic.
- **FOV and ADS:** sprint FOV is `rigPose.sprint * movement.sprint.fovKick` and is added to base FOV only outside ADS; when `zoomed` is true the FOV target is the live per-weapon `zoomFov`. Sprint pose/FOV are suppressed while firing, aiming, reloading, dead, or in a vehicle. The earlier HUD `.ads` fix using `info.zoomed` is intact.
- **Weapon rig:** the sprint carry spring lowers/cants the weapon smoothly and recovers; `sprintBlend` is a single `Spring` allocated in the constructor, and `update()` adds only scalar math. No allocations were found in movement, prediction, footstep, or rig hot paths.
- **Bots:** bots now request sprint only for forward runs without aim, fire, crouch, reload input, or active reload. Reviewer D's bot accuracy and 8v8 stress tests still pass.
- **Balance/regression suites:** Reviewer D movement fuzz, speed cap, slide/mantle, 8v8 stress, and TTK/shield tests pass unchanged. Reviewer B netcode passes unchanged.
- **Tuning / tests:** new tuning fields are typed and consumed live; `jumpSpeed` reset value remains 8.8 as Reviewer C requires. `tests/movement-swarm.test.ts` changes only renamed test descriptions and relaxed jump-arc thresholds; current values (apex 2.36 m, airtime 1.07 s) still clear even the old 2.2 m / 0.95 s thresholds, so this is not a weakened assertion. New sprint tests cover windup, speed, cancels, slide-from-sprint, determinism, live tuning, rig pose, static wiring, hostile-input gating, live `movePlayer` cancellation, and active-reload gating.

## Non-blocking notes

1. `applyIncoming()` can still store `sprint:true` in the cleaned input while an authoritative reload is active and the raw `reload` flag is false (probe reported `rawSprintStoredWhileReloading:true`). `movePlayer()` blocks the speed boost and the snapshot reports `sprinting:false`, so there is no gameplay effect. As defense-in-depth, also gate `sprint` on `!p.reloading` in `applyIncoming()`, or move the sprint predicate into one shared server helper.
2. Client `wantsSprint()` uses `this.local.reloading` from the latest server snapshot. For the brief window before the first reload snapshot arrives (client tapped R and released before the next snapshot), local prediction can request sprint, but the server's `p.reloading` gate rejects it, so no speed boost is granted. No client-side exploit results.
3. Prior note 3 remains: `wantsSprint()` can request sprint while dead because `isActive()` does not require `local.alive`. The server ignores movement for dead players and respawn resets state, so this is harmless; a `local.alive` guard would be cleaner.
4. Client/server sprint predicate logic is still expressed in three places (client `wantsSprint`, server `applyIncoming`/`movePlayer`, bots). Static wiring tests plus the new runtime regression test cover the current rules; a shared predicate would reduce future drift.
5. Jump feel remains close to the old arc (gravity 16 → 16.4 only); if a more modern low jump is wanted, that is a tuning choice, not a defect.

## Commands run

- `npx tsc --noEmit` — exit 0.
- `npx vitest run tests/tactical-feel-swarm.test.ts tests/movement-swarm.test.ts tests/developer-mode-swarm.test.ts tests/weapon-feel-swarm.test.ts tests/reviewer-b-netcode.test.ts tests/reviewer-d-playtest.test.ts` — **6 files, 80/80 tests passed**.
- Independent `npx tsx /tmp/gameplay-probe.ts` — exit 0; probe JSON pasted in the sections above. Probe file lives in `/tmp` and is not part of the repository.
