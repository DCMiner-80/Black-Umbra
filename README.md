# BLACK UMBRA

Created by Doug Cimini (a.k.a. ~Z3r0~Divisi0n~3rr0r~). GitHub: https://github.com/DCMiner-80/Black-Umbra

BLACK UMBRA is a fast browser-based modern tactical arena shooter for 2 or more players. You play as a modern Special Forces operator on 3D maps and fight with rifles, snipers, grenades, Raider, Skybike, Goliath, Prowler, Vanguard tank and Kestrel gunship vehicles, and abilities like bubble shields. The game runs in the browser, and voice chat uses WebRTC.

## Features

- Original modern tactical style: tactical sprint with a weapon-lowered carry pose, compass HUD, restrained military color grade, and modern weapon models.
- Modern weapon names: MK-4 Carbine, P9 Sidearm, M12 Breacher, SR-7 Longshot, LAW Launcher, Tactical Knife and Raider Twin Cannon.
- 6 vehicle kinds: the Raider ground vehicle (twin cannon, boost and ram), the flying Skybike (unlimited seeking dual missiles, automatic target lock, altitude hold, a twin-jet turbo boost and the new M.O.A.B. secondary), the Goliath heavy siege tank (slow, 460 hull points and a hard-hitting heavy cannon), the Prowler fast attack buggy (light armor, high speed and rapid pulse repeaters), the Vanguard main battle tank (120 mm cannon) and the Kestrel AH-9 attack gunship (30 mm chain gun and lock-on wing-pod rockets). All have mouse and keyboard steering, boost and hull damage. Stop a vehicle and move the mouse to aim its turret around the hull (the Skybike aims its missile launch direction); drive again to return it forward. All 6 vehicle kinds work on every quality tier, including Ultra.
- M.O.A.B. (Mother Of All Bombs) Skybike secondary: right click releases an unlimited heavy bomb that detonates on impact with a huge nuclear-style mushroom cloud. Its blast radius is 80% of the map half-size (minimum 55 m), a circle that covers about half the map area. It has a 2.5 second release cooldown, uses no ammo, ignores bubble shields, kills or destroys enemy players and vehicles in the blast, and does not hurt the pilot or teammates.
- Flying vehicle landing and rebuilds: hold `C` in the Skybike or Kestrel gunship to descend and land on the ground, a deck or a ramp. A landed craft stays down until you press `Space`. Destroyed vehicles of all six kinds rebuild at their spawn pad with full hull after 15 seconds. A HUD tracker shows each wreck's countdown, the feed announces destroyed and rebuilt vehicles, and audio cues mark both. Flying touchdowns add dust, a landing thud, a small camera dip for the pilot, and ramp tilt while landed.
- Main menu music and trailer: the Play tab background uses a small silent 7.2-second visual loop (`/video/menu-loop.mp4`, about 0.7 MB) instead of the full video. The main page plays a new original FPS arena battle score (`src/app/arenaMusic.ts`): 138 BPM in D minor, with a 96-bar through-composed form in 12 chapters (about 2 minutes 47 seconds) of arena drums, bass riffs, power stabs and brass-like leads, then endless generated 8-bar blocks that keep changing and never wrap back to the start. The score does not loop. Music starts after the first click, key press, or the **MENU MUSIC** button (a `TAP FOR SOUND` hint shows first), follows **Settings → Music Volume** and **Master Volume**, pauses while **SETTINGS** or **WATCH TRAILER** is open, and keeps playing on the CUSTOM GAMES tab. The older 92 BPM tactical score now plays only in **Settings**, in the **Lobby**, and on the in-game **pause** menu. **WATCH TRAILER** still plays the full 40-second trailer with a CC captions toggle for sound cues and a timed text version.
- First-time briefing and account panel: new players see a three-step NEW OPERATOR BRIEFING guide on the Play tab once per browser, with shortcuts to Practice Range and the Field Manual. **How to Play → REPLAY FIRST-TIME GUIDE** shows it again. The top-bar **RANKINGS** button opens the optional Operator Account, global leaderboard, daily orders, passphrase change and recovery codes.
- Upgraded operator emblems: the 12 emblems are now custom layered vector crests (Vanguard, Core, Nova, Bastion, Thunder, Comet, Sovereign, Solar, Orbit, Crosshair, Arc and Delta). They show in the profile editor, main menu, lobby, results screen, Theater markers and in-match HUD instead of plain single characters. Saved emblem choices keep their existing emblem IDs.
- Smarter bots: bots now target and fight enemy vehicles, enter and drive all six vehicle kinds, and run or drive away from an incoming enemy M.O.A.B. They do not drop the M.O.A.B. themselves.
- Reconnect and resume: if your connection drops during a match, the server keeps your soldier for 90 seconds while a bot covers for you. Your tab reconnects with a private resume token and returns you to the same body, team, position and score. This also works after a page refresh or when the match ends inside the grace window, so you still get the result and XP.
- Squad queue and skill-aware matchmaking: the lobby host can queue the whole squad together with **QUEUE SQUAD**. Matchmaking prefers players in similar level bands (1–9, 10–24, 25+) and mixes bands after a short wait. Squads stay on the same team, including in Infection.
- Player safety tools: mute a player for voice and chat, report a player to the server, and let the host kick a player from the lobby or from the in-match pause roster (host only).
- Voice relay (TURN): when the game server has TURN settings, voice chat can relay audio for players behind strict NAT, VPN or office firewalls. Set Cloudflare Realtime TURN keys, or a static relay such as Metered, with `TURN_*` variables in `.env.local` or the Render dashboard. See `docs/voice-relay.md`.
- Practice Range: the **PRACTICE RANGE** button on the Play tab creates a private Training Range room on Kestrel Airbase with two recruit bots and vehicles for practice.
- Full control options: rebind keyboard actions in **Settings → Controls**, use a connected gamepad, or turn on the on-screen touch controls on phones and tablets (move stick, look drag, fire, aim, jump, crouch, reload, interact, shield, grenade, M.O.A.B., melee, swap, drop and pause).
- Backup and cloud saves: export a portable backup code for your profile, career, settings and Forge maps (developer keys are removed). Upload it to the game server to get a recovery code in the form `BU-XXXX-XXXX-XXXX`, then load that code on another device. The server stores the backup as an opaque code in `data/cloud-saves.json` (or `CLOUD_SAVE_FILE`). There is no email sign-in; the recovery code is the secret, so keep it private.
- Optional accounts and global leaderboard: create a callsign and passphrase account from **RANKINGS** to keep server-verified leaderboard stats, daily orders, link a cloud backup and appear on the global top 50 by XP. Passphrases are stored as salted scrypt hashes and one-time recovery codes as salted HMAC-SHA-256 hashes, and account data is saved in `data/accounts.json` (or `ACCOUNT_FILE`). Local play, cloud save codes and backups still work without an account.
- Daily challenges and account recovery: signed-in players get 3 server-tracked daily orders each UTC day; finished matches add progress and completed orders pay bonus XP once to the account. **ACCOUNT SECURITY** in Operator Account lets players change the passphrase and generate 8 one-time recovery codes (`RC-XXXX-XXXX-XXXX`, shown once) after entering the current passphrase. A player who forgets the passphrase can use **RECOVER ACCOUNT** with a callsign, one saved recovery code and a new passphrase. See **Accounts and leaderboard** below.
- Server hardening: connection limits (500 total, 24 per address), per-session message and room-action limits, 200-room cap, 10-second hello timeout, and an Origin allowlist for the game pages. Extra origins can be added with `ALLOWED_ORIGINS`. Backups can be 60,000 characters.
- Faster first load: Forge and Theater load as separate browser chunks, and the menu background is a silent 0.7 MB visual loop instead of the 12.3 MB full trailer, while the menu and tactical music are synthesized in the browser, so the landing page loads much less media.
- 5 game modes: Slayer, Oddball, Capture the Flag, King of the Hill and Infection.
- 4 playlists, matchmaking, custom lobbies with join codes, and bots to fill empty slots.
- The main menu shows at once: a slow or offline game server never blocks the landing page. The top bar shows CONNECTING, RECONNECTING or OFFLINE, and playlists unlock when the server connects.
- 8 arenas (Umbra Basin, Citadel Nine, Frostline, Umbra Depths, Kestrel Airbase, Ironclad Dockyard, Cinder Reach and Harbor Zero) with tunnels, decks, ramps and vehicles, plus custom maps from the Forge editor. Umbra Depths has six climbable levels, cave tunnels, 12 ramps and 8 vehicles. Kestrel Airbase and Ironclad Dockyard add Vanguard tanks and Kestrel gunships. Cinder Reach and Harbor Zero add smelter and canal tunnels, raised decks and 10 vehicles each, including Goliath and Prowler spawns.
- 3D graphics with Three.js: PBR textures, bloom, shadows, ambient occlusion, reflections and a sky shader for each theme. Low, medium, high and ultra (GPU Showcase) quality tiers are available. Ultra runs device-native 1.0x-1.5x resolution (default 1.0x, which follows the screen pixel density, including Retina displays), 4096px shadows every frame, full-resolution GTAO and HDR bloom, high-res 1024-2048px PBR maps with half-res ambient occlusion maps (512px), volumetric ground fog and a filmic grade with lens flare. Ultra also adds three Settings toggles: Resolution Scale (1.0x device native default, 1.25x or 1.5x supersampled), Shadow Resolution (2048 or 4096) and Volumetric Effects. High and ultra ambient occlusion skip glow sprites and see-through effects, so LAW rockets and Skybike missiles show clean explosions. Combat detail includes spatial brass shell bounce sounds with floor sparks, per-vehicle hull scorch below 50% HP, and crown-style water splashes on wet Harbor Zero dock surfaces.
- Procedural music: the main menu plays an original 138 BPM FPS arena battle score (`src/app/arenaMusic.ts`) built from 12 composed 8-bar chapters (96 bars, about 2:47) followed by endless generated 8-bar blocks that keep changing and never wrap back to the start. The older 92 BPM tactical score (`src/app/tacticalMusic.ts`, about 83.5 seconds across eight sections) now plays only in **Settings**, the **Lobby** and on the in-game **pause** menu. During matches, a 124 BPM D minor groove adds synthesized drums, bass and lead layers over the ambient pad; the mix grows louder and adds the lead layer in the final 30 seconds. No audio files are loaded, and Music Volume and Master Volume in Settings control all of it.
- Theater mode that saves your matches and plays them back, with M.O.A.B. blast rings, explosion and vehicle markers, vector crests on the replay map, Export Film / Import Film JSON files, and Copy Summary.
- Forge sharing: SHARE copies a `BU-FORGE-1:` map code, IMPORT CODE loads a shared map, and the Forge layout fits 1024×640 without horizontal scroll.
- Server-verified Developer Mode for testing, locked by a private server key.
- Performance work for both GPU and CPU: batched world geometry, lighter shadows and post-processing, adaptive render resolution, HUD DOM reuse, fewer per-frame allocations, lighter audio voice handling and server bot/snapshot optimizations.
- Built with React 19, TypeScript, Vite, Three.js and a Node WebSocket server.

