import type {
  BallState,
  BotDifficulty,
  FlagState,
  GameMode,
  HillState,
  MapCollider,
  MapDef,
  PickupSnapshot,
  PlayerInput,
  ProjectileSnapshot,
  Team,
  VehicleKind,
} from '../shared/types';
import { EMPTY_INPUT } from '../shared/types';
import {
  BOT_DIFFICULTY,
  CROUCH_EYE,
  GUNSHIP_HOVER_HEIGHT,
  PLAYER_EYE,
  PLAYER_HEIGHT,
  SKYBIKE_HOVER_HEIGHT,
  VEHICLE_ENTER_RANGE,
  VEHICLE_SPECS,
  WEAPONS,
  normalizeVehicleKind,
} from '../shared/weapons';
import { MOAB_BLAST_RADIUS_MIN, MOAB_BLAST_RADIUS_RATIO } from '../shared/moab';
import {
  circleFreeAtHeight,
  clamp,
  dist2D,
  lerpAngle,
  normalizeAngle,
  resolveCircleVsCollidersAtHeight,
  segmentBlockedAtHeight,
} from '../shared/collision';
import type { InternalPlayer } from './match';
import { rampHeightAt } from '../shared/movement';

/** Ground bot navigation: alive at player height, with a small body radius around walls. */
const NAV_CLEARANCE = 0.8;
const NAV_BODY_RADIUS = 0.45;

function navPointFree(map: MapDef, x: number, z: number, margin = 0.6): boolean {
  // Waypoints are for ground routing: keep bots off ramp slopes so a target
  // node never sits several metres in the air on a ramp or deck.
  if (rampHeightAt(x, z, map.ramps) > 0.3) return false;
  return circleFreeAtHeight(
    x,
    z,
    NAV_CLEARANCE,
    0,
    PLAYER_HEIGHT,
    map.halfSize - margin,
    map.colliders,
  );
}

function navSegmentBlocked(ax: number, az: number, bx: number, bz: number, colliders: MapCollider[]): boolean {
  return segmentBlockedAtHeight(ax, az, bx, bz, 0, PLAYER_HEIGHT, colliders, NAV_BODY_RADIUS);
}

interface NavGraph {
  nodes: [number, number][];
  adj: number[][];
}

// Maps are immutable after creation: built-in maps are shared singletons and Forge
// maps are rebuilt per room. Cache the route graph per map object so every bot on a
// map shares one build instead of rebuilding the same nodes and edges at match start.
const navGraphCache = new WeakMap<MapDef, NavGraph>();

function getNavGraph(map: MapDef): NavGraph {
  const cached = navGraphCache.get(map);
  if (cached) return cached;

  const raw: [number, number][] = map.nav.length > 0 ? map.nav : [];
  // Height-aware node filter keeps tunnel-interior waypoints that sit under a
  // roof slab while still rejecting solid walls, crates and rocks.
  let nodes = raw.filter(([x, z]) => navPointFree(map, x, z));
  const extra: [number, number][] = [];
  const add = (x: number, z: number): void => {
    if (!navPointFree(map, x, z, 0.7)) return;
    for (const n of nodes) if (dist2D(n[0], n[1], x, z) < 1.4) return;
    for (const n of extra) if (dist2D(n[0], n[1], x, z) < 1.4) return;
    extra.push([x, z]);
  };
  // Coarse floor grid: guarantees routes through diagonal gaps and around Forge objects.
  const centers: [number, number][] = [[map.ballSpawn[0], map.ballSpawn[2]], ...map.hillPoints.map((p) => [p[0], p[2]] as [number, number])];
  for (const [cx, cz] of centers) {
    for (const r of [14.5, 6.8]) {
      for (let k = 0; k < 4; k++) {
        const ang = Math.PI / 4 + (k * Math.PI) / 2;
        add(cx + Math.cos(ang) * r, cz + Math.sin(ang) * r);
      }
    }
  }
  if (map.id === 'forge_custom' || nodes.length < 4) {
    const step = 6;
    const lim = map.halfSize - 4;
    for (let x = -lim; x <= lim; x += step) {
      for (let z = -lim; z <= lim; z += step) {
        add(x, z);
      }
    }
  }
  for (const n of extra) nodes.push(n);
  if (nodes.length === 0) {
    nodes = [
      [map.bases.alpha.x, map.bases.alpha.z],
      [map.bases.bravo.x, map.bases.bravo.z],
    ];
  }
  const adj = nodes.map((a, i) => {
    const list: number[] = [];
    for (let j = 0; j < nodes.length; j++) {
      if (i === j) continue;
      const b = nodes[j];
      if (dist2D(a[0], a[1], b[0], b[1]) > 48) continue;
      // Ground-height segment test lets routes pass under tunnel ceilings and
      // raised decks while still routing around walls, rocks and cover.
      if (navSegmentBlocked(a[0], a[1], b[0], b[1], map.colliders)) continue;
      list.push(j);
    }
    return list;
  });
  const graph: NavGraph = { nodes, adj };
  navGraphCache.set(map, graph);
  return graph;
}

export interface BotVehicleInfo {
  id: string;
  kind: VehicleKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  health: number;
  maxHealth: number;
  driverId: string | null;
  destroyedAt: number | null;
}

export interface BotProjectileInfo {
  kind: ProjectileSnapshot['kind'];
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  team: Team;
  ownerId: string;
  fuseAt: number;
}

