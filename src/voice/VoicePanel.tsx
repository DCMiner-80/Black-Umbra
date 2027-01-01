import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  Headphones,
  Loader2,
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  Volume2,
  WifiOff,
} from 'lucide-react';
import { DEFAULT_KEYBINDS, type GameSettings, type Team, type VoicePresence } from '../../shared/types';
import {
  VoiceClient,
  isEmbeddedFrame,
  microphoneBlockedByPolicy,
  type PeerStatus,
  type VoiceState,
} from './VoiceClient';
import type { VoiceSignalBus } from './signalBus';
import '../styles/voice.css';

export interface VoicePanelMember {
  id: string;
  name: string;
  color?: string;
  isBot: boolean;
  team?: Team;
  connected?: boolean;
}

export interface VoicePanelProps {
  selfId: string;
  members: VoicePanelMember[];
  settings: GameSettings;
  /** Player ids muted locally by this user. Their remote audio gain is set to zero. */
  mutedIds?: string[];
  remotePresence: Record<string, VoicePresence>;
  sendSignal: (to: string, data: unknown) => void;
  sendPresence: (muted: boolean, speaking: boolean) => void;
  signalBus: VoiceSignalBus;
  /** TURN relay servers from the game server. VoiceClient adds the STUN defaults. */
  iceServers?: RTCIceServer[];
  compact?: boolean;
  className?: string;
  /** Start voice automatically when the user already enabled it for this session. */
  autoEnable?: boolean;
  /** Reports when voice becomes active or the user turns it off. */
  onVoiceActiveChange?: (active: boolean) => void;
}

type StatusKind = 'speak' | 'muted' | 'listening' | 'connecting' | 'offline' | 'error';

interface MemberStatus {
  label: string;
  kind: StatusKind;
  speaking: boolean;
  muted: boolean;
  offline: boolean;
  error: boolean;
}

const FALLBACK_COLOR = '#62e8ff';
const EMPTY_MUTED_IDS: string[] = [];
const EMPTY_ICE_SERVERS: RTCIceServer[] = [];

function openInOwnTab(): void {
  try {
    window.open(window.location.href, '_blank', 'noopener');
  } catch {
    // A pop-up blocker can refuse; the error text still explains what to do.
  }
}

function initialOf(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  return trimmed.charAt(0).toUpperCase();
}

function pttKeyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3).toUpperCase();
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'SHIFT';
  if (code === 'Space') return 'SPACE';
  if (code === 'Tab') return 'TAB';
  if (code === 'ControlLeft' || code === 'ControlRight') return 'CTRL';
  if (code === 'AltLeft' || code === 'AltRight') return 'ALT';
  return code.replace(/(Left|Right)$/, '').toUpperCase();
}

function peerKeyOf(members: VoicePanelMember[], selfId: string): string {
  const ids = new Set<string>();
  for (const member of members) {
    if (member.isBot || !member.id || member.id === selfId) continue;
    if (member.connected === false) continue;
    ids.add(member.id);
  }
  return Array.from(ids).sort().join('|');
}