The look and feel are an original take on modern tactical shooters. The game does not use Call of Duty names, logos, slogans, assets, maps or UI.

## Play the new build

Public fixed link: https://black-umbra.dcminer80.dpdns.org/

This link uses the Cloudflare named tunnel `black-umbra` on the domain `dcminer80.dpdns.org`. It works from any normal browser while the game server and tunnel are running on your Windows PC. It uses HTTPS and WSS, so multiplayer and voice signalling work through the tunnel. Voice audio travels peer-to-peer between browsers, or through a TURN relay when the server has relay settings (see `docs/voice-relay.md`).

Permanent background mode on Windows:

The permanent public server runs from a stable folder on this PC: `C:\Users\Dcimi\Black-Umbra-Public`. That folder holds its own copy of the game server, game build, tunnel scripts, and tunnel client. It does not depend on a temporary Freebuff worktree. The Windows task **Black Umbra Tunnel** runs `scripts\tunnel-watch.vbs` from that folder at Windows logon and every minute. If the game server or tunnel stops, the task starts both again from the stable folder.

Run these commands inside `C:\Users\Dcimi\Black-Umbra-Public` to control the permanent server:

```bash
npm run tunnel:stay          # start the hidden game server and tunnel from this folder
npm run tunnel:stop          # stop both and pause autostart until the next tunnel:stay
npm run tunnel:watch         # check once and restart both when they are down
npm run tunnel:autostart     # point the Black Umbra Tunnel task at this folder
npm run tunnel:autostart:off # remove the Windows task
```

Run `npm run tunnel:autostart` in the folder that should stay permanent. That folder gets the scheduled task, and its `.tools/watch.log` and `.tools/tunnel.log` hold the restart and tunnel logs. Tunnel scripts in a worktree or other folder control only that folder's copy, so do not start a second game server on port 3010 while the permanent server runs. To set up the link on a fresh copy, run `npm run tunnel:setup` once to sign in to Cloudflare, install packages, build the game, then run `npm run tunnel:stay`. This works while your Windows user is signed in, the computer is on, and the internet works.

To publish newer game changes to the stable folder, get the latest code in your game project folder, then publish from PowerShell or a terminal on your Windows PC:

```bash
git fetch origin
git switch main
git pull
npm run tunnel:publish
```

Publish from `main`, the merged current build, or another checkout that contains all current features. Do not publish from an old branch or old checkout: it may lack all 8 arenas or the tank and gunship vehicles, and publishing it would copy an old game and server. Always fetch, switch to and pull `main` first. If `git switch` says the branch already exists locally, run `git switch main` and then `git pull`.

Before it stops anything, `tunnel:publish` checks the source for all 8 arenas: `umbra_basin` (Umbra Basin), `citadel_nine` (Citadel Nine), `frostline` (Frostline), `umbra_depths` (Umbra Depths), `kestrel_airfield` (Kestrel Airbase), `iron_harbor` (Ironclad Dockyard), `cinder_reach` (Cinder Reach) and `harbor_zero` (Harbor Zero). It also checks `shared/types.ts` and `shared/weapons.ts` for the Goliath, Prowler, tank and gunship vehicles. If anything is missing, it lists what is missing and stops before it changes the stable server. Then it builds if needed, prints the old and new `assets/index-<hash>.js` file, copies `dist/`, `server/`, and `shared/` to `C:\Users\Dcimi\Black-Umbra-Public`, and restarts the stable server and tunnel.