export interface BotThinkContext {
  now: number;
  dt: number;
  mode: GameMode;
  map: MapDef;
  colliders: MapCollider[];
  self: InternalPlayer;
  players: InternalPlayer[];
  pickups: PickupSnapshot[];
  /** Live vehicle state, built once per tick by Match.updateBots. */
  vehicles?: BotVehicleInfo[];
  /** Live projectiles, used to predict and dodge incoming M.O.A.B. drops. */
  projectiles?: BotProjectileInfo[];
  ball: BallState | null;
  flags: Record<Team, FlagState> | null;
  hill: HillState | null;
  lineBlocked: (ax: number, az: number, bx: number, bz: number) => boolean;
  /** Height-aware sight test from one eye point to another. Falls back to lineBlocked when absent. */
  lineBlockedAt?: (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => boolean;
}

type GoalKind = 'fight' | 'objective' | 'carry';
interface Goal {
  x: number;
  z: number;
  kind: GoalKind;
}

function otherTeam(team: Team): Team {
  return team === 'alpha' ? 'bravo' : 'alpha';
}

function angleDelta(a: number, b: number): number {
  return normalizeAngle(a - b);
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

export class BotController {
  private readonly id: string;
  private readonly difficulty: BotDifficulty;
  private readonly nodes: [number, number][];
  private readonly adj: number[][];
  private readonly navColliders: MapCollider[];
  private readonly slot: number;

  private targetId: string | null = null;
  private reactionUntil = 0;
  private aimYaw = 0;
  private aimPitch = 0;
  private aimInit = false;
  private wantYaw = 0;
  private wantPitch = 0;
  private targetDist = 999;
  private hasTargetAim = false;

  private strafeDir = 1;
  private strafeFlipAt = 0;
  private errYaw = 0;
  private errPitch = 0;
  private errAt = 0;

  private goal: [number, number] | null = null;
  private path: [number, number][] = [];
  private pathAt = 0;

  private lastX = NaN;
  private lastZ = NaN;
  private stuckAccum = 0;
  private unstickUntil = 0;
  private unstickPoint: [number, number] | null = null;

  private nextGrenadeAt = 0;
  private nextEquipAt = 0;
  private nextJumpAt = 0;

  private safeGoal: [number, number] | null = null;
  private safeAt = 0;
  private kiteGoal: [number, number] | null = null;
  private kiteAt = 0;

  // Vehicle use: one vehicle target at a time, with a cooldown so bots do not
  // stampede the nearest hull on every tick.
  private vehicleGoalId: string | null = null;
  private nextVehicleSeekAt = 0;

  constructor(id: string, difficulty: BotDifficulty, map: MapDef) {
    this.id = id;
    this.difficulty = difficulty;
    this.slot = hashString(id) % 6;

    const graph = getNavGraph(map);
    this.nodes = graph.nodes;
    this.adj = graph.adj;
    this.navColliders = map.colliders;
  }

  think(ctx: BotThinkContext): PlayerInput {
    const self = ctx.self;
    const now = ctx.now;
    const dt = ctx.dt;
    const input: PlayerInput = { ...EMPTY_INPUT, seq: ++self.lastInputSeq, yaw: self.yaw, pitch: self.pitch };
    if (!self.alive) {
      return { ...input, seq: 0 };
    }
    if (!this.aimInit) {
      this.aimYaw = self.yaw;
      this.aimPitch = self.pitch;
      this.aimInit = true;
    }
    if (self.vehicleId) {
      return this.thinkInVehicle(ctx, input);
    }

    const profile = BOT_DIFFICULTY[this.difficulty];
    const accuracy = profile.accuracy;

    // Pick the closest enemy with line of sight. Players inside vehicles are valid
    // targets: the shot aims at the hull and damages the vehicle.
    const selfEye = self.y + (self.crouching ? CROUCH_EYE : PLAYER_EYE);
    const spotted = this.combatTarget(ctx, self, selfEye, 68);
    const target: InternalPlayer | null = spotted?.target ?? null;
    const targetDist = spotted?.dist ?? Infinity;
    const targetPoint = spotted?.point ?? null;
    if (target && target.id !== this.targetId) {
      this.targetId = target.id;
      this.reactionUntil = now + profile.reactionMs * (0.65 + Math.random() * 0.6);
      this.errAt = 0;
    }
    if (!target) this.targetId = null;

    // An incoming enemy M.O.A.B. overrides everything: sprint straight away from
    // the predicted blast circle. This is the main counterplay for ground bots.
    const threat = this.findMoabThreat(ctx, self);
    if (threat) {
      this.vehicleGoalId = null;
      const awayYaw = Math.atan2(-threat.x, -threat.z);
      this.aimYaw = awayYaw;
      this.aimPitch = 0;
      input.yaw = normalizeAngle(awayYaw);
      input.pitch = 0;
      input.forward = 1;
      input.strafe = 0;
      input.sprint = true;
      input.fire = false;
      input.reload = false;
      this.lastX = self.x;
      this.lastZ = self.z;
      return input;
    }

    // Short vehicle trip on foot: only in combat modes, never while carrying an
    // objective, and never while a close enemy needs shooting.
    const seeking = this.seekVehicle(ctx, self, target !== null, targetDist, now);
    if (seeking) {
      if (seeking.enter) {
        input.interact = true;
        input.yaw = normalizeAngle(self.yaw);
        this.vehicleGoalId = null;
        this.nextVehicleSeekAt = now + 2500;
        return input;
      }
      const vx = seeking.x - self.x;
      const vz = seeking.z - self.z;
      const vl = Math.hypot(vx, vz);
      if (vl > 0.25) {
        const moveX = vx / vl;
        const moveZ = vz / vl;
        this.aimYaw = Math.atan2(-moveX, -moveZ);
        this.aimPitch = 0;
        input.yaw = normalizeAngle(this.aimYaw);
        input.forward = 1;
        input.sprint = true;
      } else {
        input.forward = 0;
      }
      this.lastX = self.x;
      this.lastZ = self.z;
      return input;
    }

    const goal = this.chooseGoal(ctx, target);
    const goalDist = dist2D(self.x, self.z, goal.x, goal.z);
    const useGoalPath = !(target && goal.kind === 'fight') && goalDist > 0.45;
    let wx = self.x;
    let wz = self.z;
    if (useGoalPath) {
      this.ensurePath(self, ctx, goal.x, goal.z, now);
      while (this.path.length > 1 && dist2D(self.x, self.z, this.path[0][0], this.path[0][1]) < 1.4) this.path.shift();
      const wp = this.path[0] ?? [goal.x, goal.z];
      wx = wp[0];
      wz = wp[1];
    }

    // Unstick: run to a nearby clear point for a moment.
    let moveX = 0;
    let moveZ = 0;
    const unsticking = now < this.unstickUntil && this.unstickPoint !== null;
    if (unsticking && this.unstickPoint) {
      const ux = this.unstickPoint[0] - self.x;
      const uz = this.unstickPoint[1] - self.z;
      const ul = Math.hypot(ux, uz);
      if (ul > 0.4) {
        moveX = ux / ul;
        moveZ = uz / ul;
      } else {
        this.unstickUntil = 0;
      }
    } else if (target && this.targetDistValid(target, self, targetDist) && goal.kind !== 'carry') {
      const tx = (target.x - self.x) / Math.max(0.001, targetDist);
      const tz = (target.z - self.z) / Math.max(0.001, targetDist);
      const { min: idealMin, max: idealMax } = this.idealRange(self.weapon);
      if (now >= this.strafeFlipAt) {
        this.strafeDir *= -1;
        this.strafeFlipAt = now + 900 + Math.random() * 1300;
      }
      const approach = targetDist > idealMax ? 1 : targetDist < idealMin ? -1 : 0;
      const strafeAmt = self.weapon === 'voidblade' ? 0.4 : 0.95;
      moveX = tx * approach + -tz * this.strafeDir * strafeAmt;
      moveZ = tz * approach + tx * this.strafeDir * strafeAmt;
      if (useGoalPath && goalDist > 0.8) {
        const gx = wx - self.x;
        const gz = wz - self.z;
        const gl = Math.hypot(gx, gz);
        if (gl > 0.3) {
          const weight = goal.kind === 'objective' ? (goalDist > 2.4 ? 0.6 : 0.95) : 0;
          moveX += (gx / gl) * weight;
          moveZ += (gz / gl) * weight;
        }
      }
    } else if (useGoalPath) {
      const gx = wx - self.x;
      const gz = wz - self.z;
      const gl = Math.hypot(gx, gz);
      const stopDist = dist2D(wx, wz, goal.x, goal.z) < 0.2 ? 0.55 : 0.9;
      if (gl > stopDist) {
        moveX = gx / gl;
        moveZ = gz / gl;
      }
    }

    // Stuck detection.
    const wantsMove = Math.hypot(moveX, moveZ) > 0.1;
    if (wantsMove && !Number.isNaN(this.lastX)) {
      const moved = dist2D(self.x, self.z, this.lastX, this.lastZ);
      if (moved < 0.02) this.stuckAccum += dt;
      else this.stuckAccum = Math.max(0, this.stuckAccum - dt * 0.6);
      if (this.stuckAccum > 0.42 && !unsticking) {
        this.stuckAccum = 0;
        const pt = this.pickUnstickPoint(ctx);
        this.unstickPoint = pt;
        this.unstickUntil = now + 520;
        this.strafeDir *= -1;
        this.pathAt = 0;
        this.nextJumpAt = 0;
        const ux = pt[0] - self.x;
        const uz = pt[1] - self.z;
        const ul = Math.hypot(ux, uz);
        if (ul > 0.05) {
          moveX = ux / ul;
          moveZ = uz / ul;
        }
      }
    }
    this.lastX = self.x;
    this.lastZ = self.z;

    // Aim.
    this.hasTargetAim = false;
    if (target) {
      const aimPoint = targetPoint ?? this.targetPoint(ctx, target);
      const tx = aimPoint.x - self.x;
      const tz = aimPoint.z - self.z;
      const d = Math.max(0.001, Math.hypot(tx, tz));
      const wantYaw = Math.atan2(-tx, -tz);
      const wantPitch = clamp(Math.atan2(aimPoint.y - selfEye, d), -1.2, 1.2);
      this.wantYaw = wantYaw;
      this.wantPitch = wantPitch;
      this.targetDist = d;
      this.hasTargetAim = true;
      if (now >= this.errAt) {
        const sigma = Math.max(0.009, (1 - accuracy) * 0.115 * (d > 28 ? 1.25 : 1) + 0.01);
        this.errYaw = (Math.random() * 2 - 1) * sigma;
        this.errPitch = (Math.random() * 2 - 1) * sigma * 0.55;
        this.errAt = now + 110 + Math.random() * 160;
      }
      const smooth = clamp(dt * 11, 0.15, 0.6);
      this.aimYaw = lerpAngle(this.aimYaw, wantYaw + this.errYaw, smooth);
      this.aimPitch += (wantPitch + this.errPitch - this.aimPitch) * smooth;
    } else if (Math.hypot(moveX, moveZ) > 0.1) {
      const wantYaw = Math.atan2(-moveX, -moveZ);
      const smooth = clamp(dt * 8, 0.12, 0.5);
      this.aimYaw = lerpAngle(this.aimYaw, wantYaw, smooth);
      this.aimPitch += (0 - this.aimPitch) * clamp(dt * 6, 0.1, 0.4);
    }

    // Convert world movement into yaw-relative input.
    const ml = Math.hypot(moveX, moveZ);
    if (ml > 0.01) {
      const nx = moveX / ml;
      const nz = moveZ / ml;
      const sy = Math.sin(this.aimYaw);
      const cy = Math.cos(this.aimYaw);
      input.forward = clamp(-sy * nx - cy * nz, -1, 1);
      input.strafe = clamp(cy * nx - sy * nz, -1, 1);
    }
    input.yaw = normalizeAngle(this.aimYaw);
    input.pitch = clamp(this.aimPitch, -1.25, 1.25);

    // Weapon handling.
    const weapon = self.weapon;
    const def = WEAPONS[weapon];
    const canFight = !self.hasFlag && !self.hasBall;
    if (canFight) {
      const lowAmmo = weapon !== 'voidblade' && self.ammo < Math.max(1, def.burst);
      if (lowAmmo) input.reload = true;
      if (!target && weapon !== 'voidblade' && self.ammo < def.magazine * 0.5) input.reload = true;
      if (weapon !== 'voidblade' && self.ammo <= 0) input.reload = true;
      if (weapon !== 'voidblade' && self.ammo > 0) {
        const semiSniper = (weapon === 'pulse' && this.targetDist > 24) || (weapon === 'dmr' && this.targetDist > 18);
        input.zoom = Boolean(target) && (semiSniper || weapon === 'sniper');
      }
      if (target && this.hasTargetAim && now >= this.reactionUntil && !self.reloading && !lowAmmo && self.ammo > 0) {
        const yawOk = Math.abs(angleDelta(this.aimYaw, this.wantYaw)) < (this.targetDist < 8 ? 0.34 : 0.2);
        const pitchOk = Math.abs(this.aimPitch - this.wantPitch) < 0.24;
        const maxR =
          weapon === 'voidblade' ? 4.3
          : weapon === 'shotgun' ? 14
          : weapon === 'smg' ? 38
          : weapon === 'sniper' ? 120
          : weapon === 'dmr' ? 95
          : weapon === 'lmg' ? 68
          : weapon === 'rocket' ? 46
          : weapon === 'gl' ? 44
          : weapon === 'sidearm' ? 45
          : 65;
        const minR = weapon === 'rocket' ? 6 : weapon === 'gl' ? 6.5 : weapon === 'sniper' ? 8 : 0;
        if (yawOk && pitchOk && this.targetDist >= minR && this.targetDist <= maxR) input.fire = true;
      }
    }

    // Equipment and grenades.
    if (canFight && self.equipment === 'bubble' && now >= this.nextEquipAt) {
      if (now - self.lastDamageAt < 800 && (self.shield < self.maxShieldBase * 0.35 || (self.maxShieldBase === 0 && self.health < 45))) {
        input.equipment = true;
        this.nextEquipAt = now + 6000;
      }
    }
    if (
      canFight &&
      target &&
      ctx.mode !== 'infection' &&
      now >= this.nextGrenadeAt &&
      this.targetDist > 9 &&
      this.targetDist < 34
    ) {
      let type: 'frag' | 'plasma' | null = null;
      if (self.frags > 0 && (self.plasmas <= 0 || Math.random() < 0.55)) type = 'frag';
      else if (self.plasmas > 0) type = 'plasma';
      if (type) {
        input.grenade = type;
        this.nextGrenadeAt = now + 4500 + Math.random() * 5000;
      }
    }

    // Jumping.
    if (unsticking) {
      if (self.onGround && now >= this.nextJumpAt) {
        input.jump = true;
        this.nextJumpAt = now + 190;
      }
    } else if (now >= this.nextJumpAt) {
      if (target && this.targetDist < 26) input.jump = true;
      this.nextJumpAt = now + 2300 + Math.random() * 2700;
    }

    // Tactical sprint on straight runs while not aiming, firing, crouched or reloading.
    input.sprint = input.forward > 0.55 && !input.zoom && !input.fire && !input.crouch && !input.reload && !self.reloading;

    return input;
  }

  /** Aim point for a player. Drivers/passengers are aimed at the vehicle hull centre. */
  private targetPoint(ctx: BotThinkContext, target: InternalPlayer): { x: number; y: number; z: number } {
    if (target.vehicleId && ctx.vehicles) {
      for (const v of ctx.vehicles) {
        if (v.id !== target.vehicleId) continue;
        const spec = VEHICLE_SPECS[normalizeVehicleKind(v.kind)];
        return { x: v.x, y: v.y + spec.hitHeight * 0.55, z: v.z };
      }
    }
    return {
      x: target.x,
      y: target.y + (target.crouching ? 0.95 : PLAYER_EYE),
      z: target.z,
    };
  }

  /** Nearest visible enemy, including enemies riding in vehicles. */
  private combatTarget(
    ctx: BotThinkContext,
    self: InternalPlayer,
    selfEye: number,
    maxRange: number,
  ): { target: InternalPlayer; dist: number; point: { x: number; y: number; z: number } } | null {
    let best: { target: InternalPlayer; dist: number; point: { x: number; y: number; z: number } } | null = null;
    let bestDist = Infinity;
    for (const e of ctx.players) {
      if (!e.alive || e.team === self.team || e.id === self.id) continue;
      const d = dist2D(self.x, self.z, e.x, e.z);
      const range = e.vehicleId ? Math.max(maxRange, 84) : maxRange;
      if (d > range || d >= bestDist) continue;
      const point = this.targetPoint(ctx, e);
      const blocked = ctx.lineBlockedAt
        ? ctx.lineBlockedAt(self.x, selfEye, self.z, point.x, point.y, point.z)
        : ctx.lineBlocked(self.x, self.z, point.x, point.z);
      if (blocked) continue;
      best = { target: e, dist: d, point };
      bestDist = d;
    }
    return best;
  }

  /**
   * Predict an enemy M.O.A.B. impact point and return a unit vector pointing away
   * from it. Returns null when no falling enemy bomb threatens this bot.
   */
  private findMoabThreat(ctx: BotThinkContext, self: InternalPlayer): { x: number; z: number; radius: number } | null {
    const projectiles = ctx.projectiles;
    if (!projectiles || projectiles.length === 0) return null;
    const defG = 12;
    const radius = Math.max(MOAB_BLAST_RADIUS_MIN, ctx.map.halfSize * MOAB_BLAST_RADIUS_RATIO);
    let best: { x: number; z: number; radius: number } | null = null;
    let bestTime = Infinity;
    for (const proj of projectiles) {
      if (proj.kind !== 'moab' || proj.team === self.team) continue;
      // Same gravity and fall integration as updateProjectiles: y = y0 + vy*t - 0.5*g*t^2.
      const y0 = Math.max(0, proj.y);
      const vy = proj.vy;
      const disc = vy * vy + 2 * defG * y0;
      let tHit = disc > 0 ? (vy + Math.sqrt(disc)) / defG : 0;
      if (!Number.isFinite(tHit) || tHit < 0) tHit = 0;
      const fuseT = Math.max(0, (proj.fuseAt - ctx.now) / 1000);
      const t = Math.min(tHit, fuseT);
      const ix = clamp(proj.x + proj.vx * t, -ctx.map.halfSize, ctx.map.halfSize);
      const iz = clamp(proj.z + proj.vz * t, -ctx.map.halfSize, ctx.map.halfSize);
      const dx = self.x - ix;
      const dz = self.z - iz;
      const d = Math.hypot(dx, dz);
      if (d > radius + 3) continue;
      if (t >= bestTime) continue;
      bestTime = t;
      let ax = dx;
      let az = dz;
      const al = Math.hypot(ax, az);
      if (al < 0.05) {
        const ang = (this.slot / 6) * Math.PI * 2 + 0.7;
        ax = Math.cos(ang);
        az = Math.sin(ang);
      } else {
        ax /= al;
        az /= al;
      }
      best = { x: ax, z: az, radius };
    }
    return best;
  }

  private vehicleClaimedByCloserBot(ctx: BotThinkContext, self: InternalPlayer, v: BotVehicleInfo): boolean {
    const mine = dist2D(self.x, self.z, v.x, v.z);
    for (const p of ctx.players) {
      if (p.id === self.id || !p.alive || p.team !== self.team || p.vehicleId) continue;
      if (!p.isBot && !p.botControlled) continue;
      if (p.hasFlag || p.hasBall) continue;
      const d = dist2D(p.x, p.z, v.x, v.z);
      if (d > 28) continue;
      if (d < mine - 0.05 || (Math.abs(d - mine) <= 0.05 && p.id < self.id)) return true;
    }
    return false;
  }

  private teamVehicleCount(ctx: BotThinkContext, team: Team): number {
    let n = 0;
    for (const p of ctx.players) {
      if (p.alive && p.team === team && p.vehicleId) n++;
    }
    return n;
  }

  /** Walk to a nearby free vehicle, then press interact. Returns null when not seeking. */
  private seekVehicle(
    ctx: BotThinkContext,
    self: InternalPlayer,
    hasTarget: boolean,
    targetDist: number,
    now: number,
  ): { x: number; z: number; enter: boolean } | null {
    const canUse =
      self.onGround &&
      !self.hasFlag &&
      !self.hasBall &&
      (ctx.mode === 'slayer' || (ctx.mode === 'infection' && self.team === 'alpha')) &&
      (!hasTarget || targetDist >= 26) &&
      this.teamVehicleCount(ctx, self.team) < 2;
    if (!canUse) {
      this.vehicleGoalId = null;
      return null;
    }
    const vehicles = ctx.vehicles;
    if (!vehicles || vehicles.length === 0) return null;

    let veh: BotVehicleInfo | null = null;
    if (this.vehicleGoalId) {
      veh = vehicles.find((v) => v.id === this.vehicleGoalId) ?? null;
      if (!veh || veh.destroyedAt !== null || veh.driverId) {
        veh = null;
        this.vehicleGoalId = null;
      } else if (this.vehicleClaimedByCloserBot(ctx, self, veh)) {
        veh = null;
        this.vehicleGoalId = null;
      }
    }
    if (!veh && now >= this.nextVehicleSeekAt) {
      let best: BotVehicleInfo | null = null;
      let bestD = 27;
      for (const v of vehicles) {
        if (v.destroyedAt !== null || v.driverId) continue;
        const spec = VEHICLE_SPECS[normalizeVehicleKind(v.kind)];
        if (Math.abs(v.y - self.y) > spec.enterVerticalTolerance + 1.0) continue;
        const d = dist2D(self.x, self.z, v.x, v.z);
        if (d >= bestD) continue;
        if (this.vehicleClaimedByCloserBot(ctx, self, v)) continue;
        best = v;
        bestD = d;
      }
      if (best) {
        this.vehicleGoalId = best.id;
        veh = best;
      } else {
        this.nextVehicleSeekAt = now + 1500;
        return null;
      }
    }
    if (!veh) return null;
    const spec = VEHICLE_SPECS[normalizeVehicleKind(veh.kind)];
    const d = dist2D(self.x, self.z, veh.x, veh.z);
    if (d <= VEHICLE_ENTER_RANGE - 0.2 && Math.abs(veh.y - self.y) <= spec.enterVerticalTolerance + 0.6) {
      return { x: veh.x, z: veh.z, enter: true };
    }
    this.ensurePath(self, ctx, veh.x, veh.z, now);
    while (this.path.length > 1 && dist2D(self.x, self.z, this.path[0][0], this.path[0][1]) < 1.4) this.path.shift();
    const wp = this.path[0] ?? [veh.x, veh.z];
    return { x: wp[0], z: wp[1], enter: false };
  }

  /** Drive and fight from a vehicle. Never releases the M.O.A.B. automatically. */
  private thinkInVehicle(ctx: BotThinkContext, input: PlayerInput): PlayerInput {
    const self = ctx.self;
    const now = ctx.now;
    const dt = ctx.dt;
    const veh = ctx.vehicles?.find((v) => v.id === self.vehicleId) ?? null;
    if (!veh || veh.destroyedAt !== null) return { ...input, seq: 0 };
    const kind = normalizeVehicleKind(veh.kind);
    const air = kind === 'skybike' || kind === 'gunship';
    const profile = BOT_DIFFICULTY[this.difficulty];
    const accuracy = profile.accuracy;
    const selfEye = veh.y + 1.2;
    const maxTargetRange = kind === 'skybike' ? 100 : kind === 'gunship' ? 110 : kind === 'tank' ? 90 : 72;
    const spotted = this.combatTarget(ctx, self, selfEye, maxTargetRange);
    const target = spotted?.target ?? null;
    const point = spotted?.point ?? null;
    const targetDist = spotted?.dist ?? Infinity;
    if (target && target.id !== this.targetId) {
      this.targetId = target.id;
      this.reactionUntil = now + profile.reactionMs * (0.65 + Math.random() * 0.6);
      this.errAt = 0;
    }
    if (!target) this.targetId = null;

    const threat = this.findMoabThreat(ctx, self);
    if (threat) {
      // Drive away from the predicted blast. Air vehicles also climb above the
      // vertical cut-off of the M.O.A.B. sphere.
      const desired = Math.atan2(-threat.x, -threat.z);
      const delta = angleDelta(desired, veh.yaw);
      input.steer = clamp(-delta * 2.2, -1, 1);
      input.forward = 1;
      input.sprint = true;
      if (air) {
        input.jump = veh.y < 34;
        input.crouch = veh.y > 38;
      }
      this.aimYaw = desired;
      this.aimPitch = 0;
      input.yaw = normalizeAngle(desired);
      input.pitch = 0;
      input.fire = false;
      input.moab = false;
      return input;
    }

    let destX: number;
    let destZ: number;
    if (target) {
      destX = target.x;
      destZ = target.z;
    } else {
      const enemy = this.nearestOf(self, ctx.players.filter((p) => p.alive && p.team !== self.team));
      if (enemy) {
        destX = enemy.x;
        destZ = enemy.z;
      } else {
        const base = ctx.map.bases[otherTeam(self.team)];
        destX = base.x;
        destZ = base.z;
      }
    }
    const destDist = Math.hypot(destX - self.x, destZ - self.z);
    const stopDist = target ? 11 : 3;
    const throttle = destDist > stopDist ? 1 : 0;
    let steer = 0;
    if (throttle > 0) {
      const driveYaw = Math.atan2(-(destX - self.x), -(destZ - self.z));
      const delta = angleDelta(driveYaw, veh.yaw);
      steer = clamp(-delta * 2.0, -1, 1);
    }
    input.forward = throttle;
    input.steer = steer;
    input.strafe = steer;
    input.sprint = throttle > 0 && (target ? targetDist > 28 : destDist > 14);
    if (air) {
      const cruise = kind === 'gunship'
        ? Math.max(GUNSHIP_HOVER_HEIGHT + 5, 11)
        : Math.max(SKYBIKE_HOVER_HEIGHT + 5, 9);
      const ceiling = kind === 'gunship' ? 25 : 23;
      if (veh.y < cruise - 1) {
        input.jump = true;
        input.crouch = false;
      } else if (veh.y > ceiling + 3) {
        input.jump = false;
        input.crouch = true;
      } else {
        input.jump = false;
        input.crouch = false;
      }
    }

    let wantYaw = Math.atan2(-(destX - self.x), -(destZ - self.z));
    let wantPitch = 0;
    if (target && point) {
      const dx = point.x - self.x;
      const dz = point.z - self.z;
      const d = Math.max(0.001, Math.hypot(dx, dz));
      wantYaw = Math.atan2(-dx, -dz);
      const originY = veh.y + (air ? 0.9 : 1.2);
      wantPitch = clamp(Math.atan2(point.y - originY, d), -0.75, 0.75);
      this.targetDist = d;
      if (now >= this.errAt) {
        const sigma = Math.max(0.006, (1 - accuracy) * 0.075 * (d > 35 ? 1.2 : 1) + 0.008);
        this.errYaw = (Math.random() * 2 - 1) * sigma;
        this.errPitch = (Math.random() * 2 - 1) * sigma * 0.5;
        this.errAt = now + 130 + Math.random() * 140;
      }
      const smooth = clamp(dt * (air ? 8 : 10), 0.15, 0.65);
      this.aimYaw = lerpAngle(this.aimYaw, wantYaw + this.errYaw, smooth);
      this.aimPitch += (wantPitch + this.errPitch - this.aimPitch) * smooth;
      this.wantYaw = wantYaw;
      this.wantPitch = wantPitch;
      this.hasTargetAim = true;
    } else {
      const smooth = clamp(dt * 6, 0.1, 0.4);
      this.aimYaw = lerpAngle(this.aimYaw, wantYaw, smooth);
      this.aimPitch += (0 - this.aimPitch) * smooth;
      this.hasTargetAim = false;
    }
    input.yaw = normalizeAngle(this.aimYaw);
    input.pitch = clamp(this.aimPitch, -1.1, 1.1);

    if (target && point && this.hasTargetAim && now >= this.reactionUntil) {
      const yawOk = Math.abs(angleDelta(this.aimYaw, wantYaw)) < (air ? 0.55 : 0.16);
      const pitchOk = Math.abs(this.aimPitch - wantPitch) < (air ? 0.4 : 0.2);
      const maxFireRange = kind === 'gunship' ? 115 : kind === 'skybike' ? 100 : kind === 'tank' ? 95 : 70;
      if (yawOk && pitchOk && targetDist <= maxFireRange) input.fire = true;
    }
    // Bots never drop the Skybike M.O.A.B. on their own.
    input.moab = false;
    return input;
  }

  private targetDistValid(_target: InternalPlayer, _self: InternalPlayer, d: number): boolean {
    return d < 70;
  }

  private idealRange(weapon: string): { min: number; max: number } {
    switch (weapon) {
      case 'shotgun':
        return { min: 3.5, max: 9 };
      case 'smg':
        return { min: 5, max: 16 };
      case 'sniper':
        return { min: 20, max: 52 };
      case 'dmr':
        return { min: 16, max: 42 };
      case 'lmg':
        return { min: 12, max: 32 };
      case 'rocket':
        return { min: 14, max: 36 };
      case 'gl':
        return { min: 13, max: 32 };
      case 'sidearm':
        return { min: 7, max: 22 };
      case 'voidblade':
        return { min: 0.8, max: 3.2 };
      case 'pulse':
      default:
        return { min: 11, max: 28 };
    }
  }

  private chooseGoal(ctx: BotThinkContext, target: InternalPlayer | null): Goal {
    const self = ctx.self;
    const now = ctx.now;
    switch (ctx.mode) {
      case 'slayer': {
        if (target) return { x: self.x, z: self.z, kind: 'fight' };
        const pad = this.pickupGoal(ctx, 32);
        if (pad) return { x: pad[0], z: pad[1], kind: 'objective' };
        const enemy = this.nearestOf(self, ctx.players.filter((p) => p.alive && p.team !== self.team));
        if (enemy) return { x: enemy.x, z: enemy.z, kind: 'objective' };
        const base = ctx.map.bases[self.team];
        return { x: base.x, z: base.z, kind: 'objective' };
      }
      case 'ctf': {
        const flags = ctx.flags;
        if (!flags) {
          const base = ctx.map.bases[self.team];
          return { x: base.x, z: base.z, kind: 'objective' };
        }
        const own = flags[self.team];
        const enemyTeam = otherTeam(self.team);
        const ef = flags[enemyTeam];
        if (self.hasFlag) {
          const base = ctx.map.bases[self.team];
          return { x: base.x, z: base.z, kind: 'carry' };
        }
        if (own.state === 'carried' && own.carrier) {
          const c = ctx.players.find((p) => p.id === own.carrier);
          if (c) return { x: c.x, z: c.z, kind: 'objective' };
        }
        if (own.state === 'dropped') return { x: own.x, z: own.z, kind: 'objective' };
        if (ef.state === 'carried' && ef.carrier) {
          const c = ctx.players.find((p) => p.id === ef.carrier);
          if (c) {
            if (c.team !== self.team) return { x: c.x, z: c.z, kind: 'objective' };
            const base = ctx.map.bases[self.team];
            return { x: c.x * 0.65 + base.x * 0.35, z: c.z * 0.65 + base.z * 0.35, kind: 'objective' };
          }
        }
        if (ef.state === 'dropped') return { x: ef.x, z: ef.z, kind: 'objective' };
        const pad = this.pickupGoal(ctx, 22);
        if (pad && !target) return { x: pad[0], z: pad[1], kind: 'objective' };
        return { x: ef.x, z: ef.z, kind: 'objective' };
      }
      case 'oddball': {
        const ball = ctx.ball;
        if (!ball) return { x: ctx.map.bases[self.team].x, z: ctx.map.bases[self.team].z, kind: 'objective' };
        const enemies = ctx.players.filter((p) => p.alive && p.team !== self.team);
        if (self.hasBall) {
          const kg = this.kiteGoalFor(ctx, enemies, now);
          return { x: kg[0], z: kg[1], kind: 'carry' };
        }
        if (ball.state === 'carried' && ball.carrier) {
          const c = ctx.players.find((p) => p.id === ball.carrier);
          if (c) {
            if (c.team !== self.team) return { x: c.x, z: c.z, kind: 'objective' };
            const base = ctx.map.bases[self.team];
            return { x: c.x * 0.65 + base.x * 0.35, z: c.z * 0.65 + base.z * 0.35, kind: 'objective' };
          }
        }
        return { x: ball.x, z: ball.z, kind: 'objective' };
      }
      case 'koth': {
        const hill = ctx.hill;
        if (!hill) return { x: 0, z: 0, kind: 'objective' };
        const ang = (this.slot / 6) * Math.PI * 2;
        const r = target ? 1.8 : 2.2;
        return { x: hill.x + Math.cos(ang + hill.index * 0.9) * r, z: hill.z + Math.sin(ang + hill.index * 0.9) * r, kind: 'objective' };
      }
      case 'infection': {
        if (self.team === 'bravo') {
          if (target) return { x: self.x, z: self.z, kind: 'fight' };
          const survivors = ctx.players.filter((p) => p.alive && p.team === 'alpha' && !p.pendingInfected);
          const near = this.nearestOf(self, survivors);
          if (near) return { x: near.x, z: near.z, kind: 'objective' };
          const base = ctx.map.bases.alpha;
          return { x: base.x, z: base.z, kind: 'objective' };
        }
        if (now >= this.safeAt || !this.safeGoal) {
          this.safeGoal = this.findSafeGoal(ctx);
          this.safeAt = now + 1400;
        }
        const sg = this.safeGoal ?? [ctx.map.bases.alpha.x, ctx.map.bases.alpha.z];
        return { x: sg[0], z: sg[1], kind: 'objective' };
      }
      default:
        return { x: self.x, z: self.z, kind: 'fight' };
    }
  }

  private nearestOf(self: InternalPlayer, list: InternalPlayer[]): InternalPlayer | null {
    let best: InternalPlayer | null = null;
    let bd = Infinity;
    for (const p of list) {
      if (!p.alive) continue;
      const d = dist2D(self.x, self.z, p.x, p.z);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  private pickupGoal(ctx: BotThinkContext, maxDist: number): [number, number] | null {
    const self = ctx.self;
    if (self.weapon !== 'pulse' && self.weapon !== 'sidearm') return null;
    let best: [number, number] | null = null;
    let bd = maxDist;
    for (const pk of ctx.pickups) {
      if (!pk.available) continue;
      const isGun = pk.kind === 'weapon' && ['sniper', 'rocket', 'shotgun', 'voidblade', 'smg', 'dmr', 'lmg', 'gl'].includes(pk.item);
      const isShield = pk.item === 'overshield';
      if (!isGun && !isShield) continue;
      if (pk.item === self.weapon || pk.item === self.secondary) continue;
      const d = dist2D(self.x, self.z, pk.x, pk.z);
      if (isShield && d > Math.min(14, maxDist)) continue;
      if (d < bd) {
        bd = d;
        best = [pk.x, pk.z];
      }
    }
    return best;
  }

  private kiteGoalFor(ctx: BotThinkContext, enemies: InternalPlayer[], now: number): [number, number] {
    const self = ctx.self;
    if (now >= this.kiteAt || !this.kiteGoal) {
      let best: [number, number] = [ctx.map.bases[self.team].x, ctx.map.bases[self.team].z];
      let bestScore = -Infinity;
      for (const n of this.nodes) {
        const fromSelf = dist2D(self.x, self.z, n[0], n[1]);
        if (fromSelf > 46) continue;
        let minEnemy = 30;
        for (const e of enemies) minEnemy = Math.min(minEnemy, dist2D(n[0], n[1], e.x, e.z));
        const score = minEnemy - fromSelf * 0.12 + Math.random() * 0.5;
        if (score > bestScore) {
          bestScore = score;
          best = n;
        }
      }
      this.kiteGoal = best;
      this.kiteAt = now + 1700 + Math.random() * 700;
    }
    return this.kiteGoal;
  }

  private findSafeGoal(ctx: BotThinkContext): [number, number] {
    const self = ctx.self;
    const infected = ctx.players.filter((p) => p.alive && p.team !== self.team);
    const mates = ctx.players.filter((p) => p.alive && p.team === self.team && p.id !== self.id && !p.vehicleId);
    const base = ctx.map.bases[self.team];
    if (infected.length === 0) return [base.x, base.z];
    let best: [number, number] = [base.x, base.z];
    let bestScore = -Infinity;
    for (const n of this.nodes) {
      const fromSelf = dist2D(self.x, self.z, n[0], n[1]);
      if (fromSelf > 42) continue;
      let minInf = 40;
      for (const e of infected) minInf = Math.min(minInf, dist2D(n[0], n[1], e.x, e.z));
      let mateNear = 0;
      for (const m of mates) if (dist2D(n[0], n[1], m.x, m.z) < 9) mateNear++;
      let score = minInf - fromSelf * 0.11 + mateNear * 3.0 + Math.random() * 0.4;
      if (minInf < 5) score -= 25;
      if (score > bestScore) {
        bestScore = score;
        best = n;
      }
    }
    return best;
  }

  private pickUnstickPoint(ctx: BotThinkContext): [number, number] {
    const self = ctx.self;
    const options = this.nodes.filter((n) => {
      const d = dist2D(self.x, self.z, n[0], n[1]);
      return d >= 2.5 && d <= 15 && !navSegmentBlocked(self.x, self.z, n[0], n[1], ctx.colliders);
    });
    if (options.length > 0) return options[Math.floor(Math.random() * options.length)];
    const angle = Math.random() * Math.PI * 2;
    const lim = ctx.map.halfSize - 1;
    const res = resolveCircleVsCollidersAtHeight(
      self.x + Math.cos(angle) * 5,
      self.z + Math.sin(angle) * 5,
      0.6,
      0,
      PLAYER_HEIGHT,
      ctx.colliders,
    );
    return [clamp(res.x, -lim, lim), clamp(res.z, -lim, lim)];
  }

  private ensurePath(self: InternalPlayer, ctx: BotThinkContext, gx: number, gz: number, now: number): void {
    const changed = !this.goal || dist2D(this.goal[0], this.goal[1], gx, gz) > 2.0;
    if (!changed && now - this.pathAt < 1400 && this.path.length > 0) return;
    this.goal = [gx, gz];
    this.path = this.computePath(self.x, self.z, gx, gz, ctx.colliders);
    this.pathAt = now;
  }

  private computePath(sx: number, sz: number, gx: number, gz: number, colliders: MapCollider[]): [number, number][] {
    if (dist2D(sx, sz, gx, gz) < 0.3) return [[gx, gz]];
    if (!navSegmentBlocked(sx, sz, gx, gz, colliders)) return [[gx, gz]];
    const n = this.nodes.length;
    const S = n;
    const G = n + 1;
    const total = n + 2;
    const pos = (i: number): [number, number] => (i === S ? [sx, sz] : i === G ? [gx, gz] : this.nodes[i]);
    const dist = new Array<number>(total).fill(Infinity);
    const prev = new Array<number>(total).fill(-1);
    const done = new Array<boolean>(total).fill(false);
    dist[S] = 0;

    const visible = (i: number, j: number): boolean => {
      const a = pos(i);
      const b = pos(j);
      return !navSegmentBlocked(a[0], a[1], b[0], b[1], colliders);
    };
    // Adjacency edges were already filtered with the same blocked-segment test
    // when the nav graph was built, so only the start/goal edges need a new test
    // when the caller uses the map's own colliders.
    const skipAdjacentCheck = colliders === this.navColliders;
    const relax = (u: number, v: number, checkVisible: boolean): void => {
      if (done[v]) return;
      const a = pos(u);
      const b = pos(v);
      const d = dist[u] + dist2D(a[0], a[1], b[0], b[1]);
      if (d >= dist[v]) return;
      if (checkVisible && !visible(u, v)) return;
      dist[v] = d;
      prev[v] = u;
    };

    for (let iter = 0; iter < total; iter++) {
      let u = -1;
      let best = Infinity;
      for (let i = 0; i < total; i++) {
        if (!done[i] && dist[i] < best) {
          best = dist[i];
          u = i;
        }
      }
      if (u === -1 || u === G) break;
      done[u] = true;
      if (u === S) {
        for (let v = 0; v < n; v++) relax(u, v, true);
        relax(u, G, true);
      } else if (u < n) {
        for (const v of this.adj[u]) relax(u, v, !skipAdjacentCheck);
        relax(u, G, true);
      }
    }

    if (prev[G] === -1) return [[gx, gz]];
    const path: [number, number][] = [];
    let cur = G;
    let guard = 0;
    while (cur !== -1 && cur !== S && guard++ < total + 2) {
      const p = pos(cur);
      path.unshift([p[0], p[1]]);
      cur = prev[cur];
    }
    return path.length > 0 ? path : [[gx, gz]];
  }
}
