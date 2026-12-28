// Worker B — RMB frag grenades, five-frag spawn loadout, cooldown and HUD mapping.
import { readFileSync } from 'node:fs';
import { describe, expect, it, beforeEach } from 'vitest';
import { Match } from '../server/match';
import { defaultSettingsForMode, resolveMap } from '../shared/maps';
import { TUNING_CONFIG, resetTuning } from '../shared/tuning';
import { EMPTY_INPUT, type MapDef, type PlayerInput } from '../shared/types';

type AnyPlayer = Record<string, any>;

interface MatchInternals {
  players: Map<string, AnyPlayer>;
  projectiles: AnyPlayer[];
  tryPickup: (p: AnyPlayer, pk: AnyPlayer, now: number) => boolean;
  spawnPlayer: (p: AnyPlayer, now: number, initial: boolean) => void;
}

const SEEDS = [
  { id: 'a', name: 'Alpha', team: 'alpha' as const, color: '#4cc9f0', emblem: '▲', isBot: false, connected: true, botControlled: false },
  { id: 'b', name: 'Bravo', team: 'bravo' as const, color: '#ff7a45', emblem: '◆', isBot: false, connected: true, botControlled: false },
];

function testMap(): MapDef {
  const base = resolveMap('umbra_basin');
  return {
    ...base,
    id: 'grenade_rmb_test',
    name: 'Grenade RMB Test',
    colliders: [],
    weaponPads: [],
    spawns: { alpha: [[0, 0, 25]], bravo: [[0, 0, -25]] },
  };
}

function makePlayingMatch() {
  const settings = { ...defaultSettingsForMode('slayer'), timeLimit: 180, killGoal: 20, botCount: 0, mapId: 'umbra_basin' };
  const match = new Match({ roomId: 'grenade-rmb', settings, map: testMap(), seeds: SEEDS });
  const internals = match as unknown as MatchInternals;
  match.step(match.now + 4000 + 10);
  const start = match.startedAt!;
  match.step(start + 1);
  return { match, internals, t: start + 1 };
}

function sendGrenade(match: Match, p: AnyPlayer, now: number, grenade: 'frag' | 'plasma'): void {
  const input: PlayerInput = {
    ...EMPTY_INPUT,
    seq: Number(p.lastInputSeq) + 1,
    yaw: p.yaw,
    pitch: p.pitch,
    grenade,
  };
  match.handleInput(p.id, input);
  match.step(now);
}

