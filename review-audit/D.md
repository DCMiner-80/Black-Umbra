# Reviewer D — Automated Bot Playtesting & Balance Simulator (Final Re-Audit)

**Gate status: PASS** — 0 blockers. The previous pulse-rifle TTK blocker is fixed, the jump/crouch clamber interaction is correct, and the 8v8 overlaps were confirmed to be mid-clamber animation positions, not server collision failures.

Files owned/written by this review:
- `tests/reviewer-d-playtest.test.ts` (updated stale expectations after the approved tuning/movement fixes; 17 tests)
- `review-audit/D.md` (this report)

No production, tuning, or other agents' files were edited. No commit or push.

## Commands and results

| Command | Result |
|---|---|
| `npx tsc --noEmit` | exit 0 |
| `npx vitest run tests/reviewer-d-playtest.test.ts` | **17 passed / 17** (~2.8 s) |

Final run: 17 passed (0 failed), including pulse TTK, traversal fuzz, mantle coverage, 8v8 stress, acoustic load and FX pool recycling.

## Gate checklist

| Area | Status | Evidence |
|---|---|---|
| Movement & traversal stress | **PASS** | 23,040 fuzzed ticks across all 3 built-in maps: 0 NaN, 0 embedded bodies, 0 out-of-bounds, speed cap held |
| Diagonal / seam mantles | **PASS** | Corner and seam clamber onto 2.4 m crates finish on top, no overlap |
| Mantle under low ceiling / blocked top | **PASS** | Mantle refused, player stays grounded at the face, no embedding |
| Slide into walls / corners / arena edge | **PASS** | No penetration; slide ends; player can walk away |
| Jump spam / crouch-jump / slide+jump / slide+mantle | **PASS** | No double jump; crouch blocks jump; no jump during slide; slide-into-crate with crouch+jump held starts clamber only after the slide ends and finishes on top (y = 2.4) |
| Server-authoritative slide + mantle + snapshot flags | **PASS** | `Match` applies human inputs; snapshots expose `sliding` and `mantling`; finishes on crate top |
| TTK — pulse body | **PASS** | 1600 ms (5 bursts), shield break 800 ms at 5/15/30 m |
| TTK — pulse perfect headshot | **PASS** | 1200 ms (4 bursts), shield break 800 ms; no longer a 3-burst twitch kill |
| TTK — other sandbox weapons | **PASS** | Sidearm 1800 ms, shotgun 1067 ms, sniper body 1433/1500 ms (20/60 m), sniper headshot 33/100 ms, overshield pulse 2400 ms — table below |
| Jump-shoot accuracy | **PASS** | Mid-air pulse bursts hit; 1600 ms kill equals grounded fight; apex within Halo band; neutral air spread |
| Shield recharge | **PASS** | 4.0 s delay, ~5.17 s full refill after partial damage, break restarts delay, health never regens |
| 8v8 chaotic firefight (60 s) | **PASS** | 1800 ticks, 28 kills, 1094 events, all 5 weapon types + frag/plasma/rocket exercised, finite state, bounded arrays, 0 non-mantling overlaps, 0 projectiles at final horn |
| Audio / acoustic load | **PASS (pure + headless only)** | Cache/TTL, whiz cooldown, reverb sampling, gain/cutoff/pan bounds, headless spatial calls bounded |
| FX pool leaks | **PASS** | Sustained pooled shots respect caps; all tracers/shells/decals/sparks recycle to 0; clear/dispose clean |
| WebAudio clipping (audible) | **NOT VERIFIED** | No AudioContext/device in Node; static graph/config audit only |

## Remediation verification

### Pulse rifle TTK blocker — FIXED
`WEAPONS.pulse.damage` is now 11 (was 12). Measured with 30 Hz synthetic duels:

| Scenario | Before (dmg 12) | After (dmg 11) | Band |
|---|---|---|---|
| Pulse perfect headshot, 15 m | 800 ms (3 bursts) | **1200 ms (4 bursts)** | 1.2–2.6 s ✅ |
| Pulse body, 5/15/30 m | 1200 ms (4 bursts) | **1600 ms (5 bursts)** | 1.2–2.6 s ✅ |
| Shield break (body) | 400 ms | **800 ms** | ~0.8–1.0 s ✅ |
| Pulse vs overshield (140 shield) | 2000 ms (6 bursts) | **2400 ms (7 bursts)** | burst count 5–8 ✅ |

The previous blocker test now passes; no test threshold was loosened for this fix.

