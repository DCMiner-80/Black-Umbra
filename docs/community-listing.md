# Freebuff community listing material

Freebuff community page: <https://freebuff.com/community/p/black-umbra-orions-descent>

## Live page is out of date

The live Freebuff community page still shows the old listing text (checked 2026-12-29):

> BLACK UMBRA is a fast 3D tactical arena shooter in your browser. Fight online with friends or solo against bots in 5 modes across 4 arenas. Drive the Raider vehicle and Skybike jet, build maps in Forge, watch replays in Theater, and talk with full duplex voice chat. Free to play

It lists only 4 arenas and 2 vehicles. The current build has 8 arenas, 6 vehicles, daily challenges and account recovery.

This repository cannot change the post title, blurb, description, tags or card image with its tools. Those fields live on Freebuff. To update the page, open **Publish** in Freebuff Desktop, replace the fields with the exact values below, pick a new card picture, and publish. A plain-text copy of the fields is in `docs/community-listing-paste.txt`.

The game site itself also carries the shorter title `BLACK UMBRA — Tactical Arena Shooter` and the short blurb as its description in `index.html` meta tags.

## Title options

1. **BLACK UMBRA — Tactical Arena Shooter (8 Arenas, 6 Vehicles, M.O.A.B.)**
2. **BLACK UMBRA — Free Browser FPS with Vehicles, Voice and Forge**
3. **BLACK UMBRA — Fast 5v5 Arena Warfare in Your Browser, No Download**

Use option 1.

## Short blurb

> Free browser arena FPS: 8 arenas, 6 drivable vehicles, M.O.A.B. blasts, 5 modes, voice chat, Forge maps, Theater replays and daily challenges. Bots fill empty slots.

## Full description

**BLACK UMBRA** is an original, fast modern tactical arena shooter that runs in your browser with no download. Play solo with bots or with friends from 2 to 12 operators.

**What is inside**
- **8 arenas:** Umbra Basin, Citadel Nine, Frostline, Umbra Depths, Kestrel Airbase, Ironclad Dockyard, Cinder Reach and Harbor Zero, with tunnels, decks, ramps and multi-level routes.
- **6 vehicles:** Raider ground vehicle, Skybike (seeking missiles and the M.O.A.B. secondary), Goliath siege tank, Prowler fast buggy, Vanguard main battle tank and Kestrel gunship. Flying vehicles can land with `C` and stay landed; press `Space` to lift off. Destroyed vehicles rebuild at their spawn pad after 15 seconds.
- **5 modes:** Slayer, Oddball, Capture the Flag, King of the Hill and Infection.
- **Daily challenges:** three server-tracked daily orders for signed-in operators; finished matches add progress, each completed order pays bonus XP once, and orders reset at 00:00 UTC. See them on the Play tab after sign-in and in Operator Account.
- **Cloud accounts and global top-50 leaderboard:** create an optional callsign and passphrase from **RANKINGS**, link a cloud save, and climb the global XP rankings. Change your passphrase while signed in, or enter your current passphrase to generate 8 one-time recovery codes (shown once; each code works once). If you forget your passphrase, use **RECOVER ACCOUNT** with a saved code to set a new one. Passphrase change and recovery sign out other sessions. No email is needed. Local play works without an account.
- **Native squad voice** over WebRTC, with push-to-talk, mute, report and host kick. An optional TURN relay helps voice behind strict NAT, VPN or office networks.
- **Practice Range:** a private Training Range lobby with recruit bots and vehicles.
- **Forge:** build and share custom maps with `BU-FORGE-1:` codes.
- **Theater:** watch saved matches, scrub replays and export film files.
- **Trailer and menu music:** a 40-second gameplay trailer with live M.O.A.B. detonation, captions and a text version, plus a non-looping procedural FPS arena battle score on the main menu (138 BPM, a 96-bar composed form of about 2:47, then endless generated blocks that keep changing and never wrap back to the start) over a small silent 7.2-second visual loop. The older 92 BPM tactical background score plays in Settings, the Lobby and the pause menu.
- **Smarter bots, squads and reconnect:** bots drive all six vehicles, fight enemy vehicles and flee an incoming M.O.A.B. Queue your whole squad together with skill-aware matchmaking. If your connection drops, a bot covers you and you can resume the same match.
- **Controls:** keyboard and mouse with key rebinding, gamepad, and touch controls on phones and tablets. Quality settings are in Settings.

**Play now**
- Main link: <https://black-umbra.dcminer80.dpdns.org/>
- Freebuff hosted copy: <https://black-umbra-orions-descent-my57cf.freebuff.site/>
- No download. Desktop and mobile browsers. Voice needs HTTPS and microphone permission.

**Controls quick list**
- `W A S D` move, mouse aim, left click fire, right click grenade / Skybike M.O.A.B.
- `E` enter or exit a vehicle, `Space` jump / rise / lift off, `C` crouch / descend and land.
- `Shift` zoom or Skybike boost, `R` reload, `X` bubble shield, `Q`/`G` grenades.
- `V` push-to-talk (when enabled), `M` game audio mute, `Tab` scoreboard, `Esc` pause.

## Tags

`arena shooter`, `fps`, `browser game`, `multiplayer`, `free`, `3d`, `vehicles`, `voice chat`, `threejs`, `no download`, `forgefps`, `daily challenges`, `leaderboard`

## Screenshot and card picture

- Capture fresh stills with `node scripts/capture-listing-shot.mjs` after a build. The script starts its own temporary server, registers a demo account on that temp server, and writes 1280x720 stills to `screenshots/community-listing/` (ignored by git):
  - `gameplay.png` — first-person live match view (best pick for the community card)
  - `menu.png` — main menu over the small silent visual loop (captured before sign-in; the daily-orders card sits below the fold)
  - `onboarding.png` — first-run NEW OPERATOR BRIEFING guide
  - `trailer-modal.png` — WATCH TRAILER player with captions turned on
  - `leaderboard.png` — Operator Account and global TOP OPERATORS leaderboard
- Suggested card image path: `screenshots/community-listing/gameplay.png` (1280x720 PNG). Use `menu.png`, `onboarding.png` or `leaderboard.png` for extra gallery images or posts if the panel allows more than one picture.
- The capture script is safe to rerun: it uses temp cloud-save and account files in the system temp folder, never your live server or data.
- In Freebuff Desktop open **Publish**, update the title, short blurb, description and tags from this file, choose the new picture as the thumbnail/preview if the panel allows it, and publish the site again.
- After Render is live (see `docs/cloud-hosting.md`), add the Render link to the description as the always-on server link too.

## Hover-video limit and feature request

The Freebuff community card shows a still picture only. Hover video cannot be added from the game because the card is rendered by Freebuff, not by the game. To request hover previews, send this message to Freebuff support or the community feedback channel:

> Hi Freebuff team. My published game "Black Umbra" has a 40-second gameplay trailer and I would like the community card to play a short muted video preview when a visitor hovers over it, instead of only a static picture. Could you add an optional hover-preview video/GIF upload for community project cards? The game already serves a small muted MP4 loop that would work for this. Thank you.

Until Freebuff adds hover previews, a brighter, action-focused thumbnail is the best way to make the card stand out.
