# Browser Play Test — Operator Model, RMB Frag Grenades, HUD Controls (Recheck)

Date: 2026-12-26 (post-runner-restart recheck)
Target: refreshed production build served at `http://127.0.0.1:3000` (`dist/assets/index-BckwFz-W.js`, built in 5.61 s; `tsc --noEmit` exit 0 and 189 unit/integration tests passing before this browser pass).
Reviewer scope: browser test scripts, screenshots, this report. No production source was edited.

## Environment and limits

- Headless Chromium via Playwright 1.66.1 on a 2-core cloud VM with **no GPU**.
- WebGL renderer: `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)` — software path.
- Software WebGL is slow: `browser-grenades.mjs` measured **2.5 FPS**, median 400 ms, p95 449.9 ms, max 450 ms per frame at 640×360. At 1024×640/1280×800 frame times are longer. FPS, input latency and DOM timing here are **not** evidence of real-hardware smoothness.
- The scripts keep the strict hardware budget (`avg >= 18 FPS`, `p95 <= 100 ms`, no stall > 250 ms, input latency <= 1600 ms) when they detect hardware WebGL. On SwiftShader they use relative frame-pacing and a documented 4500 ms latency budget and mark FPS as informational.
- Audio was not audible. High-quality rendering, GPU frame time and real network latency were not tested.
- Local Playwright Chromium and system libraries survived the runner restart under `/workspace/homes/c4ce09157fbd6957efa3fcef/.cache/ms-playwright`, `/tmp/pw-libs`, `/tmp/pw-home` and `/tmp/pw-fonts`.

Run environment for all commands below:

```bash
BASE_URL=http://127.0.0.1:3000 \
PLAYWRIGHT_BROWSERS_PATH=/workspace/homes/c4ce09157fbd6957efa3fcef/.cache/ms-playwright \
HOME=/tmp/pw-home XDG_CACHE_HOME=/tmp/pw-home/cache \
FONTCONFIG_FILE=/tmp/pw-fonts/fonts.conf \
LD_LIBRARY_PATH=/tmp/pw-libs/usr/lib/x86_64-linux-gnu:/tmp/pw-libs/lib/x86_64-linux-gnu \
node <script>
```

## Recheck results

| Script | Result | Key evidence |
|---|---|---|
| `scripts/browser-grenades.mjs` | **29 passed, 0 failed**, 0 console/page/network errors | How to Play + lobby text; 5 frags; RMB 5→4 with no auto-repeat; RMB does not zoom; server projectile and explosion seen; ShiftLeft and middle mouse both zoom and clear; W moved 6.92 m; LMB fire spent ammo 36→30; HUD live. |
| `scripts/browser-operator-visual.mjs` | **27 passed, 0 failed**, 0 console/page/network errors | Citadel Nine + 2 bots; briefing/lobby/hint/pause text; RMB inert on briefing and pause; context menu suppressed; HUD fits at 1024×640 and 1280×800; ShiftLeft sets then clears `.ads`; W moved 2.33 m; two live bot captures at 12.53 m and 7.07 m. |
| `scripts/browser-operator-closeup.mjs` | **10 passed, 0 failed**, 0 console/page/network errors | two humans, zero bots, one per team; host reached **5.30 m** from the idle guest with 0.017 rad aim error; HUD live; close-up screenshots captured. |

### New control-surface checks (all pass)

- **How to Play modal (main menu):** lists `RIGHT CLICK Throw frag grenade`, `SHIFT / MIDDLE CLICK Zoom / scope`, `G Throw plasma grenade`, `Q Throw frag grenade (alternate)`. Old `RIGHT CLICK Zoom / scope` is absent.
- **Lobby FIELD NOTES:** `WASD Move | LMB Fire | RMB Frag | Shift Zoom | G Plasma | F Melee | E Vehicle | X Bubble | Tab Scores`. Old `Q Frag` is absent.
- **In-match HUD:** gear row shows `RMB FRAG 5`, `G PLASMA 1`, `X BUBBLE 1`; controls hint, briefing and pause list `RMB FRAG`, `SHIFT / MMB ZOOM`, `G PLASMA`.
- **Layout:** gear row, controls hint, briefing controls (16 rows) and pause controls fit without clipping or overlap at 1024×640 and 1280×800. Bottom-left and bottom-right HUD panels stay separated.

### Right-mouse grenade and input details

