// Regression tests for voice re-signalling when a lobby switches to a match:
// early offers/ICE must be buffered until the mic is active, and signalling for
// one peer must be serialized so glare cannot throw InvalidStateError and leave
// both connections stuck in "new" or "have-local-offer".
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VoiceClient } from '../src/voice/VoiceClient';

class MockTrack {
  kind = 'audio';
  enabled = true;
  stop = vi.fn();
  addEventListener = vi.fn();
}

class MockMediaStream {
  private tracks: MockTrack[];
  constructor(tracks: MockTrack[] = []) {
    this.tracks = [...tracks];
  }
  getTracks(): MockTrack[] {
    return [...this.tracks];
  }
  getAudioTracks(): MockTrack[] {
    return this.tracks.filter((t) => t.kind === 'audio');
  }
  addTrack(track: MockTrack): void {
    this.tracks.push(track);
  }
}

class MockAudioContext {
  state = 'running';
  currentTime = 0;
  destination = {};
  resume = vi.fn(async () => {
    this.state = 'running';
  });
  close = vi.fn(async () => {
    this.state = 'closed';
  });
  createMediaStreamSource = vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() }));
  createGain = vi.fn(() => ({
    gain: { value: 0, setTargetAtTime: vi.fn() },
    connect: vi.fn(),
    disconnect: vi.fn(),
  }));
  createMediaStreamDestination = vi.fn(() => ({
    stream: new MockMediaStream([new MockTrack()]),
    connect: vi.fn(),
    disconnect: vi.fn(),
  }));
  createAnalyser = vi.fn(() => ({
    fftSize: 0,
    smoothingTimeConstant: 0,
    connect: vi.fn(),
    disconnect: vi.fn(),
    getFloatTimeDomainData: vi.fn(),
  }));
}

interface MockDescription {
  type?: string;
  sdp?: string;
}

/**
 * Strict RTCPeerConnection mock: every method throws InvalidStateError when
 * called in the wrong signaling state, and yields a microtask so overlapping
 * offer/answer work would interleave and fail just like a real browser.
 */
class StrictPeerConnection {
  static instances: StrictPeerConnection[] = [];
  private static serial = 0;

  readonly id = ++StrictPeerConnection.serial;
  config: { iceServers?: RTCIceServer[] };
  signalingState = 'stable';
  connectionState = 'new';
  iceConnectionState = 'new';
  localDescription: { type: string; sdp?: string } | null = null;
  remoteDescription: { type: string; sdp?: string } | null = null;
  onicecandidate: ((event: unknown) => void) | null = null;
  onnegotiationneeded: (() => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;
  ontrack: ((event: unknown) => void) | null = null;
  addedTracks: Array<{ track: MockTrack; stream: unknown }> = [];
  localDescriptionCalls: string[] = [];
  restartIce = vi.fn();
  close = vi.fn(() => {
    this.connectionState = 'closed';
    this.iceConnectionState = 'closed';
  });

  createOffer = vi.fn(async () => {
    await Promise.resolve();
    return { type: 'offer' as const, sdp: `v=0 offer ${this.id}` };
  });

  createAnswer = vi.fn(async () => {
    await Promise.resolve();
    this.requireState('createAnswer', 'have-remote-offer');
    return { type: 'answer' as const, sdp: `v=0 answer ${this.id}` };
  });

  setLocalDescription = vi.fn(async (description: MockDescription) => {
    await Promise.resolve();
    const type = String(description.type);
    this.localDescriptionCalls.push(type);
    if (type === 'offer') {
      this.requireState('setLocalOffer', 'stable');
      this.localDescription = { type, sdp: description.sdp };
      this.signalingState = 'have-local-offer';
    } else if (type === 'answer') {
      this.requireState('setLocalAnswer', 'have-remote-offer');
      this.localDescription = { type, sdp: description.sdp };
      this.signalingState = 'stable';
    } else if (type === 'rollback') {
      this.requireState('setLocalRollback', 'have-local-offer');
      this.localDescription = null;
      this.signalingState = 'stable';
    } else {
      throw new Error(`Unexpected setLocalDescription type: ${type}`);
    }
  });

  setRemoteDescription = vi.fn(async (description: MockDescription) => {
    await Promise.resolve();
    const type = String(description.type);
    if (type === 'offer') {
      this.requireState('setRemoteOffer', 'stable');
      this.remoteDescription = { type, sdp: description.sdp };
      this.signalingState = 'have-remote-offer';
    } else if (type === 'answer') {
      this.requireState('setRemoteAnswer', 'have-local-offer');
      this.remoteDescription = { type, sdp: description.sdp };
      this.signalingState = 'stable';
    } else {
      throw new Error(`Unexpected setRemoteDescription type: ${type}`);
    }
  });

  addIceCandidate = vi.fn(async () => undefined);
  addTrack = vi.fn((track: MockTrack, stream: unknown) => {
    this.addedTracks.push({ track, stream });
  });

  constructor(config: { iceServers?: RTCIceServer[] }) {
    this.config = config;
    StrictPeerConnection.instances.push(this);
  }

  connect(): void {
    this.connectionState = 'connected';
    this.iceConnectionState = 'connected';
    this.onconnectionstatechange?.();
  }

  private requireState(op: string, expected: string): void {
    if (this.signalingState !== expected) {
      const error = new Error(`Called in wrong state: ${this.signalingState} (${op})`);
      error.name = 'InvalidStateError';
      throw error;
    }
  }
}

function installWindow(options: { deferMic?: boolean } = {}) {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const win: Record<string, unknown> = {
    isSecureContext: true,
    RTCPeerConnection: StrictPeerConnection,
    AudioContext: MockAudioContext,
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      const set = listeners.get(type) ?? new Set();
      set.add(handler);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, handler: (event: unknown) => void) => {
      listeners.get(type)?.delete(handler);
    },
  };
  win.self = win;
  win.top = win;