After the restart, `tunnel:publish` checks the public link itself. It fetches the home page fresh and confirms it points at the new `assets/index-<hash>.js` file. It downloads that file and confirms it contains all 8 arena ids, including Kestrel Airbase (`kestrel_airfield`) and Ironclad Dockyard (`iron_harbor`), and the tank and gunship vehicle kinds. If the page serves an old file or any check fails, it reports the old and new file names, the missing ids, and the log paths `.tools\watch.log` and `.tools\tunnel.log` in `C:\Users\Dcimi\Black-Umbra-Public`. Reload with `Ctrl+F5` to drop a cached page. Run `tunnel:publish` from the project folder, not the stable folder.

Freebuff community page: https://freebuff.com/community/p/black-umbra-orions-descent

This page shows the game copy hosted by Freebuff Sites at https://black-umbra-orions-descent-my57cf.freebuff.site. Freebuff Sites serves static files only, so it cannot run the game's WebSocket server. On that host the game tries its own link first, then connects to the public game server at `wss://black-umbra.dcminer80.dpdns.org/ws`. The community page works while the public tunnel is online. The main menu shows right away, even when the server is offline; the top bar shows the link state, and playlists unlock when the server connects. The files `freebuff-site.json` and `scripts/site-worker.js` are the Freebuff Sites publish setup for that copy. After a new build, publish the site again from Freebuff Desktop (Publish) to update the community page. Online rooms on the community page use the public PC server. If that server is still on an old build, rooms on the newer arenas (including Kestrel Airbase, Ironclad Dockyard, Cinder Reach and Harbor Zero) can revert to Umbra Basin there until the PC publishes. The new client shows an out-of-date server warning when that happens, and the warning goes away once the public server is updated. To use an always-on cloud server instead, build the static copy with `VITE_WS_URL=wss://<service-host>/ws` (plus optional `VITE_WS_FALLBACK_URLS`); see `docs/cloud-hosting.md`. Updated paste-ready community listing copy (with the new daily orders and account recovery details), tags and the hover-video feature request are in `docs/community-listing.md`.

Play the current Freebuff preview here: https://pv-c4ce09157fbd-agent37-dca201b7-d7ca-4d78-bb70-b190a19e5a85.freebuff.site/

This is a private Freebuff preview. Open it from the Browser panel in Freebuff while signed in as the project owner. A normal browser tab shows a private-preview 403 page. The preview link changes when the preview server restarts; if this link does not load, open the Browser panel in Freebuff to get the current one. This preview runs the game server and client together, so the custom lobby lists all 8 arenas and new maps work there. To run the new build on your own computer, use the local steps below.

For local play, the new build uses `http://localhost:3010`. `npm start` rebuilds the game when files changed, then serves it on port 3010. Port 3001 is the old port. If a localhost link shows the old game, an old local server is still running there. Stop it, pull the latest code, then run `npm start` or `start-local.cmd`. The Freebuff preview stays on its reserved port 3000. Local runs use port 3010, so they do not conflict with the old game on port 3001.

## Always-on cloud hosting (Render)

The Windows PC tunnel stays the current public link until you create a cloud service. The repository includes `Dockerfile`, `render.yaml`, and `.github/workflows/ci.yml`, and the full steps are in `docs/cloud-hosting.md`. To create the service, open the one-click Blueprint link <https://render.com/deploy?repo=https://github.com/DCMiner-80/Black-Umbra>, sign in to Render with GitHub and apply the `black-umbra` blueprint. Render runs `npm ci --include=dev && npm run build`, starts the combined client + WebSocket server with `npm start`, checks `/api/health`, and mounts a 1 GB persistent disk at `/var/data` for `CLOUD_SAVE_FILE=/var/data/cloud-saves.json` and `ACCOUNT_FILE=/var/data/accounts.json`. The `starter` plan keeps the service awake; the free plan sleeps after idle time, which drops rooms. Render supplies `PORT`; `HOST=0.0.0.0` is set in the blueprint. Set `DEVELOPER_MODE_KEY` in the Render dashboard to unlock Developer Mode, and set `ALLOWED_ORIGINS` (comma-separated) if you add a new front-end domain. The service URL serves both the game and `wss://<service-host>/ws`, so no WebSocket setting is needed on the Render page.

The Render service is not live until you apply the Blueprint with your Render account. To use the cloud server from the static Freebuff community page, rebuild that copy with `VITE_WS_URL=wss://<service-host>/ws` (and optional `VITE_WS_FALLBACK_URLS`, comma-separated) and republish it. The client tries the primary server, then fallback URLs, then the public PC tunnel link as a last resort; localhost stays local. For a Docker host, run `docker build -t black-umbra .` and `docker run -p 10000:10000 -v black-umbra-data:/var/data black-umbra`; the image listens on port 10000, serves `/api/health`, and stores cloud saves and accounts in `/var/data`. GitHub Actions runs typecheck, unit tests and the build in the `check` job, and runs the focused browser checks in the `browser` job on every push and pull request to `main`; Render redeploys on pushes to `main` once the service is connected. For voice behind strict networks, set the optional `TURN_*` relay variables in the Render dashboard; see `docs/voice-relay.md`.

## Requirements

- Node.js 20.19 or newer (22.12+ also works) and npm.
- A modern browser with WebGL 2 support for the 3D game.
- Playwright Chromium is only needed for the browser tests (`npx playwright install chromium`).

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

This starts the game at `http://localhost:3010` with the Vite client, and runs the game server on port 3011 behind it. Open `http://localhost:3010` in two browsers or tabs to play with a friend, or start a match with bots. If another app already uses port 3010, Vite stops with an error so the dev server never moves to a different port. A local server always serves the files on your computer.

## Run (production build)

```bash
npm run build
npm start
```

`npm run build` type-checks the code and builds the client into `dist/`. `npm start` runs the same build first when `dist/` is missing or older than the source files, then serves the built game and runs the game server on port 3010. Open `http://localhost:3010`.

## One-click local start on Windows

If you are on Windows, the game folder has a launcher for you. You do not need to type the npm commands yourself.

1. Open the game folder. If you already have the project, switch to `main` and run `git pull` first to get the newest files.
2. Double-click `start-local.cmd`. Or, in PowerShell inside the game folder, run `.\start-local.cmd`.
3. The launcher installs packages if needed and asks for a private Developer Mode key the first time. The key input is hidden. You can leave it blank to play with Developer Mode locked.
4. When a key is entered, the launcher saves it to `.env.local` in the project folder. That file is gitignored, and later launches load the key automatically without asking again.
5. The game builds when needed, starts at `http://localhost:3010`, and opens in your browser when the server is ready. Use the same key in **Settings → Developer** to turn on Developer Mode.
6. Keep the launcher window open while you play. Press `Ctrl+C` in that window to stop the server.

The launcher stops an existing local BLACK UMBRA server on port 3010 before it starts the new one. If another app is using port 3010, the launcher shows its name and PID and asks you to close it. It also checks the Node.js version and always runs from its own folder, so it will not hit the `C:\WINDOWS\system32` error.

If you manage `.env.local` yourself, use this format:

