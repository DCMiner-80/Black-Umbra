# Browser Play Test — Modern Tactical Look, Movement, Developer Mode

Date: 2026-12-26 (recheck after fixes)
Target: production build served from `http://127.0.0.1:3000` (`index-AkbVxe-N.js`, plus a temporary server with an ephemeral key for Developer Mode)
Browser: Playwright Chromium 1.66.1, headless, low quality, 2-core cloud VM with **no GPU**
WebGL: `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)`

## Final verdict: PASS

All four browser suites pass on the rebuilt production server. The two production defects from the previous pass are fixed and verified live.

| Suite | Result | Notes |
|---|---|---|
| `scripts/browser-grenades.mjs` | **29 passed, 0 failed** | 5 frags, RMB 5→4→3, held RMB does not repeat, no RMB zoom, frag projectile + explosion, Shift and middle-mouse zoom, movement, firing, no console/network errors |
| `scripts/browser-operator-visual.mjs` | **27 passed, 0 failed** | Briefing/HUD/pause controls, layouts at 1024×640 and 1280×800, 2-bot Citadel Nine match, operator captures at 8.41 m and 6.25 m, Shift `.ads` set/clear, no errors |
| `scripts/browser-operator-closeup.mjs` | **10 passed, 0 failed** | Host + guest close-up at 6.77 m, aim error within limit, operator close-up at both sizes, no errors |
| `scripts/browser-devmode.mjs` (strict default flow) | **22 passed, 0 failed** | Wrong key rejected; no Developer Mode badge or flag; own frag damages normal player (70 → 50.1); correct key verifies; badge appears; own frag does not damage developer (70/70); toggle-off/key-clear revoke; next match has no badge; layouts clean at 1280×800 and 1024×640; no key leak |

Total: **88 checks passed, 0 failed**. Suites were run **one at a time** because three heavy software-WebGL pages in parallel on this 2-core VM cause WebSocket contention.

## Commands used

```bash
export BASE_URL=http://127.0.0.1:3000
export PLAYWRIGHT_BROWSERS_PATH=/workspace/homes/c4ce09157fbd6957efa3fcef/.cache/ms-playwright
export HOME=/tmp/pw-home XDG_CACHE_HOME=/tmp/pw-home/cache
export FONTCONFIG_FILE=/tmp/pw-fonts/fonts.conf
export LD_LIBRARY_PATH=/tmp/pw-libs/usr/lib/x86_64-linux-gnu:/tmp/pw-libs/lib/x86_64-linux-gnu

node scripts/browser-grenades.mjs
node scripts/browser-operator-visual.mjs
node scripts/browser-operator-closeup.mjs

# Developer Mode spawns its own temporary server with an in-memory random DEVELOPER_MODE_KEY.
# The key is never printed, written, or committed. DEV_QA_DRAIN_MS is NOT set.
unset DEV_QA_DRAIN_MS
node scripts/browser-devmode.mjs
```

No `DEV_QA_DRAIN_MS` workaround was used. Every suite exited 0.

## Recheck evidence

### 1. Old-room cleanup no longer kicks a player from a new room — FIXED

- Fix: `server/rooms.ts` `deleteRoom()` now skips any session whose `roomId` no longer equals the room being deleted. It clears/notifies only the session that still points at that room.
- Verification: the strict default `scripts/browser-devmode.mjs` flow was run with `DEV_QA_DRAIN_MS` unset/0. It leaves the first (normal, wrong-key) active match, immediately enters Settings, then creates and starts a second (Developer Mode) match, then leaves and creates a third (revoked) match. All three matches worked and the player was never returned to the main menu by the old room's ~15 s cleanup.
- Previous pass failed this same default flow on the second match; this pass completes the full flow **22 passed, 0 failed**. The optional drain code remains in the script with default `0`; it was not triggered.

### 2. Developer Mode badge no longer overlaps HUD at 1024×640 — FIXED

Fix: `src/game/game.css` now moves `.bu-dev-badge` up at `@media (max-width: 1180px)` (`bottom: 194px`) and at `max-width: 940px` (`bottom: 240px`). Base wide-screen rule remains `bottom: 62px`.

Measured live DOM bounding boxes while Developer Mode was active:

