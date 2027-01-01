// Regression tests for the client voice core: microphone capture must never be
// blocked by a pending AudioContext resume, odd mic constraints fall back to
// defaults, embedded windows get a clear error, ICE has backup STUN servers,
// and stalled peer connections fail visibly and restart ICE.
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

let resumeMode: 'resolve' | 'pending' | 'reject' = 'resolve';

class MockAudioContext {
  static instances: MockAudioContext[] = [];
  state = 'suspended';
  currentTime = 0;
  destination = {};
  resume: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  createMediaStreamSource: ReturnType<typeof vi.fn>;
  createGain: ReturnType<typeof vi.fn>;
  createMediaStreamDestination: ReturnType<typeof vi.fn>;
  createAnalyser: ReturnType<typeof vi.fn>;

  constructor() {
    MockAudioContext.instances.push(this);
    this.resume = vi.fn(() => {
      if (resumeMode === 'resolve') {
        this.state = 'running';
        return Promise.resolve();
      }
      if (resumeMode === 'reject') return Promise.reject(new Error('autoplay blocked'));
      return new Promise<void>(() => {
        // Stay pending until a later gesture, like a blocked autoplay policy.
      });
    });
    this.close = vi.fn(async () => {
      this.state = 'closed';
    });
    this.createMediaStreamSource = vi.fn((stream: unknown) => ({
      stream,
      connect: vi.fn(),
      disconnect: vi.fn(),
    }));
    this.createGain = vi.fn(() => ({
      gain: { value: 0, setTargetAtTime: vi.fn() },
      connect: vi.fn(),
      disconnect: vi.fn(),
    }));
    this.createMediaStreamDestination = vi.fn(() => ({
      stream: new MockMediaStream([new MockTrack()]),
      connect: vi.fn(),
      disconnect: vi.fn(),
    }));
    this.createAnalyser = vi.fn(() => ({
      fftSize: 0,
      smoothingTimeConstant: 0,
      connect: vi.fn(),
      disconnect: vi.fn(),
      getFloatTimeDomainData: vi.fn(),
    }));
  }
}

class MockPeerConnection {
  static instances: MockPeerConnection[] = [];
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
  restartIce = vi.fn();
  close = vi.fn(() => {
    this.connectionState = 'closed';
  });
  createOffer = vi.fn(async () => ({ type: 'offer', sdp: 'v=0 mock offer' }));
  createAnswer = vi.fn(async () => ({ type: 'answer', sdp: 'v=0 mock answer' }));
  setLocalDescription = vi.fn(async (description: { type?: string; sdp?: string }) => {
    this.localDescription = { type: String(description.type), sdp: description.sdp };
    this.signalingState = description.type === 'offer' ? 'have-local-offer' : 'stable';
  });
  setRemoteDescription = vi.fn(async (description: { type?: string; sdp?: string }) => {
    this.remoteDescription = { type: String(description.type), sdp: description.sdp };
    this.signalingState = description.type === 'offer' ? 'have-remote-offer' : 'stable';
  });
  addIceCandidate = vi.fn(async () => undefined);
  addTrack = vi.fn((track: MockTrack, stream: unknown) => {
    this.addedTracks.push({ track, stream });
  });

  constructor(config: { iceServers?: RTCIceServer[] }) {
    this.config = config;
    MockPeerConnection.instances.push(this);
  }

  connect(): void {
    this.connectionState = 'connected';
    this.iceConnectionState = 'connected';
    this.onconnectionstatechange?.();
  }
}

interface FakeWindow extends Record<string, unknown> {
  isSecureContext: boolean;
  RTCPeerConnection: typeof MockPeerConnection;
  AudioContext: typeof MockAudioContext;
  listeners: Map<string, Set<(event: unknown) => void>>;
}

function installWindow(options: { embedded?: boolean; policyBlocked?: boolean } = {}): {
  win: FakeWindow;
  gum: ReturnType<typeof vi.fn>;
} {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const win: FakeWindow = {
    isSecureContext: true,
    RTCPeerConnection: MockPeerConnection,
    AudioContext: MockAudioContext,
    listeners,
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      const set = listeners.get(type) ?? new Set();
      set.add(handler);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, handler: (event: unknown) => void) => {
      listeners.get(type)?.delete(handler);
    },
  };
  win.self = options.embedded ? {} : win;
  win.top = options.embedded ? {} : win;

  const gum = vi.fn(async () => new MockMediaStream([new MockTrack()]));
  vi.stubGlobal('window', win);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: gum } });
  vi.stubGlobal('MediaStream', MockMediaStream);
  if (options.policyBlocked) {
    vi.stubGlobal('document', {
      featurePolicy: { allowsFeature: (feature: string) => feature !== 'microphone' },
    });
  }
  return { win, gum };
}

