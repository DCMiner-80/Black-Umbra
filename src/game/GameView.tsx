import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import '@fontsource/rajdhani/500.css';
import '@fontsource/rajdhani/600.css';
import '@fontsource/rajdhani/700.css';
import '@fontsource/orbitron/600.css';
import '@fontsource/orbitron/700.css';
import '@fontsource/orbitron/800.css';
import './game.css';
import type { GameSettings, GameSnapshot, PlayerInput, PlayerProfile } from '../../shared/types';
import { GameEngine } from './engine';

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
}

/**
 * Full-screen 3D battle view. App pushes authoritative snapshots through the ref.
 * Settings and profile are read once when the match view is created.
 */
const GameView = forwardRef<GameViewHandle, GameViewProps>(function GameView(props, ref) {
  const containerRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const callbacksRef = useRef({ onInput: props.onInput, onExit: props.onExit });
  callbacksRef.current.onInput = props.onInput;
  callbacksRef.current.onExit = props.onExit;
  const initialPropsRef = useRef({ settings: props.settings, profile: props.localProfile, qualityKey: `${props.settings.quality}:${props.settings.fov}:${props.settings.sensitivity}` });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const engine = new GameEngine(el, initialPropsRef.current.settings, initialPropsRef.current.profile, {
      onInput: (input) => callbacksRef.current.onInput(input),
      onExit: () => callbacksRef.current.onExit(),
    });
    engineRef.current = engine;
    return () => {
      engineRef.current = null;
      engine.dispose();
    };
    // Mount once per match. The parent remounts this component for each new match.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      pushSnapshot: (snapshot) => engineRef.current?.pushSnapshot(snapshot),
      releasePointer: () => engineRef.current?.releasePointer(),
      dispose: () => engineRef.current?.dispose(),
    }),
    [],
  );

  return <div ref={containerRef} className="bu-game-root" />;
});

export default GameView;
