# Operator Grenade / Input / Netcode / HUD Review

Date: 2026-12-26
Reviewer: Read-only code reviewer (sub-agent)
Scope: `shared/tuning.ts`, `shared/weapons.ts`, `server/match.ts`, `server/bots.ts`, `src/app/Modals.tsx`, `src/app/Lobby.tsx`, `src/game/engine.ts`, `src/game/hud.ts`, `src/game/game.css`, `tests/grenade-rmb-swarm.test.ts`, `scripts/browser-grenades.mjs`

## Verdict: **PASS** (final re-review)

The two blocker findings from the first review (G1, G2) are fixed. The unused legacy grenade cap export and the unguarded middle-mouse zoom path were also cleaned up. No functional bug remains in the server loadout, cooldown, pickup caps, right-mouse input path, zoom fallback, or HUD/help control text. Final re-review: `npx tsc --noEmit` exits 0 and 92/92 focused tests pass.

## Resolved blockers

### G1 — How to Play modal documented the old bindings (was High)

File: `src/app/Modals.tsx:360-376`

Fixed. The controls table now lists:
- `['RIGHT CLICK', 'Throw frag grenade']`
- `['SHIFT / MIDDLE CLICK', 'Zoom / scope']`
- `['G', 'Throw plasma grenade']`
- `['Q', 'Throw frag grenade (alternate)']`

The old `RIGHT CLICK — Zoom / scope` and primary `Q` frag labels are gone.

### G2 — Lobby "FIELD NOTES" showed `Q Frag` (was Medium)

File: `src/app/Lobby.tsx:655-665`

Fixed. The field-notes keys now show `RMB Frag` and `Shift Zoom` (plus `G Plasma`). `<kbd>Q</kbd> Frag` is gone. Q remains a working alternate frag key and is no longer presented as the primary binding.

## Re-review verification

### Control-label sweep

Searched the working tree (`src`, `server`, `shared`, `scripts`, `tests`, `index.html`, and repo root; excluding `node_modules`, `dist`, `review-audit`, and `screenshots`) for `RIGHT CLICK ... Zoom`, `RMB ... Zoom`, `Q ... Frag`, `Zoom / scope`, and `MAX_GRENADES_PER_TYPE`.

- No stale user-facing RMB-zoom or primary Q-frag labels remain.
- Remaining matches are intentional: the How to Play alternate-key entry, test assertions that ban the old labels, browser-test checks for the new labels, and the pause overlay's `RMB FRAG` plus `Q FRAG` (Q is still a valid alternate).
- `MAX_GRENADES_PER_TYPE` no longer exists outside audit history.

### HUD predicted zoom fix

File: `src/game/hud.ts:961-966`

`canZoomView` now derives from local `info.zoomed` with the same guards as `.scoped`: local alive, phase `playing`, results not active, and not in a vehicle. `.scoped` uses it for sniper; `.ads` uses it for non-sniper weapons. This removes the server-snapshot lag where `.ads` stayed false under very low frame rates.

Side-effect check:
- `info.zoomed` is `engine.effectiveZoomed`, which is forced false while driving, dead, when zoom input is released, for the Voidblade, and when the match is not `playing`/results are active. Therefore `.ads` cannot stick on after death, pause, vehicle entry, results, or weapon release.
- Sniper and non-sniper classes remain mutually exclusive.
- No new allocation or per-frame DOM work; the same single `classList.toggle` is reused under the shared guard.

### MMB zoom guard

File: `src/game/engine.ts:1480-1486`

Middle-mouse zoom now sets `zoomHeld` only when not paused, briefing is closed, phase is `playing`, the local player is alive, and not in a vehicle. Release on `button === 1` is unchanged. This matches the RMB throw guard and closes the previous non-blocking note.

### Legacy export cleanup

File: `shared/weapons.ts:36`

`MAX_GRENADES_PER_TYPE` was removed and per-type caps remain live in `TUNING_CONFIG.grenades` (`maxFrags: 5`, `maxPlasmas: 2`). No import was left behind.

### Test added

`tests/grenade-rmb-swarm.test.ts` now has 8 tests. The added regression test checks the How to Play and lobby labels, forbids the old bindings, and verifies HUD `.ads` uses `info.zoomed` through `canZoomView` instead of `local?.zoomed`.

## Items reviewed and passing

### Client input — `src/game/engine.ts`