```bash
DEVELOPER_MODE_KEY=your-private-key
```

You can edit or delete `.env.local` at any time to change or remove the saved key. Never commit or share that file.

## Controls

- `W A S D` — move. Hold forward on the ground while not aiming, firing, or reloading to build into a tactical sprint.
- Mouse — aim. While driving the Raider, Skybike, Goliath or Prowler, mouse X steers the vehicle and mouse Y keeps the camera pitch. When the vehicle is not moving, mouse X aims the turret left and right around the hull instead of steering, and the camera orbits behind the aim. Moving again returns the aim to the front.
- `Left click` — fire weapon. In the Raider, fires the twin cannon. In the Goliath, fires the heavy cannon. In the Prowler, fires the rapid pulse repeaters. In the Skybike, fires unlimited seeking dual missiles that lock on automatically and launch one after another.
- `Right click` — on foot, throw a frag grenade. You start with 5 frags, and each throw has a 650 ms cooldown. In the Skybike, release the unlimited M.O.A.B. secondary instead (see Skybike flight controls).
- `Shift` (hold) or `Middle click` (hold) — zoom / aim down sights on foot. `Shift` boosts the Skybike. `Shift` does not boost ground vehicles; the Raider, Goliath and Prowler boost with `Space`.
- `Q` — alternate frag grenade key.
- `G` — throw a plasma grenade.
- `R` — reload.
- `Space` — jump on foot, rise or lift off in the Skybike and Kestrel gunship, or boost in the Raider, Goliath or Prowler. Release it in the air to hold your current altitude.
- `C` — crouch. Press it while moving to slide. Hold it in the Skybike or Kestrel gunship to descend; keep holding to land on the ground, a deck or a ramp. A landed flyer stays down until you press `Space`.
- `F` — melee strike.
- `E` — enter or exit the Raider, Skybike, Goliath, Prowler, Vanguard tank or Kestrel gunship. Bots can enter vehicles too.
- Vehicles — destroyed vehicles (Raider, Skybike, Goliath, Prowler, Vanguard tank and Kestrel gunship) respawn at their spawn pad after 15 seconds with full hull.
- `X` — deploy bubble shield.
- `1` / `2` / mouse wheel — swap weapons.
- `Z` — drop the flag or skull.
- `V` (hold) — push-to-talk for voice chat when **Push-to-Talk** is on in Settings. Click **ENABLE VOICE** in a lobby or the mic button in a match first.
- `M` — mute or unmute game audio. It does not mute or unmute your microphone.
- `Tab` — scoreboard.
- `Esc` — pause or release the mouse.
- Skybike HUD — shows an altitude readout in meters, a flight state (`HOVER`, `CLIMB`, or `DESCEND`), the current missile lock target (`SCANNING` when no enemy is locked), and a boost row that turns orange and shows `TURBO` while the turbo boost is active. The Skybike control hint also shows `LMB SEEKER MISSILES ∞` and `RMB M.O.A.B. ∞`.
- **Rebinding, gamepad and touch:** open **Settings → Controls** to rebind keys (WASD, jump, crouch, reload, melee, interact, shield, drop, grenades, Zoom/Boost, Push-to-Talk and scoreboard). Escape, Ctrl/Alt/Meta, M, 1, 2 and Tab are kept for their fixed jobs, and duplicate keys are blocked with a message. Gamepad and touch controls can be toggled there. On a phone or tablet, the touch layer adds move, look, fire, aim, jump, crouch, reload, interact, shield, grenade, M.O.A.B., melee, swap, drop and a PAUSE button. Desktop mouse pointers keep the normal controls.
- **Practice Range:** click **PRACTICE RANGE** on the Play tab to open a private Training Range lobby on Kestrel Airbase with two recruit bots, vehicles and a long timer.
- **First-time guide:** a three-step NEW OPERATOR BRIEFING appears on the Play tab until you close it with **GOT IT**, **START PRACTICE RANGE** or **OPEN FIELD MANUAL**. It is remembered per browser (storage key `black-umbra-onboarding-seen-v1`). Open **How to Play → REPLAY FIRST-TIME GUIDE** to show it again.
- **Vehicle feedback:** the HUD lists destroyed vehicles with a live respawn countdown. The feed and audio announce destroyed and rebuilt vehicles. Flying touchdowns add dust, a landing thud, a camera dip and ramp tilt while landed.
- **Accounts and leaderboard:** click **RANKINGS** in the top bar to create an account, sign in, sync your cloud save, view the global top 50 and see your daily orders. Signed-in players can change their passphrase and, with the current passphrase, generate one-time recovery codes there. The **RECOVER ACCOUNT** tab resets a forgotten passphrase with a saved code. See **Accounts and leaderboard** below.

Raider driving controls: `W` / `S` control throttle and brake/reverse, `A` / `D` or mouse X steer, `Space` boosts, left click fires the cannon, and `E` exits. Stop the Raider, then move the mouse to aim its twin cannon turret around the hull; the camera orbits behind the aim and shots follow it. Drive again to return the turret forward.

Skybike flight controls: `W` / `S` control throttle and brake/reverse, `A` / `D` or mouse X steer, `Space` rises, `C` descends, `Shift` boosts, left click fires unlimited seeking dual missiles that lock on automatically and launch one after another from alternating pods, right click releases the unlimited M.O.A.B. secondary, and `E` exits. Once the Skybike takes off, releasing `Space` or `C` in the air holds its current altitude. Hold `C` to sink all the way down and land on the ground, a deck or a ramp; a landed Skybike stays down, and `Space` lifts off again. `Shift` boosts only the Skybike; the Raider boosts with `Space`. The Goliath and Prowler also boost with `Space`. Hold `W` + `Shift` for the Skybike turbo boost: top speed rises from 18 m/s to 27 m/s, twin rear boost cones and exhaust jets light up, the camera widens, and the HUD boost row turns orange and shows `TURBO`. When the Skybike is hovering still, move the mouse to aim the missile launch direction around the bike; moving again returns the aim forward.

Kestrel Gunship flight controls: `W` / `S` control thrust, `A` / `D` or mouse X yaw, `Space` rises or lifts off after landing, `C` descends and lands, `Shift` boosts, left click fires the 30 mm chain gun and wing-pod rockets, and `E` exits. Releasing `Space` or `C` in the air holds its current altitude. Hold `C` to descend onto the ground, a deck or a ramp; a landed Gunship stays down, and `Space` lifts off again.

Skybike M.O.A.B. secondary: press right click in the Skybike to drop an unlimited M.O.A.B. (Mother Of All Bombs). Each release has a 2.5 second cooldown and uses no ammo. The bomb falls from under the bike and detonates on impact with a huge nuclear-style mushroom cloud. The blast radius is 80% of the map half-size (minimum 55 m), a circle that covers about half the map area. It ignores bubble shields, kills or destroys enemy players and vehicles inside the blast, and does not hurt the pilot or teammates. On foot, right click still throws a frag grenade.

Goliath driving controls: `W` / `S` control throttle and brake/reverse, `A` / `D` or mouse X steer, `Space` boosts, left click fires the heavy cannon, and `E` exits. The Goliath is a heavy siege tank with 460 hull points, a top speed of 10 m/s (14.5 m/s with boost), a slow cannon that hits hard (80 damage per shot), a wider hull and 1.5x ram damage. Stop the Goliath, then move the mouse to swing its turret and heavy cannon around the hull like a tank turret; drive again to return it forward.

