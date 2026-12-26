# Visual, HUD and UI Code Review

Date: 2026-12-26 (re-review after blocker fixes)
Reviewer: Read-only visual/UI and code reviewer (sub-agent)
Scope: `shared/weapons.ts`, `src/game/models.ts` (weapon models only), `src/game/world.ts`, `postfx.ts`, `textures.ts`, `effects.ts`, `hud.ts`, `game.css`, `src/styles/*.css`, `MainMenu.tsx`, `PlayTab.tsx`, `CustomGamesTab.tsx`, `ResultsOverlay.tsx`, `Lobby.tsx`, `src/forge/ForgeView.tsx`, `README.md`, screenshots and related tests.

## Verdict: **PASS**

Both prior gate blockers (V1, V2) are fixed. The README badge wording and the Developer Mode badge overlap at 1024×640 are also fixed and confirmed. One low-severity copy note remains in `index.html` metadata; it is not part of the visual/UI gate blockers.

## Prior blockers — resolved

### V1 — Forge weapon pads used old sci-fi names (was High) — RESOLVED

`src/forge/ForgeView.tsx:108-113` now derives `label` from `WEAPONS.<id>.name` and `short` from `WEAPONS.<id>.shortName.toUpperCase()` for all six weapons. Glyphs are `MK`, `P9`, `M12`, `SR7`, `LAW`, `KN`. Labels resolve to MK-4 Carbine, P9 Sidearm, M12 Breacher, SR-7 Longshot, LAW Launcher and Tactical Knife consistently with `shared/weapons.ts`.

### V2 — Lobby field notes said "Void Blades" (was Medium) — RESOLVED

`src/app/Lobby.tsx:651` now reads: `'Infected hunt with Tactical Knives. Survivors hold out until the timer ends.'`

### Badge wording and layout (was non-blocking note / QA blocker) — RESOLVED

- The README Developer Mode section now describes the **DEVELOPER MODE** badge with the `ACTIVE // INVULNERABLE` subline. This matches `src/game/hud.ts:99-101` (`<b>DEVELOPER MODE</b><span>ACTIVE // INVULNERABLE</span>`) and the live badge text from the browser run (`DEVELOPER MODEACTIVE // INVULNERABLE`).
- `src/game/game.css:2261-2271` adds `@media (max-width: 1180px) { .bu-dev-badge { bottom: 194px; } }` and `@media (max-width: 940px) { .bu-dev-badge { bottom: 240px; } }`, keeping the base `bottom: 62px` for wide screens.
- I inspected the fresh screenshots in `screenshots/browser-devmode/` (written 11:55–11:58 by the concurrent Browser Ops QA run, not by me) and the fresh `summary.json`: 22/22 checks passed in that run.
  - 1024×640: badge rect `(384.1, 422.2)–(639.9, 446.0)`; bottom-left vitals/radar panel top is `477.2`, so the badge clears it by `31.2 px`. Compass bottom is `122`. No overlap is visible in `05-developer-mode-hud-1024x640.png`.
  - 1280×800: badge rect `(512.1, 714.2)–(767.9, 738.0)`; left panel right edge is `436`, right panel left edge is `946`, so the badge sits in the center gap. No overlap is visible in `04-developer-mode-match-1280x800.png`.

## Re-review checks

### Old branding/copy scan

Full scan over `src/`, `shared/`, `index.html` and `README.md` for `VX-9|K-7 Sidearm|M90 Breacher|SR-4 Longshot|HAVOC|Void Blade|void blades|Pulse Rifle|energy sword|smart-link|call of duty|black ops|treyarch|activision|nuketown|warzone|sci-fi` returned:
- **Zero old weapon names and zero franchise names.**
- Only comments and one metadata line remain:
  - `src/game/effects.ts:1122` — internal comment: "pulse rifle shows three staggered beams".
  - `shared/tuning.ts:76` — internal comment: "Halo-style smart-link FOV…".
  - `index.html:7` — `<meta name="description" content="BLACK UMBRA — online sci-fi arena warfare with voice chat, Forge and Theater." />`.
