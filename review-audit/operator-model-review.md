# Reviewer — Modern US Special Forces Operator Model (Re-review)

Auditor: Read-Only Code Reviewer Sub-Agent
Scope: `src/game/models.ts` (`ModelFactory` additions, procedural cloth maps, `PlayerModel` rewrite), call sites in `src/game/engine.ts`, `tests/operator-model-swarm.test.ts`, `tests/reviewer-a-perf.test.ts`, `tests/shared.test.ts`.
Evidence: `git diff -- src/game/models.ts`; full read of the updated `ModelFactory` and `PlayerModel`; `npx tsc --noEmit` (exit 0); `npx vitest run tests/operator-model-swarm.test.ts tests/reviewer-a-perf.test.ts tests/shared.test.ts` — **47/47 pass** (model test 4, perf 23, shared 20).

## Verdict

**PASS** — no blocking code defects found after polish. The earlier cosmetic findings are fixed in code. Live visual appearance and animation are not judged by this reviewer; that check belongs to the Browser Recheck agent.

## Checklist

| Item | Result | Notes |
|---|---|---|
| Third-person geometry coherent and connected | **PASS (static)** | Body, legs, head/helmet, arms, pack, pouches and boots remain in the original body coordinate frame. Helmet gear stays inside the `head` group. |
| Hydration tube continuity | **PASS** | The bridge at `models.ts:1061` spans `z = -0.185..0.175` at `y = 1.588`. It overlaps the pack outlet segment (`models.ts:1062`, `z = 0.15`, `y = 1.505..1.615`) and meets the top of the rotated chest segment (`models.ts:1063`, top about `y = 1.583`, `z = -0.179`). No visible gap remains. |
| Equipment on correct pivots | **PASS** | Helmet cover, rails, NVG shroud, counterweight, goggles, earpro and boom mic are in `hg` under `head`. Plate carrier, radio + whip antenna, mag pouches, tourniquet, pack and team patches are in `body`. Drop-leg holster is on `legR`; calf tourniquet is on `legL`. Flag and team IR patches are on the arms. |
| Sci-fi armor and glow removed | **PASS** | Player slice has no thruster, jetpack, glowing visor, crest, pauldron or cuirass. Decorative PTT/radio/battery/shoulder LEDs are now matte rubber/polymer/olive/team; no `accent`-material geometry remains in the player model. |
| Procedural camo and ripstop maps | **PASS** | `makeOperatorCamoTexture` builds a deterministic 96×96 canvas (soft wrapped blotches, generic palette, not a copied pattern), `SRGBColorSpace`, `RepeatWrapping`, repeat 2×2, anisotropy 4. `makeRipstopTexture` builds a 64×64 weave, sRGB, repeat 3×3. Both guard `typeof document === 'undefined'`, null contexts and exceptions with `try/catch`, and return `null` so plain matte colours remain as fallback. `camo` base is lightened to `#ece6da` because the colour map multiplies it; `apparel` keeps `#6a7a5c` with a near-neutral weave map. Bump uses the existing armour height map at a subtle scale; roughness stays on the material (0.92/0.94) with no roughness map for cloth. |
| Texture lifecycle and disposal | **PASS** | Both maps are pushed once into `ModelFactory.textures` and disposed in `ModelFactory.dispose()` (`models.ts:429`); the list is cleared after. They are separate from `TextureKit` maps (which `kit.dispose()` frees), so there is no double-dispose path. `mergeGroup` shares the material and does not clone or dispose maps. One-time cost is about 70 KB RGBA plus mipmaps; no per-frame work. |
| Matte cloth/nylon PBR tuning | **PASS** | `apparel`, `camo`, `olive`, `tan` stay low-metalness and pinned matte in `applyPbrTuning()`; the existing `onTuningChange` listener is still unsubscribed on dispose. |
| Team readability + `setLook` / infected recolor | **PASS** | `team` and `teamGun` still cover armbands, helmet band, shoulder/IR patches, chest patch, belt, pack patch and thigh patches. `bindSlots`/`refreshSlots` still handle `team`, `teamGun` and `accent`, and infected colors still come from `f.teamMat(team, infected)`. |
| Profile accent slot | **PASS with note** | `accentMat` is still created/refreshed and the slot mapping remains, but the operator now has no mesh using it. Profile color therefore appears on the HUD/nameplate, not on the soldier body. This is intended for a realistic subdued look; see non-blocking note 1. |
| Per-frame allocations | **PASS** | `update()` is unchanged and allocation-free; no new objects, arrays or closures were added to the hot path. Texture generation happens once in the factory constructor. |
| Draw calls / merging | **PASS** | All six animated groups still call `mergeGroup`; no material keys or material buckets were added by the polish. Static buckets remain about 43 per operator plus shield bubble and merged weapon. |
| Tests | **PASS with limits** | Four operator-model tests now cover materials/tuning, operator gear markers, absence of sci-fi/emissive player accents, texture lifecycle, hydration bridge and the animated rig/update constraints. They are source-contract checks, not runtime render tests. The 23 performance tests and 20 shared tests pass. |

## Blockers

None.

## Remaining non-blocking notes

1. **Profile accent material is now unused on the player mesh.** `accentMat` infrastructure remains and `setLook` refreshes it, but no operator part uses it. If profile color should be visible on the body, add one small subdued shoulder/helmet patch assigned to `accent` for this purpose. Team readability is unaffected.
2. **Texture tuning is fixed in code.** Camo repeat 2×2, ripstop repeat 3×3 and anisotropy 4 are constants, not `TUNING_CONFIG` values. Three.js clamps anisotropy to the GPU maximum, so this is safe across hardware; live tuning is not required.
3. **Apparel texture multiplies the ranger-green base.** The weave map averages near mid-grey, so the shirt is slightly darker than the raw `#6a7a5c` hex. This matches the intended ripstop tone, but the final look needs screenshot confirmation.
4. **Static tests cannot prove visual quality.** Browser screenshots should confirm the camo scale, shirt tone, flag/holster side, helmet/goggle placement, hand/weapon fit and death/walk animation. Hardware-GPU high-quality rendering was not measured by this reviewer.