Prowler driving controls: `W` / `S` control throttle and brake/reverse, `A` / `D` or mouse X steer, `Space` boosts, left click fires the twin pulse repeaters, and `E` exits. The Prowler is a fast attack buggy with 150 hull points, a top speed of 20 m/s (29 m/s with boost), rapid pulse repeaters (9 damage per shot at 6.5 shots per second), a small hull and 0.75x ram damage. Stop the Prowler, then move the mouse to aim its twin repeater pods around the hull; drive again to return them forward.

## Reconnect, squads and safety

If the connection drops while a match is running, the client keeps the match screen and retries for up to 90 seconds. The server marks the player as bot-controlled but keeps the room member and score. A reconnect with the private resume token reuses the same player id and calls `Match.reconnectPlayer`, then sends a fresh snapshot so the tab continues in place. A page refresh during a match uses the same token from session storage. If the token expires, the server restarts, or the room is gone, the game returns to the menu with a clear message. A disconnect near the end of a match still delivers the summary and Theater replay if you return inside the grace window.

**Squad queue:** a lobby host can press **QUEUE SQUAD** to queue every connected human in that lobby as one party. Queue entries carry each player's local career level from the client. The server groups levels into 1–9, 10–24 and 25+ bands, prefers matching within the same band, and mixes bands after about 8 seconds. Queued squads stay on one team in Slayer and in Infection. Bots fill the match to 8 players unless more humans are queued, up to 12.

**Mute, report and kick:** mute controls in the lobby member cards, the pause roster and the voice panel hide that player's chat text and mute their voice audio locally. Mute choices persist in browser storage across rooms. REPORT sends a short report to the server, which logs it without the reporter's name and keeps a capped in-memory count. The host can kick a human from the lobby at any time, or during a match from the pause roster (press Esc, then KICK). A kicked player cannot resume that session.

## Saves, backups and cloud codes

The game stores your profile, career XP and rank, settings, saved Forge maps, Theater films and mute list in browser storage. **Settings → Backup & Restore** can export a `BU-BACKUP-1:` backup code with your profile, career, non-secret settings and saved Forge maps. Developer key and Developer Mode are removed before export. Importing a code validates and cleans it before applying, restoring the profile, career, settings and Forge maps.

For cross-device progress, use **UPLOAD TO CLOUD** in the same panel. The first upload gets a recovery code like `BU-7K2M-9QDX-4WHT`. Keep that code private: anyone who has it can load or overwrite that save. Later uploads reuse the saved code in this browser. On another device, paste the recovery code under **LOAD FROM CLOUD** to restore the backup. The server stores only the opaque backup code, with a 60,000-character limit, a 500-save cap and atomic JSON writes to `data/cloud-saves.json`. Set `CLOUD_SAVE_FILE` to choose another path. There are no email accounts, and a lost cloud save code cannot be recovered, so keep a local export too. A cloud save code (`BU-XXXX-XXXX-XXXX`) is separate from an account recovery code (`RC-XXXX-XXXX-XXXX`).

## Accounts and leaderboard

An account is optional. Click **RANKINGS** in the top bar to open **Operator Account**. Under **CREATE ACCOUNT**, choose a callsign (2–16 letters, numbers, spaces, dots, dashes or underscores) and a passphrase (6–64 characters). The server stores only a salted scrypt hash of the passphrase, never the passphrase itself. There is no email. Signed-in players get an **ACCOUNT SECURITY** section with **CHANGE PASSPHRASE** (enter the current passphrase and a new 6–64 character passphrase; this signs out all sessions, including other devices, and gives this browser a new session token) and **RECOVERY CODES** (**GENERATE RECOVERY CODES** creates 8 one-time codes like `RC-XXXX-XXXX-XXXX`). Generating codes requires the current passphrase. When codes already exist, the button reads **NEW RECOVERY CODES** and asks you to confirm, because old codes stop working. Recovery codes are shown once, stored only as salted HMAC-SHA-256 hashes in `data/accounts.json` (or `ACCOUNT_FILE`), and the panel shows how many codes remain. Generating new codes voids the old ones. If you forget the passphrase, open the **RECOVER ACCOUNT** tab while signed out and enter your callsign, one saved recovery code and a new passphrase. Each code works once and is removed after use; all sessions are signed out and a fresh session starts. A wrong callsign, wrong code, used code or malformed code gives the same generic error: `Wrong callsign or recovery code`. If you lose both the passphrase and all recovery codes, the account cannot be recovered.

Creating an account uploads your current backup and links the resulting cloud recovery code to the account. **SIGN IN** on another device restores that linked cloud save, so your profile, career, settings and Forge maps come back. **SYNC CLOUD SAVE** (formerly SYNC PROGRESS) uploads the current backup and refreshes the account; it also stores the linked recovery code back into this browser so the app and account stay on the same save. **SIGN OUT** removes the session from this browser, and local progress stays on the device.

Leaderboard career stats are verified by the server. Client-sent career numbers are ignored on register and sync. While you are signed in, each finished match adds one match, its XP, wins, kills, deaths, assists, medals, flag captures (in CTF) and win streak to your account on the server, and the app automatically uploads your cloud save after the match summary. The server keeps a session bound to your account across reconnects, so a match finished after a reconnect still counts.

**Daily challenges:** each UTC day the server picks 3 daily orders from a fixed pool, the same for every player, and they reset at 00:00 UTC. While you are signed in, each finished match adds progress to the orders it fits (for example kills, matches finished, wins, assists, medals, flag captures or match XP). Completing an order pays its bonus XP once; the server adds that bonus to your account's verified career XP, so it counts on the leaderboard and never pays twice. The Play tab shows a compact **DAILY ORDERS** panel, and Operator Account lists the same orders with progress bars. Signed-out players see a sign-in prompt instead, and local play does not track daily orders.

The **GLOBAL RANKINGS** list shows the top 50 accounts by XP (then wins and kills), with rank, level, XP, wins and kills, and highlights your own callsign. Accounts are kept in `data/accounts.json`, or `ACCOUNT_FILE` when set (Render uses `/var/data/accounts.json`), with a cap of 2000 accounts. On a Render disk they survive redeploys. Older account files used format version 1, which stored career numbers sent by the client. On first start with the server-verified rule, the server migrates a version 1 file once: it copies the old file to `accounts.json.pre-server-verified.bak`, resets every account career to zero, and saves the file as version 2. Later starts keep server-credited stats. If the backup copy cannot be written, the server keeps the reset careers in memory, logs the error, and holds new account saves until the backup succeeds, so the old file is never overwritten without a backup. The public JSON list is also at `GET /api/leaderboard`. Session tokens last 30 days on the server and are kept in browser storage under `black-umbra-account-token-v1`; tokens live in server memory, so a server restart or redeploy asks you to sign in again. Changing the passphrase or recovering an account signs out all sessions, including other devices, and returns a new token for the current browser. Local play, cloud recovery codes and backup codes work without an account.

## Voice chat