- Right mouse (`button === 2`) is edge-triggered: one `edges.grenade = 'frag'` per physical press, never auto-repeats while held, and never sets `zoomHeld`.
- `canThrow` requires: not paused, briefing closed, not a typing target, phase `'playing'`, local player alive, and not in a vehicle. It sits behind the existing `inputLive()`/`ended` guard.
- `e.preventDefault()` is called for RMB and MMB; the window `contextmenu` handler prevents the browser menu.
- Zoom works on middle-mouse hold (`button === 1`), guarded as above, and on `ShiftLeft`/`ShiftRight` hold via `isZoomActive()`.
- Mouse release clears MMB zoom on `button === 1` only; RMB release does not touch zoom.
- Zoom cannot stick after focus loss, pointer-lock loss, pause, match end, or leave: blur, `clearInputs`, pointer-lock change, `finishMatch`, `leaveMatch`, and fallback pause all clear inputs.
- Death clears server-side zoom and edge queues; client zoom is suppressed while dead.
- No new per-frame allocations in the input path. The only added hot-path work is checking two extra keys in `isZoomActive()`.
- No conflict with wheel swap, Q/G keyboard throws, LMB fire, or pointer lock.

### Server loadout, cooldown, and pickups — `server/match.ts`

- `TUNING_CONFIG.grenades`: `startingFrags: 5`, `startingPlasmas: 1`, `maxFrags: 5`, `maxPlasmas: 2`, `throwCooldownMs: 650`.
- `InternalPlayer.nextGrenadeAt` is declared, initialized to 0, and reset on every spawn/respawn.
- Non-infected spawn/respawn sets frags/plasmas from live tuning; infected still gets 0/0 and bots share the same spawn path.
- `throwGrenade` checks cooldown before spending ammo, sets `nextGrenadeAt = now + Math.max(0, TUNING_CONFIG.grenades.throwCooldownMs)` only after a valid spend, and rejects dead/vehicle/objective carriers. Server-authoritative cooldown cannot be bypassed.
- Grenade pickup uses per-type caps from tuning, adds one to each type, caps at 5 frags / 2 plasmas, and returns `false` when both types are full.

### HUD and help surfaces

- Gear row shows `RMB FRAG 5` and `G PLASMA 1`, matching the default spawn.
- Live counts come from authoritative snapshots; empty state is toggled per item.
- Top controls hint, briefing field controls, and pause controls describe RMB frag, Shift/MMB zoom, and G plasma. Q is accurately listed as an alternate frag key.
- How to Play modal and lobby field notes now agree with in-match controls.
- Browser Playtest owns visual layout and dynamic HUD verification; this reviewer confirmed the text and static state logic only.

### Tests and harness

- `tests/grenade-rmb-swarm.test.ts` covers spawn 5/1 and snapshot count, exact 650 ms cooldown, no ammo loss on cooldown rejection, five-throw exhaustion, sixth-throw rejection, respawn refill and cooldown reset, per-type pickup caps, RMB/zoom source contracts, HUD labels, modal/lobby labels, and local HUD ADS state.
- The Playwright scripts supply real browser behavior checks for RMB throw, hold non-repeat, no RMB zoom, projectile/explosion events, Shift zoom input, movement, LMB fire, latency, frame pacing, and console/network health.

## Residual non-blocking notes

1. `shared/weapons.ts:36` has an orphan comment, `// Legacy single-cap export. Per-type grenade caps live in TUNING_CONFIG.grenades.`, directly above `INTERACT_RANGE` after the export was removed. It is harmless but should be deleted in a cleanup pass.
2. No dedicated local throw sound or arm/viewmodel animation was added; feedback is the pooled projectile plus HUD count from the next snapshot. A first-person throw cue would improve feel but is not required.
3. Browser tests run on a 2-core software-WebGL VM; absolute FPS and input latency are informational there. Real-hardware GPU smoothness still needs a hardware browser check (Browser Playtest report covers measurements and limits).
4. The new HUD `.ads` behavior is verified statically and by unit regression here; dynamic browser confirmation on low-FPS WebGL belongs to the rerun of the Browser Playtest suite.

## Commands run (final re-review)

- `npx tsc --noEmit` — exit 0.
- `npx vitest run tests/grenade-rmb-swarm.test.ts tests/reviewer-b-netcode.test.ts tests/reviewer-c-arch.test.ts tests/reviewer-a-perf.test.ts tests/shared.test.ts tests/operator-model-swarm.test.ts` — 6 files, **92/92 tests passed**.

## Final verdict

**PASS.** Both blockers are fixed, all previously noted control/input issues are closed, and no new blocker was found.