  let releaseMic: (() => void) | null = null;
  const pendingMic = options.deferMic
    ? new Promise<MockMediaStream>((resolve) => {
        releaseMic = () => resolve(new MockMediaStream([new MockTrack()]));
      })
    : null;
  const gum = vi.fn(() => pendingMic ?? Promise.resolve(new MockMediaStream([new MockTrack()])));

  vi.stubGlobal('window', win);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: gum } });
  vi.stubGlobal('MediaStream', MockMediaStream);
  return {
    win,
    gum,
    resolveMic: () => {
      releaseMic?.();
    },
  };
}

interface SentSignal {
  to: string;
  data: unknown;
}

function makeClient(selfId: string) {
  const signals: SentSignal[] = [];
  const presence: Array<{ muted: boolean; speaking: boolean }> = [];
  const peerStates: Array<Record<string, string>> = [];
  const states: string[] = [];
  const client = new VoiceClient({
    selfId,
    sendSignal: (to, data) => signals.push({ to, data }),
    sendPresence: (muted, speaking) => presence.push({ muted, speaking }),
    onState: (state) => states.push(state),
    onPeers: (peers) => peerStates.push({ ...peers }),
  });
  return { client, signals, presence, peerStates, states };
}

const offerWire = (sdp = 'v=0 remote offer') => ({
  __umbraVoice: 1,
  kind: 'offer',
  sdp: { type: 'offer', sdp },
});

const answerWire = (sdp = 'v=0 remote answer') => ({
  __umbraVoice: 1,
  kind: 'answer',
  sdp: { type: 'answer', sdp },
});

const iceWire = (candidate: string) => ({
  __umbraVoice: 1,
  kind: 'ice',
  candidate: { candidate, sdpMid: '0', sdpMLineIndex: 0 },
});

function kindOf(signal: SentSignal): string | undefined {
  return (signal.data as { kind?: string } | null)?.kind;
}

async function settle(turns = 25): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/** Two clients whose sendSignal delivers asynchronously, like the real relay. */
function makeWiredPair(aId: string, bId: string) {
  const inbox = new Map<string, VoiceClient>();
  const signals: Record<string, SentSignal[]> = {};
  const peerStates: Record<string, Array<Record<string, string>>> = {};

  const build = (selfId: string) => {
    const sent: SentSignal[] = [];
    signals[selfId] = sent;
    peerStates[selfId] = [];
    const client = new VoiceClient({
      selfId,
      sendSignal: (to, data) => {
        sent.push({ to, data });
        const target = inbox.get(to);
        if (target) {
          queueMicrotask(() => {
            void target.handleSignal(selfId, data).catch(() => undefined);
          });
        }
      },
      sendPresence: () => {},
      onPeers: (peers) => peerStates[selfId].push({ ...peers }),
    });
    inbox.set(selfId, client);
    return client;
  };

  const a = build(aId);
  const b = build(bId);
  a.setPeers([bId]);
  b.setPeers([aId]);
  return { a, b, signals, peerStates };
}