Voice chat is opt-in and uses WebRTC. Open a lobby or start a match, click **ENABLE VOICE** in the lobby voice panel (or the microphone button in the match), and allow microphone access in your browser. After voice is active, the microphone button mutes and unmutes you. With **Push-to-Talk** on in **Settings → Voice**, hold `V` to talk; with it off, voice chat uses an open mic. `M` only mutes game audio.

Voice works on `https://` pages and on `http://localhost` or `http://127.0.0.1`. Plain `http://` on another host cannot use the microphone. If the game runs inside another page (for example the Freebuff community page or a preview panel) and the browser blocks microphone capture there, open the game in its own browser tab. In an embedded window or a page whose microphone policy is blocked, the lobby voice panel shows "Embedded window: voice may be blocked here." with an **OPEN IN NEW TAB** button before you enable voice. The compact in-match voice pill shows **VOICE IN NEW TAB** in that case. If the microphone permission is blocked, the pill shows the error text with **MIC BLOCKED · OPEN TAB**. Other microphone errors (for example no microphone found or a busy device) show the error text with **MIC ERROR · RETRY**, plus an **OPEN TAB** button in an embedded window. Non-embedded microphone errors show the error text and a retry button. Voice audio goes peer-to-peer between browsers and falls back to a TURN relay when the server has relay settings (`GET /api/voice-config`, see `docs/voice-relay.md`). Without a relay, strict NAT, VPN or office networks can block audio even when signalling connects.

## Developer Mode

Developer Mode is a testing tool for the project owner. It is locked by a private server-side key. Set `DEVELOPER_MODE_KEY` before you start the game server. Run these commands from the project folder, the folder that contains `package.json`.

macOS, Linux or Git Bash:

```bash
DEVELOPER_MODE_KEY="your-private-key" npm start
```

Windows PowerShell:

```powershell
$env:DEVELOPER_MODE_KEY="your-private-key"
npm start
```

On Windows, `start-local.cmd` and `start-local.ps1` ask for the key once and save it to `.env.local` in the project folder. The server loads `DEVELOPER_MODE_KEY` from that gitignored file automatically when the environment variable is not set, so later starts keep Developer Mode unlocked. An environment variable that is already set takes priority over `.env.local`. To change or remove the saved key, edit or delete `.env.local`. Never commit or share that file. You can also put `DEVELOPER_MODE_KEY=your-private-key` in `.env.local` yourself.

1. Open the new build link above, or open `http://localhost:3010` when you run the new build on your own computer.
2. Open **Settings → Developer**.
3. Enter the same private key and turn on **Developer Mode (testing only)**.

The server checks the key and blocks all damage to that player, including vehicle damage. The HUD shows the **DEVELOPER MODE** badge with the `ACTIVE // INVULNERABLE` subline while it is active. Other players cannot enable it without the key. If `DEVELOPER_MODE_KEY` is not set, Developer Mode stays locked and the Settings panel shows `Set DEVELOPER_MODE_KEY on the server to unlock`. Developer Mode also turns off if the developer disconnects, and bots cannot receive it. Clear the key field or turn the toggle off to disable Developer Mode right away. A wrong key shows `Developer access locked — key not accepted` and revokes any active access; a valid key shows `Server verified — Developer Mode active` when enabled.

Do not commit or share your key. The key is kept in browser storage and travels in a WebSocket message, so use HTTPS/WSS and a private browser profile on a shared or public server.

## Performance

The game has been optimized for both GPU and CPU. The largest gains come from:

- **World rendering:** static and animated world meshes are merged or instanced by material and shadow setting; additive glows and contact shadows are batched; repeated static props use instancing.
- **Lights and shadows:** fewer always-on point lights, no separate muzzle point light, fewer small shadow casters, smaller shadow maps and throttled shadow-map refreshes (every second frame normally, every fourth frame under heavy load).
- **Post-processing and resolution:** high-DPI render caps, adaptive internal resolution that steps down to 0.65 when frames are slow and backs off if lowering resolution does not help (ultra pins resolution at a native 1.0x floor and up to 1.5x), half-resolution bloom on medium/high with full-resolution bloom on ultra, lower-resolution ambient occlusion on high and full-resolution GTAO on ultra, upper-frame reflection skipping, and the sky drawn after opaque geometry so covered pixels are rejected.
- **HUD and UI:** roster rows, weapon slots and vitals reuse existing DOM nodes; unchanged values skip DOM writes; compass/crosshair/radar updates are cached; nameplate styles only update when values change; the compact voice panel no longer blurs the WebGL canvas.
- **CPU and audio:** fewer per-frame engine allocations, cached render sets and scratch objects, per-voice audio timers replaced by a preallocated expiry queue, lighter remote gunfire voices, throttled vehicle audio updates, and a single vehicle-audio stop on exit.
- **Server:** bots share one cached navigation graph per map, pathfinding skips redundant visibility checks, bot tick context and pickup data are built once per tick, and each room builds one snapshot per tick for all human players instead of rebuilding it per player.
- **Client loading:** Forge and Theater are split into separate lazy-loaded chunks; pause-roster DOM work runs only while the pause menu is open.

Run the repeatable performance benchmark from the project folder after `npm run build`:

```bash
node scripts/browser-perf.mjs
```

The benchmark starts its own temporary production server on a free port (it refuses to use port 3010), runs a headless Chromium session through the menu into a Slayer match on Umbra Basin, and saves JSON results under `screenshots/perf/` unless `PERF_OUT_DIR` is set. It measures idle and moving/firing frame times, FPS, draw calls, triangles, snapshot rate, browser/server CPU time, JS heap and WebGL object counts.

