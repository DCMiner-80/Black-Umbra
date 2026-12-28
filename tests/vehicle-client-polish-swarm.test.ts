// Vehicle client polish: respawn snap and landed flight state on the HUD.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const engine = read('src/game/engine.ts');
const hud = read('src/game/hud.ts');

describe('vehicle respawn and landing client polish', () => {
  it('snaps a vehicle to its new pose after a respawn or a large server jump', () => {
    const start = engine.indexOf('private syncVehicles(');
    const end = engine.indexOf('private handleLocalSnapshot(', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const sync = engine.slice(start, end);

    // Existing interpolation buffer stays in place for normal snapshots.
    expect(sync).toContain('r.samples.push({');
    expect(sync).toContain('if (r.samples.length > 20) r.samples.shift();');

    // Destroyed -> alive (respawn) or a large position jump clears the old samples first.
    expect(sync).toMatch(/const justRespawned = r\.current\.health <= 0 && v\.health > 0;/);
    expect(sync).toMatch(/const jumped = Math\.hypot\(v\.x - r\.x, v\.z - r\.z\) > 6;/);
    expect(sync).toMatch(/if \(justRespawned \|\| jumped\) r\.samples\.length = 0;/);
    expect(sync.indexOf('r.samples.length = 0')).toBeLessThan(sync.indexOf('r.samples.push({'));

    // The client still interpolates and extrapolates every frame for normal motion.
    expect(engine).toContain('private updateVehicles(dt: number, renderTime: number): void {');
    expect(engine).toContain('const alpha = clamp((renderTime - a.t) / Math.max(1, b.t - a.t), 0, 1);');
  });

  it('computes when a flying vehicle is landed from the local map support surface', () => {
    expect(engine).toMatch(/import \{[\s\S]*?supportHeightAt,[\s\S]*?\} from '\.\.\/\.\.\/shared\/movement';/);
    const start = engine.indexOf('private updateHudLive(');
    const end = engine.indexOf('// Resize', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const live = engine.slice(start, end);

    // Keep the exact lines other HUD tests rely on.
    expect(live).toContain('info.vehicleAltitude = veh?.y ?? 0;');
    expect(live).toContain('info.vehicleVerticalSpeed = veh?.vy ?? 0;');

    expect(live).toContain('let vehicleLanded = false;');
    expect(live).toMatch(/if \(veh && this\.map\) \{/);
    expect(live).toMatch(/const spec = vehicleViewSpec\(veh\.kind\);/);
    expect(live).toMatch(/if \(spec\.flying\) \{/);
    expect(live).toMatch(/const radius = VEHICLE_SPECS\[normalizeVehicleKind\(veh\.kind\)\]\.radius;/);
    expect(live).toContain(
      'const support = supportHeightAt(veh.x, veh.z, radius, this.map.colliders, veh.y + 0.6, this.map.ramps);',
    );
    expect(live).toContain('vehicleLanded = veh.y <= support + 0.06 && Math.abs(veh.vy) < 0.6;');
    expect(live).toContain('info.vehicleLanded = vehicleLanded;');
  });

  it('shows LANDED on the HUD while keeping HOVER, CLIMB and DESCEND', () => {
    expect(hud).toMatch(/interface HudLiveInfo \{[\s\S]*?vehicleLanded\?: boolean;[\s\S]*?\}/);
    expect(hud).toContain("? 'LANDED'");
    expect(hud).toContain("? 'CLIMB'");
    expect(hud).toContain("< -0.6 ? 'DESCEND' : 'HOVER'");
    expect(hud).toContain('data-ref="vehFlight">HOVER</span>');

    // LANDED takes priority over the vertical-speed states.
    const landedAt = hud.indexOf("? 'LANDED'");
    const climbAt = hud.indexOf("? 'CLIMB'", landedAt);
    const descendAt = hud.indexOf("? 'DESCEND'", landedAt);
    expect(landedAt).toBeGreaterThan(-1);
    expect(climbAt).toBeGreaterThan(landedAt);
    expect(descendAt).toBeGreaterThan(climbAt);
    expect(hud).toMatch(/this\.refs\.vehFlight\.dataset\.state = flight\.toLowerCase\(\);/);
  });
});