export function VoicePanel({
  selfId,
  members,
  settings,
  mutedIds = EMPTY_MUTED_IDS,
  remotePresence,
  sendSignal,
  sendPresence,
  signalBus,
  iceServers = EMPTY_ICE_SERVERS,
  compact = false,
  className,
  autoEnable = false,
  onVoiceActiveChange,
}: VoicePanelProps) {
  const [state, setState] = useState<VoiceState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [peerStates, setPeerStates] = useState<Record<string, PeerStatus>>({});

  const clientRef = useRef<VoiceClient | null>(null);
  const autoTriedRef = useRef(false);
  const onVoiceActiveChangeRef = useRef(onVoiceActiveChange);
  onVoiceActiveChangeRef.current = onVoiceActiveChange;

  // Callbacks and settings are kept in refs so changing prop identities never
  // tears down active peer connections.
  const sendSignalRef = useRef(sendSignal);
  const sendPresenceRef = useRef(sendPresence);
  const settingsRef = useRef(settings);
  const membersRef = useRef(members);
  const mutedIdsRef = useRef(mutedIds);
  const iceServersRef = useRef(iceServers);
  sendSignalRef.current = sendSignal;
  sendPresenceRef.current = sendPresence;
  settingsRef.current = settings;
  membersRef.current = members;
  mutedIdsRef.current = mutedIds;
  iceServersRef.current = iceServers;

  // Build the authoritative client for this connection id / signal bus.
  useEffect(() => {
    const client = new VoiceClient({
      selfId,
      sendSignal: (to, data) => sendSignalRef.current(to, data),
      sendPresence: (mutedNow, speakingNow) => sendPresenceRef.current(mutedNow, speakingNow),
      onState: (nextState, nextError) => {
        setState(nextState);
        setError(nextError);
        if (nextState !== 'active') {
          setSpeaking(false);
          setPeerStates({});
        }
      },
      onSpeaking: (nextSpeaking) => setSpeaking(nextSpeaking),
      onPeers: (nextPeers) => setPeerStates(nextPeers),
      iceServers: iceServersRef.current,
    });

    clientRef.current = client;
    autoTriedRef.current = false;
    client.setSettingEnabled(settingsRef.current.voiceEnabled);
    client.setPushToTalk(settingsRef.current.pushToTalk);
    client.setPushToTalkKey(settingsRef.current.keybinds?.voice ?? DEFAULT_KEYBINDS.voice);
    client.setMutedPeers(mutedIdsRef.current);
    client.setGain(settingsRef.current.micGain);
    client.setOutputVolume(settingsRef.current.voiceVolume);

    setState(client.getState());
    setError(client.getError());
    setMuted(client.isMuted());
    setSpeaking(false);
    setPeerStates({});

    // Register the known peers before replaying buffered signals so that
    // early offers and ICE candidates are not dropped.
    const initialPeerKey = peerKeyOf(membersRef.current, selfId);
    client.setPeers(initialPeerKey ? initialPeerKey.split('|') : []);

    const unsubscribe = signalBus.subscribe((from, data) => {
      void client.handleSignal(from, data);
    });

    return () => {
      unsubscribe();
      if (clientRef.current === client) clientRef.current = null;
      client.destroy();
    };
  }, [selfId, signalBus]);

  // Apply TURN relay settings when they arrive or change.
  useEffect(() => {
    clientRef.current?.setIceServers(iceServers);
  }, [iceServers]);

  // Reconcile peer connections when the human squad roster changes.
  const peerKey = useMemo(() => peerKeyOf(members, selfId), [members, selfId]);

  useEffect(() => {
    const ids = peerKey ? peerKey.split('|') : [];
    clientRef.current?.setPeers(ids);
  }, [peerKey]);

  // Live audio settings and voice enable/disable switch.
  const pttKey = settings.keybinds?.voice ?? DEFAULT_KEYBINDS.voice;
  useEffect(() => {
    const client = clientRef.current;
    if (!client) return;
    client.setSettingEnabled(settings.voiceEnabled);
    client.setPushToTalk(settings.pushToTalk);
    client.setPushToTalkKey(pttKey);
    client.setGain(settings.micGain);
    client.setOutputVolume(settings.voiceVolume);
    if (!settings.voiceEnabled) {
      setMuted(false);
      setSpeaking(false);
    }
  }, [settings.voiceEnabled, settings.pushToTalk, settings.micGain, settings.voiceVolume, pttKey]);

  // Apply local per-player mute changes to remote audio gains live.
  useEffect(() => {
    clientRef.current?.setMutedPeers(mutedIds);
  }, [mutedIds]);

  // Keep voice on when the panel remounts (lobby to match, match to lobby).
  useEffect(() => {
    if (!autoEnable || autoTriedRef.current) return;
    if (!settings.voiceEnabled || state !== 'idle') return;
    const client = clientRef.current;
    if (!client) return;
    autoTriedRef.current = true;
    setError(null);
    void client.enable();
  }, [autoEnable, settings.voiceEnabled, state]);

  // Tell the parent when the mic is live so the next panel can auto-start.
  useEffect(() => {
    if (state === 'active') onVoiceActiveChangeRef.current?.(true);
  }, [state]);

  // Humans in the squad, including a synthetic self row if the parent list is late.
  const humans = useMemo<VoicePanelMember[]>(() => {
    const list = members.filter((m) => !m.isBot);
    if (selfId && !list.some((m) => m.id === selfId)) {
      return [{ id: selfId, name: 'YOU', color: FALLBACK_COLOR, isBot: false, connected: true }, ...list];
    }
    return list;
  }, [members, selfId]);

  const voiceOff = !settings.voiceEnabled || state === 'disabled';
  const voiceLive = state === 'active' && settings.voiceEnabled;
  const pttLabel = pttKeyLabel(pttKey);
  // Embedded pages (such as the Freebuff community page) and documents whose
  // permissions policy blocks the microphone need an early, visible way out.
  const embeddedFrame = isEmbeddedFrame();
  const micPolicyBlocked = microphoneBlockedByPolicy();
  const frameLimitsVoice = embeddedFrame || micPolicyBlocked;
  const frameBlockedHint = embeddedFrame
    ? 'This embedded window may block the microphone. Open the game in its own browser tab for voice.'
    : 'This page policy blocks the microphone. Open the game in its own browser tab for voice.';
  // Only permission, security and policy failures should push the new-tab action first.
  // Missing or busy microphones keep the error text and retry as the main action.
  const openTabFirstOnError =
    frameLimitsVoice && Boolean(error) && /permission|blocked|denied|embedded|policy|not allowed|security|own browser tab/i.test(error ?? '');

  const statusFor = (member: VoicePanelMember): MemberStatus => {
    const isSelf = member.id === selfId;
    if (isSelf) {
      if (voiceOff) {
        return { label: 'Voice off', kind: 'offline', speaking: false, muted: false, offline: true, error: false };
      }
      if (state === 'requesting') {
        return { label: 'Requesting mic…', kind: 'connecting', speaking: false, muted: false, offline: false, error: false };
      }
      if (state === 'error') {
        return { label: 'Microphone error', kind: 'error', speaking: false, muted: false, offline: false, error: true };
      }
      if (state !== 'active') {
        return { label: 'Voice off', kind: 'offline', speaking: false, muted: false, offline: true, error: false };
      }
      if (speaking && !muted) {
        return { label: 'Speaking…', kind: 'speak', speaking: true, muted: false, offline: false, error: false };
      }
      if (muted) {
        return { label: 'Muted', kind: 'muted', speaking: false, muted: true, offline: false, error: false };
      }
      return {
        label: settings.pushToTalk ? `Hold ${pttLabel} to talk` : 'Listening',
        kind: 'listening',
        speaking: false,
        muted: false,
        offline: false,
        error: false,
      };
    }

    if (member.connected === false) {
      return { label: 'Offline', kind: 'offline', speaking: false, muted: false, offline: true, error: false };
    }
    if (mutedIds.includes(member.id)) {
      return { label: 'Muted by you', kind: 'muted', speaking: false, muted: true, offline: false, error: false };
    }

    const presence = remotePresence[member.id];
    const peer = peerStates[member.id];

    if (!voiceLive) {
      return {
        label: state === 'requesting' ? 'Waiting for voice…' : 'Voice off',
        kind: 'offline',
        speaking: false,
        muted: Boolean(presence?.muted),
        offline: true,
        error: false,
      };
    }

    if (presence?.muted) {
      return { label: 'Muted', kind: 'muted', speaking: false, muted: true, offline: false, error: false };
    }
    if (peer === 'failed') {
      return { label: 'Connection failed', kind: 'error', speaking: false, muted: false, offline: false, error: true };
    }
    if (presence?.speaking) {
      return { label: 'Speaking…', kind: 'speak', speaking: true, muted: false, offline: false, error: false };
    }
    if (peer === 'connected') {
      return { label: 'Listening', kind: 'listening', speaking: false, muted: false, offline: false, error: false };
    }
    if (peer === undefined) {
      return { label: 'Voice off', kind: 'offline', speaking: false, muted: false, offline: true, error: false };
    }
    return { label: 'Connecting…', kind: 'connecting', speaking: false, muted: false, offline: false, error: false };
  };

  const handleEnable = (): void => {
    const client = clientRef.current;
    if (!client || !settings.voiceEnabled) return;
    if (state === 'active' || state === 'requesting') return;
    setError(null);
    void client.enable();
  };

  const handleToggleMute = (): void => {
    const client = clientRef.current;
    if (!client || !client.isActive()) return;
    const next = client.toggleMuted();
    setMuted(next);
  };

  const handleDisable = (): void => {
    const client = clientRef.current;
    if (!client) return;
    onVoiceActiveChangeRef.current?.(false);
    client.disable();
    setMuted(false);
    setSpeaking(false);
    setPeerStates({});
  };

  const handleMicButton = (): void => {
    if (state === 'active') {
      handleToggleMute();
      return;
    }
    if (state === 'requesting' || voiceOff) return;
    handleEnable();
  };

  const peers = humans.filter((m) => m.id !== selfId && m.connected !== false);
  const linkedCount = humans.filter((m) => {
    if (m.id === selfId) return voiceLive;
    if (!voiceLive) return false;
    const st = statusFor(m);
    return st.kind === 'speak' || st.kind === 'listening' || st.kind === 'muted' || (peerStates[m.id] === 'connected' && !st.offline);
  }).length;
  const linkLabel = voiceOff
    ? 'COMMS OFF'
    : state === 'requesting'
      ? 'CONNECTING'
      : state === 'active'
        ? `${linkedCount} / ${humans.length} LINKED`
        : state === 'error'
          ? 'MIC OFFLINE'
          : 'STANDBY';
  const linkTone = voiceOff || state === 'error' ? 'off' : state === 'active' ? 'on' : 'wait';

  const rootClass = [
    'voice-panel',
    compact ? 'voice-panel--compact' : 'voice-panel--full',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  if (compact) {
    const micTone =
      state === 'active'
        ? muted
          ? 'muted'
          : speaking
            ? 'speaking'
            : 'live'
        : state === 'requesting'
          ? 'wait'
          : state === 'error'
            ? 'error'
            : voiceOff
              ? 'off'
              : 'idle';

    const micTitle =
      state === 'active'
        ? muted
          ? 'Unmute microphone'
          : 'Mute microphone'
        : state === 'requesting'
          ? 'Requesting microphone…'
                  : state === 'error'
          ? (error ?? 'Microphone error. Click to retry.')
          : voiceOff
            ? 'Voice chat is disabled in Settings'
            : frameLimitsVoice
              ? `Enable voice chat (${frameBlockedHint})`
              : 'Enable voice chat';

    return (
      <div className={rootClass} data-voice-state={state} data-embedded={embeddedFrame ? 'true' : 'false'}>
        <button
          type="button"
          className={`voice-mic-btn voice-mic-btn--${micTone}`}
          onClick={handleMicButton}
          disabled={state === 'requesting' || voiceOff}
          aria-label={micTitle}
          aria-pressed={state === 'active' ? muted : undefined}
          title={micTitle}
        >
          {state === 'requesting' ? (
            <Loader2 size={17} className="voice-spin" aria-hidden="true" />
          ) : state === 'active' ? (
            muted ? (
              <MicOff size={17} aria-hidden="true" />
            ) : (
              <Mic size={17} aria-hidden="true" />
            )
          ) : state === 'error' ? (
            <AlertTriangle size={17} aria-hidden="true" />
          ) : (
            <Mic size={17} aria-hidden="true" />
          )}
          {voiceLive && speaking && !muted ? <span className="voice-mic-pulse" aria-hidden="true" /> : null}
        </button>

        <div className="voice-pill-body">
          {voiceLive ? (
            <div className="voice-pill-peers" aria-label="Squad voice status">
              {peers.length === 0 ? (
                <span className="voice-pill-empty">SOLO COMMS</span>
              ) : (
                peers.map((member) => {
                  const status = statusFor(member);
                  const color = member.color || FALLBACK_COLOR;
                  return (
                    <span
                      key={member.id}
                      className={`voice-chip voice-chip--${status.kind}${status.speaking ? ' is-speaking' : ''}${status.offline ? ' is-offline' : ''}`}
                      style={{ '--vm-color': color } as CSSProperties}
                      title={`${member.name}: ${status.label}`}
                    >
                      <span className="voice-chip-avatar">
                        {initialOf(member.name)}
                        <i className="voice-chip-ring" aria-hidden="true" />
                      </span>
                      {status.speaking ? (
                        <span className="voice-eq voice-eq--xs" aria-hidden="true">
                          <i />
                          <i />
                          <i />
                        </span>
                      ) : status.muted ? (
                        <MicOff size={11} aria-hidden="true" />
                      ) : status.offline ? (
                        <WifiOff size={11} aria-hidden="true" />
                      ) : null}
                      <span className="voice-chip-name">{member.name}</span>
                    </span>
                  );
                })
              )}
            </div>
          ) : state === 'requesting' ? (
            <span className="voice-pill-text">
              <Loader2 size={12} className="voice-spin" aria-hidden="true" /> REQUESTING MIC…
            </span>
          ) : voiceOff ? (
            <span className="voice-pill-text voice-pill-text--off">VOICE OFF</span>
          ) : state === 'error' ? (
            <>
              {error ? (
                <span className="voice-pill-error" role="alert" title={error}>
                  {error}
                </span>
              ) : null}
              {openTabFirstOnError ? (
                <button
                  type="button"
                  className="voice-chip-btn voice-chip-btn--frame"
                  onClick={openInOwnTab}
                  title={error ?? frameBlockedHint}
                  aria-label={`Open the game in its own tab for voice. ${error ?? frameBlockedHint}`}
                >
                  <ExternalLink size={12} aria-hidden="true" /> MIC BLOCKED · OPEN TAB
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="voice-chip-btn voice-chip-btn--error"
                    onClick={handleEnable}
                    title={error ?? 'Microphone error. Click to retry.'}
                    aria-label={`${error ?? 'Microphone error.'} Click to retry.`}
                  >
                    <AlertTriangle size={12} aria-hidden="true" /> MIC ERROR · RETRY
                  </button>
                  {frameLimitsVoice ? (
                    <button
                      type="button"
                      className="voice-chip-btn voice-chip-btn--frame"
                      onClick={openInOwnTab}
                      title={frameBlockedHint}
                      aria-label={`Open in a new tab for voice. ${frameBlockedHint}`}
                    >
                      <ExternalLink size={12} aria-hidden="true" /> OPEN TAB
                    </button>
                  ) : null}
                </>
              )}
            </>
          ) : (
            <button type="button" className="voice-chip-btn voice-chip-btn--enable" onClick={handleEnable}>
              <Mic size={12} aria-hidden="true" /> ENABLE VOICE
            </button>
          )}

          {frameLimitsVoice && state !== 'active' && state !== 'requesting' && state !== 'error' ? (
            <button
              type="button"
              className="voice-chip-btn voice-chip-btn--frame voice-pill-tab"
              onClick={openInOwnTab}
              aria-label={`Open in a new tab for voice. ${frameBlockedHint}`}
              title={frameBlockedHint}
            >
              <ExternalLink size={12} aria-hidden="true" /> VOICE IN NEW TAB
            </button>
          ) : null}

          {voiceLive && settings.pushToTalk ? (
            <span className={`voice-ptt-mini${speaking && !muted ? ' is-on' : ''}`}>
              <kbd>{pttLabel}</kbd>
              {speaking && !muted ? 'TALKING' : 'TALK'}
            </span>
          ) : null}
        </div>

        {voiceLive ? (
          <button
            type="button"
            className="voice-pill-close"
            onClick={handleDisable}
            aria-label="Turn off voice chat"
            title="Turn off voice chat"
          >
            <PhoneOff size={14} aria-hidden="true" />
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <section className={rootClass} aria-label="Voice chat" data-voice-state={state} data-embedded={embeddedFrame ? 'true' : 'false'}>
      <header className="voice-head">
        <div className="voice-head-title">
          <span className="voice-head-icon" aria-hidden="true">
            <Radio size={17} />
          </span>
          <div>
            <span className="voice-eyebrow">SQUAD COMMS</span>
            <h3>FIRE TEAM COMMS</h3>
          </div>
        </div>
        <span className={`voice-link voice-link--${linkTone}`}>
          <i aria-hidden="true" />
          {linkLabel}
        </span>
      </header>

      {state === 'error' && error ? (
        <div className="voice-error" role="alert">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>{error}</span>
          {frameLimitsVoice ? (
            <button type="button" className="voice-error-tab" onClick={openInOwnTab}>
              OPEN IN NEW TAB
            </button>
          ) : null}
        </div>
      ) : null}

      {frameLimitsVoice && state !== 'active' && state !== 'error' ? (
        <div className="voice-frame-note" role="status">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>
            {embeddedFrame ? 'Embedded window: voice may be blocked here.' : 'This page blocks the microphone.'} Open the
            game in its own tab for full squad comms.
          </span>
          <button type="button" className="voice-error-tab" onClick={openInOwnTab}>
            OPEN IN NEW TAB
          </button>
        </div>
      ) : null}

      {voiceOff && !error ? (
        <p className="voice-note">
          Voice chat is turned off in Settings. Enable it there to talk with your squad.
        </p>
      ) : null}

      <ul className="voice-members">
        {humans.map((member) => {
          const status = statusFor(member);
          const color = member.color || FALLBACK_COLOR;
          const isSelf = member.id === selfId;
          return (
            <li
              key={member.id}
              className={`voice-member voice-member--${status.kind}${status.speaking ? ' is-speaking' : ''}${status.offline ? ' is-offline' : ''}`}
              style={{ '--vm-color': color } as CSSProperties}
            >
              <span className="voice-avatar">
                {initialOf(member.name)}
                <i className="voice-avatar-ring" aria-hidden="true" />
              </span>
              <span className="voice-member-copy">
                <span className="voice-member-name">
                  <b>{member.name}</b>
                  {isSelf ? <em>YOU</em> : null}
                </span>
                <span className="voice-member-status">
                  {status.speaking ? (
                    <span className="voice-eq" aria-hidden="true">
                      <i />
                      <i />
                      <i />
                      <i />
                    </span>
                  ) : status.muted ? (
                    <MicOff size={12} aria-hidden="true" />
                  ) : status.offline ? (
                    <WifiOff size={12} aria-hidden="true" />
                  ) : status.error ? (
                    <AlertTriangle size={12} aria-hidden="true" />
                  ) : status.kind === 'connecting' ? (
                    <Loader2 size={12} className="voice-spin" aria-hidden="true" />
                  ) : (
                    <Headphones size={12} aria-hidden="true" />
                  )}
                  {status.label}
                </span>
              </span>
              {status.speaking ? (
                <span className="voice-badge voice-badge--live">LIVE</span>
              ) : status.muted ? (
                <span className="voice-badge voice-badge--muted" title="Muted">
                  <MicOff size={11} aria-hidden="true" />
                </span>
              ) : status.offline ? (
                <span className="voice-badge voice-badge--off" title="Offline">
                  <WifiOff size={11} aria-hidden="true" />
                </span>
              ) : !isSelf && peerStates[member.id] === 'connected' ? (
                <span className="voice-badge voice-badge--linked" title="Peer-to-peer link active">
                  <Volume2 size={12} aria-hidden="true" />
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>

      {humans.length <= 1 ? (
        <p className="voice-hint">
          Only you are in this squad. Invite a friend, or open this lobby in a second browser to test voice.
        </p>
      ) : null}

      <div className="voice-controls">
        {state === 'active' ? (
          <>
            <button
              type="button"
              className={`voice-btn ${muted ? 'voice-btn--muted' : 'voice-btn--live'}`}
              onClick={handleToggleMute}
              aria-pressed={muted}
            >
              {muted ? <MicOff size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}
              {muted ? 'UNMUTE MIC' : 'MUTE MIC'}
            </button>
            <button
              type="button"
              className="voice-btn voice-btn--ghost voice-btn--icon"
              onClick={handleDisable}
              aria-label="Turn off voice chat"
              title="Turn off voice chat"
            >
              <PhoneOff size={16} aria-hidden="true" />
            </button>
          </>
        ) : state === 'requesting' ? (
          <button type="button" className="voice-btn voice-btn--wait" disabled>
            <Loader2 size={16} className="voice-spin" aria-hidden="true" />
            REQUESTING MICROPHONE…
          </button>
        ) : voiceOff ? (
          <button type="button" className="voice-btn voice-btn--off" disabled>
            <MicOff size={16} aria-hidden="true" />
            VOICE DISABLED IN SETTINGS
          </button>
        ) : (
          <button type="button" className="voice-btn voice-btn--enable" onClick={handleEnable}>
            <Mic size={16} aria-hidden="true" />
            {state === 'error' ? 'RETRY MICROPHONE' : 'ENABLE VOICE'}
          </button>
        )}
      </div>

      {state === 'active' ? (
        <div className="voice-foot">
          {settings.pushToTalk ? (
            <span className={`voice-ptt${speaking && !muted ? ' is-on' : ''}`}>
              <kbd>{pttLabel}</kbd>
              <span>{speaking && !muted ? 'ON AIR' : 'HOLD TO TALK'}</span>
            </span>
          ) : (
            <span className="voice-mode-note">
              <Headphones size={12} aria-hidden="true" /> Open mic · voice activity
            </span>
          )}
          <span className="voice-p2p">
            <Radio size={11} aria-hidden="true" /> Peer-to-peer audio
          </span>
        </div>
      ) : state === 'idle' ? (
        <p className="voice-hint voice-hint--quiet">Your mic stays private until you click Enable Voice. Audio goes directly to your squad.</p>
      ) : null}
    </section>
  );
}

export default VoicePanel;