function makeClient(selfId = 'a', iceServers?: RTCIceServer[]) {
  const signals: Array<{ to: string; data: unknown }> = [];
  const presence: Array<{ muted: boolean; speaking: boolean }> = [];
  const peerStates: Array<Record<string, string>> = [];
  const states: Array<{ state: string; error: string | null }> = [];
  const client = new VoiceClient({
    ...(iceServers ? { iceServers } : {}),
    selfId,
    sendSignal: (to, data) => signals.push({ to, data }),
    sendPresence: (muted, speaking) => presence.push({ muted, speaking }),
    onState: (state, error) => states.push({ state, error }),
    onPeers: (peers) => peerStates.push({ ...peers }),
  });
  return { client, signals, presence, peerStates, states };
}

beforeEach(() => {
  resumeMode = 'resolve';
  MockAudioContext.instances = [];
  MockPeerConnection.instances = [];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('VoiceClient microphone startup', () => {
  it('opens the microphone even when AudioContext.resume() stays pending', async () => {
    resumeMode = 'pending';
    const { gum } = installWindow();
    const { client } = makeClient('a');
    const enabling = client.enable();
    await enabling;

    expect(gum).toHaveBeenCalledTimes(1);
    expect(client.getState()).toBe('active');
    expect(client.getError()).toBeNull();
    expect(MockAudioContext.instances).toHaveLength(1);
    expect(MockAudioContext.instances[0].state).toBe('suspended');
    // The local gain still ramps to the mic gain so audio flows as soon as the context runs.
    const gain = MockAudioContext.instances[0].createGain.mock.results[0].value as {
      gain: { setTargetAtTime: ReturnType<typeof vi.fn> };
    };
    expect(gain.gain.setTargetAtTime).toHaveBeenCalledWith(1, 0, 0.015);
    client.destroy();
  });

  it('does not fail when AudioContext.resume() rejects', async () => {
    resumeMode = 'reject';
    const { gum } = installWindow();
    const { client } = makeClient('a');
    await client.enable();
    expect(gum).toHaveBeenCalledTimes(1);
    expect(client.getState()).toBe('active');
    expect(client.getError()).toBeNull();
    client.destroy();
  });

  it('retries getUserMedia with default audio constraints after OverconstrainedError', async () => {
    const { gum } = installWindow();
    gum
      .mockRejectedValueOnce(Object.assign(new Error('cannot satisfy constraints'), { name: 'OverconstrainedError' }))
      .mockResolvedValueOnce(new MockMediaStream([new MockTrack()]));
    const { client } = makeClient('a');
    await client.enable();

    expect(gum).toHaveBeenCalledTimes(2);
    expect(gum.mock.calls[0][0]).toMatchObject({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
    expect(gum.mock.calls[1][0]).toEqual({ audio: true, video: false });
    expect(client.getState()).toBe('active');
    client.destroy();
  });

  it('still reports a plain top-level permission denial with the address-bar hint', async () => {
    const { gum } = installWindow();
    gum.mockRejectedValue(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }));
    const { client } = makeClient('a');
    await client.enable();
    expect(client.getState()).toBe('error');
    expect(client.getError()).toContain('address bar');
    client.destroy();
  });

  it('tells users in an embedded window to open the game in its own browser tab', async () => {
    const { gum } = installWindow({ embedded: true });
    gum.mockRejectedValue(Object.assign(new Error('The request is not allowed'), { name: 'NotAllowedError' }));
    const { client } = makeClient('a');
    await client.enable();
    expect(client.getState()).toBe('error');
    expect(client.getError()).toContain('embedded window');
    expect(client.getError()).toContain('own browser tab');
    client.destroy();
  });

  it('detects a document permission policy that blocks the microphone', async () => {
    const { gum } = installWindow({ policyBlocked: true });
    gum.mockRejectedValue(Object.assign(new Error('The request is not allowed'), { name: 'NotAllowedError' }));
    const { client } = makeClient('a');
    await client.enable();
    expect(client.getState()).toBe('error');
    expect(client.getError()).toContain('page policy');
    expect(client.getError()).toContain('own browser tab');
    client.destroy();
  });

  it('retries a suspended context on the next pointer or click gesture', async () => {
    resumeMode = 'pending';
    const { win } = installWindow();
    const { client } = makeClient('a');
    await client.enable();
    const ctx = MockAudioContext.instances[0];
    const before = ctx.resume.mock.calls.length;
    expect(win.listeners.get('pointerdown')?.size ?? 0).toBeGreaterThan(0);
    expect(win.listeners.get('click')?.size ?? 0).toBeGreaterThan(0);

    for (const listener of win.listeners.get('pointerdown') ?? []) listener({});
    expect(ctx.resume.mock.calls.length).toBeGreaterThan(before);

    const beforeClick = ctx.resume.mock.calls.length;
    for (const listener of win.listeners.get('click') ?? []) listener({});
    expect(ctx.resume.mock.calls.length).toBeGreaterThan(beforeClick);
    client.destroy();
  });
});

describe('VoiceClient peer connection resilience', () => {
  it('adds TURN relay servers from the game server to peer connections', async () => {
    installWindow();
    const { client } = makeClient('a', [
      { urls: 'turn:relay.example:443?transport=tcp', username: 'relay-user', credential: 'relay-pass' },
    ]);
    client.setPeers(['b']);
    await client.enable();

    const pc = MockPeerConnection.instances[0];
    const servers = pc.config.iceServers ?? [];
    const urls = servers.flatMap((server) => (Array.isArray(server.urls) ? server.urls : [server.urls]));
    expect(urls).toContain('stun:stun.l.google.com:19302');
    expect(urls).toContain('turn:relay.example:443?transport=tcp');
    const relay = servers.find((server) => {
      const list = Array.isArray(server.urls) ? server.urls : [server.urls];
      return list.includes('turn:relay.example:443?transport=tcp');
    });
    expect(relay?.username).toBe('relay-user');
    expect(relay?.credential).toBe('relay-pass');
    client.destroy();
  });

  it('uses backup STUN servers and never the retired Open Relay TURN host', async () => {
    installWindow();
    const { client } = makeClient('a');
    client.setPeers(['b']);
    await client.enable();

    expect(MockPeerConnection.instances).toHaveLength(1);
    const pc = MockPeerConnection.instances[0];
    const urls = (pc.config.iceServers ?? [])
      .flatMap((server) => (Array.isArray(server.urls) ? server.urls : [server.urls]));
    expect(urls).toContain('stun:stun.l.google.com:19302');
    expect(urls).toContain('stun:stun1.l.google.com:19302');
    expect(urls).toContain('stun:stun.cloudflare.com:3478');
    expect(urls).toContain('stun:global.stun.twilio.com:3478');
    expect(urls.some((url) => url.includes('openrelay'))).toBe(false);
    expect(pc.addedTracks).toHaveLength(1);
    client.destroy();
  });

  async function enableWithRemoteOffer() {
    const { client, peerStates, signals } = makeClient('a');
    client.setPeers(['b']);
    const enabling = client.enable();
    await vi.advanceTimersByTimeAsync(0);
    await enabling;
    const offered = client.handleSignal('b', {
      __umbraVoice: 1,
      kind: 'offer',
      sdp: { type: 'offer', sdp: 'v=0 remote offer' },
    });
    await vi.advanceTimersByTimeAsync(0);
    await offered;
    return { client, peerStates, signals };
  }

  it('does not mark a peer as failed while that player has not turned voice on', async () => {
    vi.useFakeTimers();
    installWindow();
    const { client, peerStates } = makeClient('a');
    client.setPeers(['b']);
    const enabling = client.enable();
    await vi.advanceTimersByTimeAsync(0);
    await enabling;

    const pc = MockPeerConnection.instances[0];
    await vi.advanceTimersByTimeAsync(20_000);
    expect(peerStates.some((states) => states.b === 'failed')).toBe(false);
    expect(pc.restartIce).not.toHaveBeenCalled();
    client.destroy();
  });

  it('marks a stalled connection as failed and restarts ICE after the watchdog fires', async () => {
    vi.useFakeTimers();
    installWindow();
    const { client, peerStates, signals } = await enableWithRemoteOffer();

    const pc = MockPeerConnection.instances[0];
    expect(pc).toBeTruthy();
    expect(signals.some((s) => (s.data as { kind?: string }).kind === 'answer')).toBe(true);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(peerStates.at(-1)).toEqual({ b: 'failed' });
    expect(pc.restartIce).toHaveBeenCalledTimes(0);

    await vi.advanceTimersByTimeAsync(1_500);
    expect(pc.restartIce).toHaveBeenCalledTimes(1);
    expect(peerStates.at(-1)).toEqual({ b: 'connecting' });
    client.destroy();
  });

  it('clears the watchdog once the peer connects so a healthy link never restarts', async () => {
    vi.useFakeTimers();
    installWindow();
    const { client, peerStates } = await enableWithRemoteOffer();

    const pc = MockPeerConnection.instances[0];
    pc.connect();
    expect(peerStates.at(-1)).toEqual({ b: 'connected' });

    await vi.advanceTimersByTimeAsync(20_000);
    expect(peerStates.at(-1)).toEqual({ b: 'connected' });
    expect(pc.restartIce).not.toHaveBeenCalled();
    client.destroy();
  });
});
