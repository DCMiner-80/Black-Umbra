# Developer Mode — Security / Netcode Review

Date: 2026-12-26 (re-review after fixes)
Reviewer: Read-only security/netcode sub-agent
Scope: `shared/types.ts`, `server/rooms.ts`, `server/match.ts`, `src/App.tsx`, `src/app/Modals.tsx`, `src/app/storage.ts`, `src/game/hud.ts`, `tests/developer-mode-swarm.test.ts`, `README.md`.

## Verdict: **PASS — blocker DM-1 is fixed; no remaining blockers**

All previously verified authorization, key-handling, revocation and damage-immunity checks still pass. The lifecycle defect from the first review (disconnected developer left behind an invulnerable bot body) is fixed in source, covered by a regression test, and confirmed by a fresh runtime probe. One theoretical hardening gap exists only when `Match` is constructed directly with an impossible room-flow seed; it is listed as a non-blocking note.

## Resolved blocker

### DM-1 — Disconnected developer slot becomes an invulnerable bot (Fixed)

Changes verified in `server/match.ts`:
- `disconnectPlayer()` (`server/match.ts:521-530`) now clears `p.developerMode = false` after setting `p.connected = false` and `p.botControlled = true`.
- `setDeveloperMode()` (`server/match.ts:534-544`) now rejects `!p.connected || p.botControlled` in addition to `p.isBot` and missing players. It returns `false` and leaves `developerMode` unchanged.
- `applyDamage()` (`server/match.ts:1170-1177`) now grants immunity only when `target.developerMode && target.connected && !target.botControlled`.
- Regression test added in `tests/developer-mode-swarm.test.ts`: "clears Developer Mode when a developer disconnects so the bot body is vulnerable". It asserts `connected === false`, `botControlled === true`, `developerMode === false`, re-enable rejected, and a normal 30-damage hit landing (shield 70→40).
- `server/rooms.ts` `deleteRoom()` (`server/rooms.ts:833-847`) now skips any session whose `roomId` no longer equals the room being deleted, so stale-room cleanup cannot clear a player who has already joined a newer room.

Fresh runtime probe (`npx tsx` against a live `Match`, same setup as the original reproduction):
- Before disconnect: `developerMode: true`, snapshot `developerMode: true`, direct 500 damage returned `{ dealt: 0, protected: true }`, vehicle 500 damage left HP at 280/280.
- After `disconnectPlayer('dev')`: `connected: false`, `botControlled: true`, `developerMode: false`, snapshot `developerMode: false`, `setDeveloperMode('dev', true)` returned `false` and `developerMode` stayed `false`.
- After disconnect: vehicle 100 damage reduced HP 280→180; lethal 500 damage returned `{ dealt: 500, killed: true, shieldBroken: true, protected: false, hit: true }`, body `alive: false`, `deaths: 1`, attacker `kills: 1`.
- Bot seed with `developerMode: true`: `bot.developerMode === false`; `setDeveloperMode('bot', true)` returned `false`.

Path analysis: a disconnected developer cannot regain match Developer Mode through `setDeveloperMode` (rejected), input/profile/room messages (no path sets `developerMode`), rematch (disconnected members are filtered out and a new session starts with `developerMode: false`), or a new session (random new id, `developerMode: false`, must re-verify the key).

## Verified PASS items (re-checked after the fix)

### Authorization and key handling
- `developerKeyMatches()` (`server/rooms.ts:46-54`) reads `process.env.DEVELOPER_MODE_KEY` live, trims both sides, rejects unset/empty env, non-string, empty, or >256-char candidates, hashes both values with SHA-256, and compares with `timingSafeEqual`.
- First WebSocket frame must be `hello`; unauthenticated `setDevMode` is rejected before a session exists.
- `setDevMode` (`server/rooms.ts:316-324`) is still the only path that sets `ClientSession.developerMode` or calls `match.setDeveloperMode`. Static search found `session.developerMode =` only at `server/rooms.ts:320`; no profile, room, chat, input, voice or snapshot message can set it.
- Wrong, empty, or whitespace key always sets `session.developerMode = false`, revokes live match Developer Mode, and replies `{ unlocked: false, enabled: false }`.
- Valid key with `enabled: false` disables immediately and keeps `unlocked: true`; valid key with `enabled: true` enables immediately.
- No key is logged, broadcast, included in snapshots, or returned in errors. Static grep found no `console.*` logging of the key or developer fields. No key is committed; test keys are random per run and environment is restored in `afterEach`. The live server preview has no key configured, so it stays locked.

### Match seeding and lifecycle
- `startMatch()` (`server/rooms.ts:1214-1237`) filters room members to connected humans with an active session, seeds `developerMode` only from `sessionFor(room, m.id)?.developerMode === true`, and always seeds `false` for bots (`connected: true`, `botControlled: false`).
- `addPlayer()` (`server/match.ts:368`) keeps the bot guard (`seed.developerMode === true && !seed.isBot`).
- Disconnect during countdown/playing (`server/rooms.ts:857-872`) calls `room.match.disconnectPlayer(session.id)`; that now clears `developerMode`. Explicit leave from an active match goes through the same active-match branch and also clears `developerMode` for the abandoned bot slot.
- Enabling restores health/shield and clears `lastDamageAt`; disabling restores normal damage.
- Rematch calls `startMatch()` again and re-checks active sessions against their current `session.developerMode`; disconnected players are filtered out, and a new connection starts with `developerMode = false` and must resend a valid key.
- `ClientSession.developerMode` is not in snapshots or room state; `PlayerSnapshot.developerMode` comes only from `p.developerMode` (`server/match.ts:2671`), and the HUD badge reads only `local.developerMode`.