describe('Worker B — grenade loadout, cooldown and pickup caps', () => {
  beforeEach(() => {
    resetTuning();
  });

  it('spawns non-infected players with 5 frags and 1 plasma, and exposes 5 in snapshots', () => {
    const { match, internals } = makePlayingMatch();
    const a = internals.players.get('a')!;
    expect(TUNING_CONFIG.grenades.startingFrags).toBe(5);
    expect(a.frags).toBe(5);
    expect(a.plasmas).toBe(1);
    const snap = match.buildSnapshot('a');
    expect(snap.players.find((p) => p.id === 'a')!.frags).toBe(5);
  });

  it('throws a frag on a server edge, enforces 650 ms cooldown, and stops at zero', () => {
    const { match, internals, t } = makePlayingMatch();
    const a = internals.players.get('a')!;
    const cooldown = TUNING_CONFIG.grenades.throwCooldownMs;
    expect(cooldown).toBe(650);

    const firstAt = t + 33;
    sendGrenade(match, a, firstAt, 'frag');
    expect(a.frags).toBe(4);
    expect(internals.projectiles.length).toBe(1);

    // Click again before the cooldown expires: no throw, no ammo loss.
    sendGrenade(match, a, firstAt + 16, 'frag');
    expect(a.frags).toBe(4);
    expect(internals.projectiles.length).toBe(1);

    // At the exact cooldown boundary the next frag is allowed.
    let now = firstAt + cooldown;
    sendGrenade(match, a, now, 'frag');
    expect(a.frags).toBe(3);

    for (let i = 0; i < 3; i++) {
      now += cooldown;
      sendGrenade(match, a, now, 'frag');
    }
    expect(a.frags).toBe(0);

    // A sixth throw is rejected and does not start another cooldown.
    now += cooldown;
    sendGrenade(match, a, now, 'frag');
    expect(a.frags).toBe(0);
  });

  it('refills frags and plasmas to starting counts on respawn and resets the throw cooldown', () => {
    const { internals, t } = makePlayingMatch();
    const a = internals.players.get('a')!;
    a.frags = 0;
    a.plasmas = 0;
    a.nextGrenadeAt = t + 99_999;
    internals.spawnPlayer(a, t + 5000, false);
    expect(a.alive).toBe(true);
    expect(a.frags).toBe(5);
    expect(a.plasmas).toBe(1);
    expect(a.nextGrenadeAt).toBe(0);
  });

  it('grenade pickup adds one to each type and caps frags at 5, plasmas at 2', () => {
    const { internals, t } = makePlayingMatch();
    const a = internals.players.get('a')!;
    a.frags = 3;
    a.plasmas = 2;
    const pk = { id: 'pk-test', kind: 'powerup', item: 'grenades', x: 0, y: 0, z: 0, available: true, respawnAt: null };

    expect(internals.tryPickup(a, pk, t + 10)).toBe(true);
    expect(a.frags).toBe(4);
    expect(a.plasmas).toBe(2);

    pk.available = true;
    expect(internals.tryPickup(a, pk, t + 20)).toBe(true);
    expect(a.frags).toBe(5);
    expect(a.plasmas).toBe(2);

    pk.available = true;
    expect(internals.tryPickup(a, pk, t + 30)).toBe(false);
    expect(a.frags).toBe(5);
    expect(a.plasmas).toBe(2);
  });
});

