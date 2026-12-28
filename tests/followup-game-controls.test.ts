import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_KEYBINDS } from '../shared/types';
import {
  buildKeybindLookup,
  formatKeyLabel,
  padAxis,
  padButtonPressed,
  resolveKeybinds,
  resolveTouchEnabled,
} from '../src/game/engine';

const read = (rel: string): string => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');

describe('Follow-up: keybinds, gamepad, touch controls and pause roster', () => {
  it('resolves custom keybinds over defaults and rejects empty or oversized codes', () => {
    const defaults = resolveKeybinds(undefined);
    expect(defaults).toEqual(DEFAULT_KEYBINDS);
    const custom = resolveKeybinds({ forward: 'KeyI', reload: 'KeyT', jump: '', crouch: 'x'.repeat(40) });
    expect(custom.forward).toBe('KeyI');
    expect(custom.reload).toBe('KeyT');
    expect(custom.jump).toBe(DEFAULT_KEYBINDS.jump);
    expect(custom.crouch).toBe(DEFAULT_KEYBINDS.crouch);
  });

  it('maps physical keys to canonical action codes and keeps arrow/Shift fallbacks', () => {
    const binds = resolveKeybinds({ forward: 'KeyI', scoreboard: 'KeyB' });
    const map = buildKeybindLookup(binds);
    expect(map.get('KeyI')).toEqual(['KeyW']);
    expect(map.get('KeyW')).toBeUndefined();
    expect(map.get('KeyB')).toEqual(['Tab']);
    expect(map.get('ArrowUp')).toEqual(['KeyW']);
    expect(map.get('ShiftRight')).toEqual(['ShiftLeft']);
    expect(map.get('KeyR')).toEqual(['KeyR']);
  });

  it('uses a custom zoom/boost bind without leaving Shift active', () => {
    const binds = resolveKeybinds({ sprint: 'KeyT' });
    const map = buildKeybindLookup(binds);
    expect(map.get('KeyT')).toEqual(['ShiftLeft']);
    expect(map.get('ShiftLeft')).toBeUndefined();
    expect(map.get('ShiftRight')).toBeUndefined();
    const engine = read('src/game/engine.ts');
    expect(engine).toContain("if (binds.sprint === 'ShiftLeft') add('ShiftRight', 'ShiftLeft')");
    expect(engine).toContain("const shiftDown = this.keys.has('ShiftLeft');");
    expect(engine).toContain("const rightShiftFallback = this.keybinds.sprint === 'ShiftLeft' && this.rawKeys.has('ShiftRight');");
    expect(engine).toContain('return this.zoomHeld || shiftDown || rightShiftFallback || this.pad.zoom;');
  });

  it('formats key codes into short HUD labels', () => {
    expect(formatKeyLabel('KeyW')).toBe('W');
    expect(formatKeyLabel('Digit2')).toBe('2');
    expect(formatKeyLabel('ShiftLeft')).toBe('SHIFT');
    expect(formatKeyLabel('Space')).toBe('SPACE');
    expect(formatKeyLabel('ArrowUp')).toBe('UP');
    expect(formatKeyLabel('Tab')).toBe('TAB');
  });

  it('wires keybinds through the keyboard handlers instead of hardcoded movement', () => {
    const engine = read('src/game/engine.ts');
    expect(engine).toContain('this.keybinds = resolveKeybinds(settings.keybinds)');
    expect(engine).toContain('this.bindMap = buildKeybindLookup(this.keybinds)');
    expect(engine).toContain('const canon = this.canonicalCodes(raw)');
    expect(engine).toContain('const forward = this.inputForward()');
    expect(engine).toContain('const strafe = this.inputStrafe()');
  });

  it('applies gamepad deadzone and analog button thresholds', () => {
    expect(padAxis(0.1)).toBe(0);
    expect(padAxis(-0.1)).toBe(0);
    expect(padAxis(1)).toBeCloseTo(1, 5);
    expect(padAxis(-1)).toBeCloseTo(-1, 5);
    expect(padAxis(0.59)).toBeGreaterThan(0);
    expect(padButtonPressed([{ pressed: true }], 0)).toBe(true);
    expect(padButtonPressed([{ pressed: false, value: 0.8 }], 0)).toBe(true);
    expect(padButtonPressed([{ pressed: false, value: 0.2 }], 0)).toBe(false);
    expect(padButtonPressed(undefined, 3)).toBe(false);
  });

  it('polls a gamepad in the frame loop and merges its input', () => {
    const engine = read('src/game/engine.ts');
    expect(engine).toContain('this.pollGamepad(dt);');
    expect(engine).toContain("navigator.getGamepads()");
    expect(engine).toContain('this.pad.connected = true');
    expect(engine).toContain('this.fireHeld || this.pad.fire');
    expect(engine).toContain('settings.gamepadEnabled !== false');
  });

  it('shows touch controls only on coarse-pointer devices when the setting is on', () => {
    expect(resolveTouchEnabled(true, true, 0)).toBe(true);
    // A fine primary pointer (touchscreen laptop) must not show the overlay.
    expect(resolveTouchEnabled(true, false, 5)).toBe(false);
    expect(resolveTouchEnabled(undefined, false, 0)).toBe(false);
    expect(resolveTouchEnabled(false, true, 10)).toBe(false);
    // Old browsers without matchMedia fall back to maxTouchPoints.
    expect(resolveTouchEnabled(true, false, 5, false)).toBe(true);
    expect(resolveTouchEnabled(true, false, 0, false)).toBe(false);
    const hud = read('src/game/hud.ts');
    const engine = read('src/game/engine.ts');
    const css = read('src/game/game.css');
    expect(hud).toContain('data-touch-stick');
    expect(hud).toContain('data-touch="fire"');
    expect(hud).toContain('data-touch="moab"');
    expect(hud).toContain('data-touch="pause"');
    expect(hud).toContain('data-touch="swap"');
    expect(hud).toContain('data-touch="drop"');
    expect(hud).toContain('data-touch="melee"');
    expect(hud).toContain('data-touch-look');
    expect(hud).toContain('setTouchControls(visible: boolean)');
    expect(engine).toContain('this.setupTouchControls()');
    expect(engine).toContain('this.hud.setTouchControls(shouldShowTouchControls(settings))');
    expect(engine).toContain('this.onTouchPointerDown');
    expect(engine).toContain("if (e.pointerType === 'mouse') return;");
    expect(engine).toContain('private pauseFromTouch(): void');
    expect(engine).toContain("case 'swap': this.edges.swap = true; break;");
    expect(engine).toContain("case 'drop': this.edges.drop = true; break;");
    expect(hud).toContain('data-touch="pause" class="bu-touch-pause"');
    expect(css).toContain('.bu-hud.touch-on.locked');
    expect(css).toContain('.bu-touch-buttons button');
    expect(css).toContain('max-height: 92vh');
  });

  it('maps gamepad swap/drop/melee and blocks sprint while pad actions are held', () => {
    const engine = read('src/game/engine.ts');
    expect(engine).toContain('const swap = padButtonPressed(buttons, 14);');
    expect(engine).toContain('const drop = padButtonPressed(buttons, 13);');
    expect(engine).toContain('padButtonPressed(buttons, 5) || padButtonPressed(buttons, 11)');
    expect(engine).toContain('if (swap && !this.pad.prevSwap) this.edges.swap = true;');
    expect(engine).toContain('if (drop && !this.pad.prevDrop) this.edges.drop = true;');
    expect(engine).toContain('if (this.pad.fire || this.pad.reload || this.pad.crouch || this.keys.has(\'KeyC\')) return false;');
  });

  it('passes resolved key labels into the HUD and updates pause, gear, hint and vehicle text', () => {
    const engine = read('src/game/engine.ts');
    const hud = read('src/game/hud.ts');
    expect(engine).toContain('this.hud.setKeybinds({');
    expect(hud).toContain('setKeybinds(labels: Partial<HudKeyLabels>): void');
    expect(hud).toContain('pause.innerHTML = pauseControlsHtml(this.keyLabels)');
    expect(hud).toContain('this.refs.controlsHint.innerHTML = controlsHintHtml(this.keyLabels)');
    expect(hud).toContain("setGearKey(this.refs.plasmaCount, 'plasma')");
    expect(hud).toContain("setGearKey(this.refs.bubbleCount, 'shield')");
    expect(hud).toContain('<kbd>G</kbd> PLASMA <b data-ref="plasmaCount">1</b>');
    expect(hud).toContain('vehicleHintHtml(vKind, this.keyLabels)');
    expect(hud).toContain('isAir ? (turbo ? \'TURBO\' : this.keyLabels.sprint) : this.keyLabels.jump');
    expect(hud).toContain("if (this.root.classList.contains('paused')) this.renderPauseRoster();");
  });

  it('passes safety props through GameView and renders pause-roster actions', () => {
    const view = read('src/game/GameView.tsx');
    const engine = read('src/game/engine.ts');
    const hud = read('src/game/hud.ts');
    const css = read('src/game/game.css');
    for (const prop of [
      'selfId?: string',
      'hostId?: string',
      'members?: GameViewMember[]',
      'mutedIds?: string[]',
      'onToggleMute?: (id: string) => void',
      'onReportPlayer?: (id: string) => void',
      'onKickPlayer?: (id: string) => void',
    ]) {
      expect(view).toContain(prop);
    }
    expect(view).toContain('engineRef.current?.setSafetyState');
    expect(view).toContain('safetyCallbacksRef.current.onToggleMute');
    expect(engine).toContain('setSafetyState(state: EngineSafetyState): void');
    expect(hud).toContain('data-ref="pauseRoster"');
    expect(hud).toContain("addButton(muted ? 'UNMUTE' : 'MUTE'");
    expect(hud).toContain("addButton('REPORT'");
    expect(hud).toContain("addButton('KICK'");
    expect(hud).toContain('if (isHost)');
    expect(css).toContain('.bu-pause-roster');
    expect(css).toContain('.bu-pause-member-btn');
  });
});
