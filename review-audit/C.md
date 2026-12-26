# Reviewer Sub-Agent C — Clean Architecture & Tuning Verifier (Final Re-Audit)

**Gate verdict: PASS** — the previous blocker (live FOV tuning) is fixed and verified. No open blockers.

Audit date: 2026-12-26. Scope: `shared/tuning.ts`, `shared/weapons.ts`, `shared/types.ts`, `shared/movement.ts`, `shared/combatCollision.ts`, `server/match.ts`, `server/bots.ts`, `src/game/{engine,models,springs,weaponRig,ballistics,shieldFeedback,audio,acoustics,world,postfx,effects,textures}.ts`, `src/game/pbr/*`, `src/app/storage.ts`, `src/app/Modals.tsx`.

## Checklist

| Area | Result | Notes |
|---|---|---|
| Decoupling / client-server boundary | **PASS** | `server/` and `shared/` import no `three`, React, or `src/` modules. `shared/movement.ts` is pure and deterministic. `shared/combatCollision.ts` is pure and client-safe. Visual/audio modules never import server code. |
| Clean subsystem APIs | **PASS** | Engine now calls real `SoundSystem` spatial methods and `PostFXFrame` fields directly. Local `SpatialAudioApi` / `EnginePostFrame` interfaces and `as unknown as Partial<...>` casts are removed. `WeaponRig`, `BallisticSystem`, `ShieldFeedback`, and `World`/`FxSystem` attach through explicit module APIs. |
| Config exposure — FOV | **PASS (was blocker)** | `TUNING_CONFIG.weapons[id].zoomFov` exists for all 7 weapons (52, 58, 70, 22, 55, 92, 60) and is read live in `engine.ts` at the zoom decision and FOV spring target. `WEAPONS[id].zoomFov` is seeded from tuning. `TUNING_CONFIG.player.defaultFov/minFov/maxFov` have real consumers in `engine.ts` (`baseFov` clamp/fallback), `src/app/storage.ts` (settings clamp/default), and `src/app/Modals.tsx` (range slider min/max). |
| Config exposure — gameplay / feel / audio / render | **PASS** | Jump/gravity/walk/crouch speeds, air control, slide, mantle (`maxHeight` now 2.8), shield recharge delay/rate, spring stiffness/damping for sway/bob/roll/landing/recoil/jump/reload/ADS, per-weapon camera/visual kicks, bloom and zoom stiffness, audio occlusion/reverb/whiz cutoffs, PostFX/PBR settings, and pool caps are exposed and read from `TUNING_CONFIG`. |
| New tuning knobs wired | **PASS** | `weaponRig.wallClipMargin`, `wallClipTilt`, `wallClipProbeLead` are consumed by `weaponRig.ts`/`engine.ts`. Sniper `projectileSpeed`/`tracerSpeed` are 480 and read live by the server bolt and visuals. Pulse damage is 11. `airSpreadMultiplier` is neutral (1.0) for crisp Halo jump shooting. |
| Typecheck (`npx tsc --noEmit`) | **PASS** | exit 0 |
| Production build (`npm run build`) | **PASS** | exit 0; client bundle `dist/assets/index-r1W_s2Kv.js` 1,351.20 kB (gzip 384.76 kB), built in 6.14 s |
| Lint | **N/A** | No lint script or ESLint/Prettier/Biome config exists in this repo. Hygiene scan is clean. |
| Source hygiene | **PASS** | No `@ts-ignore`, `@ts-expect-error`, `as any`, or stale cast interfaces in the rechecked files. |
| Lifecycle / dispose | **PASS** | Tuning subscriptions and WebGL/DOM/audio resources are cleaned up by every owner (`ModelFactory`, `World`, `PostFX`, `ShieldFeedback`, `SoundSystem`, `GameEngine`). No import cycles detected. |
| Architecture test suite | **PASS** | `tests/reviewer-c-arch.test.ts`: **11 passed / 11**. |

## Remediation verification (previous blocker B1)

