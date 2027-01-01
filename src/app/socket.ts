import type { ClientMessage, ServerMessage } from '../../shared/types';

export type SocketStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline';

export interface GameSocketHandlers {
  onMessage: (message: ServerMessage) => void;
  onStatus: (status: SocketStatus) => void;
}

// The public game server. Static copies of the game, such as the Freebuff
// Sites page, have no /ws endpoint of their own, so they use this server.
const PUBLIC_SOCKET_URL = 'wss://black-umbra.dcminer80.dpdns.org/ws';

function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1' || hostname === '[::1]';
}

function configuredUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!/^wss?:\/\/[^\s]+$/i.test(trimmed)) return '';
  return trimmed;
}

/** Extra WebSocket servers to try when the primary URL fails before opening. */
function configuredFallbackUrls(): string[] {
  const raw = (import.meta.env.VITE_WS_FALLBACK_URLS as string | undefined) ?? '';
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const url = configuredUrl(part);
    if (url && !out.includes(url)) out.push(url);
  }
  return out;
}

function resolveSocketUrl(): string {
  const configured = configuredUrl(import.meta.env.VITE_WS_URL);
  if (configured) return configured;
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

function canUsePublicFallback(primaryUrl: string): boolean {
  if (primaryUrl === PUBLIC_SOCKET_URL) return false;
  if (typeof window === 'undefined') return false;
  if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') return false;
  return !isLoopbackHost(window.location.hostname);
}

/**
 * Ordered list of WebSocket URLs to try: the primary server, then any
 * VITE_WS_FALLBACK_URLS, then the public game server as the last resort.
 * On localhost the public fallback is skipped so local testing stays local.
 */
export function resolveSocketUrls(): string[] {
  const primaryUrl = resolveSocketUrl();
  const urls = [primaryUrl];
  for (const url of configuredFallbackUrls()) {
    if (!urls.includes(url)) urls.push(url);
  }
  if (canUsePublicFallback(primaryUrl) && !urls.includes(PUBLIC_SOCKET_URL)) {
    urls.push(PUBLIC_SOCKET_URL);
  }
  return urls;
}

const BACKOFF_MS = [1000, 1500, 2500, 4000];

/**
 * Thin reconnecting WebSocket wrapper.
 * It never throws when a message cannot be sent. Callers can check `isOpen()`.
 */
export class GameSocket {
  private ws: WebSocket | null = null;
  private handlers: GameSocketHandlers;
  private closed = false;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private everOpened = false;
  private candidateIndex = 0;
  private currentStatus: SocketStatus = 'offline';

  constructor(handlers: GameSocketHandlers) {
    this.handlers = handlers;
  }

  connect(): void {
    if (this.closed) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    const nextStatus: SocketStatus = this.attempt === 0 && !this.everOpened ? 'connecting' : 'reconnecting';
    this.setStatus(nextStatus);
    const urls = resolveSocketUrls();
    if (this.candidateIndex >= urls.length) this.candidateIndex = urls.length - 1;
    const url = urls[this.candidateIndex];
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    let opened = false;

    ws.onopen = () => {
      if (this.closed) {
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        return;
      }
      opened = true;
      this.everOpened = true;
      this.attempt = 0;
      this.setStatus('connected');
    };

    ws.onmessage = (event) => {
      if (this.closed) return;
      if (typeof event.data !== 'string') return;
      try {
        const parsed = JSON.parse(event.data) as ServerMessage;
        if (parsed && typeof parsed === 'object' && typeof (parsed as { type?: unknown }).type === 'string') {
          this.handlers.onMessage(parsed);
        }
      } catch {
        // Ignore malformed frames. A bad frame must never stop the socket loop.
      }
    };

    ws.onerror = () => {
      // onclose fires after onerror in browsers. Nothing else is needed here.
    };

    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      if (this.closed) return;
      // Try the next fallback URL when a connection fails before it opens.
      // For example, a static site host has no /ws endpoint, so it moves on
      // to the configured cloud server or the public game server.
      if (!opened) {
        if (this.candidateIndex + 1 < urls.length) {
          this.candidateIndex += 1;
          if (!this.reconnectTimer) {
            this.reconnectTimer = setTimeout(() => {
              this.reconnectTimer = null;
              this.connect();
            }, 0);
          }
          return;
        }
        // A full pass failed. Start again from the primary server on the next
        // reconnect so a recovered cloud server is tried before the fallbacks.
        if (this.candidateIndex !== 0) this.candidateIndex = 0;
      }
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.closed) return;
    if (this.reconnectTimer) return;
    this.setStatus('reconnecting');
    const delay = BACKOFF_MS[Math.min(this.attempt, BACKOFF_MS.length - 1)];
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  private setStatus(status: SocketStatus): void {
    if (this.currentStatus === status) return;
    this.currentStatus = status;
    this.handlers.onStatus(status);
  }

  /** Returns true when the message was handed to an open socket. */
  send(message: ClientMessage): boolean {
    if (this.closed) return false;
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  isOpen(): boolean {
    return !this.closed && this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    }
    this.setStatus('offline');
  }
}
