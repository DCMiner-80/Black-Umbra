# Voice relay (TURN)

Voice chat uses WebRTC. Two players usually connect directly. On strict networks, VPNs and office Wi-Fi, a direct link can fail. A TURN server relays the audio for those players.

The game server sends the relay settings to browsers at `GET /api/voice-config`. The browser asks each game server in the same order as its WebSocket connection, so the static Freebuff community page also gets relay settings from the cloud server or the PC tunnel. No rebuild of the static page is needed when TURN settings change.

With no TURN settings, the reply is `{"ok":true,"relay":false,"iceServers":[]}` and voice uses STUN only, as before. `/api/health` shows `"voiceRelay":true` when a relay is configured.

Two TURN modes are supported. Use one of them.

## Option A: Cloudflare Realtime TURN (recommended)

Cloudflare gives 1,000 GB of TURN traffic each month at no charge, with servers in many regions. You already have a Cloudflare account for the tunnel. The server generates short-lived credentials for each browser, so the TURN key stays private on the server.

1. Open the Cloudflare dashboard: <https://dash.cloudflare.com/?to=/:account/realtime/turn>
2. Go to **Realtime → TURN Server** and create a TURN key.
3. Copy the key ID (`uid`) and the key secret (`secret`, starts with `k1`). The secret is shown only once.
4. Set these two variables where the game server runs:

   ```bash
   TURN_KEY_ID=your-key-id
   TURN_KEY_API_TOKEN=your-key-secret
   ```

   Optional: `TURN_TTL_SECONDS` sets how long each credential lasts (60 to 172800, default 86400). Keep the default unless you need shorter credentials.

The server calls Cloudflare, gets a list with `stun:stun.cloudflare.com` and `turn:turn.cloudflare.com` on ports 3478, 5349, 443 and 80, and caches the list in memory. It refreshes the credentials halfway through the TTL. The key secret never goes to a browser.

Cloudflare docs: <https://developers.cloudflare.com/realtime/turn/generate-credentials/>

## Option B: any static TURN provider (for example Metered)

Providers such as Metered give a fixed set of relay URLs with one username and password. Metered has a small free monthly quota. Set:

```bash
TURN_URLS=turn:global.relay.metered.ca:80,turn:global.relay.metered.ca:80?transport=tcp,turn:global.relay.metered.ca:443?transport=tcp,turns:global.relay.metered.ca:443?transport=tcp
TURN_USERNAME=your-username
TURN_CREDENTIAL=your-password
```

`TURN_URLS` takes a comma- or space-separated list of `turn:` and `turns:` URLs. All three values are required. Other URL schemes are ignored. If both modes are set, the static list is used first.

Metered quickstart: <https://www.metered.ca/docs/turn-server-service/quickstart>

## Where to set the variables

- **Local PC and the permanent tunnel:** put the variables in `.env.local` in the project root, or in `C:\Users\Dcimi\Black-Umbra-Public\.env.local` for the stable copy. The server loads the `TURN_*` keys from `.env.local` when the process environment does not set them. This file is gitignored. Never commit TURN secrets. Restart the server (`npm start` or `npm run tunnel:stay`) after a change.
- **Render cloud server:** set the same variables in the Render dashboard under **Environment** (the Blueprint also asks for them when you create the service). Leave them empty to keep STUN only.
- **Docker:** pass them with `-e TURN_KEY_ID=... -e TURN_KEY_API_TOKEN=...` or the `TURN_URLS` group.

## Check that the relay works

1. Call the config route on the running server:

   ```bash
   curl -s https://black-umbra.dcminer80.dpdns.org/api/voice-config
   ```

   A working Cloudflare reply looks like `{"ok":true,"relay":true,"iceServers":[{"urls":["stun:stun.cloudflare.com:3478",...]},{"urls":["turn:turn.cloudflare.com:3478?transport=udp",...],"username":"...","credential":"..."}]}`.

2. Call `/api/health` and check `"voiceRelay":true`.

3. To force a relay in a browser, open the game page, copy the config from step 1 and run this in the browser console. A relay candidate proves the TURN credentials work:

   ```js
   const { iceServers } = await (await fetch('/api/voice-config')).json();
   const pc = new RTCPeerConnection({ iceServers, iceTransportPolicy: 'relay' });
   pc.createDataChannel('test');
   pc.onicecandidate = (e) => { if (e.candidate?.type === 'relay') console.log('TURN works:', e.candidate.address); };
   await pc.setLocalDescription(await pc.createOffer());
   ```

4. Start voice with two browsers on different networks and confirm the peer status shows connected.

Browsers try direct and relay paths by themselves. The relay is used only when a direct path does not work, so normal play stays peer-to-peer.