describe('Worker B — RMB and zoom input mapping (source contract)', () => {
  const engine = readFileSync(`${process.cwd()}/src/game/engine.ts`, 'utf8');
  const hud = readFileSync(`${process.cwd()}/src/game/hud.ts`, 'utf8');

  it('binds right mouse down to a one-shot frag edge on foot and the Skybike MOAB edge, not zoom', () => {
    const rmbStart = engine.indexOf('} else if (e.button === 2) {');
    const mmbStart = engine.indexOf('} else if (e.button === 1) {', rmbStart);
    expect(rmbStart).toBeGreaterThan(-1);
    expect(mmbStart).toBeGreaterThan(rmbStart);
    const rmbBlock = engine.slice(rmbStart, mmbStart);

    expect(rmbBlock).toMatch(/const canAct = !this\.paused && !this\.briefingOpen && !this\.isTypingTarget\(e\)[\s\S]*phase === 'playing'[\s\S]*Boolean\(this\.local\?\.alive\)/);
    expect(rmbBlock).toMatch(/if \(veh && normalizeVehicleKind\(veh\.kind\) === 'skybike'\) this\.edges\.moab = true/);
    expect(rmbBlock).toMatch(/this\.edges\.grenade = 'frag'/);
    expect(rmbBlock).toMatch(/e\.preventDefault\(\)/);
    expect(rmbBlock, 'RMB must no longer start zoom').not.toMatch(/zoomHeld\s*=\s*true/);
  });

  it('moves zoom to middle mouse button and Shift (hold and release)', () => {
    const mmbStart = engine.indexOf('} else if (e.button === 1) {');
    const mmbEnd = engine.indexOf('private onMouseUp', mmbStart);
    expect(mmbStart).toBeGreaterThan(-1);
    expect(mmbEnd).toBeGreaterThan(mmbStart);
    expect(engine.slice(mmbStart, mmbEnd)).toMatch(/this\.zoomHeld = true/);

    const upStart = engine.indexOf('private onMouseUp(e: MouseEvent): void {');
    const zoomHelper = engine.indexOf('private isZoomActive(): boolean {', upStart);
    const upBlock = engine.slice(upStart, zoomHelper);
    expect(upBlock).toMatch(/else if \(e\.button === 1\) this\.zoomHeld = false/);
    expect(upBlock, 'RMB release must not clear zoom').not.toMatch(/e\.button === 2\) this\.zoomHeld/);

    const helperEnd = engine.indexOf('}', zoomHelper);
    const helper = engine.slice(zoomHelper, helperEnd + 1);
    expect(helper).toMatch(/ShiftLeft/);
    expect(helper).toMatch(/ShiftRight/);
    expect(engine).toMatch(/zoom: this\.isZoomActive\(\),/);
    expect(engine).toMatch(/const handled = \[[^\]]*'ShiftLeft'/);
    expect(engine).toMatch(/const zoomHeld = this\.isZoomActive\(\);/);
  });

  it('HUD shows RMB frag with starting count 5, Skybike MOAB, and Shift/MMB zoom hints everywhere', () => {
    expect(hud).toMatch(/<kbd>RMB<\/kbd> FRAG <b data-ref="fragCount">5<\/b>/);
    expect(hud).toMatch(/<kbd>RMB<\/kbd> M\.O\.A\.B\. <b>∞<\/b>/);
    expect(hud).toMatch(/<kbd>G<\/kbd> PLASMA <b data-ref="plasmaCount">1<\/b>/);
    expect(hud).toMatch(/<kbd>RMB<\/kbd> FRAG \/ SKYBIKE M\.O\.A\.B\.<\/span><span><kbd>SHIFT<\/kbd>\/<kbd>MMB<\/kbd> ZOOM/);
    expect(hud).toMatch(/<kbd>RMB<\/kbd><span>Throw frag grenade · Skybike launches M\.O\.A\.B\.<\/span>/);
    expect(hud).toMatch(/<kbd>SHIFT \/ MMB<\/kbd><span>Zoom \/ aim · Shift boosts Skybike only<\/span>/);
    expect(hud).toMatch(/<kbd>RMB<\/kbd> FRAG \/ SKYBIKE M\.O\.A\.B\.<\/span><span><kbd>SHIFT<\/kbd>\/<kbd>MMB<\/kbd> ZOOM<\/span><span><kbd>R<\/kbd> RELOAD/);
    expect(hud, 'old RMB-zoom labels must be gone').not.toMatch(/<kbd>RMB<\/kbd>\s*(?:ZOOM|<\/kbd><span>Zoom)/);
  });

  it('How to Play, lobby notes, and local ADS HUD state match the new bindings', () => {
    const modal = readFileSync(`${process.cwd()}/src/app/Modals.tsx`, 'utf8');
    const lobby = readFileSync(`${process.cwd()}/src/app/Lobby.tsx`, 'utf8');
    expect(modal).toContain("['RIGHT CLICK', 'Throw frag grenade / Skybike M.O.A.B.']");
    expect(modal).toContain("['SHIFT / MIDDLE CLICK', 'Zoom / scope']");
    expect(modal).not.toContain("['RIGHT CLICK', 'Zoom / scope']");
    expect(modal).toContain("['Q', 'Throw frag grenade (alternate)']");
    expect(lobby).toMatch(/<kbd>RMB<\/kbd> Frag \/ M\.O\.A\.B\./);
    expect(lobby).toMatch(/<kbd>Shift<\/kbd> Zoom/);
    expect(lobby).not.toMatch(/<kbd>Q<\/kbd> Frag/);
    // HUD ADS must follow the client's predicted zoom, not lag behind server snapshots.
    expect(hud).toMatch(/const canZoomView = Boolean\([^\n]*info\.zoomed/);
    expect(hud).toMatch(/root\.classList\.toggle\('ads', Boolean\(canZoomView/);
    expect(hud).not.toMatch(/classList\.toggle\('ads', Boolean\(local\?\.zoomed/);
  });
});