### Damage coverage
- `applyDamage()` blocks all damage before shield/health/attacker bookkeeping for a connected, non-bot-controlled developer, returning `{ dealt: 0, killed: false, shieldBroken: false, protected: true, hit: true }`.
- `killPlayer()` (`server/match.ts:1213-1214`) has an independent Developer Mode guard. Direct health/shield writes remain limited to spawn, damage, kill, pickup, overshield expiry and shield recharge; none bypass Developer Mode for damage.
- Hitscan, sniper bolt, rocket, frag/plasma explosions, melee, void blade, Raider ram, Raider explosion, turret and environmental damage all reach `applyDamage()`.
- `damageVehicle()` (`server/match.ts:1581-1585`) returns early while the driver has Developer Mode; after driver disconnect it takes damage normally (probe: 280→180). `destroyVehicle()` driver damage goes through `applyDamage()`.
- Infection conversion cannot occur while Developer Mode is active because it requires `killPlayer()`.

### Client flow
- `src/App.tsx` sends `setDevMode` after `hello` on every connect when a key or Developer Mode toggle is saved, sends updates only when `developerKey` or `developerMode` changes, resets status on disconnect, and handles `devMode` replies.
- Reset Defaults clears both developer fields; when connected, the change handler sends `setDevMode` disabled with an empty key, revoking server access.
- `SettingsModal` uses a password input with `autoComplete="off"`, caps the key at 128 characters, stops keydown propagation, shows verified/locked server status, and never displays the stored key in plain text except through the password control.
- `storage.ts` loads the key as a length-capped string and `developerMode` as a boolean.

### README and tests
- README's Developer Mode section correctly says the env key must be set before server start, verification is server-side, vehicle damage is included, and the key must not be committed.
- `tests/developer-mode-swarm.test.ts` now has 7 tests covering human-only seeding, bot rejection, snapshot flags, all damage kinds, kill guard, vehicle immunity, disabling, disconnect clearing Developer Mode + vulnerable bot body, sprint server gates, and UI/source contracts. The WebSocket flow test covers unset env denial, wrong-key denial, verified enable, mid-match off/on, wrong-key revocation, and snapshot updates.

## Non-blocking notes

1. **Defense-in-depth for direct `Match` seeds (unreachable through the game server).** A hand-built `Match` seed with `connected: false`, `botControlled: true`, `developerMode: true` still gets `developerMode: true` in `addPlayer()`, so `applyDamage()` deals damage (immunity is correctly gated), but `killPlayer()` returns early on `victim.developerMode` alone. Probe result: health 0, shield 0, `killed: true`, but `alive: true` and `deaths: 0`; snapshot also shows `developerMode: true`. The room server never produces this seed (`startMatch()` always seeds `connected: true`, `botControlled: false`, and filters disconnected members), so this is not a live vulnerability. Optional hardening: align `addPlayer()`, `killPlayer()` and `damageVehicle()` with the same `developerMode && connected && !botControlled` predicate.
2. `setDevMode` has no per-session rate limit or backoff. Constant-time comparison prevents timing leaks, but a public deployment should add throttling and require a high-entropy `DEVELOPER_MODE_KEY`.
3. The key is kept in `localStorage` as part of `GameSettings` and travels in a WebSocket frame. That is acceptable for a localhost/dev tool; use HTTPS/WSS and avoid shared browsers. Consider moving it to `sessionStorage` for production hygiene.
4. `setDeveloperMode()` allows enabling Developer Mode while a human is dead; vitals are restored but respawn/alive state is unchanged, which is harmless but slightly surprising.
5. Existing session Developer Mode is not re-validated if the server operator changes `DEVELOPER_MODE_KEY` while a session is connected; only new connections or the next `setDevMode` use the new key.
6. Test coverage gaps: reconnect flow and rematch persistence are not directly exercised over WebSocket; only single-client auth is tested at the WebSocket layer.
7. `DEVELOPER_MODE_KEY="…" npm start` in the README exposes the key in shell history on some terminals; prefer exporting it through a secret manager or `.env` loader for shared hosts.

## Commands run in this re-review

- `npx vitest run tests/developer-mode-swarm.test.ts tests/server.test.ts tests/reviewer-b-netcode.test.ts` — 3 files, **41/41 pass**.
- Runtime probe via temporary `npx tsx` file in `/tmp` (deleted after run) — confirmed DM-1 fixed, vehicle takes damage after disconnect, bot slot stays normal, re-enable rejected, lethal hit kills the bot body; also reproduced the direct-seed hardening note above (not reachable through the server).
- Static grep for `DEVELOPER_MODE_KEY`, `developerKey`, `developerMode`, `.connected =`, `.botControlled =`, and key logging — no committed secret and no leak path found.

No production files or tests were edited by this reviewer; only this report was rewritten.
