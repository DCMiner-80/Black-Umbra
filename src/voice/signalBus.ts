/**
 * Tiny synchronous pub/sub used to move voice signalling messages from the
 * game socket handler into the active voice client without prop re-wiring.
 */
export interface VoiceSignalBus {
  push(from: string, data: unknown): void;
  subscribe(handler: (from: string, data: unknown) => void): () => void;
}

type PendingSignal = { from: string; data: unknown };

const MAX_PENDING = 80;

export function createVoiceSignalBus(): VoiceSignalBus {
  const handlers = new Set<(from: string, data: unknown) => void>();
  let pending: PendingSignal[] = [];

  return {
    push(from, data) {
      if (handlers.size === 0) {
        // Offers and ICE candidates can arrive before the panel subscribes.
        if (pending.length >= MAX_PENDING) pending.shift();
        pending.push({ from, data });
        return;
      }
      for (const handler of Array.from(handlers)) {
        try {
          handler(from, data);
        } catch {
          // One bad listener must not stop delivery to the other listeners.
        }
      }
    },

    subscribe(handler) {
      handlers.add(handler);
      if (pending.length > 0) {
        const queued = pending;
        pending = [];
        for (const item of queued) {
          try {
            handler(item.from, item.data);
          } catch {
            // Ignore listener errors; later signals still flow.
          }
        }
      }
      return () => {
        handlers.delete(handler);
        // When nobody listens, old signals are stale (for example after leaving
        // a room). Drop them so a later session never replays old SDP/ICE.
        if (handlers.size === 0) pending = [];
      };
    },
  };
}