Options:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PERF_QUALITY` | `low` | `low`, `medium`, `high` or `ultra` quality tier |
| `PERF_VIEWPORT` | `1280x720` | Browser viewport in `WIDTHxHEIGHT` format |
| `PERF_BOTS` | `0` | Keep this many lobby bots after removing extra bots (it cannot add bots above the lobby default) |
| `PERF_IDLE_MS` | `6000` | Idle measurement window in milliseconds |
| `PERF_ACTION_MS` | `8000` | Moving and firing measurement window in milliseconds |
| `PERF_WARMUP_MS` | `3000` | Warmup time before measurement in milliseconds |
| `PERF_PORT` | `3011` | Preferred temporary server port (3010 is rejected) |
| `PERF_OUT_DIR` | `screenshots/perf` | Folder for JSON results |

Examples:

```bash
PERF_QUALITY=high node scripts/browser-perf.mjs
PERF_QUALITY=ultra PERF_VIEWPORT=1920x1080 node scripts/browser-perf.mjs
PERF_QUALITY=medium PERF_VIEWPORT=1920x1080 PERF_BOTS=6 PERF_PORT=3016 node scripts/browser-perf.mjs
```

Headless Chromium in this benchmark uses software WebGL (SwiftShader), not your hardware GPU. Compare relative results and draw-call counts, not absolute FPS, against your real browser. Draw calls and frame-time reductions are the best signals of real GPU improvement.

## Test

```bash
npm test                       # unit tests (Vitest)
npm run typecheck              # TypeScript check
npm run test:browser           # headless browser smoke play test
node scripts/browser-ci.mjs    # self-contained CI browser checks (temp server)
```

The browser smoke test needs Playwright Chromium and the dev server. Install Chromium once with `npx playwright install chromium`. Then start `npm run dev` in one terminal and run `npm run test:browser` in another. The test opens two players, plays a full match on Umbra Basin, and checks the menu, lobby, voice, HUD, shooting, movement, results and Theater.

Extra browser playtests cover the operator model, HUD controls, right-click frag grenades, vehicles, Developer Mode, and the follow-up features (keybinds, backup codes, Practice Range, mute/report, pause roster, live M.O.A.B. release):

- `scripts/browser-grenades.mjs`
- `scripts/browser-operator-visual.mjs`
- `scripts/browser-operator-closeup.mjs`
- `scripts/browser-vehicles.mjs`
- `scripts/browser-devmode.mjs`
- `scripts/browser-followup.mjs`
- `scripts/browser-perf.mjs`
- `scripts/browser-ci.mjs`
- `scripts/browser-account-features.mjs`
- `scripts/capture-listing-shot.mjs`

`scripts/browser-ci.mjs` is the focused browser check used by GitHub Actions. It starts its own temporary production server on a free port with temporary cloud-save and account files, checks the silent menu loop, arena music toggle and hint, Settings/Lobby/pause tactical music markers, trailer captions and text version, first-time guide, Practice Range match, respawn tracker countdown and clear, landed Skybike HUD, embedded iframe voice prompt, mobile onboarding layout, and fails on page or console errors. `.github/workflows/ci.yml` runs it in the `browser` job with Playwright Chromium on Ubuntu, next to the `check` job (typecheck, unit tests and build).

`scripts/browser-account-features.mjs` is a manual self-contained browser check (not wired into GitHub Actions). It starts its own temporary production server and temporary cloud-save and account files on a free port, then checks the full account flow: register, daily orders on the Play tab and account panel, generate 8 recovery codes (all 8 shown once, `RC-XXXX-XXXX-XXXX` format), change the passphrase, sign out, recover the account with one saved code, confirm 7 codes remain, and confirm the old passphrase is rejected while the new passphrase signs in. Run it with `node scripts/browser-account-features.mjs` after `npm run build`.

Unit suites also cover the new vehicles (`tests/vehicle-kinds-swarm.test.ts`), the battle music (`tests/battle-music-swarm.test.ts`), the menu music (`tests/arena-music-swarm.test.ts`, `tests/tactical-music-swarm.test.ts`), the follow-up work (`tests/followup-bots-match.test.ts`, `tests/followup-server-online.test.ts`, `tests/followup-cloud-save.test.ts`, `tests/followup-app-ui.test.ts`, `tests/followup-game-controls.test.ts`, `tests/followup-theater.test.ts`, `tests/followup-forge.test.ts`), and the latest follow-ups: `tests/trailer-followups-swarm.test.ts`, `tests/vehicle-feedback-swarm.test.ts`, `tests/voice-embedded-swarm.test.ts`, `tests/onboarding-swarm.test.ts`, `tests/accounts-leaderboard-swarm.test.ts`, `tests/cloud-ci-listing-swarm.test.ts`, `tests/voice-relay-swarm.test.ts`, `tests/challenges-core-swarm.test.ts`, `tests/account-recovery-store.test.ts`, `tests/account-ui-components.test.ts`, `tests/account-features-server.test.ts`, and `tests/account-features-ui.test.ts`. The browser follow-up check starts its own temporary production server on a free port (it refuses 3010) and writes results to `screenshots/browser-followup/` unless `SHOTS_DIR` is set.

Run a playtest against a served build with `BASE_URL=<your-server-url> node scripts/browser-grenades.mjs` after `npm run build && npm start` (use the same pattern for the other scripts that accept `BASE_URL`). The Developer Mode playtest starts its own temporary server with a random key, so it needs no key setup:

```bash
node scripts/browser-devmode.mjs
```

Set `SHOTS_DIR=screenshots/<folder>` for the vehicle or Developer Mode scripts if you want their screenshots in a different folder. The performance benchmark is described in the Performance section above.

## Troubleshooting

- **Wrong folder error (`C:\WINDOWS\system32\package.json`):** run commands from the folder that contains `package.json`, or use the Windows launcher, which changes to its own folder automatically.
- **localhost:3010 does not load:** run `start-local.cmd` from the game folder and keep its window open. The launcher tells you if Node.js is too old or if another app owns port 3010. The server answers on both `http://localhost:3010` and `http://127.0.0.1:3010`; try `127.0.0.1` if `localhost` still fails.
- **Old game still loads on localhost:** make sure the server you open is on `http://localhost:3010`, stop any old server on another port, pull the latest code, then run `npm start` or `start-local.cmd`.
- **Code changes do not show up:** `npm start` rebuilds the game when source files are newer than `dist/`. If you start the server directly with `tsx`, run `npm run build` first.
- **Black boxes appear when rockets or missiles hit:** update to the latest build and reload with `Ctrl+F5`. High-quality ambient occlusion now skips glow sprites and see-through effects, so LAW rockets and Skybike missiles show bright explosions.
- **Developer Mode stays locked:** check that the running server has `DEVELOPER_MODE_KEY` set or that `.env.local` contains `DEVELOPER_MODE_KEY=your-private-key`, then restart the server. Enter the same key in **Settings → Developer** with no extra spaces. The Freebuff preview stays locked until the project owner sets a key on its server.
- **Launcher asks for the key again:** `.env.local` was deleted or does not contain a non-empty `DEVELOPER_MODE_KEY` line. Enter the key once and the launcher saves it again.
- **Public tunnel link does not load:** in `C:\Users\Dcimi\Black-Umbra-Public`, run `npm run tunnel:stay` and check `.tools/watch.log` and `.tools/tunnel.log` there. The link only works while this PC is on, the user is signed in, and the internet works. If the domain sign-in expired, run `npm run tunnel:setup` again.
- **The public link lists only the 4 old arenas in the custom lobby, new maps revert to Umbra Basin in a lobby, or new game changes do not show on the public link:** the public server is still on an old build. The Freebuff community page runs the new client but uses that same public PC server for online rooms, so picking Cinder Reach or Harbor Zero there reverts to Umbra Basin until the PC publishes; the new client shows an out-of-date server warning banner when a chosen arena is reverted. The Browser preview runs its own new server and works now. To update the public link, run these commands in your game project folder on the PC, not in the stable folder:
  ```bash
  git fetch origin
  git switch main
  git pull
  npm run tunnel:publish
  ```
  Reload the public link with `Ctrl+F5`. The publish command stops before copying if the folder lacks the new maps or vehicles, and it fails unless the public home page serves the new `assets/index-<hash>.js` file with `cinder_reach` and `harbor_zero` inside. If publish fails, check `.tools/watch.log` and `.tools/tunnel.log` in `C:\Users\Dcimi\Black-Umbra-Public`.