beforeEach(() => {
  StrictPeerConnection.instances = [];
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('VoiceClient buffered signalling', () => {
  it('buffers an offer that arrives before enable() and answers it once active', async () => {
    installWindow();
    const { client, signals } = makeClient('a');
    client.setPeers(['b']);

    await client.handleSignal('b', offerWire('early offer'));
    expect(signals).toHaveLength(0);
    expect(StrictPeerConnection.instances).toHaveLength(0);

    await client.enable();
    await settle(4);

    const pc = StrictPeerConnection.instances[0];
    expect(pc).toBeTruthy();
    expect(pc.remoteDescription?.type).toBe('offer');
    expect(pc.localDescription?.type).toBe('answer');
    expect(pc.signalingState).toBe('stable');
    expect(signals.filter((s) => kindOf(s) === 'answer')).toHaveLength(1);
    expect(client.getPeerStates().b).toBe('connecting');
    client.destroy();
  });

  it('buffers an offer and ICE that arrive while the mic prompt is still pending', async () => {
    const { resolveMic } = installWindow({ deferMic: true });
    const { client, signals } = makeClient('a');
    client.setPeers(['b']);

    const enabling = client.enable();
    expect(client.getState()).toBe('requesting');
    await client.handleSignal('b', offerWire('offer during prompt'));
    await client.handleSignal('b', iceWire('candidate:early'));
    expect(client.getState()).toBe('requesting');
    expect(signals).toHaveLength(0);

    resolveMic();
    await enabling;

    const pc = StrictPeerConnection.instances[0];
    expect(pc.remoteDescription?.type).toBe('offer');
    expect(pc.localDescription?.type).toBe('answer');
    expect(pc.signalingState).toBe('stable');
    expect(signals.filter((s) => kindOf(s) === 'answer')).toHaveLength(1);
    expect(pc.addIceCandidate).toHaveBeenCalledTimes(1);
    expect(pc.addIceCandidate).toHaveBeenCalledWith(
      expect.objectContaining({ candidate: 'candidate:early' }),
    );
    client.destroy();
  });

  it('drops invalid frames, non-peers, and queued signals for removed peers', async () => {
    installWindow();
    const { client, signals } = makeClient('a');
    client.setPeers(['b']);

    await client.handleSignal('not-a-peer', offerWire());
    await client.handleSignal('a', offerWire());
    await client.handleSignal('b', { __umbraVoice: 1, kind: 'offer', sdp: { type: 'offer', sdp: '' } });
    await client.handleSignal('b', { nope: true });
    await client.handleSignal('b', offerWire('queued then removed'));

    // Dropping the peer must also drop its queued offer; re-adding it later
    // must not answer stale SDP from an earlier panel or match.
    client.setPeers(['c']);
    client.setPeers(['b']);
    await client.enable();
    await settle(4);

    const pc = StrictPeerConnection.instances[0];
    expect(pc.remoteDescription).toBeNull();
    expect(signals.filter((s) => kindOf(s) === 'answer')).toHaveLength(0);

    // A fresh offer still works once the client is active.
    await client.handleSignal('b', offerWire('fresh offer'));
    expect(signals.filter((s) => kindOf(s) === 'answer')).toHaveLength(1);
    expect(pc.remoteDescription?.type).toBe('offer');
    client.destroy();
  });
});

describe('VoiceClient lobby to match remount', () => {
  it('completes a fresh handshake when both panels auto-enable at once after a remount', async () => {
    installWindow();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    // Lobby panel pair: links before the match starts, then both panels unmount.
    const lobby = makeWiredPair('a', 'b');
    await Promise.all([lobby.a.enable(), lobby.b.enable()]);
    const lobbyPcs = [...StrictPeerConnection.instances];
    for (const pc of lobbyPcs) pc.onnegotiationneeded?.();
    await settle();
    for (const pc of lobbyPcs) pc.connect();
    expect(lobbyPcs.every((pc) => pc.connectionState === 'connected')).toBe(true);
    lobby.a.destroy();
    lobby.b.destroy();
    StrictPeerConnection.instances = [];

    // Match panels: fresh clients mount and both auto-enable immediately.
    const match = makeWiredPair('a', 'b');
    await Promise.all([match.a.enable(), match.b.enable()]);
    const pcs = [...StrictPeerConnection.instances];
    expect(pcs).toHaveLength(2);

    // Both browsers fire negotiationneeded after adding the mic track, so the
    // two offers cross on the wire while the peers are still negotiating.
    pcs[0].onnegotiationneeded?.();
    pcs[1].onnegotiationneeded?.();
    await settle(40);

    expect(warn).not.toHaveBeenCalled();
    for (const pc of pcs) {
      expect(pc.signalingState).toBe('stable');
      expect(pc.remoteDescription).not.toBeNull();
      expect(pc.localDescription).not.toBeNull();
    }
    // Glare was resolved with a polite rollback, and the mic tracks were attached.
    expect(pcs.filter((pc) => pc.localDescriptionCalls.includes('rollback'))).toHaveLength(1);
    expect(pcs.every((pc) => pc.addedTracks.length === 1)).toBe(true);

    const aAnswers = match.signals.a.filter((s) => kindOf(s) === 'answer');
    expect(aAnswers.length).toBeGreaterThanOrEqual(1);
    expect(match.signals.b.filter((s) => kindOf(s) === 'offer').length).toBeGreaterThanOrEqual(1);

    // Once ICE finishes, both fresh panels report the other player connected.
    for (const pc of pcs) pc.connect();
    expect(match.peerStates.a.at(-1)).toEqual({ b: 'connected' });
    expect(match.peerStates.b.at(-1)).toEqual({ a: 'connected' });

    match.a.destroy();
    match.b.destroy();
  });

  it('ignores a stale answer in the stable state without warnings', async () => {
    installWindow();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { client } = makeClient('b');
    client.setPeers(['a']);
    await client.enable();
    await settle(2);

    const pc = StrictPeerConnection.instances[0];
    expect(pc.signalingState).toBe('stable');
    await client.handleSignal('a', answerWire('late duplicate answer'));

    expect(pc.setRemoteDescription).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(client.getPeerStates().a).toBe('connecting');
    client.destroy();
  });
});
