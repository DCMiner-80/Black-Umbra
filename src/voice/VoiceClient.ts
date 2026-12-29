/**
 * Peer-to-peer voice chat for BLACK UMBRA.
 *
 * One RTCPeerConnection per human squad member. Signalling (SDP + ICE) travels
 * through the game server, audio travels directly between browsers. Local mic
 * audio is gated through a WebAudio gain node and pushed into a
 * MediaStreamAudioDestinationNode before it is sent, so mic gain / push-to-talk
 * / mute all work without feeding audio back into the user's speakers.
 */

import { sanitizeIceServers } from '../../shared/iceServers';

export type VoiceState = 'idle' | 'requesting' | 'active' | 'error' | 'disabled';
export type PeerStatus = 'connecting' | 'connected' | 'failed';

export interface VoiceClientOptions {
  selfId: string;
  /** TURN relay servers from the game server. The STUN defaults are always added. */
  iceServers?: RTCIceServer[];
  sendSignal: (to: string, data: unknown) => void;
  sendPresence: (muted: boolean, speaking: boolean) => void;
  onState?: (state: VoiceState, error: string | null) => void;
  onSpeaking?: (speaking: boolean) => void;
  onPeers?: (peers: Record<string, PeerStatus>) => void;
}

interface WireOfferOrAnswer {
  __umbraVoice: 1;
  kind: 'offer' | 'answer';
  sdp: RTCSessionDescriptionInit;
}

interface WireIce {
  __umbraVoice: 1;
  kind: 'ice';
  candidate: RTCIceCandidateInit;
}

type WireMessage = WireOfferOrAnswer | WireIce;

interface PeerRecord {
  id: string;
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  ignoreOffer: boolean;
  isSettingRemoteAnswerPending: boolean;
  pendingCandidates: RTCIceCandidateInit[];
  status: PeerStatus;
  remoteStream: MediaStream;
  remoteSource: MediaStreamAudioSourceNode | null;
  remoteGain: GainNode | null;
  attached: boolean;
  closed: boolean;
  restartTimer: ReturnType<typeof setTimeout> | null;
  connectTimer: ReturnType<typeof setTimeout> | null;
  restartCount: number;
  lastResentAt: number;
  /** Serializes remote signalling and local negotiation for this peer. */
  opChain: Promise<void>;
}

const WIRE_VERSION = 1;
const VAD_INTERVAL_MS = 100;
const VAD_THRESHOLD = 0.025;
const VAD_HANGOVER_MS = 350;
const MAX_PENDING_CANDIDATES = 120;
const MAX_PENDING_SIGNALS = 160;
const MAX_RESTARTS = 2;
const CONNECT_WATCHDOG_MS = 15_000;
const DEFAULT_ICE: RTCIceServer[] = [
  {
    urls: [
      'stun:stun.l.google.com:19302',
      'stun:stun1.l.google.com:19302',
      'stun:stun.cloudflare.com:3478',
      'stun:global.stun.twilio.com:3478',
    ],
  },
];

/** STUN defaults plus relay entries from the game server. */
export function buildIceServers(extra?: RTCIceServer[] | null): RTCIceServer[] {
  return [...DEFAULT_ICE, ...sanitizeIceServers(extra ?? [], { allowStun: true })];
}

