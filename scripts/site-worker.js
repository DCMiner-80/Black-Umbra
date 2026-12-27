// Cloudflare Worker that serves the built game as static files on Freebuff Sites.
// The realtime game server runs separately; the game connects to the public
// game server when the site host has no /ws endpoint.
export default {
  fetch(request, env) {
    return env.ASSETS.fetch(request);
  },
};