### Movement fixes — VERIFIED
- Un-crouched forward+jump at a 2.4 m crate jumps instead of auto-clambering.
- Crouched slide into a crate while holding crouch+jump ends the slide, then clamber starts and finishes at y = 2.4 with no overlap and no crouched jump.
- Mantle start-step timing now stays in phase between 30 Hz server and 60 Hz client (Reviewer B's prediction residual finding; see B report).
- `endMatch` clears in-flight projectiles and bubbles: 8v8 `projectilesAtEnd` and `projectilesAfter` are both **0** (was 1 frozen projectile).

### 8v8 overlap investigation — NOT A SERVER BUG
The previous run reported 3 overlaps because the loop checked `colliderOverlap` for alive players at y < 2.0 without excluding `p.move.mantling`. New Umbra clamber routes (2.6 m ring covers) pass through the ledge body during the clamber arc.

Re-run with separate counters over the same seeded 60 s match:
- **Non-mantling overlaps: 0** (asserted in the test with sample diagnostics)
- **Mantling-arc overlaps: 7** (includes the old 3 below y = 2.0; expected during interpolation)
- No negative Y, no NaN, no out-of-bounds positions, no crashes; max Y in 8v8 was 2.6 m.
- The test now excludes mantling arcs for the real overlap assertion instead of hiding them; if any non-mantling overlap occurred, the test fails with player/tick/collider samples.

## TTK & sandbox measurements (current tuning)

All duels: empty arena, spawn protection expired, target stationary, 30 Hz tick, chest aim for body shots, scope zoom unless noted. Times are from first shot to kill.

| Weapon / scenario | Range | Shots | Shield break | Kill time | Notes |
|---|---|---|---|---|---|
| Pulse Rifle body | 5 / 15 / 30 m | 5 bursts | 800 ms | **1600 ms** | 143 dmg, 0 headshots |
| Pulse Rifle perfect headshot | 15 m (zoom) | 4 bursts | 800 ms | **1200 ms** | 10 headshot hit events, 160.2 dmg |
| Sidearm body | 15 m | 7 | 900 ms | **1800 ms** | 154 dmg |
| Shotgun body | 5 m | 2 | 0 ms (first blast) | **1067 ms** | 13 pellet hits over 2 blasts |
| Sniper body (physical bolt) | 20 m | 2 | 33 ms | **1433 ms** | 230 dmg |
| Sniper body (physical bolt) | 60 m | 2 | 100 ms | **1500 ms** | 480 m/s bolt travel |
| Sniper headshot (physical bolt) | 20 m | 1 | 33 ms | **33 ms** | Lethal through full shield |
| Sniper headshot (physical bolt) | 60 m | 1 | 100 ms | **100 ms** | One-shot, travel time crisp |
| Pulse vs Overshield (140 shield) | 15 m | 7 bursts | 1600 ms | **2400 ms** | 220 dmg, no headshots |
| Pulse body while jumping | 15 m | 5 bursts | 800 ms | **1600 ms** | Same as grounded fight |

Notes:
- Sniper bolt speed is now 480 m/s; 60 m headshot resolves at 100 ms with 30 Hz tick quantization (previous >100 ms lower bound was too tight for the faster bolt and was updated to ≥50 ms while keeping the ≤260 ms upper bound).
- Shield recharge: 4.0 s delay, 30/s rate; health never regenerates.
- Normal bot accuracy (unchanged seeding) still passes: close/mid bots connect more per burst than long-range bots.

## Movement & traversal stress results

| Test | Result | Key measurements |
|---|---|---|
| Diagonal corner mantle onto 4×2.4×4 crate | PASS | finishes grounded on top, no overlap |
| Seam mantle between adjacent 2.4 m crates | PASS | finishes on top, no overlap |
| Mantle blocked by 6 m post / low ceiling | PASS | never starts, no embedding |
| Slide into wall, 90° corner, arena edge | PASS | no penetration; slide ends; can walk away |
| Slide off 2.4 m platform | PASS | lands at y = 0, no overlap |
| Held jump spam / crouch hold / slide+jump / slide+mantle | PASS | 0 double jumps, jump blocked while crouched/sliding, clamber only after slide |
| Server Match human slide + mantle | PASS | snapshot flags seen; ends on crate top at y = 2.4 |
| Seeded fuzz on Umbra Basin, Citadel Nine, Frostline | PASS | 23,040 ticks; 0 NaN, 0 embedded, 0 out-of-bounds, 0 negative Y, speed cap held |

Fuzz height bound update: `mantle.maxHeight` is now 2.8, so Umbra's 2.6 m ring covers are clamber-able and can chain onto the adjacent 4.2 m ring tower (stand at 4.2 m, then jump). The fuzz test previously assumed no route above 3.0 m, which is no longer true. It now checks `y <= tallest collider top + jump apex + 0.25 m` per map, a physically grounded ceiling. Observed max was about 6.5 m (2.6 m cover → 4.2 m tower → jump); no embedding, NaN or out-of-bounds occurred during those chained clambers.

Mantle coverage test update: Forge crates remain clamber-able; **Umbra Basin now has ≥2 clamber-able 2.6 m covers**; Citadel Nine and Frostline remain with lowest top 3.0 m (> 2.8) and 0 mantlable colliders. These are the intended post-fix map facts, not weakened assertions.

## 8v8 chaotic firefight stress (Umbra Basin, 60 s, seeded 0xc0ffee)

Setup: 16 normal bots (8v8), diversified loadouts (sniper, rocket, shotgun, voidblade, pulse; 2 frags + 2 plasmas each), 30 Hz ticks, 1,800 ticks, events cleared after each tick as the room layer does.

| Metric | Measured |
|---|---|
| Exceptions / crashes | 0 |
| Final phase | `ended` |
| Kills | 28 (alpha + bravo score sums to 28) |
| Total events processed | 1,094 |
| Shots by weapon | pulse 507, sniper 79, shotgun 31, rocket 31, voidblade 10 |
| Explosions | plasma 40, frag 41, rocket 31 |
| Sniper physical bolt seen in snapshots | yes |
| NaN / out-of-bounds / negative Y | 0 / 0 / 0 |
| Non-mantling overlaps | **0** (mantling-arc overlaps: 7) |
| Max Y | 2.6 m |
| Alive players range | 9–16 |
| Max simultaneous projectiles / bubbles / events per tick | 16 / 10 / 17 |
| Projectiles at final horn / after extra post-end steps | 0 / 0 |
| Events after final horn / tick change after end | 0 / no tick |

## Audio/acoustic load and clipping review

What ran in Node (all assertions pass):
- Occlusion cache burst load: 2,400 queries over 600 ticks; bounded raycasts, high cache-hit share, 0 evictions at 64 entries.
- TTL throttling and 200-emitter LRU eviction bounded at 64 entries.
- Spatial voice plans finite, gain in [0,1], pan in [-1,1], cutoff clamped to [420 Hz, 19 kHz]; occluded paths low-passed and attenuated.
- Whiz proximity and 55 ms cooldown bounded; reverb sampling ≤ 8 rays per 240 ms with enclosure in [0,1] and wet gains summing to target wet.
- Headless `SoundSystem` calls (shotAt/explosionAt/bulletWhiz/updateAcoustics) do not throw without AudioContext; double dispose safe.
- Static graph: 16 pooled spatial chains, voice caps from tuning, DSP compressor at −16 dB / 5:1, normalized impulse responses with small wet gains. Audible clipping/panning on a real device was **not measured** (no AudioContext in Node; no browser/device playback run).

## Ballistic pool stress

Sustained pooled shots over 700 ticks followed by 2,600 quiet updates: tracers ≤ maxTracers, shells ≤ maxShells, decals ≤ maxDecals, sparks ≤ maxSparks every tick; all active tracers/shells/decals/sparks return to 0; `clear()` empties all pools; `dispose()` removes root and is idempotent.

## Non-blocking observations

1. **Chained clamber reaches ring-tower tops on Umbra Basin.** From a 2.6 m ring cover, auto-clamber can reach the adjacent 4.2 m ring tower top; jumping from there reaches ~6.5 m. Traversal fuzz shows no clipping, embedding, or out-of-bounds state, and combat/bot sight is now height-aware (Reviewer B B1 fix). Bots' own pathing may not intentionally use these elevated routes. Monitor as a map-balance topic, not a physics exploit.
2. **Citadel Nine and Frostline still have no clamber window ledges.** Lowest collider top is 3.0 m vs `mantle.maxHeight` 2.8. Clamber works there only if future geometry adds lower ledges. Umbra Basin and Forge are covered.
3. **Test expectation updates were confined to approved behavior changes:** pulse damage 12→11, mantle maxHeight 2.45→2.8, sniper bolt 300→480 m/s, `endMatch` projectile cleanup, mantling-arc overlap exclusion. No invariant was weakened to hide a failure.
4. **WebAudio clipping, real browser rendering/feel and network latency remain outside this simulator's coverage.** Reviewer A/B/C cover browser build, netcode and performance static/runtime checks; audible mix still needs a device check.

## What was not verified

- Real browser rendering, input latency, or human feel of the new weapon rig/wall clipping.
- Audible WebAudio output, actual clipping/limiting on a device, and 3D panning by ear.
- Human playtesting and live multiplayer under jitter/loss (Reviewer B covers deterministic synthetic netcode tests).
- Modes other than Slayer (CTF/Oddball/KOTH/Infection) under 8v8 bot load, and vehicle combat at 8v8 scale.
