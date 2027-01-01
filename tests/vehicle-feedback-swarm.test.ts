// Vehicle respawn feedback (HUD tracker, feed, audio cues) and landing polish
// (dust burst, thud, pilot camera dip, ramp slope tilt) for every vehicle kind.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { VEHICLE_RESPAWN_MS, VEHICLE_SPECS, normalizeVehicleKind } from '../shared/weapons';
import { vehicleRespawnLabel, vehicleRespawnSeconds } from '../src/game/hud';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const engine = read('src/game/engine.ts');
const hud = read('src/game/hud.ts');
const audio = read('src/game/audio.ts');
const effects = read('src/game/effects.ts');
const gameCss = read('src/game/game.css');

const ALL_KINDS = ['raider', 'skybike', 'goliath', 'prowler', 'tank', 'gunship'] as const;

function slice(source: string, start: string, end: string): string {
  const a = source.indexOf(start);
  const b = source.indexOf(end, a + start.length);
  expect(a, `missing start marker: ${start}`).toBeGreaterThan(-1);
  expect(b, `missing end marker: ${end}`).toBeGreaterThan(a);
  return source.slice(a, b);
}

describe('vehicle respawn feedback', () => {
  it('counts down whole seconds from the 15 second respawn timer', () => {
    expect(VEHICLE_RESPAWN_MS).toBe(15_000);
    expect(vehicleRespawnSeconds(1_000, 1_000)).toBe(15);
    expect(vehicleRespawnSeconds(1_000, 1_000 + 500)).toBe(15);
    expect(vehicleRespawnSeconds(1_000, 1_000 + 1_000)).toBe(14);
    expect(vehicleRespawnSeconds(1_000, 1_000 + 1_001)).toBe(14);
    expect(vehicleRespawnSeconds(1_000, 1_000 + 14_001)).toBe(1);
    expect(vehicleRespawnSeconds(1_000, 1_000 + 15_000)).toBe(0);
    expect(vehicleRespawnSeconds(1_000, 1_000 + 20_000)).toBe(0);
    expect(vehicleRespawnLabel(12)).toBe('12s');
    expect(vehicleRespawnLabel(1)).toBe('1s');
    expect(vehicleRespawnLabel(0)).toBe('READY');
  });

  it('shows a pooled HUD wreck tracker with countdown, kind and vehicle id for every kind', () => {
    expect(hud).toContain('class="bu-vehicle-respawn" data-ref="vehicleRespawn" aria-label="Vehicle respawn timers" hidden');
    expect(hud).toContain("'popups', 'vehicleRespawn'");
    expect(hud).toContain('private wreckRows:');
    expect(hud).toContain('private updateVehicleRespawn(info: HudLiveInfo): void {');
    expect(hud).toContain('this.updateVehicleRespawn(info);');
    const tracker = slice(hud, 'private updateVehicleRespawn(', '// Per-frame live updates');
    expect(tracker).toContain('const rows = this.wreckRows;');
    expect(tracker).toContain('if (row.id !== v.id) {');
    expect(tracker).toContain('row.el.dataset.vehicleId = v.id;');
    expect(tracker).toContain('row.el.dataset.vehicleKind = kind;');
    expect(tracker).toContain('row.el.dataset.seconds = String(secs);');
    expect(tracker).toContain('row.timer.textContent = vehicleRespawnLabel(secs);');
    expect(tracker).toContain('row.el.classList.toggle(\'is-ready\', secs <= 0);');
    expect(tracker).toContain('if (row.el.hidden) row.el.hidden = false;');
    // Hidden pooled rows must drop their old ids and labels so selectors cannot match stale data.
    expect(tracker).toContain('delete row.el.dataset.vehicleId;');
    expect(tracker).toContain('delete row.el.dataset.vehicleKind;');
    expect(tracker).toContain('delete row.el.dataset.seconds;');
    expect(tracker).toContain("row.el.classList.remove('is-ready');");
    expect(tracker).toContain("row.name.textContent = '';");
    expect(tracker).toContain("row.timer.textContent = '';");
    expect(tracker).toContain('container.hidden = !any;');
    // Tracker rows are created lazily once and reused; the per-frame path stays allocation free.
    expect(tracker.indexOf('document.createElement')).toBeLessThan(tracker.indexOf('rows.push(row);'));
    expect(tracker).toContain('row.name.textContent = VEHICLE_SPECS[kind].name.toUpperCase();');
    expect(tracker).toContain('<span class="bu-wreck-label">RESPAWN</span>');
    for (const kind of ALL_KINDS) {
      expect(normalizeVehicleKind(kind)).toBe(kind);
      expect(VEHICLE_SPECS[kind].name.length).toBeGreaterThan(2);
    }
  });

  it('adds destroy and rebuild feed lines for every vehicle kind', () => {
    expect(hud).toContain('addVehicleFeed(kind: VehicleKind, action: \'destroyed\' | \'respawned\'): void {');
    const feed = slice(hud, 'addVehicleFeed(kind: VehicleKind', '  medal(label: string');
    expect(feed).toContain('const norm = normalizeVehicleKind(kind);');
    expect(feed).toContain('row.className = `bu-kf-row bu-kf-vehicle is-${action}`;');
    expect(feed).toContain('row.dataset.vehicleKind = norm;');
    expect(feed).toContain('row.dataset.vehicleAction = action;');
    expect(feed).toContain('name.textContent = VEHICLE_SPECS[norm].name.toUpperCase();');
    expect(feed).toContain("tag.textContent = action === 'destroyed' ? 'DESTROYED' : 'RESPAWNED';");
    expect(feed).toContain('eta.textContent = `RESPAWN IN ${Math.round(VEHICLE_RESPAWN_MS / 1000)}s`;');
    expect(feed).toContain('this.killfeedItems.push({ el: row, until: performance.now() + 5600 });');
  });

  it('fires feed lines and distinct audio cues on destroy and respawn snapshot transitions', () => {
    const sync = slice(engine, 'private syncVehicles(', 'private handleVehicleDestroyed(');
    expect(sync).toContain('const isNewVehicle = !r;');
    expect(sync).toContain('const wasDestroyed = r ? r.current.destroyedAt !== null || r.current.health <= 0 : false;');
    expect(sync).toContain('const nowDestroyed = v.destroyedAt !== null || v.health <= 0;');
    expect(sync).toContain('if (!isNewVehicle) {');
    expect(sync).toContain('if (!wasDestroyed && nowDestroyed) this.handleVehicleDestroyed(r, v);');
    expect(sync).toContain('else if (wasDestroyed && !nowDestroyed) this.handleVehicleRespawned(r, v);');
    // Existing respawn snap contract stays intact.
    expect(sync).toContain('const justRespawned = r.current.health <= 0 && v.health > 0;');
    expect(sync).toContain('if (justRespawned || jumped) r.samples.length = 0;');

    const destroyed = slice(engine, 'private handleVehicleDestroyed(', 'private handleVehicleRespawned(');
    expect(destroyed).toContain("this.hud.addVehicleFeed(r.kind, 'destroyed');");
    expect(destroyed).toContain('this.audio.vehicleDestroyedCue(near);');
    const respawned = slice(engine, 'private handleVehicleRespawned(', 'private handleLocalSnapshot(');
    expect(respawned).toContain("this.hud.addVehicleFeed(r.kind, 'respawned');");
    expect(respawned).toContain('this.audio.vehicleRespawnCue(near);');
    expect(respawned).toContain('r.grounded = true;');
    expect(respawned).toContain('r.rampPitch = 0;');
    expect(respawned).toContain('r.rampRoll = 0;');
  });
});