- `src/game/engine.ts` and `src/game/hud.ts` have no "smart-link" wording left. Pickup labels use `WEAPONS` names, the HUD shows `MK-4 CARBINE` / `ASSAULT RIFLE`, and the scope label is `SR-7 LONGSHOT · 6.0× OPTIC`.

### PlayerModel and weapon models

- `PlayerModel` (from the `Third-person armored soldier` marker to end of file) is byte-for-byte identical to `HEAD`: 33,359 characters, `identical: true`.
- `src/game/models.ts` changes are confined to the shared optic-glass material (line 252, muted non-emissive glass) and `createWeaponModel` (lines ~620–760). Prior review confirmed all seven muzzle positions and view/world grips are unchanged; this re-review found no change to that area.

### Tests and screenshots

- `npx vitest run tests/modern-visual-swarm.test.ts tests/hud-modern-swarm.test.ts tests/operator-model-swarm.test.ts`: **3 files, 15/15 tests passed**, exit 0.
- `tests/modern-visual-swarm.test.ts` now fails if old names (`VX-9|K-7 Sidearm|M90 Breacher|SR-4 Longshot|HAVOC Launcher|Void Blade|sci-fi arena shooter`) appear in `ForgeView.tsx`, `Lobby.tsx`, `engine.ts`, `hud.ts` or `README.md`.
- Fresh browser `screenshots/browser-devmode/summary.json` (11:58): 22 passed, 0 failed, zero page errors, zero failed requests.
- Visually checked fresh frames: developer-mode HUD at 1024×640 and 1280×800 (badge clear, MK-4 viewmodel, compass and vitals readable). I did not open the Forge screen in a browser, so the Forge pad labels are verified by source and tests, not by a fresh screenshot.

## Non-blocking notes

1. **`index.html` meta description still says "sci-fi arena warfare"** (`index.html:7`). This is browser/link-preview metadata, not in-game UI, and was outside the assigned re-review paths. Recommend changing it to modern tactical wording, for example `BLACK UMBRA — online modern tactical arena shooter with voice chat, Forge and Theater.`
2. **Internal comments:** `shared/tuning.ts:76` ("Halo-style smart-link") and `src/game/effects.ts:1122` ("pulse rifle…") remain in non-user-facing comments.
3. **Forge power-up swatch colors:** `ForgeView.tsx:114-116` still uses `#52d68a`, `#ffb454`, `#62e8ff`; optional palette cleanup.
4. **README test command count:** README still says `npm run test:browser # headless browser play test (32 checks)`; refresh the count when the browser suite is finalized.
5. **Screenshot ownership:** the badge layout evidence above comes from the Browser Ops QA run at 11:55–11:58, not a browser run started by this reviewer. Browser Ops QA owns the final browser report.

## Final gate

No visual/UI blockers remain. V1 and V2 are fixed, the README badge wording matches the HUD, the badge clears the bottom HUD at 1024×640 and 1280×800, `PlayerModel` is untouched, and the focused visual/HUD/operator tests pass.

## Lead follow-up (2026-12-26)

- `index.html` meta description and `package.json` description now use modern tactical wording. `tests/modern-visual-swarm.test.ts` scans both files for old names and `sci-fi`.
- Internal comments in `shared/tuning.ts` and `src/game/effects.ts` no longer mention franchise or old sci-fi weapon wording.
- Forge was opened in a live browser at 1280×800 and 1024×640: all 9 pad entries show the new names, with zero stale text and zero page errors. Screenshots: `screenshots/browser-forge/forge-pads-1280x800.png`, `screenshots/browser-forge/forge-pads-1024x640.png`.
- README no longer hard-codes a browser check count and now documents `scripts/browser-devmode.mjs`.
- Layout observation: at 1024×640 the Forge page is wider than the viewport, so the right inspector needs horizontal scroll. The Forge layout was not changed.
