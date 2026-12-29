import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { RoomManager } from './rooms';
import { applyLocalDeveloperModeKey, applyLocalVoiceRelayEnv } from './localEnv';
import { VoiceRelay } from './voiceRelay';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

/** Public connection caps for the WebSocket server. */
export const CONNECTION_LIMITS = {
  maxClients: 500,
  maxPerIp: 24,
} as const;

const DEFAULT_ALLOWED_ORIGINS = [
  'https://black-umbra.dcminer80.dpdns.org',
  'https://black-umbra-orions-descent-my57cf.freebuff.site',
  'http://localhost:3010',
  'http://127.0.0.1:3010',
  'http://localhost:3011',
  'http://127.0.0.1:3011',
];

function normalizeOrigin(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') return '';
  try {
    const url = new URL(trimmed);
    return `${url.protocol}//${url.host}`.toLowerCase();
  } catch {
    return '';
  }
}

function isFreebuffHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return h === 'freebuff.site' || h.endsWith('.freebuff.site') || h === 'freebuff.com' || h.endsWith('.freebuff.com');
}

/**
 * Accept missing Origin (non-browser clients), same-host pages, Freebuff preview/
 * community HTTPS subdomains, and explicit origins. Add extra origins with the
 * comma-separated ALLOWED_ORIGINS environment variable.
 */
export function isAllowedOrigin(
  origin: string | undefined | null,
  host: string | undefined | null,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!origin || !origin.trim()) return true;
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  try {
    const parsed = new URL(normalized);
    if (host && parsed.host.toLowerCase() === host.trim().toLowerCase()) return true;
    // Dynamic Freebuff preview and community hosts are HTTPS-only and trusted.
    if (parsed.protocol === 'https:' && isFreebuffHost(parsed.hostname)) return true;
  } catch {
    // fall through to the allowlist
  }
  const allowed = new Set<string>();
  for (const value of DEFAULT_ALLOWED_ORIGINS) {
    const n = normalizeOrigin(value);
    if (n) allowed.add(n);
  }
  for (const value of (env.ALLOWED_ORIGINS ?? '').split(',')) {
    const n = normalizeOrigin(value);
    if (n) allowed.add(n);
  }
  return allowed.has(normalized);
}

function headerValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

/** Read the real client IP through Cloudflare or a trusted reverse proxy when present. */
function getClientIp(req: http.IncomingMessage): string {
  const raw = req.socket.remoteAddress ?? 'unknown';
  const loopback = raw === '127.0.0.1' || raw === '::1' || raw === '::ffff:127.0.0.1';
  if (loopback || process.env.TRUST_PROXY === '1') {
    const cf = headerValue(req.headers['cf-connecting-ip']).trim();
    if (cf) return cf;
    const forwarded = headerValue(req.headers['x-forwarded-for']).split(',')[0]?.trim();
    if (forwarded) return forwarded;
  }
  return raw.startsWith('::ffff:') ? raw.slice(7) : raw;
}