describe('vehicle landing polish', () => {
  it('defines procedural landing thud and wreck/rebuild cues guarded by canPlay', () => {
    for (const method of ['vehicleLand(volume = 1)', 'vehicleDestroyedCue(near = 1)', 'vehicleRespawnCue(near = 1)']) {
      expect(audio).toContain(method);
    }
    const land = slice(audio, 'vehicleLand(volume = 1): void {', 'vehicleDestroyedCue(');
    expect(land).toContain('if (!this.canPlay()) return;');
    expect(land).toContain("this.noise(");
    expect(land).toContain("this.tone('sine', 92, 42");
    const wreck = slice(audio, 'vehicleDestroyedCue(near = 1): void {', 'vehicleRespawnCue(');
    expect(wreck).toContain('if (!this.canPlay()) return;');
    expect(wreck).toContain("this.tone('sawtooth', 180, 82");
    const rebuilt = slice(audio, 'vehicleRespawnCue(near = 1): void {', 'footstep(theme: MapTheme)');
    expect(rebuilt).toContain('if (!this.canPlay()) return;');
    expect(rebuilt).toContain("this.tone('triangle', 330, 440");
    expect(rebuilt).toContain("this.tone('sine', 880, 990");
    // Destroy and respawn cues are different voices, not the same tone.
    expect(wreck).not.toBe(rebuilt);
  });

  it('bursts ground dust and grit from the shared FxSystem on touchdown', () => {
    expect(effects).toContain('landingDust(pos: { x: number; y: number; z: number }, yaw = 0, scale = 1): void {');
    const dust = slice(effects, 'landingDust(pos:', 'explosion(x: number, y: number, z: number, radius: number');
    expect(dust).toContain('this.smokePool.spawn({');
    expect(dust).toContain('this.sparks({ x: pos.x, y: groundY + 0.04, z: pos.z }');
    expect(dust).toContain('const puffs = Math.round(11 * s);');
    expect(dust).toContain('fadeIn: 0.08,');
    expect(dust).toContain('fadePow: 1.6,');
  });

  it('emits touchdown dust, thud and a pilot camera dip once per landing', () => {
    const emit = slice(engine, 'private emitVehicleLanding(', 'private updateVehicles(');
    expect(emit).toContain('this.fx?.landingDust({ x, y, z }, yaw, scale);');
    expect(emit).toContain('this.audio.vehicleLand(localDriver ? 1 : near * 0.7);');
    expect(emit).toContain('this.triggerLandingDip(3.4);');
    expect(emit).toContain('const scale = r.kind === \'gunship\' ? 1.3 : 1;');

    expect(engine).toContain('grounded: boolean;');
    const update = slice(engine, 'private updateVehicles(dt: number, renderTime: number): void {', 'private parkedCameraBoom(');
    expect(update).toContain('const seated = y <= support + 0.06 && Math.abs(vy) < 0.6;');
    expect(update).toContain('const landedNow = seated || (r.grounded && y <= support + 0.35 && Math.abs(vy) < 0.9);');
    expect(update).toContain('if (landedNow && !r.grounded) this.emitVehicleLanding(r, x, y, z, yaw, localDriver);');
    expect(update).toContain('r.grounded = landedNow;');
    // Edge-triggered: the touchdown call is gated on the previous frame's grounded flag.
    expect(update.indexOf('if (landedNow && !r.grounded) this.emitVehicleLanding')).toBeGreaterThan(-1);
    // Wrecks and respawns reset the grounded flag so they never fire a false landing.
    expect(update).toMatch(/\} else if \(flying\) \{\s*r\.grounded = true;/);
    expect(engine).toMatch(/grounded: true,\s*rampPitch: 0,\s*rampRoll: 0,/);
  });

  it('tilts landed flyers to the sampled ramp slope and keeps flat ground level', () => {
    const update = slice(engine, 'private updateVehicles(dt: number, renderTime: number): void {', 'private parkedCameraBoom(');
    expect(update).toContain('const radius = VEHICLE_SPECS[normalizeVehicleKind(r.kind)].radius;');
    expect(update).toContain('const halfBase = r.kind === \'gunship\' ? 1.35 : 0.95;');
    expect(update).toContain('const fX = -Math.sin(yaw);');
    expect(update).toContain('const rX = Math.cos(yaw);');
    expect(update).toContain('const hF = supportHeightAt(x + fX * halfBase, z + fZ * halfBase, radius * 0.6, map.colliders, maxH, map.ramps);');
    expect(update).toContain('const hB = supportHeightAt(x - fX * halfBase, z - fZ * halfBase, radius * 0.6, map.colliders, maxH, map.ramps);');
    expect(update).toContain('const hR = supportHeightAt(x + rX * halfBase, z + rZ * halfBase, radius * 0.6, map.colliders, maxH, map.ramps);');
    expect(update).toContain('const hL = supportHeightAt(x - rX * halfBase, z - rZ * halfBase, radius * 0.6, map.colliders, maxH, map.ramps);');
    expect(update).toContain('rampTargetPitch = Math.atan(clamp((hF - hB) / (2 * halfBase), -0.42, 0.42));');
    expect(update).toContain('rampTargetRoll = Math.atan(clamp((hR - hL) / (2 * halfBase), -0.42, 0.42));');
    expect(update).toContain('r.rampPitch += (rampTargetPitch - r.rampPitch) * rampFollow;');
    expect(update).toContain('r.rampRoll += (rampTargetRoll - r.rampRoll) * rampFollow;');
    expect(update).toContain('const targetRoll = destroyed ? 0.24 : (flying && r.grounded) ? r.rampRoll + bankRoll * 0.25 : bankRoll;');
    expect(update).toContain('const targetPitch = destroyed ? -0.1 : pitch + (flying ? r.rampPitch : 0);');
    // Flat surfaces sample equal heights, so both targets stay 0 and the craft levels.
    expect(update).toContain('let rampTargetPitch = 0;');
    expect(update).toContain('let rampTargetRoll = 0;');
  });

  it('applies the landing camera dip to the chase camera and keeps HUD styles', () => {
    expect(engine).toContain('const camY = clamp(this.vehicleCamY + shakeY + this.cameraDip.value * 0.6, 1.4, hardCamMaxY);');
    const cam = slice(engine, 'private updateCameraAndViewmodel(', '// First person camera + procedural weapon rig.');
    expect(cam).toContain('this.cameraDip.setParams(rigCfg.landingDipStiffness, rigCfg.landingDipDamping);');
    expect(cam).toContain('this.cameraDip.update(dt);');
    expect(cam).toContain('baseLookY');

    expect(gameCss).toContain('.bu-vehicle-respawn {');
    expect(gameCss).toContain('.bu-wreck-row {');
    expect(gameCss).toContain('.bu-wreck-row[hidden] { display: none; }');
    expect(gameCss).toContain('.bu-kf-row.bu-kf-vehicle { border-right-color: #ffb25c; }');
    expect(gameCss).toContain('.bu-kf-row.bu-kf-vehicle.is-respawned { border-right-color: #8be28b; }');
    const theme = gameCss.slice(gameCss.indexOf('MODERN TACTICAL THEME'));
    expect(theme).toContain('.bu-vehicle-respawn { top: 312px; }');
    expect(theme).toContain('.bu-wreck-row.is-ready { border-left-color: #9fbf9a; }');
    expect(theme).not.toMatch(/#7df9ff|#4cc9f0|#62e8ff/i);
  });

  it('is spec-driven for every flying and ground vehicle kind', () => {
    const update = slice(engine, 'private updateVehicles(dt: number, renderTime: number): void {', 'private parkedCameraBoom(');
    // Landing behaviour follows the shared spec flag and the generic feed/tracker,
    // so both flying kinds are handled and ground kinds never trigger it.
    expect(update).toContain('const spec = vehicleViewSpec(r.kind);');
    expect(update).toContain('if (flying && !destroyed && this.map) {');
    expect(update).not.toContain("r.kind === 'skybike' &&");
    expect(hud).toContain('VEHICLE_SPECS[norm].name.toUpperCase()');
    expect(hud).toContain('VEHICLE_SPECS[kind].name.toUpperCase()');
    expect(engine).toContain("this.hud.addVehicleFeed(r.kind, 'destroyed');");
    expect(engine).toContain("this.hud.addVehicleFeed(r.kind, 'respawned');");
    for (const kind of ALL_KINDS) {
      const spec = VEHICLE_SPECS[kind];
      expect(typeof spec.flying).toBe('boolean');
      expect(spec.flying).toBe(kind === 'skybike' || kind === 'gunship');
    }
  });
});
