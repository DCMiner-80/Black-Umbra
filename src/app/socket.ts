import type { ClientMessage, ServerMessage } from '../../shared/types';

export type SocketStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline';

export interface GameSocketHandlers {
  onMessage: (message: ServerMessage) => void;
  onStatus: (status: SocketStatus) => void;
}

function resolveSocketUrl(): string {
  const configured = (import.meta.env.VITE_WS_URL as string | undefined)?.trim();
  if (configured) return configured;
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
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
  private currentStatus: SocketStatus = 'offline';

  constructor(handlers: GameSocketHandlers) {
    this.handlers = handlers;
  }

  connect(): void {
    if (this.closed) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    const nextStatus: SocketStatus = this.attempt === 0 && !this.everOpened ? 'connecting' : 'reconnecting';
    this.setStatus(nextStatus);
    let ws: WebSocket;
    try {
      ws = new WebSocket(resolveSocketUrl());
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      if (this.closed) {
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        return;
      }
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
