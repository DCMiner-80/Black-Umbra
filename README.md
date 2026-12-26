# BLACK UMBRA

BLACK UMBRA is a fast browser-based sci-fi arena shooter for 2 or more players. You play as a modern Special Forces operator on small 3D maps and fight with rifles, snipers, grenades, a Raider vehicle and abilities like bubble shields. The game runs in the browser, and voice chat uses WebRTC.

## Features

- 5 game modes: Slayer, Oddball, Capture the Flag, King of the Hill and Infection.
- 4 playlists, matchmaking, custom lobbies with join codes, and bots to fill empty slots.
- 3 arenas (Umbra Basin, Citadel Nine, Frostline) plus custom maps from the Forge editor.
- 3D graphics with Three.js: PBR textures, bloom, shadows and a sky shader for each theme.
- Theater mode that saves your matches and plays them back.
- Built with React 19, TypeScript, Vite, Three.js and a Node WebSocket server.

## Controls

- `W A S D` — move.
- Mouse — aim.
- `Left click` — fire weapon.
- `Right click` — throw a frag grenade. You start with 5 frags, and each throw has a 650 ms cooldown.
- `Shift` (hold) or `Middle click` (hold) — zoom / aim down sights.
- `Q` — alternate frag grenade key.
- `G` — throw a plasma grenade.
- `R` — reload.
- `Space` — jump (boost in the Raider).
- `C` — crouch. Press it while moving to slide.
- `F` — melee strike.
- `E` — enter or exit the Raider vehicle.
- `X` — deploy bubble shield.
- `1` / `2` / mouse wheel — swap weapons.
- `Z` — drop the flag or skull.
- `V` (hold) — push-to-talk for voice chat.
- `M` — mute or unmute audio.
- `Tab` — scoreboard.
- `Esc` — pause or release the mouse.

## Requirements

- Node.js 20.19 or newer (22.12+ also works) and npm.

## Install

```bash
npm install
```

## Run (development)

```bash
npm run dev
```

This starts the game server on port 3001 and the Vite client at http://127.0.0.1:5173. Open that URL in two browsers or tabs to play with a friend, or start a match with bots.

## Run (production build)

```bash
npm run build
npm start
```

`npm run build` type-checks the code and builds the client into `dist/`. `npm start` serves the built game and runs the game server on http://127.0.0.1:3001.

## Test

```bash
npm test              # unit tests (Vitest)
npm run typecheck     # TypeScript check
npm run test:browser  # headless browser play test (32 checks)
```

The browser test needs Playwright Chromium and the dev server. Install Chromium once with `npx playwright install chromium`. Then start `npm run dev` in one terminal and run `npm run test:browser` in another. The test opens two players, plays a full match on Umbra Basin, and checks the menu, lobby, voice, HUD, shooting, movement, results and Theater.

Extra browser playtests for the operator model, HUD controls and right-click frag grenades live in `scripts/browser-grenades.mjs`, `scripts/browser-operator-visual.mjs` and `scripts/browser-operator-closeup.mjs`. Run one against a built game with `BASE_URL=http://127.0.0.1:3001 node scripts/browser-grenades.mjs` after `npm run build && npm start`.