function rejectUpgrade(socket: Duplex, status: number, message: string): void {
  const reason = status === 403 ? 'Forbidden' : status === 429 ? 'Too Many Requests' : 'Bad Request';
  const body = `${message}\n`;
  try {
    socket.write(
      `HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
    );
  } catch {
    // ignore
  }
  try {
    socket.destroy();
  } catch {
    // ignore
  }
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.wasm': 'application/wasm',
  '.map': 'application/json',
};

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function serveFile(req: http.IncomingMessage, res: http.ServerResponse, filePath: string): void {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    sendJson(res, 404, { ok: false, error: 'Not found' });
    return;
  }
  if (!stat.isFile()) {
    sendJson(res, 404, { ok: false, error: 'Not found' });
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const headers: http.OutgoingHttpHeaders = {
    'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
    'Accept-Ranges': 'bytes',
  };
  // Byte ranges let browsers seek inside the trailer video on the game screen.
  let start = 0;
  let end = stat.size - 1;
  let status = 200;
  const range = req.headers.range;
  if (range && stat.size > 0) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (match && (match[1] !== '' || match[2] !== '')) {
      if (match[1] === '') {
        start = Math.max(0, stat.size - Number(match[2]));
      } else {
        start = Number(match[1]);
        if (match[2] !== '') end = Math.min(Number(match[2]), stat.size - 1);
      }
      if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= stat.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        res.end();
        return;
      }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
    }
  }
  headers['Content-Length'] = stat.size === 0 ? 0 : end - start + 1;
  res.writeHead(status, headers);
  if (req.method === 'HEAD' || stat.size === 0) {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath, { start, end });
  stream.on('error', () => {
    if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'Read error' });
    else res.end();
  });
  stream.pipe(res);
}

export interface ServerHandle {
  server: http.Server;
  manager: RoomManager;
  port: number;
  host: string;
  close: () => Promise<void>;
}

function defaultPort(): number {
  const raw = (process.env.PORT ?? '').trim();
  if (!raw) return 3010;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > 65535) return 3010;
  return value;
}

export function startServer(port = defaultPort(), host = process.env.HOST || '127.0.0.1'): Promise<ServerHandle> {
  const manager = new RoomManager();
  const voiceRelay = new VoiceRelay();
  // 128 KB lets large cloud backup frames and WebRTC voice offers/answers with
  // many ICE candidates reach the room handler, which enforces the per-type
  // limit (16 KB normal, 48 KB voice, 64 KB cloudSave).
  const wss = new WebSocketServer({ noServer: true, maxPayload: 131_072 });
  const aliveSockets = new WeakMap<WebSocket, boolean>();
  const connectionsByIp = new Map<string, number>();

  wss.on('connection', (ws: WebSocket) => {
    aliveSockets.set(ws, true);
    ws.on('pong', () => {
      aliveSockets.set(ws, true);
    });
    manager.handleConnection(ws);
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (aliveSockets.get(ws) === false) {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
        continue;
      }
      aliveSockets.set(ws, false);
      try {
        ws.ping();
      } catch {
        // ignore
      }
    }
  }, 30_000);
  heartbeat.unref?.();

  const handleRequest = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'Access-Control-Allow-Origin': '*' });
        res.end();
        return;
      }
      const url = new URL(req.url ?? '/', 'http://localhost');
      const pathname = url.pathname;

      if (pathname === '/api/health' && (req.method === 'GET' || req.method === 'HEAD')) {
        const s = manager.stats();
        sendJson(res, 200, { ok: true, game: 'BLACK UMBRA', rooms: s.rooms, players: s.players, reports: s.reports, voiceRelay: voiceRelay.configured, uptime: s.uptime });
        return;
      }
      if (pathname === '/api/leaderboard' && (req.method === 'GET' || req.method === 'HEAD')) {
        res.setHeader('Access-Control-Allow-Origin', '*');
        sendJson(res, 200, { ok: true, entries: manager.leaderboard(), updatedAt: Date.now() });
        return;
      }
      if (pathname === '/api/voice-config' && (req.method === 'GET' || req.method === 'HEAD')) {
        // The static Freebuff community page reads this from the game server.
        res.setHeader('Access-Control-Allow-Origin', '*');
        const config = await voiceRelay.getIceServers();
        sendJson(res, 200, config);
        return;
      }
      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { ok: false, error: 'Unknown API route' });
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { ok: false, error: 'Method not allowed' });
        return;
      }

      let decoded: string;
      try {
        decoded = decodeURIComponent(pathname);
      } catch {
        sendJson(res, 400, { ok: false, error: 'Bad path' });
        return;
      }
      if (decoded.includes('\0')) {
        sendJson(res, 400, { ok: false, error: 'Bad path' });
        return;
      }

      const indexFile = path.join(DIST_DIR, 'index.html');
      if (!fs.existsSync(indexFile)) {
        if (decoded === '/' || decoded === '/index.html') {
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end('BLACK UMBRA server is running. Start the Vite client with "npm run dev" or build with "npm run build" first.\n');
          return;
        }
        sendJson(res, 404, { ok: false, error: 'Client build not found. Run npm run build.' });
        return;
      }

      if (decoded === '/' || decoded === '/index.html') {
        serveFile(req, res, indexFile);
        return;
      }
      const candidate = path.resolve(DIST_DIR, '.' + decoded);
      const distWithSep = DIST_DIR.endsWith(path.sep) ? DIST_DIR : DIST_DIR + path.sep;
      if (candidate !== DIST_DIR && !candidate.startsWith(distWithSep)) {
        sendJson(res, 403, { ok: false, error: 'Forbidden' });
        return;
      }
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        serveFile(req, res, candidate);
        return;
      }
      // SPA fallback for extension-less unknown paths, 404 for missing assets.
      if (path.extname(decoded) === '') {
        serveFile(req, res, indexFile);
      } else {
        sendJson(res, 404, { ok: false, error: 'Not found' });
      }
    } catch (err) {
      console.error('[http] request error:', err);
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'Internal server error' });
      else res.end();
    }
  };

  const handleUpgrade = (req: http.IncomingMessage, socket: Duplex, head: Buffer): void => {
    let pathname = '';
    try {
      pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== '/ws') {
      socket.destroy();
      return;
    }
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const host = typeof req.headers.host === 'string' ? req.headers.host : undefined;
    if (!isAllowedOrigin(origin, host)) {
      rejectUpgrade(socket, 403, 'Forbidden origin');
      return;
    }
    if (wss.clients.size >= CONNECTION_LIMITS.maxClients) {
      rejectUpgrade(socket, 429, 'Server is busy. Try again soon.');
      return;
    }
    const ip = getClientIp(req);
    if ((connectionsByIp.get(ip) ?? 0) >= CONNECTION_LIMITS.maxPerIp) {
      rejectUpgrade(socket, 429, 'Too many connections from this address.');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      connectionsByIp.set(ip, (connectionsByIp.get(ip) ?? 0) + 1);
      ws.once('close', () => {
        const next = (connectionsByIp.get(ip) ?? 1) - 1;
        if (next <= 0) connectionsByIp.delete(ip);
        else connectionsByIp.set(ip, next);
      });
      wss.emit('connection', ws, req);
    });
  };

  const listen = (bindHost: string, bindPort: number): Promise<http.Server> =>
    new Promise<http.Server>((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        void handleRequest(req, res);
      });
      srv.on('upgrade', handleUpgrade);
      const onError = (err: Error) => {
        srv.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        srv.off('error', onError);
        resolve(srv);
      };
      srv.once('error', onError);
      srv.once('listening', onListening);
      srv.listen(bindPort, bindHost);
    });

  return (async () => {
    let primary: http.Server;
    try {
      primary = await listen(host, port);
    } catch (err) {
      clearInterval(heartbeat);
      manager.destroy();
      throw err;
    }
    const servers: http.Server[] = [primary];
    const addr = primary.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : port;

    // Also answer on IPv6 loopback so http://localhost:PORT works when the
    // browser resolves localhost to ::1 before 127.0.0.1.
    if (host === '127.0.0.1') {
      try {
        const ipv6 = await listen('::1', actualPort);
        servers.push(ipv6);
      } catch {
        // IPv6 loopback is not available on this machine.
      }
    }

    const displayHost = host === '::' || host === '0.0.0.0' ? 'localhost' : host;
    console.log(`[BLACK UMBRA] server listening on http://${displayHost}:${actualPort} (ws path /ws)`);
    return {
      server: primary,
      manager,
      port: actualPort,
      host,
      close: () =>
        new Promise<void>((res) => {
          clearInterval(heartbeat);
          manager.destroy();
          for (const ws of wss.clients) {
            try {
              ws.terminate();
            } catch {
              // ignore
            }
          }
          wss.close(() => {
            let remaining = servers.length;
            if (remaining === 0) {
              res();
              return;
            }
            const finish = () => {
              remaining -= 1;
              if (remaining === 0) res();
            };
            for (const srv of servers) {
              srv.close(finish);
            }
          });
        }),
    };
  })();
}