- **Microphone or voice chat does not work:** voice is opt-in. Click **ENABLE VOICE** in the lobby voice panel (or the mic button in a match), then allow microphone permission in the browser address bar. Voice needs HTTPS or localhost. If the game is open inside the Freebuff community page, preview panel or another iframe and the browser blocks mic capture, open the game in its own browser tab (for example the Freebuff site URL directly). The lobby panel now shows an early "Embedded window: voice may be blocked here." notice with **OPEN IN NEW TAB** before you enable voice, the compact in-match voice pill shows **VOICE IN NEW TAB** while embedded, and a blocked microphone shows **MIC BLOCKED · OPEN TAB** so it does not fail silently. On Windows, check **Settings → Privacy & security → Microphone** allows the browser, and check the input device and **Microphone Gain** in **Settings → Voice**. Hold `V` works only when **Push-to-Talk** is on in Settings; `M` mutes game audio, not the mic. Use the mic button in the voice panel to mute or unmute. Voice audio is peer-to-peer WebRTC; strict NAT, VPN or office firewalls can block direct audio even when the panel shows linked, and the server can relay it through TURN when relay settings are set. To fix this, add TURN relay settings on the server (`TURN_KEY_ID` and `TURN_KEY_API_TOKEN` for Cloudflare Realtime TURN, or `TURN_URLS`, `TURN_USERNAME` and `TURN_CREDENTIAL` for a static relay), restart the server, and check that `GET /api/voice-config` shows `"relay":true`. See `docs/voice-relay.md`.
- **No music or sound:** click or press a key once in the game to unlock browser audio, then check **Settings → Music Volume** and **Master Volume**. On the main menu, the non-looping arena score starts after the first click or key press, or with the **MENU MUSIC OFF** button, and pauses while **SETTINGS** or **WATCH TRAILER** is open. The tactical background score plays only in **Settings**, the **Lobby** and on the in-game **pause** menu. Match music starts when a battle begins and adds a lead layer in the final 30 seconds.
- **Community page shows CONNECTING or RECONNECTING:** the menu still shows, but online play needs the public tunnel. In `C:\Users\Dcimi\Black-Umbra-Public`, run `npm run tunnel:stay` and check `https://black-umbra.dcminer80.dpdns.org/api/health`. If the page shows an old build, publish the site again from Freebuff Desktop, then reload the page with `Ctrl+F5`. If new arenas revert to Umbra Basin on the community page, the public PC server is still old; run `npm run tunnel:publish` on the PC as shown above. If the microphone is blocked inside the community page frame, open the site in its own tab; the voice panel shows **OPEN IN NEW TAB** and the compact match pill shows **MIC BLOCKED · OPEN TAB**. If a cloud server is configured with `VITE_WS_URL`, the client tries it before the public PC tunnel; see `docs/cloud-hosting.md`.
- **A dropped match did not resume:** the server keeps a disconnected player for 90 seconds and the token is tied to the browser tab. A full server restart, a kick, leaving the room, or waiting past 90 seconds ends the resume. Rejoin or create a new match. The top bar shows RECONNECTING while the socket retries.
- **Cloud Save or backup code does not work:** codes are case-insensitive for cloud recovery codes and must use the `BU-XXXX-XXXX-XXXX` format. Unknown recovery codes are rejected; a first upload must not send a code. Backup data must start with `BU-BACKUP-1:` and stay under 60,000 characters. The server keeps cloud saves in `data/cloud-saves.json` (or `CLOUD_SAVE_FILE`); on Render this must be on the persistent `/var/data` disk or saves disappear on redeploy. Keep a local export as a second copy.
- **Account sign-in, sync or leaderboard does not work:** wait for the top bar to show ONLINE. Callsigns are 2–16 letters, numbers, spaces, dots, dashes or underscores; passphrases are 6–64 characters. A wrong callsign or passphrase shows the same generic error on purpose. Account recovery gives the same generic `Wrong callsign or recovery code` error for an unknown callsign, wrong code, used code or malformed code. A message like "session expired" or being signed out after a server restart is normal: account tokens live in server memory for 30 days, so sign in again. If the leaderboard is empty, no account has registered yet; create an account, finish a match while signed in, then press **REFRESH**. A new account starts at 0 XP on the leaderboard. **SYNC CLOUD SAVE** uploads your backup but does not change leaderboard stats. Client-sent career values are ignored, so only matches credited by the server move your rank. The server keeps accounts in `data/accounts.json` (or `ACCOUNT_FILE`, up to 2000 accounts); on Render use `/var/data/accounts.json` so accounts survive redeploys. Check `GET /api/leaderboard` for the raw top-50 JSON. Local play and cloud recovery codes still work while signed out. Daily orders need finished matches while signed in and count UTC days; they reset at 00:00 UTC, and bonus XP is added once per completed order. Recovery codes are one-time: each successful recovery signs out all sessions, consumes that code and returns a new token. Generate new codes under **ACCOUNT SECURITY** when few remain; this needs the current passphrase, **NEW RECOVERY CODES** asks for confirmation, and new codes void the old ones. Changing the passphrase signs out other devices. If all recovery codes and the passphrase are lost, the account cannot be recovered.
- **First-time guide keeps showing or you want it back:** the NEW OPERATOR BRIEFING is remembered per browser with `localStorage` key `black-umbra-onboarding-seen-v1` after **GOT IT**, **START PRACTICE RANGE**, **OPEN FIELD MANUAL**, Escape, a click outside the card, or any guide action. If browser storage is blocked, it stays closed for that page session. To see it again, click **How to Play → REPLAY FIRST-TIME GUIDE**, or clear the site data for the page.
- **Menu has no music or the background video will not play:** the Play tab background is the silent 7.2 s visual loop `/video/menu-loop.mp4`; the full 40 s video plays in **WATCH TRAILER**. The main-page FPS arena battle score is generated in the browser and does not loop; it starts after the first click or key press, or with the **MENU MUSIC OFF** button (a `TAP FOR SOUND` hint shows while it is off; the button then shows **MENU MUSIC ON**). Check **Settings → Music Volume** and **Master Volume**. The arena score pauses while **SETTINGS** or **WATCH TRAILER** is open and resumes when they close; the older tactical score plays only in Settings, the Lobby and on the pause menu. After a match, the arena score starts again on the next click or key press. Inside **WATCH TRAILER**, use the **CC** button for sound cues and the text version below the player, and use the video controls for trailer volume. If the background video does not play, check that `/video/menu-loop.mp4` is served by the current build.
- **Cloud server (Render) is offline or the community page cannot connect:** the Render service does not exist until you apply the Blueprint; follow `docs/cloud-hosting.md` and open <https://render.com/deploy?repo=https://github.com/DCMiner-80/Black-Umbra>. The `starter` plan stays awake while the free plan sleeps. Check `https://<service-host>/api/health`, allow the page origin in `ALLOWED_ORIGINS` if you add a new domain, and keep `/var/data` on the persistent disk for cloud saves and accounts. For the static Freebuff page, rebuild with `VITE_WS_URL=wss://<service-host>/ws` and optional `VITE_WS_FALLBACK_URLS`.
- **WebSocket returns 403 or 429 on a new host:** add the game page's origin to `ALLOWED_ORIGINS` (comma-separated). 429 means the per-address (24) or total (500) connection limit is full. The built-in allowlist covers the Cloudflare public link, `*.freebuff.site`, `*.freebuff.com` over HTTPS, and localhost.
- **Autostart task is missing:** in `C:\Users\Dcimi\Black-Umbra-Public`, run `npm run tunnel:autostart` again. If Windows blocks it, run PowerShell as administrator.
