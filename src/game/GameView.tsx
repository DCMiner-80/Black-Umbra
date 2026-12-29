import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import '@fontsource/rajdhani/500.css';
import '@fontsource/rajdhani/600.css';
import '@fontsource/rajdhani/700.css';
import '@fontsource/orbitron/600.css';
import '@fontsource/orbitron/700.css';
import '@fontsource/orbitron/800.css';
import './game.css';
import type { GameSettings, GameSnapshot, PlayerInput, PlayerProfile } from '../../shared/types';
import { GameEngine, type EngineCallbacks, type EngineSafetyState } from './engine';
import { useTacticalMusic } from '../app/tacticalMusic';

export interface GameViewMember {
  id: string;
  name: string;
  team: 'alpha' | 'bravo';
  color: string;
  emblem: string;
  isBot: boolean;
}

export interface GameViewHandle {
  pushSnapshot(snapshot: GameSnapshot): void;
  releasePointer(): void;
  dispose(): void;
}

export interface GameViewProps {
  localProfile: PlayerProfile;
  settings: GameSettings;
  onInput: (input: PlayerInput) => void;
  onExit: () => void;
  selfId?: string;
  hostId?: string;
  members?: GameViewMember[];
  mutedIds?: string[];
  onToggleMute?: (id: string) => void;
  onReportPlayer?: (id: string) => void;
  onKickPlayer?: (id: string) => void;
}

/**
 * Full-screen 3D battle view. App pushes authoritative snapshots through the ref.
 * Settings and profile are read once when the match view is created.
 */
const GameView = forwardRef<GameViewHandle, GameViewProps>(function GameView(props, ref) {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const pauseMusicOn = useTacticalMusic(paused && !muted, props.settings.musicVolume, props.settings.masterVolume);
  const callbacksRef = useRef({ onInput: props.onInput, onExit: props.onExit });
  callbacksRef.current.onInput = props.onInput;
  callbacksRef.current.onExit = props.onExit;
  const safetyCallbacksRef = useRef({
    onToggleMute: props.onToggleMute,
    onReportPlayer: props.onReportPlayer,
    onKickPlayer: props.onKickPlayer,
  });
  safetyCallbacksRef.current.onToggleMute = props.onToggleMute;
  safetyCallbacksRef.current.onReportPlayer = props.onReportPlayer;
  safetyCallbacksRef.current.onKickPlayer = props.onKickPlayer;
  const safetyRef = useRef<EngineSafetyState>({
    selfId: props.selfId,
    hostId: props.hostId,
    members: props.members,
    mutedIds: props.mutedIds,
  });
  safetyRef.current = {
    selfId: props.selfId,
    hostId: props.hostId,
    members: props.members,
    mutedIds: props.mutedIds,
  };
  const initialPropsRef = useRef({ settings: props.settings, profile: props.localProfile, qualityKey: `${props.settings.quality}:${props.settings.fov}:${props.settings.sensitivity}` });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const callbacks: EngineCallbacks = {
      onInput: (input) => callbacksRef.current.onInput(input),
      onExit: () => callbacksRef.current.onExit(),
      onToggleMute: (id) => safetyCallbacksRef.current.onToggleMute?.(id),
      onReportPlayer: (id) => safetyCallbacksRef.current.onReportPlayer?.(id),
      onKickPlayer: (id) => safetyCallbacksRef.current.onKickPlayer?.(id),
      onPauseChange: (nextPaused) => setPaused(Boolean(nextPaused)),
      onMuteChange: (nextMuted) => setMuted(Boolean(nextMuted)),
      initialSafety: safetyRef.current,
    };
    const engine = new GameEngine(el, initialPropsRef.current.settings, initialPropsRef.current.profile, callbacks);
    engineRef.current = engine;
    return () => {
      engineRef.current = null;
      engine.dispose();
    };
    // Mount once per match. The parent remounts this component for each new match.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    engineRef.current?.setSafetyState({
      selfId: props.selfId,
      hostId: props.hostId,
      members: props.members,
      mutedIds: props.mutedIds,
    });
  }, [props.selfId, props.hostId, props.members, props.mutedIds]);

  useImperativeHandle(
    ref,
    () => ({
      pushSnapshot: (snapshot) => engineRef.current?.pushSnapshot(snapshot),
      releasePointer: () => engineRef.current?.releasePointer(),
      dispose: () => engineRef.current?.dispose(),
    }),
    [],
  );

  return (
    <div
      ref={containerRef}
      className="bu-game-root"
      data-pause-music={paused && !muted ? (pauseMusicOn ? 'on' : 'off') : 'off'}
    />
  );
});

export default GameView;