const isMain = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const moduleFile = fs.realpathSync.native(fileURLToPath(import.meta.url));
    const entryFile = fs.realpathSync.native(path.resolve(entry));
    if (process.platform === 'win32') return moduleFile.toLowerCase() === entryFile.toLowerCase();
    return moduleFile === entryFile;
  } catch {
    try {
      return path.resolve(entry) === fileURLToPath(import.meta.url);
    } catch {
      return false;
    }
  }
})();

if (isMain) {
  if (applyLocalVoiceRelayEnv(ROOT_DIR).length > 0) {
    console.log('[BLACK UMBRA] Voice relay settings loaded from local .env.local');
  }
  if (applyLocalDeveloperModeKey(ROOT_DIR)) {
    console.log('[BLACK UMBRA] Developer Mode key loaded from local .env.local');
  }
  startServer()
    .then((handle) => {
      const shutdown = () => {
        console.log('\n[BLACK UMBRA] shutting down...');
        void handle.close().then(() => process.exit(0));
        setTimeout(() => process.exit(0), 1500).unref();
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
      process.on('uncaughtException', (err) => {
        console.error('[BLACK UMBRA] uncaught exception:', err);
      });
      process.on('unhandledRejection', (err) => {
        console.error('[BLACK UMBRA] unhandled rejection:', err);
      });
    })
    .catch((err: NodeJS.ErrnoException) => {
      if (err && err.code === 'EADDRINUSE') {
        console.error(`[BLACK UMBRA] port ${defaultPort()} is already in use. Close the app that uses that port, then start BLACK UMBRA again.`);
      } else {
        console.error('[BLACK UMBRA] failed to start server:', err);
      }
      process.exit(1);
    });
}