**1024×640** — badge: `left 384.1, top 422.2, right 639.9, bottom 446.0` (255.7×23.8)
- bottom-left HUD: `left 24.0, top 477.2, right 396.0, bottom 620.0` → vertical gap **31.2 px**
- bottom-right HUD: `left 720.0, top 481.3, right 1000.0, bottom 620.0` → horizontal gap **80.1 px**
- compass: `bottom 122.0` → vertical gap **300+ px**
- result: no overlap with bottom-left, bottom-right, compass, gear row or viewport edges (`layoutOk` passed). Visual check of `screenshots/browser-devmode/05-developer-mode-hud-1024x640.png` confirms the badge sits clear in the center gap above the vitals/radar and weapon panels. It also clears the objective and killfeed text near the top.

**1280×800** — badge: `left 512.1, top 714.2, right 767.9, bottom 738.0`
- bottom-left HUD: `left 24.0, top 617.2, right 436.0, bottom 780.0`
- bottom-right HUD: `left 946.0, top 641.3, right 1256.0, bottom 780.0`
- compass: `bottom 122.0`
- result: no overlap; visual check of `04-developer-mode-match-1280x800.png` confirms the badge sits clear at bottom center.

## Developer Mode evidence

- Initial Settings → Developer prompt: `Set DEVELOPER_MODE_KEY on the server to unlock`.
- Wrong key + toggle on: `Developer access locked — key not accepted`; live match has **no Developer Mode badge** and `developerMode: false` in snapshots.
- Normal player throws a down-angled frag at the outer wall: health 70 → **50.1**, shield 70 → **0** (min values). The damage test is real.
- Correct key + toggle on: `Server verified — Developer Mode active`.
- Developer Mode live match: `DEVELOPER MODE // ACTIVE // INVULNERABLE` badge is visible, snapshot `developerMode: true`.
- Same frag-at-wall test in Developer Mode: shield **70**, health **70**, alive, never died; min health/shield over the match stay 70.
- Toggle off: `Server verified — toggle to enable`. Clear key: `Set DEVELOPER_MODE_KEY on the server to unlock`.
- A new match after revoke: no badge, `developerMode: false`, no Developer Mode flag seen.
- The random key never appeared in browser console logs, page errors, network failures, or temporary server stderr.

## Visual review of fresh screenshots

- `screenshots/browser-devmode/05-developer-mode-hud-1024x640.png`: compact layout is clean; Developer Mode badge centered above bottom panels with clear gap; MK-4 CARBINE panel, vitals/radar, compass strip and objective all readable; no overlap.
- `screenshots/browser-devmode/04-developer-mode-match-1280x800.png`: badge clear at bottom center; compass tape, score/timer, objective, vitals/radar, weapon panel and settings framing consistent.
- `screenshots/browser-devmode/03-settings-developer-active-1280x800.png`: Developer section readable, masked key field, toggle on, green `Server verified — Developer Mode active` status.
- `screenshots/browser-devmode/01-menu-1280x800.png`, `02-settings-wrong-key-locked-1280x800.png`, `06-settings-developer-cleared-1280x800.png`, `07-match-no-developer-mode-1024x640.png`: refreshed from this run.
- `screenshots/browser-operator/04-operator-bot-1024x640-1.png`: live 2-bot match shows tactical HUD, MK-4 Carbine viewmodel, and killfeed reading `Kestrel [KNIFE] Vesper` (new tactical knife label).
- Operator close-up captures at both sizes, grenade screenshots, and summaries in `screenshots/browser-grenades/` and `screenshots/browser-operator/` were refreshed by this run.

## Limits

- No hardware GPU. Software WebGL only; the HUD counter showed about 20 FPS in these captures, but frame pacing and input latency on real hardware were not verified. Script thresholds are relaxed only when hardware WebGL is absent.
- High-quality rendering, audible audio, and live network latency were not tested.
- Developer Mode's temporary QA server uses an ephemeral random key in memory; the production server on port 3000 has no `DEVELOPER_MODE_KEY` set, so the preview shows the locked prompt until the owner configures a key.

## Files changed by this browser pass

- `review-audit/black-ops-style-browser.md` — this updated report.
- Refreshed screenshots in `screenshots/browser-devmode/`, `screenshots/browser-grenades/`, and `screenshots/browser-operator/` via the existing scripts.
- No production source, browser scripts, package files, or tests were edited by this pass. No commit was made.

## Non-blocking follow-up

- `scripts/browser-devmode.mjs` still contains the optional `DEV_QA_DRAIN_MS` wait path (default `0`, unused now). It is harmless browser-test code and can be deleted in a cleanup pass.