- **Blocker:** FOV values existed but were not live-tunable; engine read `weaponDef.zoomFov` / `WEAPONS[...].zoomFov`; player FOV had no consumers; settings hardcoded 75–110.
- **Fix verified:**
  - `TUNING_CONFIG.weapons.{pulse,sidearm,shotgun,sniper,rocket,voidblade,turret}.zoomFov` added and live.
  - `engine.ts:1945-1948` and `engine.ts:2086-2089` read `TUNING_CONFIG.weapons[...].zoomFov` live with `defaultZoomFov` fallback only when `<= 0`.
  - `engine.ts:337-339` and `engine.ts:1540+` clamp/fallback base FOV with `TUNING_CONFIG.player.defaultFov/minFov/maxFov`.
  - `src/app/storage.ts:93` clamps saved FOV using `TUNING_CONFIG.player.minFov/maxFov` and falls back to `defaultFov`.
  - `src/app/Modals.tsx:216-217` uses `TUNING_CONFIG.player.minFov/maxFov` for the slider.
- **Reviewer test update:** `tests/reviewer-c-arch.test.ts` previously hardcoded the old sniper `projectileSpeed` default of 300; updated expected default/reset values to 480 (Lead-approved tuning change for sniper bolt feel). Rejection of wrong types (`'fast'`), `NaN`, unknown paths, empty paths, listener notification, unsubscribe, and full reset remain asserted unchanged.

## Non-blocking findings (unchanged recommendations, not gate blockers)

### F3 — Unused tuning leaves (inventory)
These leaves exist in `TUNING_CONFIG` but have no consumer outside `tuning.ts`/tests, so editing them has no effect:
- `movement.slide.crouchHeight`, `movement.mantle.forwardMinDot`
- `shields.hitPauseMs`, `shields.rechargeSoundThreshold`
- `weapons.*.airSpreadMultiplier` (now 1.0 across all weapons to keep Halo jump-fire crisp; dead knob or wire as a visual-only note; do not add an airborne accuracy penalty)
- `postfx.ssr.resolutionScale` (approximate SSR shader is used), `postfx.toneMapping` (declarative only; engine sets `THREE.ACESFilmicToneMapping`)
- `shieldFeedback.dipStrength`, `shieldFeedback.dipStiffness`, `shieldFeedback.dipDamping`

Fix by wiring intended behavior or removing the leaf. Does not block this gate.

### F4 — PBR env intensity duplicated in engine (partially fixed)
`engine.ts:639-641` now derives environment intensity from `TUNING_CONFIG.pbr.envIntensity` with config-scaled low-quality and frost factors (`* 0.85`, `* 0.72`). Those two multipliers remain local literals; low risk. `World` and `Models` read `pbr.envIntensity`/`metalEnvIntensity` live.

### F6 — Live tuning across client/server (info)
`TUNING_CONFIG` is mutable in both browser and server processes. Gameplay edits (`movement.*`, `shields.*`, `weapons.sniper.projectileSpeed`) must be applied in both processes (or use matching values) to avoid client-prediction/server divergence. Visual/audio tuning is client-local.

## Commands and results (final re-audit)

| Command | Exit | Result |
|---|---|---|
| `npx vitest run tests/reviewer-c-arch.test.ts` | 0 | **11 passed / 11** |
| `npx tsc --noEmit` | 0 | pass |
| `npm run build` | 0 | pass; Vite bundle built in 6.14 s |
| `npm run lint` | 1 | script missing; lint N/A (no config/dependency in repo) |
| Grep: client-only imports in `server/` + `shared/` | — | 0 matches |
| Grep: stale casts / local audio-postfx interfaces / suppressed TS errors | — | 0 matches in rechecked files |

## Files owned by this review
- `tests/reviewer-c-arch.test.ts` (updated shipped default expectations for sniper projectile speed 480)
- `review-audit/C.md` (this final report)

No production files were modified by Reviewer C. **Gate C: PASS.**
