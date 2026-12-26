# BLACK UMBRA

BLACK UMBRA is a fast browser-based modern tactical arena shooter for 2 or more players. You play as a modern Special Forces operator on small 3D maps and fight with rifles, snipers, grenades, a Raider vehicle and abilities like bubble shields. The game runs in the browser, and voice chat uses WebRTC.

## Features

- Original modern tactical style: tactical sprint with a weapon-lowered carry pose, compass HUD, restrained military color grade, and modern weapon models.
- Modern weapon names: MK-4 Carbine, P9 Sidearm, M12 Breacher, SR-7 Longshot, LAW Launcher, Tactical Knife and Raider Twin Cannon.
- 5 game modes: Slayer, Oddball, Capture the Flag, King of the Hill and Infection.
- 4 playlists, matchmaking, custom lobbies with join codes, and bots to fill empty slots.
- 3 arenas (Umbra Basin, Citadel Nine, Frostline) plus custom maps from the Forge editor.
- 3D graphics with Three.js: PBR textures, bloom, shadows and a sky shader for each theme.
- Theater mode that saves your matches and plays them back.
- Built with React 19, TypeScript, Vite, Three.js and a Node WebSocket server.

The look and feel are an original take on modern tactical shooters. The game does not use Call of Duty names, logos, slogans, assets, maps or UI.

## Play the new build

Play the current build here: https://pv-c4ce09157fbd-agent37-0920ac91-e67d-42c8-a979-536a500ff778.freebuff.site/

This is a private Freebuff preview. Open it from the Browser panel in Freebuff while signed in as the project owner. A normal browser tab shows a private-preview 403 page. To run the new build on your own computer, use the local steps below.

For local play, the new build uses http://localhost:3010. Port 3001 is the old port. If a localhost link shows the old game, an old local server is still running there. Stop it, pull the latest code, run `npm run build`, then `npm start` again. The Freebuff preview stays on its reserved port 3000. Local runs use port 3010, so they do not conflict with the old game on port 3001.

## Controls

- `W A S D` — move. Hold forward on the ground while not aiming, firing, or reloading to build into a tactical sprint.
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

## Developer God Mode

God mode is for the developer and is locked by a server-side key. Set a private `DEVELOPER_GOD_KEY` before you start the game server. Run these commands from the project folder, the folder that contains `package.json`.

macOS, Linux or Git Bash:

```bash
DEVELOPER_GOD_KEY="your-private-key" npm start
```

Windows PowerShell:

```powershell
$env:DEVELOPER_GOD_KEY="your-private-key"
npm start
```

On Windows, `start-local.cmd` and `start-local.ps1` ask for the key once and save it to `.env.local` in the project folder. The server loads `DEVELOPER_GOD_KEY` from that gitignored file automatically when the environment variable is not set, so later starts keep god mode unlocked. To change or remove the saved key, edit or delete `.env.local`. Never commit or share that file. You can also put `DEVELOPER_GOD_KEY=your-private-key` in `.env.local` yourself.

1. Open the new build link above, or open http://localhost:3010 when you run the new build on your own computer.
2. Open **Settings → Developer**.
3. Enter the same private key and turn on **God Mode (testing only)**.

The server checks the key and blocks all damage to that player, including vehicle damage. The HUD shows the `GOD MODE // DEVELOPER // INVULNERABLE` badge while it is active. Other players cannot enable it without the key. If `DEVELOPER_GOD_KEY` is not set, god mode stays locked. God mode also turns off if the developer disconnects, and bots cannot receive it. Do not commit or share your key. Clear the key field or turn the toggle off to disable god mode right away.

## Requirements

- Node.js 20.19 or newer (22.12+ also works) and npm.

## Install

Run all commands from the project folder, the folder that contains `package.json`. If you see `ENOENT: no such file or directory, open 'C:\\WINDOWS\\system32\\package.json'`, you are in the wrong folder. Change to the game folder first, for example `cd C:\path\to\Black-Umbra`.

```bash
npm install
```

On Windows PowerShell, the same commands work. Use `$env:NAME="value"` to set a variable for the current window.

## Run (development)

```bash
npm run dev
```

This starts the game server on port 3010 and the Vite client on port 5173. If port 5173 is busy, Vite picks the next free port. Open the client address printed in the terminal in two browsers or tabs to play with a friend, or start a match with bots. A local server always serves the files on your computer, so rebuild and restart it to see new code.

## Run (production build)

```bash
npm run build
npm start
```

`npm run build` type-checks the code and builds the client into `dist/`. `npm start` serves the built game and runs the game server on port 3010 by default. Open http://localhost:3010.

## One-click local start on Windows

If you are on Windows, the game folder has a launcher for you. You do not need to type the npm commands yourself.

1. Open the game folder. If you already have the project, run `git pull` first to get the newest files.
2. Double-click `start-local.cmd`. Or, in PowerShell inside the game folder, run `\.\start-local.cmd`.
3. The launcher installs packages if needed, builds the game, and asks for a private developer key. The key input is hidden. Leave it blank to play without god mode.
4. The game starts at http://localhost:3010 and opens in your browser. Use the same key in **Settings → Developer** to turn on god mode.
5. Keep the launcher window open while you play. Press `Ctrl+C` in that window to stop the server.

The launcher always runs from its own folder, so it will not hit the `C:\WINDOWS\system32` error.

## Test

```bash
npm test              # unit tests (Vitest)
npm run typecheck     # TypeScript check
npm run test:browser  # headless browser smoke play test
```

The browser test needs Playwright Chromium and the dev server. Install Chromium once with `npx playwright install chromium`. Then start `npm run dev` in one terminal and run `npm run test:browser` in another. The test opens two players, plays a full match on Umbra Basin, and checks the menu, lobby, voice, HUD, shooting, movement, results and Theater.

Extra browser playtests for the operator model, HUD controls, right-click frag grenades and developer god mode live in `scripts/browser-grenades.mjs`, `scripts/browser-operator-visual.mjs`, `scripts/browser-operator-closeup.mjs` and `scripts/browser-godmode.mjs`. Run one against a served build with `BASE_URL=<your-server-url> node scripts/browser-grenades.mjs` after `npm run build && npm start` (use the same pattern for the operator scripts). The god-mode playtest starts its own temporary server with a random key, so it needs no key setup:

```bash
node scripts/browser-godmode.mjs
```