- Starting HUD: `RMB FRAG 5`, `G PLASMA 1`, `X BUBBLE 1`.
- First RMB throw: frag 5→4; HUD latency 1420 ms on software WebGL (limited by ~2.5 FPS rendering, not server response).
- Holding RMB did not auto-repeat: held=4, released=4.
- Second RMB click after waiting: frag 4→3 (then 2 after the cooldown probe; see below); HUD latency 1564 ms.
- RMB did not send `zoom: true` and did not add `ads`/`scoped` HUD classes.
- Server snapshots showed own frag projectile and later frag explosion event.
- Right click while mission briefing was open: 0 grenade inputs sent, briefing stayed open.
- Right click while paused: frag 5→5, 0 grenade inputs sent.
- Context menu event on the canvas was cancelled (`dispatchEvent` returned `false`).
- **Cooldown probe on software WebGL:** two right clicks were sent 747 ms apart (one frame each at ~2.5 FPS, above the 650 ms server cooldown). Both were accepted, so the frag count fell 4→2; this is correct. A further click after the cooldown dropped 2→1. The browser cannot produce two input frames less than 650 ms apart on this no-GPU VM; the exact 650 ms rejection boundary (no ammo loss, no throw) is covered by `tests/grenade-rmb-swarm.test.ts`.
- **Middle mouse button:** hold sends zoom input and adds `.ads`; release clears both.
- **ShiftLeft:** hold sends zoom input and adds `.ads`; release stops input and clears `.ads`.

### Zoom HUD defect — FIXED and verified

- Previous defect: HUD `.ads` used `local.zoomed` from server snapshots and stayed false under very low FPS / frame hitches.
- Fix in `src/game/hud.ts`: `.ads` and `.scoped` now derive from local `info.zoomed` with the same active-match/alive/on-foot guards.
- Evidence in `browser-grenades.mjs`: while ShiftLeft was held, HUD class was `bu-hud locked ads` with `sentZoom=true`; after release, class returned to `bu-hud locked` with `lastInput.zoom=false`. Same result in `browser-operator-visual.mjs` (`hudAdsSeen=true`, `hudAdsCleared=true`).
- Evidence for middle mouse in `browser-grenades.mjs`: held `ads=true`, released `after ads=false`.

### Frame pacing (software path, informational only)

- `browser-grenades.mjs` sample during movement + firing: 9 frames over 3533 ms, avg 2.5 FPS, median 400 ms, p95 449.9 ms, max 450 ms. No relative pacing stalls beyond the software budget, 0 console errors, 0 failed requests.
- `browser-operator-visual.mjs` software run measured wall-clock hint/ADS timings that reflect the ~2 FPS environment, not input logic.

### Operator model visual check (low-quality software rendering)

- `screenshots/browser-operator/06-operator-closeup-1280x800.png` and `07-operator-closeup-1024x640.png` show the guest operator at 5.30 m: high-cut helmet with headset/rails, goggles and balaclava, plate carrier, pack, team-color armband and patches, magazine/utility pouches, knee pads, gloves, boots and rifle. No glowing visor, crest or thruster pack.
- `04-operator-bot-1024x640-1.png` shows the arena with a teammate bot visible at 12.53 m; `04-operator-bot-1024x640-2.png` shows a closer bot at 7.07 m during a bright explosion flash. Close-up shots are the clearest model view.
- Procedural camo and ripstop textures are present in the live build. Under low-quality SwiftShader lighting at 5 m the multi-terrain blotches are subtle and read mostly as dark olive/brown cloth; the silhouette and gear read as a modern tactical operator, while team-orange accents remain brighter than real subdued IR patches.
- Fine gear detail (MOLLE webbing, subdued flag patch, hydration tube) is soft at low quality; the textured model should be checked again in a hardware browser at high quality.

## Files and artifacts

Changed/created by this recheck pass:

- `scripts/browser-grenades.mjs` — extended with How to Play modal + lobby checks, ShiftLeft `.ads` assertion, middle-mouse zoom, and a slow-frame-safe cooldown probe (records INFO when two frames exceed 650 ms; still enforces rejection when the send gap is <=620 ms).
- `scripts/browser-operator-visual.mjs` — extended with How to Play + lobby checks and ShiftLeft `.ads` set/clear assertion.
- `review-audit/browser-operator.md` — this updated report.
- Refreshed `screenshots/browser-grenades/` (09:55–09:56): `01-menu`, `01b-how-to-play`, `02-match-start`, `03-after-grenade-throw`, `04-shift-zoom`, `05-action`, `summary.json`.
- Refreshed `screenshots/browser-operator/` (09:56–10:01): `01b-lobby-field-notes-1024x640`, `02-match-start-1024x640`, `03-pause-controls-1024x640`, `04-operator-bot-1024x640-1`, `04-operator-bot-1024x640-2`, `05-hud-1280x800`, `06-operator-closeup-1280x800`, `07-operator-closeup-1024x640`, `summary.json`, `closeup-summary.json`. `01-briefing-1280x800.png` is retained from the earlier pass.

No production source, tests or package files were changed by this browser pass. No commit was made.

## Remaining unverified items

1. Real hardware GPU frame rate and smoothness at medium/high quality.
2. Audible WebAudio output and clipping.
3. In-browser cooldown rejection inside 650 ms (not possible on 2.5 FPS SwiftShader; server unit test covers the exact boundary).
4. Live multiplayer network latency and high-quality visual detail of the new camo texture.
