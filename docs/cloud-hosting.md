# Always-on cloud hosting (Render)

The Windows tunnel link (`https://black-umbra.dcminer80.dpdns.org/`) works only while the PC is on. To keep online rooms available all the time, run the same Node server on Render. The repository already contains `render.yaml` (a Render Blueprint) and `Dockerfile`.

## Create the Render service

1. Push the latest `main` branch to GitHub (the Blueprint reads `render.yaml` from the repo).
2. Open the one-click Blueprint link: <https://render.com/deploy?repo=https://github.com/DCMiner-80/Black-Umbra>
3. Sign in to Render with GitHub and allow access to the `DCMiner-80/Black-Umbra` repository when asked.
4. Review the Blueprint service named `black-umbra` and apply it. Render runs `npm ci --include=dev && npm run build`, starts `npm start`, and checks `/api/health`. The build installs dev tools with `--include=dev` because `NODE_ENV=production` is set on the service; `tsx` and `cross-env` are needed at runtime by `npm start`.
5. Wait for the first deploy to finish. The service URL looks like `https://black-umbra.onrender.com` (Render adds a suffix if the name is taken).
6. Open `https://<service-host>/api/health`. A good reply looks like `{"ok":true,"game":"BLACK UMBRA",...}`.
7. Optional dashboard settings under **Environment**:
   - `DEVELOPER_MODE_KEY`: private key for Developer Mode. Leave it unset to keep Developer Mode locked.
   - `ALLOWED_ORIGINS`: extra comma-separated page origins if you add a new front-end domain. The built-in allowlist already covers the PC tunnel link, `*.freebuff.site`, `*.freebuff.com` and localhost.

The Render-hosted page serves both the game and `wss://<service-host>/ws` on the same host, so it needs no extra WebSocket setting.

## Voice relay (TURN) settings

Voice chat uses STUN only until you add TURN relay settings. Set one of these groups under **Environment** (the Blueprint also lists these names with `sync: false`):

- Cloudflare Realtime TURN (recommended, 1,000 GB free each month): `TURN_KEY_ID` and `TURN_KEY_API_TOKEN`. The server makes short-lived credentials at `GET /api/voice-config`; the key secret stays on the server.
- Static relay (for example Metered): `TURN_URLS`, `TURN_USERNAME` and `TURN_CREDENTIAL`.

Optional: `TURN_TTL_SECONDS` (60 to 172800, default 86400) sets the credential lifetime for Cloudflare TURN. Leave all TURN variables empty to keep voice on STUN only. Full steps are in `docs/voice-relay.md`. The static Freebuff community page reads `/api/voice-config` from the connected game server, so it needs no rebuild when relay settings change. `/api/health` shows `"voiceRelay":true` when a relay is configured.

## What `render.yaml` sets up

- Region `oregon`, Node 22, plan `starter` (paid; stays awake). The free plan sleeps after idle time, which drops rooms. The build uses `npm ci --include=dev` so Vite and TypeScript are available even with `NODE_ENV=production`.
- Persistent disk `black-umbra-data` (1 GB) mounted at `/var/data`.
- `CLOUD_SAVE_FILE=/var/data/cloud-saves.json` and `ACCOUNT_FILE=/var/data/accounts.json`, so cloud saves, backup codes, player accounts and leaderboard scores survive redeploys. An older version 1 accounts file is migrated once on start: the server backs it up to `accounts.json.pre-server-verified.bak` beside the accounts file, resets old client-synced careers to zero, and saves version 2. Server-credited stats after that are kept. If the backup cannot be written, the reset stays active in memory and account saves wait until the backup succeeds.
- `HOST=0.0.0.0`, health check `/api/health`, auto deploy on pushes to `main`.

## Point the static Freebuff community page at the cloud server

The Freebuff Sites copy is static, so it cannot run WebSockets itself. Build it with the cloud URL as its primary server, then publish the site again from Freebuff Desktop (Publish):

```bash
VITE_WS_URL=wss://<service-host>/ws npm run build
```

On Windows PowerShell use:

```powershell
$env:VITE_WS_URL="wss://<service-host>/ws"; npm run build
```

Then deploy the `dist/` folder with `freebuff-site.json` as usual. The client tries `VITE_WS_URL` first, then any `VITE_WS_FALLBACK_URLS` (comma-separated), then the public PC tunnel link `wss://black-umbra.dcminer80.dpdns.org/ws` as a last resort. You can also set `VITE_WS_FALLBACK_URLS=wss://black-umbra.dcminer80.dpdns.org/ws` to make the order explicit.

To share both servers as a fallback pair (cloud first, PC tunnel second):

```bash
VITE_WS_URL=wss://<service-host>/ws VITE_WS_FALLBACK_URLS=wss://black-umbra.dcminer80.dpdns.org/ws npm run build
```

In PowerShell:

```powershell
$env:VITE_WS_URL="wss://<service-host>/ws"; $env:VITE_WS_FALLBACK_URLS="wss://black-umbra.dcminer80.dpdns.org/ws"; npm run build
```

The PC tunnel stays useful as a backup game server. Both the PC tunnel and Freebuff Sites serve the trailer and menu loop files. If the tunnel and cloud server serve different builds, the client shows its out-of-date server warning until both run the same code.

## Verify the cloud server

```bash
curl -s https://<service-host>/api/health
curl -s https://<service-host>/ | grep -o '/assets/index-[A-Za-z0-9_-]*\.js'
curl -s https://<service-host>/api/leaderboard
```

- Open `https://<service-host>/` in a browser. The top bar should show `ONLINE`, playlists should unlock, and Practice Range should start.
- Open the page in two tabs or two browsers, create a lobby on one, join by code on the other, and check voice signalling.
- Register an account, play a match, and confirm the leaderboard shows the name. Restart or redeploy the service and confirm the account, cloud save and leaderboard entry are still there (persistent disk proof).

## Docker alternative

```bash
docker build -t black-umbra .
docker run -p 10000:10000 -v black-umbra-data:/var/data black-umbra
```

The image installs dev dependencies for the build with `npm ci --include=dev`, then switches to `NODE_ENV=production` for runtime. It listens on port `10000`, serves `/api/health`, and stores cloud saves and accounts in `/var/data`. Pass `-e DEVELOPER_MODE_KEY=...` or `-e ALLOWED_ORIGINS=...` when needed.

## Notes

- This file prepares the deployment. The Render service is not live until you apply the Blueprint with your Render account.
- Freebuff Sites serves static files only, so online play on the community page needs either the cloud server above or the PC tunnel.
- Keep the PC tunnel setup as-is (`npm run tunnel:publish` still updates `https://black-umbra.dcminer80.dpdns.org/`).
