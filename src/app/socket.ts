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

function resolveSocketUrl(): string {
  const configured = (import.meta.env.VITE_WS_URL as string | undefined)?.trim();
  if (configured) return configured;
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

function canUsePublicFallback(primaryUrl: string): boolean {
  if (primaryUrl === PUBLIC_SOCKET_URL) return false;
  const configured = (import.meta.env.VITE_WS_URL as string | undefined)?.trim();
  if (configured) return false;
  if (typeof window === 'undefined') return false;
  if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') return false;
  return !isLoopbackHost(window.location.hostname);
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
  private useFallback = false;
  private currentStatus: SocketStatus = 'offline';

  constructor(handlers: GameSocketHandlers) {
    this.handlers = handlers;
  }

  connect(): void {
    if (this.closed) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    const nextStatus: SocketStatus = this.attempt === 0 && !this.everOpened ? 'connecting' : 'reconnecting';
    this.setStatus(nextStatus);
    const primaryUrl = resolveSocketUrl();
    const url = this.useFallback ? PUBLIC_SOCKET_URL : primaryUrl;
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
      // A static host cannot open /ws. Try the public game server once when
      // the first same-origin connection fails before it opens.
      if (!opened && !this.useFallback && canUsePublicFallback(primaryUrl)) {
        this.useFallback = true;
        if (!this.reconnectTimer) {
          this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            this.connect();
          }, 0);
        }
        return;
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
