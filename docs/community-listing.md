# Freebuff community listing material

Freebuff community page: <https://freebuff.com/community/p/black-umbra-orions-descent>

The Freebuff community card shows a still picture only. Hover video cannot be added from the game because the card is rendered by Freebuff. Use the copy below in the Publish panel, pick the best still screenshot, and send the feature request text to Freebuff if you want hover previews.

## Title options

1. **BLACK UMBRA — Tactical Arena Shooter (8 Arenas, 6 Vehicles, M.O.A.B.)**
2. **BLACK UMBRA — Free Browser FPS with Vehicles, Voice and Forge**
3. **BLACK UMBRA — Fast 5v5 Arena Warfare in Your Browser, No Download**

## Short blurb (about 155 characters)

> Free browser arena FPS: 8 arenas, 6 drivable vehicles, M.O.A.B. blasts, 5 modes, native voice, Forge maps and Theater replays. Bots fill empty slots.

## Full description

**BLACK UMBRA** is an original, fast modern tactical arena shooter that runs in your browser with no download. Play solo with bots or with friends from 2 to 12 operators.

**What is inside**
- **8 arenas:** Umbra Basin, Citadel Nine, Frostline, Umbra Depths, Kestrel Airbase, Ironclad Dockyard, Cinder Reach and Harbor Zero, with tunnels, decks, ramps and multi-level routes.
- **6 vehicles:** Raider ground vehicle, Skybike (seeking missiles and the M.O.A.B. secondary), Goliath siege tank, Prowler fast buggy, Vanguard main battle tank and Kestrel gunship. Flying vehicles can land with `C` and stay landed; press `Space` to lift off. Destroyed vehicles respawn at their pad after 15 seconds.
- **5 modes:** Slayer, Oddball, Capture the Flag, King of the Hill and Infection.
- **Native squad voice** over WebRTC, plus text chat, mute, report and host kick.
- **Practice Range:** a private Training Range lobby with recruit bots and vehicles.
- **Forge:** build and share custom maps with `BU-FORGE-1:` codes.
- **Theater:** watch saved matches, scrub replays and export film files.
- **40-second gameplay trailer** with live M.O.A.B. detonation, captions and a text version.
- **Controls:** keyboard and mouse, gamepad, and touch controls on phones and tablets. Key rebinding and quality settings are in Settings.
- **Squad queue and smart bots:** bots drive vehicles, fight enemy vehicles and flee an incoming M.O.A.B.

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

`arena shooter`, `fps`, `browser game`, `multiplayer`, `free`, `3d`, `vehicles`, `voice chat`, `threejs`, `no download`, `forgefps`

## Screenshot and card picture

- Capture fresh stills with `node scripts/capture-listing-shot.mjs` after a build. The script starts its own temporary server, registers a demo account on that temp server, and writes 1280x720 stills to `screenshots/community-listing/` (ignored by git):
  - `gameplay.png` — first-person live match view (best pick for the community card)
  - `menu.png` — main menu over the new small trailer loop
  - `onboarding.png` — first-run NEW OPERATOR BRIEFING guide
  - `trailer-modal.png` — WATCH TRAILER player with captions turned on
  - `leaderboard.png` — Operator Account and global TOP OPERATORS leaderboard
- For the community card, use `gameplay.png` (bright, action-focused). Use `menu.png`, `onboarding.png` or `leaderboard.png` for extra gallery images or posts if the panel allows more than one picture.
- Recommended size: 1280x720 PNG or JPG.
- The capture script is safe to rerun: it uses temp cloud-save and account files in the system temp folder, never your live server or data.
- In Freebuff Desktop open **Publish**, update the title, short blurb, description and tags from this file, choose the new picture as the thumbnail/preview if the panel allows it, and publish the site again.
- After Render is live (see `docs/cloud-hosting.md`), add the Render link to the description as the always-on server link too.

## Hover-video limit and feature request

The community page card shows only a still image. Animated hover previews are a Freebuff community feature, not a game setting, so the game cannot enable them. To request it, send this message to Freebuff support or the community feedback channel:

> Hi Freebuff team. My published game "Black Umbra" has a 40-second gameplay trailer and I would like the community card to play a short muted video preview when a visitor hovers over it, instead of only a static picture. Could you add an optional hover-preview video/GIF upload for community project cards? The game already serves a small muted MP4 loop that would work for this. Thank you.

Until Freebuff adds hover previews, a brighter, action-focused thumbnail is the best way to make the card stand out.