function clamp(value: number, lo: number, hi: number): number {
  if (!Number.isFinite(value)) return lo;
  return Math.max(lo, Math.min(hi, value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

function parseWire(data: unknown): WireMessage | null {
  if (!isRecord(data)) return null;
  if (data.__umbraVoice !== WIRE_VERSION) return null;
  const kind = data.kind;
  if (kind === 'offer' || kind === 'answer') {
    const sdp = data.sdp;
    if (!isRecord(sdp)) return null;
    const type = sdp.type;
    const text = sdp.sdp;
    if ((type !== 'offer' && type !== 'answer') || typeof text !== 'string') return null;
    if (text.length === 0 || text.length > 200_000) return null;
    return { __umbraVoice: WIRE_VERSION, kind, sdp: { type, sdp: text } };
  }
  if (kind === 'ice') {
    const cand = data.candidate;
    if (!isRecord(cand)) return null;
    if (typeof cand.candidate !== 'string') return null;
    const out: RTCIceCandidateInit = { candidate: cand.candidate };
    if (typeof cand.sdpMid === 'string' || cand.sdpMid === null) out.sdpMid = cand.sdpMid;
    if (typeof cand.sdpMLineIndex === 'number' || cand.sdpMLineIndex === null) out.sdpMLineIndex = cand.sdpMLineIndex;
    if (typeof cand.usernameFragment === 'string' || cand.usernameFragment === null) out.usernameFragment = cand.usernameFragment;
    return { __umbraVoice: WIRE_VERSION, kind: 'ice', candidate: out };
  }
  return null;
}

function describeMicError(error: unknown): string {
  const fallback = 'Could not start voice chat. Check your microphone and try again.';
  let name = '';
  let message = '';
  if (error instanceof Error) {
    name = error.name;
    message = error.message;
  } else if (typeof error === 'string') {
    message = error;
  }

  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      if (isEmbeddedFrame()) {
        return 'Microphone access is blocked in this embedded window. Open the game in its own browser tab, then allow microphone access.';
      }
      if (microphoneBlockedByPolicy()) {
        return 'Microphone access is blocked by this page policy. Open the game in its own browser tab or allow microphone access for this page.';
      }
      return 'Microphone permission denied. Allow mic access in the browser address bar and try again.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No microphone was found. Connect a mic and try again.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'The microphone is busy in another app. Close that app and try again.';
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return 'This microphone does not support the required audio settings.';
    case 'AbortError':
      return 'The microphone did not start. Try again.';
    default:
      break;
  }

  switch (message) {
    case 'INSECURE_CONTEXT':
      return 'Voice chat needs HTTPS or localhost. Open the game from a secure address.';
    case 'NO_MEDIA':
      return 'This browser does not support microphone capture.';
    case 'NO_WEBRTC':
      return 'This browser does not support WebRTC voice chat.';
    case 'NO_AUDIO':
      return 'This browser does not support Web Audio.';
    case 'NO_MIC_TRACK':
      return 'No usable audio input track was found on the microphone.';
    case 'NO_OUTBOUND':
      return 'Could not prepare the microphone stream for voice chat.';
    default:
      break;
  }

  if (error instanceof DOMException && error.name === 'NotAllowedError') {
    return 'Microphone permission denied. Allow mic access in the browser address bar and try again.';
  }
  if (error instanceof Error && error.message) {
    return `Could not start voice chat: ${error.message}`;
  }
  return fallback;
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const w = window as typeof window & { webkitAudioContext?: typeof AudioContext };
  const ctor = window.AudioContext ?? w.webkitAudioContext;
  return typeof ctor === 'function' ? ctor : null;
}

function getPeerConnectionCtor(): typeof RTCPeerConnection | null {
  if (typeof window === 'undefined') return null;
  return typeof window.RTCPeerConnection === 'function' ? window.RTCPeerConnection : null;
}

interface PolicyDocument extends Document {
  featurePolicy?: { allowsFeature?: (feature: string) => boolean };
  permissionsPolicy?: { allowsFeature?: (feature: string) => boolean };
}

export function isEmbeddedFrame(): boolean {
  try {
    return typeof window !== 'undefined' && window.self !== window.top;
  } catch {
    // Cross-origin parent access throws; that still means we are in a frame.
    return true;
  }
}

export function microphoneBlockedByPolicy(): boolean {
  try {
    if (typeof document === 'undefined') return false;
    const doc = document as PolicyDocument;
    const policy = doc.featurePolicy ?? doc.permissionsPolicy;
    return Boolean(policy && typeof policy.allowsFeature === 'function' && policy.allowsFeature('microphone') === false);
  } catch {
    return false;
  }
}

/**
 * Ask an AudioContext to start without waiting on its promise. Browsers can
 * keep resume() pending until a later user gesture when autoplay is blocked,
 * and microphone capture must never be held up by that.
 */
function nudgeResume(ctx: AudioContext): void {
  try {
    if ((ctx.state as string) === 'closed' || (ctx.state as string) === 'running') return;
    const pending = ctx.resume() as Promise<void> | undefined;
    if (pending && typeof pending.catch === 'function') pending.catch(() => undefined);
  } catch {
    // A later pointer or key gesture retries.
  }
}

export class VoiceClient {
  private readonly selfId: string;
  private options: VoiceClientOptions;
  private iceServers: RTCIceServer[] = [];

  private desiredPeers = new Set<string>();
  private peers = new Map<string, PeerRecord>();
  private pendingSignals = new Map<string, WireMessage[]>();

  private state: VoiceState = 'idle';
  private error: string | null = null;
  private settingEnabled = true;
  private muted = false;
  private speaking = false;
  private pttEnabled = false;
  private pttHeld = false;
  private pttKey = 'KeyV';
  private mutedPeers = new Set<string>();
  private micGain = 1;
  private outputVolume = 1;

  private audioCtx: AudioContext | null = null;
  private rawStream: MediaStream | null = null;
  private rawTracks: MediaStreamTrack[] = [];
  private outboundStream: MediaStream | null = null;
  private outboundTrack: MediaStreamTrack | null = null;
  private localSource: MediaStreamAudioSourceNode | null = null;
  private localGain: GainNode | null = null;
  private localDest: MediaStreamAudioDestinationNode | null = null;
  private analyser: AnalyserNode | null = null;
  private vadData: Float32Array<ArrayBuffer> | null = null;
  private vadTimer: ReturnType<typeof setInterval> | null = null;
  private lastVoiceAt = 0;
  private presenceSent: { muted: boolean; speaking: boolean } | null = null;
  private keyListenersAttached = false;
  private focusListenerAttached = false;
  private interactionListenerAttached = false;

  private destroyed = false;
  private enabling = false;
  private enableToken = 0;

  constructor(options: VoiceClientOptions) {
    this.options = options;
    this.selfId = options.selfId;
    this.iceServers = sanitizeIceServers(options.iceServers ?? [], { allowStun: true });
  }

  // ---------- Public state ----------

  getState(): VoiceState {
    return this.state;
  }

  getError(): string | null {
    return this.error;
  }

  isMuted(): boolean {
    return this.muted;
  }

  isSpeaking(): boolean {
    return this.speaking;
  }

  isActive(): boolean {
    return this.state === 'active';
  }

  getPeerStates(): Record<string, PeerStatus> {
    const out: Record<string, PeerStatus> = {};
    for (const [id, rec] of this.peers) out[id] = rec.status;
    return out;
  }

  // ---------- Public controls ----------

  /** Use new TURN relay servers for later peers and existing peer connections. */
  setIceServers(servers?: RTCIceServer[] | null): void {
    if (this.destroyed) return;
    this.iceServers = sanitizeIceServers(servers ?? [], { allowStun: true });
    const configuration = { iceServers: buildIceServers(this.iceServers) };
    for (const rec of this.peers.values()) {
      if (rec.closed) continue;
      try {
        rec.pc.setConfiguration?.(configuration);
      } catch {
        // Older engines keep their first ICE configuration; new peers use the relay.
      }
    }
  }

  setPeers(ids: string[]): void {
    if (this.destroyed) return;
    const next = new Set<string>();
    for (const id of ids) {
      if (typeof id === 'string' && id.length > 0 && id !== this.selfId) next.add(id);
    }
    this.desiredPeers = next;

    for (const id of new Set([...this.peers.keys(), ...this.pendingSignals.keys()])) {
      if (!next.has(id)) {
        this.pendingSignals.delete(id);
        this.removePeer(id);
      }
    }
    if (this.state === 'active' && this.outboundTrack) {
      for (const id of next) this.ensurePeer(id);
    }
  }

  setSettingEnabled(enabled: boolean): void {
    if (this.destroyed) return;
    const wasEnabled = this.settingEnabled;
    this.settingEnabled = enabled;
    if (!enabled) {
      if (wasEnabled || this.state !== 'disabled') {
        this.enableToken += 1;
        this.enabling = false;
        if (this.presenceSent) this.sendPresenceDirect(true, false);
        this.teardownPipeline();
        this.setState('disabled', null);
      }
      return;
    }
    if (this.state === 'disabled') this.setState('idle', null);
  }

  setPushToTalk(enabled: boolean): void {
    if (this.destroyed) return;
    if (this.pttEnabled === enabled) return;
    this.pttEnabled = enabled;
    if (!enabled) this.pttHeld = false;
    if (this.state === 'active') {
      this.updateTrackState();
      this.emitPresence();
    }
  }

  /** Change the push-to-talk key without rebuilding peer connections. */
  setPushToTalkKey(code: string): void {
    if (this.destroyed) return;
    const clean = typeof code === 'string' ? code.trim().slice(0, 32) : '';
    if (clean) this.pttKey = clean;
  }

  /** Mute or unmute specific remote peers (local privacy control). */
  setMutedPeers(ids: string[]): void {
    if (this.destroyed) return;
    this.mutedPeers = new Set(
      (Array.isArray(ids) ? ids : [])
        .filter((id): id is string => typeof id === 'string' && id.length > 0 && id !== this.selfId),
    );
    for (const rec of this.peers.values()) this.applyPeerVolume(rec);
  }

  private outputGainFor(peerId: string): number {
    return this.mutedPeers.has(peerId) ? 0 : this.outputVolume;
  }

  private applyPeerVolume(rec: PeerRecord): void {
    if (rec.remoteGain) rec.remoteGain.gain.value = this.outputGainFor(rec.id);
  }

  private matchesPttKey(event: KeyboardEvent): boolean {
    return event.code === this.pttKey || (this.pttKey === 'KeyV' && event.key.toLowerCase() === 'v');
  }

  setGain(gain: number): void {
    this.micGain = clamp(gain, 0, 2);
    if (this.localGain && this.audioCtx) {
      const target = this.isLive() ? this.micGain : 0;
      try {
        this.localGain.gain.setTargetAtTime(target, this.audioCtx.currentTime, 0.015);
      } catch {
        this.localGain.gain.value = target;
      }
    }
  }

  setOutputVolume(volume: number): void {
    this.outputVolume = clamp(volume, 0, 1);
    for (const rec of this.peers.values()) this.applyPeerVolume(rec);
  }

  setMuted(muted: boolean): void {
    if (this.destroyed) return;
    const next = Boolean(muted);
    if (this.state !== 'active') {
      this.muted = next;
      return;
    }
    if (this.muted === next) return;
    this.muted = next;
    this.updateTrackState();
    this.emitPresence();
  }

  toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  async enable(): Promise<void> {
    if (this.destroyed || this.enabling || this.state === 'active' || this.state === 'requesting') return;
    if (!this.settingEnabled) {
      this.setState('disabled', null);
      return;
    }

    const token = ++this.enableToken;
    this.enabling = true;
    this.error = null;
    this.muted = false;
    this.pttHeld = false;
    this.setSpeaking(false);
    this.setState('requesting', null);

    let acquiredCtx: AudioContext | null = null;
    let acquiredRaw: MediaStream | null = null;

    try {
      if (typeof window === 'undefined' || typeof navigator === 'undefined') {
        throw new Error('NO_MEDIA');
      }
      if (window.isSecureContext === false) throw new Error('INSECURE_CONTEXT');
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        throw new Error('NO_MEDIA');
      }
      if (!getPeerConnectionCtor()) throw new Error('NO_WEBRTC');
      const AudioCtor = getAudioContextCtor();
      if (!AudioCtor) throw new Error('NO_AUDIO');

      // Create the context before awaiting the mic so it is still created
      // inside the click's user-activation window.
      const ctx = new AudioCtor({ latencyHint: 'interactive' });
      acquiredCtx = ctx;
      this.audioCtx = ctx;
      // Start the context while activation is fresh, but do not await it. A
      // blocked autoplay policy can leave resume() pending until a later
      // gesture, and that must never stop the microphone prompt from opening.
      nudgeResume(ctx);

      const raw = await this.requestMicrophone();
      acquiredRaw = raw;

      // Cancelled (disable / setting off / unmount) while the prompt was open.
      if (token !== this.enableToken || this.destroyed || !this.settingEnabled) {
        raw.getTracks().forEach((t) => t.stop());
        if (this.audioCtx === ctx) this.audioCtx = null;
        await this.closeContext(ctx);
        return;
      }

      const rawTracks = raw.getAudioTracks();
      if (rawTracks.length === 0) throw new Error('NO_MIC_TRACK');

      this.rawStream = raw;
      this.rawTracks = rawTracks;

      const source = ctx.createMediaStreamSource(raw);
      const localGain = ctx.createGain();
      localGain.gain.value = 0;
      const dest = ctx.createMediaStreamDestination();
      source.connect(localGain);
      localGain.connect(dest);

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.35;
      source.connect(analyser);

      const outboundTrack = dest.stream.getAudioTracks()[0] ?? rawTracks[0] ?? null;
      if (!outboundTrack) throw new Error('NO_OUTBOUND');

      this.localSource = source;
      this.localGain = localGain;
      this.localDest = dest;
      this.outboundStream = dest.stream;
      this.outboundTrack = outboundTrack;
      this.analyser = analyser;
      this.vadData = new Float32Array(analyser.fftSize);

      this.enabling = false;
      this.setState('active', null);
      this.updateTrackState();
      this.attachKeyListeners();
      this.attachFocusAndInteractionListeners();
      this.startVad();
      this.emitPresence(true);

      for (const id of this.desiredPeers) this.ensurePeer(id);
      // Replay offers and ICE that arrived while this panel was mounting or
      // while the mic prompt was open, now that we have a track to answer with.
      await this.flushPendingSignals();

      // Some browsers keep the context suspended until a later gesture; the
      // interaction listener retries without blocking capture.
      nudgeResume(ctx);
    } catch (error) {
      if (token !== this.enableToken || this.destroyed) {
        if (acquiredRaw) acquiredRaw.getTracks().forEach((t) => t.stop());
        if (acquiredCtx && this.audioCtx === acquiredCtx) {
          this.audioCtx = null;
          void this.closeContext(acquiredCtx);
        }
        return;
      }
      this.enabling = false;
      // Release anything that was partially acquired.
      if (acquiredRaw && this.rawStream !== acquiredRaw) {
        acquiredRaw.getTracks().forEach((t) => t.stop());
      }
      this.teardownPipeline(true);
      this.setState('error', describeMicError(error));
    } finally {
      if (token === this.enableToken) this.enabling = false;
    }
  }

  private async requestMicrophone(): Promise<MediaStream> {
    const media = navigator.mediaDevices;
    try {
      return await media.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      // Some drivers reject the optional processing flags as a hard
      // constraint. Retry with the plain default microphone.
      if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError' || name === 'TypeError') {
        return await media.getUserMedia({ audio: true, video: false });
      }
      throw error;
    }
  }

  disable(): void {
    if (this.destroyed) return;
    this.enableToken += 1;
    this.enabling = false;
    const hadStream = this.state === 'active' || this.state === 'requesting' || this.presenceSent !== null;
    if (hadStream) {
      this.sendPresenceDirect(true, false);
    }
    this.teardownPipeline();
    this.muted = false;
    this.pttHeld = false;
    this.setState(this.settingEnabled ? 'idle' : 'disabled', null);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.enableToken += 1;
    this.enabling = false;
    if (this.presenceSent !== null) this.sendPresenceDirect(true, false);
    this.teardownPipeline(true);
    this.desiredPeers.clear();
    this.destroyed = true;
    this.callbacksSuppressed = true;
  }

  private callbacksSuppressed = false;

  // ---------- Signalling ----------

  async handleSignal(from: string, data: unknown): Promise<void> {
    if (this.destroyed || typeof from !== 'string' || from.length === 0 || from === this.selfId) return;
    if (!this.desiredPeers.has(from)) return;
    const wire = parseWire(data);
    if (!wire) return;
    if (this.state !== 'active' || !this.outboundTrack) {
      // Offers and ICE can arrive while this panel is still mounting (for
      // example right after a lobby switches to a match) or while the mic
      // prompt is open. Keep them in arrival order and process them as soon
      // as enable() has a track to answer with instead of dropping the
      // handshake.
      this.queuePendingSignal(from, wire);
      return;
    }

    const rec = this.peers.get(from) ?? this.ensurePeer(from);
    if (!rec) return;
    return this.enqueuePeerOp(rec, () => this.processWire(rec, wire));
  }

  private queuePendingSignal(from: string, wire: WireMessage): void {
    const queue = this.pendingSignals.get(from) ?? [];
    if (queue.length >= MAX_PENDING_SIGNALS) {
      const iceIndex = queue.findIndex((item) => item.kind === 'ice');
      if (iceIndex >= 0) queue.splice(iceIndex, 1);
      else queue.shift();
    }
    queue.push(wire);
    this.pendingSignals.set(from, queue);
  }

  private async flushPendingSignals(): Promise<void> {
    if (this.pendingSignals.size === 0) return;
    const queued = Array.from(this.pendingSignals.entries());
    this.pendingSignals.clear();
    const tasks: Promise<void>[] = [];
    for (const [from, wires] of queued) {
      if (this.destroyed || this.state !== 'active' || !this.outboundTrack) return;
      if (!this.desiredPeers.has(from)) continue;
      for (const wire of wires) {
        tasks.push(
          this.handleSignal(from, wire).catch(() => {
            // Per-peer signalling errors are logged by enqueuePeerOp.
          }),
        );
      }
    }
    await Promise.all(tasks);
  }

  private enqueuePeerOp(rec: PeerRecord, op: () => Promise<void>): Promise<void> {
    // Every remote description, answer and local offer for one peer runs in
    // order. Without this, a remote offer can move the connection out of
    // "stable" while createOffer()/setLocalDescription() is in flight, which
    // throws InvalidStateError and leaves both sides waiting forever.
    const run = rec.opChain.then(async () => {
      if (rec.closed || this.destroyed) return;
      try {
        await op();
      } catch (error) {
        if (!rec.closed && !this.destroyed) {
          console.warn('[voice] signalling error with peer', rec.id, error);
        }
      }
    });
    rec.opChain = run.catch(() => undefined);
    return run;
  }

  private async processWire(rec: PeerRecord, wire: WireMessage): Promise<void> {
    if (rec.closed || this.destroyed) return;
    const pc = rec.pc;

    if (wire.kind === 'ice') {
      const candidate = wire.candidate;
      if (!pc.remoteDescription || !pc.remoteDescription.type) {
        if (rec.pendingCandidates.length < MAX_PENDING_CANDIDATES) {
          rec.pendingCandidates.push(candidate);
        }
        return;
      }
      try {
        await pc.addIceCandidate(candidate);
      } catch {
        // Candidates can fail after a rollback; the next offer or candidate recovers.
      }
      return;
    }

    const description = wire.sdp;
    if (description.type === 'answer') {
      // Only a pending local offer can take an answer. A late or duplicate
      // answer (for example the answer to a retransmitted offer) is harmless
      // and must not throw "Called in wrong state: stable".
      if (pc.signalingState !== 'have-local-offer') return;
      rec.isSettingRemoteAnswerPending = true;
      try {
        await pc.setRemoteDescription(description);
      } finally {
        rec.isSettingRemoteAnswerPending = false;
      }
      if (rec.closed) return;
      // The remote side is now in the negotiation, so a stalled ICE check
      // should fail visibly and restart instead of waiting forever. A peer
      // who has not turned voice on yet never reaches this point.
      this.armConnectWatchdog(rec);
      await this.flushPendingCandidates(rec);
      return;
    }

    // Remote offer.
    rec.ignoreOffer = false;
    const collision = rec.makingOffer || pc.signalingState !== 'stable';
    if (collision && !rec.polite) {
      // The impolite peer wins glare. Re-send our pending offer so the polite
      // peer can roll back and answer even if the first copy arrived early.
      const now = Date.now();
      const pending = pc.localDescription;
      if (pending && pending.type === 'offer' && now - rec.lastResentAt > 400) {
        rec.lastResentAt = now;
        this.sendWire(rec.id, {
          __umbraVoice: WIRE_VERSION,
          kind: 'offer',
          sdp: { type: pending.type, sdp: pending.sdp },
        });
      }
      rec.ignoreOffer = true;
      return;
    }
    if (collision && rec.polite) {
      // Polite peer rolls its own offer back and accepts the remote one.
      try {
        await pc.setLocalDescription({ type: 'rollback' });
      } catch {
        // Older engines without rollback cannot recover from glare; the next
        // offer or ICE restart tries again.
        return;
      }
    }

    await pc.setRemoteDescription(description);
    if (rec.closed) return;
    this.armConnectWatchdog(rec);
    await this.flushPendingCandidates(rec);
    if (pc.signalingState !== 'have-remote-offer') return;
    const answer = await pc.createAnswer();
    if (rec.closed) return;
    if (pc.signalingState !== 'have-remote-offer') return;
    await pc.setLocalDescription(answer);
    if (rec.closed) return;
    const local = pc.localDescription;
    if (local) {
      this.sendWire(rec.id, {
        __umbraVoice: WIRE_VERSION,
        kind: 'answer',
        sdp: { type: local.type, sdp: local.sdp },
      });
    }
  }

  private async flushPendingCandidates(rec: PeerRecord): Promise<void> {
    const queued = rec.pendingCandidates.splice(0);
    for (const candidate of queued) {
      if (rec.closed) return;
      try {
        await rec.pc.addIceCandidate(candidate);
      } catch {
        // A stale candidate is harmless.
      }
    }
  }

  // ---------- Peer management ----------

  private ensurePeer(peerId: string): PeerRecord | null {
    if (this.destroyed || peerId === this.selfId) return null;
    const existing = this.peers.get(peerId);
    if (existing) return existing;

    const PeerCtor = getPeerConnectionCtor();
    if (!PeerCtor) return null;

    let pc: RTCPeerConnection;
    try {
      pc = new PeerCtor({ iceServers: buildIceServers(this.iceServers) });
    } catch (error) {
      console.warn('[voice] could not create peer connection', error);
      return null;
    }

    const rec: PeerRecord = {
      id: peerId,
      pc,
      polite: this.selfId < peerId,
      makingOffer: false,
      ignoreOffer: false,
      isSettingRemoteAnswerPending: false,
      pendingCandidates: [],
      status: 'connecting',
      remoteStream: new MediaStream(),
      remoteSource: null,
      remoteGain: null,
      attached: false,
      closed: false,
      restartTimer: null,
      connectTimer: null,
      restartCount: 0,
      lastResentAt: 0,
      opChain: Promise.resolve(),
    };

    pc.onicecandidate = (event) => {
      if (rec.closed || !event.candidate) return;
      this.sendWire(peerId, {
        __umbraVoice: WIRE_VERSION,
        kind: 'ice',
        candidate: toCandidateInit(event.candidate),
      });
    };

    pc.onnegotiationneeded = () => {
      void this.negotiate(rec);
    };

    pc.onconnectionstatechange = () => {
      this.updatePeerStatus(rec);
    };

    pc.oniceconnectionstatechange = () => {
      this.updatePeerStatus(rec, pc.iceConnectionState === 'failed');
    };

    pc.ontrack = (event) => {
      this.handleRemoteTrack(rec, event);
    };

    this.peers.set(peerId, rec);

    if (this.outboundTrack) {
      try {
        const stream = this.outboundStream ?? new MediaStream([this.outboundTrack]);
        pc.addTrack(this.outboundTrack, stream);
      } catch (error) {
        console.warn('[voice] could not add microphone track to peer', error);
      }
    }

    this.emitPeers();
    return rec;
  }

  private negotiate(rec: PeerRecord): Promise<void> {
    return this.enqueuePeerOp(rec, () => this.runNegotiation(rec));
  }

  private async runNegotiation(rec: PeerRecord): Promise<void> {
    if (rec.closed || this.destroyed) return;
    const pc = rec.pc;
    // A remote offer is being answered, or our own offer is still waiting for
    // an answer. Starting another offer here would only cause glare.
    if (pc.signalingState !== 'stable') return;
    rec.makingOffer = true;
    try {
      const offer = await pc.createOffer();
      if (rec.closed || this.destroyed) return;
      if (pc.signalingState !== 'stable') return;
      await pc.setLocalDescription(offer);
      if (rec.closed || this.destroyed) return;
      const local = pc.localDescription;
      if (local) {
        this.sendWire(rec.id, {
          __umbraVoice: WIRE_VERSION,
          kind: 'offer',
          sdp: { type: local.type, sdp: local.sdp },
        });
      }
    } catch (error) {
      if (!rec.closed && !this.destroyed) {
        console.warn('[voice] negotiation failed for peer', rec.id, error);
      }
    } finally {
      rec.makingOffer = false;
    }
  }

  private handleRemoteTrack(rec: PeerRecord, event: RTCTrackEvent): void {
    if (rec.closed || this.destroyed) return;
    let stream = event.streams && event.streams[0] ? event.streams[0] : null;
    if (!stream) {
      stream = new MediaStream();
      stream.addTrack(event.track);
    }
    rec.remoteStream = stream;

    if (!rec.attached) {
      rec.attached = true;
      this.attachRemoteAudio(rec);
    }

    event.track.addEventListener('ended', () => {
      if (!rec.closed) this.detachRemoteAudio(rec);
    });
  }

  private attachRemoteAudio(rec: PeerRecord): void {
    const ctx = this.audioCtx;
    if (!ctx || ctx.state === 'closed') return;
    if (rec.remoteSource) return;
    try {
      const source = ctx.createMediaStreamSource(rec.remoteStream);
      const gain = ctx.createGain();
      gain.gain.value = this.outputGainFor(rec.id);
      source.connect(gain);
      gain.connect(ctx.destination);
      rec.remoteSource = source;
      rec.remoteGain = gain;
      nudgeResume(ctx);
    } catch (error) {
      rec.attached = false;
      console.warn('[voice] could not attach remote audio', error);
    }
  }

  private detachRemoteAudio(rec: PeerRecord): void {
    try {
      rec.remoteSource?.disconnect();
    } catch {
      // Already disconnected.
    }
    try {
      rec.remoteGain?.disconnect();
    } catch {
      // Already disconnected.
    }
    rec.remoteSource = null;
    rec.remoteGain = null;
    rec.attached = false;
  }

  private updatePeerStatus(rec: PeerRecord, forceFailed = false): void {
    if (rec.closed || this.destroyed) return;
    const pc = rec.pc;
    let next: PeerStatus;
    if (forceFailed || pc.connectionState === 'failed' || pc.iceConnectionState === 'failed') {
      next = 'failed';
    } else if (
      pc.connectionState === 'connected' ||
      pc.iceConnectionState === 'connected' ||
      pc.iceConnectionState === 'completed'
    ) {
      next = 'connected';
    } else {
      next = 'connecting';
    }

    if (next !== rec.status) {
      rec.status = next;
      this.emitPeers();
    }

    if (next === 'connected') {
      this.clearConnectWatchdog(rec);
      rec.restartCount = 0;
      if (rec.restartTimer) {
        clearTimeout(rec.restartTimer);
        rec.restartTimer = null;
      }
      return;
    }

    if (next === 'failed') this.scheduleIceRestart(rec);
  }

  private armConnectWatchdog(rec: PeerRecord): void {
    this.clearConnectWatchdog(rec);
    rec.connectTimer = setTimeout(() => {
      rec.connectTimer = null;
      if (rec.closed || this.destroyed) return;
      if (rec.status === 'connected' || rec.pc.connectionState === 'connected') return;
      // ICE can sit in "checking" forever without firing a failed event when
      // UDP is blocked. Treat that as a failure so the UI says so and ICE
      // restarts instead of looking connected with no audio.
      this.updatePeerStatus(rec, true);
    }, CONNECT_WATCHDOG_MS);
  }

  private clearConnectWatchdog(rec: PeerRecord): void {
    if (!rec.connectTimer) return;
    clearTimeout(rec.connectTimer);
    rec.connectTimer = null;
  }

  private scheduleIceRestart(rec: PeerRecord): void {
    if (rec.closed || this.destroyed || rec.restartTimer || rec.restartCount >= MAX_RESTARTS) return;
    const attempt = rec.restartCount;
    rec.restartTimer = setTimeout(() => {
      rec.restartTimer = null;
      if (rec.closed || this.destroyed) return;
      if (rec.pc.connectionState === 'connected') return;
      rec.restartCount = attempt + 1;
      try {
        rec.pc.restartIce();
        rec.status = 'connecting';
        this.emitPeers();
        this.armConnectWatchdog(rec);
        // Browsers fire negotiationneeded after restartIce(); ask for a fresh
        // offer explicitly too so a lost offer cannot leave us stuck in
        // have-local-offer. The serialized queue avoids duplicate offers.
        void this.negotiate(rec);
      } catch {
        // Keep the failed status if ICE restart is unavailable.
      }
    }, 1500);
  }

  private removePeer(peerId: string, silent = false): void {
    const rec = this.peers.get(peerId);
    if (!rec) return;
    this.cleanupPeer(rec);
    this.peers.delete(peerId);
    if (!silent) this.emitPeers();
  }

  private cleanupPeer(rec: PeerRecord): void {
    rec.closed = true;
    if (rec.restartTimer) {
      clearTimeout(rec.restartTimer);
      rec.restartTimer = null;
    }
    this.clearConnectWatchdog(rec);
    rec.pc.onicecandidate = null;
    rec.pc.onnegotiationneeded = null;
    rec.pc.onconnectionstatechange = null;
    rec.pc.oniceconnectionstatechange = null;
    rec.pc.ontrack = null;
    this.detachRemoteAudio(rec);
    try {
      rec.pc.close();
    } catch {
      // Already closed.
    }
  }

  // ---------- Local audio pipeline ----------

  private isLive(): boolean {
    return (
      this.state === 'active' &&
      !this.muted &&
      (!this.pttEnabled || this.pttHeld) &&
      this.outboundTrack !== null
    );
  }

  private updateTrackState(): void {
    const live = this.isLive();
    // Raw tracks stay enabled so the local voice-activity analyser can read
    // them, while the outbound gain + destination track enforce mute / PTT.
    for (const track of this.rawTracks) {
      track.enabled = true;
    }
    if (this.outboundTrack) this.outboundTrack.enabled = live;
    if (this.localGain && this.audioCtx) {
      const target = live ? this.micGain : 0;
      try {
        this.localGain.gain.setTargetAtTime(target, this.audioCtx.currentTime, 0.015);
      } catch {
        this.localGain.gain.value = target;
      }
    }
    if (!live) {
      this.lastVoiceAt = 0;
      this.setSpeaking(false);
    }
  }

  private startVad(): void {
    if (this.vadTimer) {
      clearInterval(this.vadTimer);
      this.vadTimer = null;
    }
    this.vadTimer = setInterval(() => {
      if (this.state !== 'active' || !this.analyser || !this.vadData) return;
      const live = this.isLive();
      let instant = false;
      if (live) {
        try {
          this.analyser.getFloatTimeDomainData(this.vadData);
          let sum = 0;
          for (let i = 0; i < this.vadData.length; i++) {
            const sample = this.vadData[i];
            sum += sample * sample;
          }
          const rms = Math.sqrt(sum / this.vadData.length);
          instant = rms >= VAD_THRESHOLD;
        } catch {
          instant = false;
        }
      }
      const now = Date.now();
      if (instant) this.lastVoiceAt = now;
      const next = live && (instant || now - this.lastVoiceAt < VAD_HANGOVER_MS);
      this.setSpeaking(next);
    }, VAD_INTERVAL_MS);
  }

  private setSpeaking(next: boolean): void {
    if (this.speaking === next) return;
    this.speaking = next;
    if (!this.destroyed) {
      try {
        this.options.onSpeaking?.(next);
      } catch {
        // UI callback errors must not affect audio.
      }
      this.emitPresence();
    }
  }

  private emitPresence(force = false): void {
    if (this.destroyed || this.state !== 'active') return;
    const muted = this.muted;
    const speaking = this.speaking && !muted && this.isLive();
    const sent = this.presenceSent;
    if (!force && sent && sent.muted === muted && sent.speaking === speaking) return;
    this.presenceSent = { muted, speaking };
    try {
      this.options.sendPresence(muted, speaking);
    } catch {
      // Transport errors are handled by the socket layer.
    }
  }

  private sendPresenceDirect(muted: boolean, speaking: boolean): void {
    this.presenceSent = { muted, speaking };
    try {
      this.options.sendPresence(muted, speaking);
    } catch {
      // Ignore transport errors while tearing down.
    }
  }

  private sendWire(to: string, message: WireMessage): void {
    if (this.destroyed) return;
    try {
      this.options.sendSignal(to, message);
    } catch {
      // Socket errors are handled elsewhere; retries happen on next negotiate.
    }
  }

  // ---------- Engine teardown ----------

  private teardownPipeline(silent = false): void {
    if (this.vadTimer) {
      clearInterval(this.vadTimer);
      this.vadTimer = null;
    }
    this.detachKeyListeners();
    this.detachFocusAndInteractionListeners();

    for (const rec of Array.from(this.peers.values())) {
      this.cleanupPeer(rec);
    }
    this.peers.clear();
    this.pendingSignals.clear();

    try {
      this.localSource?.disconnect();
    } catch {
      // Ignore.
    }
    try {
      this.localGain?.disconnect();
    } catch {
      // Ignore.
    }
    try {
      this.analyser?.disconnect();
    } catch {
      // Ignore.
    }
    try {
      this.localDest?.disconnect();
    } catch {
      // Ignore.
    }

    for (const track of this.rawTracks) {
      try {
        track.stop();
      } catch {
        // Ignore.
      }
    }
    if (this.rawStream) {
      try {
        this.rawStream.getTracks().forEach((t) => t.stop());
      } catch {
        // Ignore.
      }
    }
    if (this.outboundTrack) {
      try {
        this.outboundTrack.stop();
      } catch {
        // Ignore.
      }
    }

    const ctx = this.audioCtx;
    this.audioCtx = null;
    this.rawStream = null;
    this.rawTracks = [];
    this.outboundStream = null;
    this.outboundTrack = null;
    this.localSource = null;
    this.localGain = null;
    this.localDest = null;
    this.analyser = null;
    this.vadData = null;
    this.lastVoiceAt = 0;
    this.presenceSent = null;
    if (ctx) void this.closeContext(ctx);

    this.speaking = false;
    if (!silent && !this.destroyed) {
      try {
        this.options.onSpeaking?.(false);
      } catch {
        // Ignore.
      }
      this.emitPeers();
    }
  }

  private async closeContext(ctx: AudioContext): Promise<void> {
    try {
      if (ctx.state !== 'closed') await ctx.close();
    } catch {
      // Ignore close errors.
    }
  }

  private setState(state: VoiceState, error: string | null): void {
    this.state = state;
    this.error = error;
    if (!this.destroyed && !this.callbacksSuppressed) {
      try {
        this.options.onState?.(state, error);
      } catch {
        // Ignore UI callback errors.
      }
    }
  }

  private emitPeers(): void {
    if (this.destroyed || this.callbacksSuppressed) return;
    try {
      this.options.onPeers?.(this.getPeerStates());
    } catch {
      // Ignore UI callback errors.
    }
  }

  // ---------- Push-to-talk + autoplay helpers ----------

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.pttEnabled || this.state !== 'active') return;
    if (!this.matchesPttKey(event)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isTypingTarget(event.target)) return;
    if (event.repeat) {
      if (this.pttHeld) event.preventDefault();
      return;
    }
    event.preventDefault();
    if (this.pttHeld) return;
    this.pttHeld = true;
    this.updateTrackState();
    this.emitPresence();
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (!this.pttEnabled) return;
    if (!this.matchesPttKey(event)) return;
    if (!this.pttHeld) return;
    this.pttHeld = false;
    if (this.state === 'active') {
      this.updateTrackState();
      this.emitPresence();
    }
  };

  private readonly onWindowBlur = (): void => {
    if (!this.pttHeld) return;
    this.pttHeld = false;
    if (this.state === 'active') {
      this.updateTrackState();
      this.emitPresence();
    }
  };

  private readonly onInteraction = (): void => {
    const ctx = this.audioCtx;
    if (ctx && (ctx.state as string) !== 'running' && (ctx.state as string) !== 'closed' && this.state === 'active') {
      nudgeResume(ctx);
    }
  };

  private attachKeyListeners(): void {
    if (this.keyListenersAttached || typeof window === 'undefined') return;
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('keyup', this.onKeyUp, true);
    this.keyListenersAttached = true;
  }

  private detachKeyListeners(): void {
    if (!this.keyListenersAttached || typeof window === 'undefined') return;
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('keyup', this.onKeyUp, true);
    this.keyListenersAttached = false;
  }

  private attachFocusAndInteractionListeners(): void {
    if (typeof window === 'undefined') return;
    if (!this.focusListenerAttached) {
      window.addEventListener('blur', this.onWindowBlur);
      this.focusListenerAttached = true;
    }
    if (!this.interactionListenerAttached) {
      window.addEventListener('pointerdown', this.onInteraction, true);
      window.addEventListener('keydown', this.onInteraction, true);
      window.addEventListener('click', this.onInteraction, true);
      this.interactionListenerAttached = true;
    }
  }

  private detachFocusAndInteractionListeners(): void {
    if (typeof window === 'undefined') return;
    if (this.focusListenerAttached) {
      window.removeEventListener('blur', this.onWindowBlur);
      this.focusListenerAttached = false;
    }
    if (this.interactionListenerAttached) {
      window.removeEventListener('pointerdown', this.onInteraction, true);
      window.removeEventListener('keydown', this.onInteraction, true);
      window.removeEventListener('click', this.onInteraction, true);
      this.interactionListenerAttached = false;
    }
  }
}

function toCandidateInit(candidate: RTCIceCandidate): RTCIceCandidateInit {
  try {
    const json = candidate.toJSON();
    return {
      candidate: json.candidate ?? candidate.candidate,
      sdpMid: json.sdpMid ?? candidate.sdpMid ?? null,
      sdpMLineIndex: json.sdpMLineIndex ?? candidate.sdpMLineIndex ?? null,
      usernameFragment: json.usernameFragment ?? candidate.usernameFragment ?? null,
    };
  } catch {
    return {
      candidate: candidate.candidate,
      sdpMid: candidate.sdpMid ?? null,
      sdpMLineIndex: candidate.sdpMLineIndex ?? null,
      usernameFragment: candidate.usernameFragment ?? null,
    };
  }
}
