import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Box,
  Building2,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Crosshair,
  Grid3X3,
  Hammer,
  Info,
  Layers,
  Mountain,
  MousePointer2,
  Play,
  Redo2,
  RotateCw,
  Save,
  Share2,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import type {
  ForgeDesign,
  ForgeObject,
  ForgeObjectKind,
  PlayerProfile,
} from '../../shared/types';
import { WEAPONS } from '../../shared/weapons';
import {
  FORGE_LIMIT,
  FORGE_MAX_OBJECTS,
  FORGE_OBJECT_DIMS,
  clampForgePosition,
  createDefaultForgeDesign,
  isForgeReserved,
  newForgeObject,
} from '../../shared/maps';
import {
  cleanDesign,
  deleteForgeDesign,
  loadForgeDesigns,
  loadLastForgeId,
  makeForgeId,
  saveForgeDesign,
  setLastForgeId,
  type PadItem,
  type SavedForgeDesign,
} from './forgeStore';
import { decodeForgeShare, encodeForgeShare } from './shareCode';
import { copyText } from '../app/ui';
import '../styles/forge.css';

export interface ForgeViewProps {
  profile: PlayerProfile;
  onExit: () => void;
  onPlaytest: (design: ForgeDesign) => void;
}

type Tool = 'select' | ForgeObjectKind;

interface Cell {
  x: number;
  z: number;
}

interface DragState {
  id: string;
  pointerId: number;
  offsetX: number;
  offsetZ: number;
  startDesign: ForgeDesign;
  moved: boolean;
}

interface Hint {
  msg: string;
  tone: 'info' | 'error' | 'ok';
}

interface PadMeta {
  item: PadItem;
  label: string;
  short: string;
  glyph: string;
  color: string;
  kind: 'weapon' | 'powerup';
}

const VIEW_HALF = 38;
const CANVAS_SPAN = VIEW_HALF * 2 + 4;

const FORGE_SPAWNS: [number, number][] = [
  [0, -33], [-4.5, -32.5], [4.5, -32.5], [-3, -29], [3, -29], [0, -28.5],
  [0, 33], [-4.5, 32.5], [4.5, 32.5], [-3, 29], [3, 29], [0, 28.5],
];

const PAD_ITEMS: PadMeta[] = [
  { item: 'pulse', label: WEAPONS.pulse.name, short: WEAPONS.pulse.shortName.toUpperCase(), glyph: 'MK', color: WEAPONS.pulse.color, kind: 'weapon' },
  { item: 'sidearm', label: WEAPONS.sidearm.name, short: WEAPONS.sidearm.shortName.toUpperCase(), glyph: 'P9', color: WEAPONS.sidearm.color, kind: 'weapon' },
  { item: 'smg', label: WEAPONS.smg.name, short: WEAPONS.smg.shortName.toUpperCase(), glyph: 'MP7', color: WEAPONS.smg.color, kind: 'weapon' },
  { item: 'dmr', label: WEAPONS.dmr.name, short: WEAPONS.dmr.shortName.toUpperCase(), glyph: 'EBR', color: WEAPONS.dmr.color, kind: 'weapon' },
  { item: 'lmg', label: WEAPONS.lmg.name, short: WEAPONS.lmg.shortName.toUpperCase(), glyph: 'SAW', color: WEAPONS.lmg.color, kind: 'weapon' },
  { item: 'gl', label: WEAPONS.gl.name, short: WEAPONS.gl.shortName.toUpperCase(), glyph: 'M32', color: WEAPONS.gl.color, kind: 'weapon' },
  { item: 'shotgun', label: WEAPONS.shotgun.name, short: WEAPONS.shotgun.shortName.toUpperCase(), glyph: 'M12', color: WEAPONS.shotgun.color, kind: 'weapon' },
  { item: 'sniper', label: WEAPONS.sniper.name, short: WEAPONS.sniper.shortName.toUpperCase(), glyph: 'SR7', color: WEAPONS.sniper.color, kind: 'weapon' },
  { item: 'rocket', label: WEAPONS.rocket.name, short: WEAPONS.rocket.shortName.toUpperCase(), glyph: 'LAW', color: WEAPONS.rocket.color, kind: 'weapon' },
  { item: 'voidblade', label: WEAPONS.voidblade.name, short: WEAPONS.voidblade.shortName.toUpperCase(), glyph: 'KN', color: WEAPONS.voidblade.color, kind: 'weapon' },
  { item: 'overshield', label: 'Overshield', short: 'OVERSHIELD', glyph: 'OS', color: '#52d68a', kind: 'powerup' },
  { item: 'grenades', label: 'Grenade Cache', short: 'GRENADES', glyph: 'GR', color: '#ffb454', kind: 'powerup' },
  { item: 'bubble', label: 'Bubble Shield', short: 'BUBBLE', glyph: 'BS', color: '#62e8ff', kind: 'powerup' },
];

const TOOL_DEFS: { id: Tool; label: string; sub: string; icon: typeof Square }[] = [
  { id: 'select', label: 'Select / Move', sub: 'Pick and drag pieces', icon: MousePointer2 },
  { id: 'wall', label: 'Wall', sub: '6.0 × 1.2 m cover', icon: Square },
  { id: 'crate', label: 'Crate', sub: '2.4 m tall cover', icon: Box },
  { id: 'rock', label: 'Rock', sub: '5.0 × 4.0 m natural', icon: Mountain },
  { id: 'tower', label: 'Tower', sub: '4.0 m tall landmark', icon: Building2 },
  { id: 'weaponPad', label: 'Weapon Pad', sub: 'Weapon or power-up', icon: Crosshair },
];

function padMeta(item: ForgeObject['item'] | undefined): PadMeta {
  return PAD_ITEMS.find((p) => p.item === item) ?? PAD_ITEMS[0];
}

function kindLabel(kind: ForgeObjectKind): string {
  if (kind === 'weaponPad') return 'Weapon Pad';
  if (kind === 'wall') return 'Wall';
  if (kind === 'crate') return 'Crate';
  if (kind === 'rock') return 'Rock';
  return 'Tower';
}

function objectDims(obj: Pick<ForgeObject, 'kind' | 'rot'>): { w: number; d: number; h: number } {
  if (obj.kind === 'weaponPad') return { w: 2, d: 2, h: 0.2 };
  const dims = FORGE_OBJECT_DIMS[obj.kind];
  const odd = obj.rot % 2 === 1;
  return { w: odd ? dims.d : dims.w, d: odd ? dims.w : dims.d, h: dims.h };
}

function fmtCoord(n: number): string {
  return n > 0 ? `+${n}` : `${n}`;
}

function validatePlacement(
  design: ForgeDesign,
  kind: ForgeObjectKind,
  rawX: number,
  rawZ: number,
  ignoreId?: string,
  rot = 0,
): string | null {
  const pos = clampForgePosition(rawX, rawZ);
  if (isForgeReserved(pos.x, pos.z)) {
    return 'Reserved zone: keep spawn rooms and the center objective clear.';
  }
  if (design.objects.some((o) => o.id !== ignoreId && o.x === pos.x && o.z === pos.z)) {
    return `Cell (${pos.x}, ${pos.z}) is already occupied.`;
  }
  if (kind !== 'weaponPad') {
    const dims = objectDims({ kind, rot: (rot % 4) as 0 | 1 | 2 | 3 });
    // Match the server rule: no collider may bury a spawn point.
    for (const [sx, sz] of FORGE_SPAWNS) {
      if (Math.abs(sx - pos.x) < dims.w / 2 + 0.8 && Math.abs(sz - pos.z) < dims.d / 2 + 0.8) {
        return 'That would block a spawn point. Keep spawn exits clear.';
      }
    }
  }
  return null;
}

function hitTestObject(design: ForgeDesign, wx: number, wz: number): ForgeObject | null {
  for (let i = design.objects.length - 1; i >= 0; i--) {
    const o = design.objects[i];
    const dims = objectDims(o);
    const halfW = o.kind === 'weaponPad' ? 1.15 : dims.w / 2 + 0.08;
    const halfD = o.kind === 'weaponPad' ? 1.15 : dims.d / 2 + 0.08;
    if (Math.abs(wx - o.x) <= halfW && Math.abs(wz - o.z) <= halfD) return o;
  }
  return null;
}

function cloneDesign(design: ForgeDesign): ForgeDesign {
  return { version: 1, name: design.name, objects: design.objects.map((o) => ({ ...o })) };
}

// ---------- Canvas drawing ----------

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function poly(ctx: CanvasRenderingContext2D, pts: [number, number][]) {
  ctx.beginPath();
  pts.forEach(([x, y], i) => {
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
}

function octagon(cx: number, cz: number, r: number): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i * Math.PI) / 4;
    pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
  }
  return pts;
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function centeredText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  font: string,
  color: string,
) {
  ctx.save();
  ctx.font = font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

function drawWeaponPad(ctx: CanvasRenderingContext2D, obj: ForgeObject) {
  const info = padMeta(obj.item);
  const { x, z } = obj;

  ctx.save();
  const glow = ctx.createRadialGradient(x, z, 0.2, x, z, 2.5);
  glow.addColorStop(0, `${info.color}42`);
  glow.addColorStop(0.55, `${info.color}18`);
  glow.addColorStop(1, `${info.color}00`);
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(x, z, 2.5, 0, Math.PI * 2);
  ctx.fill();

  // Outer ring.
  ctx.strokeStyle = `${info.color}cc`;
  ctx.lineWidth = 0.09;
  ctx.setLineDash([0.24, 0.18]);
  ctx.beginPath();
  ctx.arc(x, z, 1.32, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Pad base.
  const g = ctx.createRadialGradient(x - 0.25, z - 0.3, 0.08, x, z, 1.05);
  g.addColorStop(0, '#1a2452');
  g.addColorStop(0.7, '#0d1330');
  g.addColorStop(1, '#070a1c');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, z, 1.04, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = info.color;
  ctx.lineWidth = 0.13;
  ctx.stroke();

  // Inner ring.
  ctx.strokeStyle = `${info.color}5c`;
  ctx.lineWidth = 0.055;
  ctx.beginPath();
  ctx.arc(x, z, 0.8, 0, Math.PI * 2);
  ctx.stroke();

  // Cardinal ticks.
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    ctx.beginPath();
    ctx.moveTo(x + Math.cos(a) * 1.06, z + Math.sin(a) * 1.06);
    ctx.lineTo(x + Math.cos(a) * 1.48, z + Math.sin(a) * 1.48);
    ctx.strokeStyle = `${info.color}aa`;
    ctx.lineWidth = 0.12;
    ctx.stroke();
  }

  centeredText(ctx, info.glyph, x, z + 0.04, `800 1.16px Orbitron, Rajdhani, sans-serif`, info.color);
  centeredText(ctx, info.short, x, z + 1.98, `700 0.98px Rajdhani, sans-serif`, 'rgba(225,239,255,0.92)');
  ctx.restore();
}

function drawRoundedSlab(
  ctx: CanvasRenderingContext2D,
  obj: ForgeObject,
  w: number,
  d: number,
  angle: number,
  style: 'wall' | 'crate' | 'tower' | 'rock',
) {
  const { x, z } = obj;
  void angle;
  if (style === 'rock') {
    const seed = hashString(obj.id);
    const n = 12;
    const pts: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const wave = 0.84 + 0.17 * Math.sin(seed * 0.013 + i * 2.31) + 0.06 * Math.cos(seed * 0.007 + i * 4.7);
      pts.push([x + Math.cos(a) * (w / 2) * wave, z + Math.sin(a) * (d / 2) * wave]);
    }
    const path = () => {
      ctx.beginPath();
      const mid = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const start = mid(pts[n - 1], pts[0]);
      ctx.moveTo(start[0], start[1]);
      for (let i = 0; i < n; i++) {
        const p = pts[i];
        const next = mid(p, pts[(i + 1) % n]);
        ctx.quadraticCurveTo(p[0], p[1], next[0], next[1]);
      }
      ctx.closePath();
    };
    const g = ctx.createLinearGradient(x - w / 2, z - d / 2, x + w / 2, z + d / 2);
    g.addColorStop(0, '#5d6b9b');
    g.addColorStop(0.5, '#3d4776');
    g.addColorStop(1, '#222a4e');
    path();
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = 'rgba(174,190,240,0.9)';
    ctx.lineWidth = 0.14;
    ctx.stroke();

    // Facet highlight.
    ctx.save();
    path();
    ctx.clip();
    ctx.fillStyle = 'rgba(190,210,255,0.09)';
    ctx.beginPath();
    ctx.ellipse(x - w * 0.14, z - d * 0.16, w * 0.36, d * 0.27, -0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(12,17,40,0.5)';
    ctx.lineWidth = 0.07;
    ctx.beginPath();
    ctx.moveTo(x - w * 0.2, z + d * 0.05);
    ctx.lineTo(x - w * 0.02, z + d * 0.16);
    ctx.lineTo(x + w * 0.06, z + d * 0.3);
    ctx.moveTo(x + w * 0.12, z - d * 0.16);
    ctx.lineTo(x + w * 0.23, z - d * 0.03);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (style === 'tower') {
    const r = Math.min(w, d) * 0.52;
    const outer = octagon(x, z, r);
    const g = ctx.createRadialGradient(x - r * 0.3, z - r * 0.35, r * 0.1, x, z, r);
    g.addColorStop(0, '#7663cf');
    g.addColorStop(0.55, '#493c92');
    g.addColorStop(1, '#211c49');
    poly(ctx, outer);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = '#c9bcff';
    ctx.lineWidth = 0.15;
    ctx.stroke();
    poly(ctx, octagon(x, z, r * 0.66));
    ctx.strokeStyle = 'rgba(201,188,255,0.42)';
    ctx.lineWidth = 0.07;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(125,239,255,0.24)';
    for (let i = 0; i < 8; i += 2) {
      const a = Math.PI / 8 + (i * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * r * 0.36, z + Math.sin(a) * r * 0.36);
      ctx.lineTo(x + Math.cos(a) * r * 0.9, z + Math.sin(a) * r * 0.9);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x, z, r * 0.32, 0, Math.PI * 2);
    ctx.fillStyle = '#121534';
    ctx.fill();
    ctx.strokeStyle = '#7defff';
    ctx.lineWidth = 0.1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, z, r * 0.1, 0, Math.PI * 2);
    ctx.fillStyle = '#b8fbff';
    ctx.fill();
    return;
  }

  if (style === 'crate') {
    const g = ctx.createLinearGradient(x - w / 2, z - d / 2, x + w / 2, z + d / 2);
    g.addColorStop(0, '#8b7252');
    g.addColorStop(0.5, '#5d4834');
    g.addColorStop(1, '#33261c');
    rr(ctx, x - w / 2, z - d / 2, w, d, 0.2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = '#ffcb86';
    ctx.lineWidth = 0.14;
    ctx.stroke();
    rr(ctx, x - w / 2 + 0.34, z - d / 2 + 0.34, w - 0.68, d - 0.68, 0.12);
    ctx.strokeStyle = 'rgba(255,203,134,0.42)';
    ctx.lineWidth = 0.065;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,210,150,0.3)';
    ctx.lineWidth = 0.09;
    ctx.beginPath();
    ctx.moveTo(x - w / 2 + 0.42, z - d / 2 + 0.42);
    ctx.lineTo(x + w / 2 - 0.42, z + d / 2 - 0.42);
    ctx.moveTo(x + w / 2 - 0.42, z - d / 2 + 0.42);
    ctx.lineTo(x - w / 2 + 0.42, z + d / 2 - 0.42);
    ctx.stroke();
    rr(ctx, x - 0.28, z - 0.28, 0.56, 0.56, 0.08);
    ctx.fillStyle = '#ffcb86';
    ctx.fill();
    return;
  }

  // Wall.
  const g = ctx.createLinearGradient(x - w / 2, z - d / 2, x + w / 2, z + d / 2);
  g.addColorStop(0, '#5668ab');
  g.addColorStop(0.5, '#39467d');
  g.addColorStop(1, '#222b54');
  rr(ctx, x - w / 2, z - d / 2, w, d, 0.16);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = 'rgba(165,190,255,0.92)';
  ctx.lineWidth = 0.14;
  ctx.stroke();
  rr(ctx, x - w / 2 + 0.26, z - d / 2 + 0.26, w - 0.52, d - 0.52, 0.1);
  ctx.strokeStyle = 'rgba(170,205,255,0.28)';
  ctx.lineWidth = 0.065;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(10,14,36,0.5)';
  ctx.lineWidth = 0.08;
  ctx.beginPath();
  if (w >= d) {
    ctx.moveTo(x - w / 2 + 0.55, z);
    ctx.lineTo(x + w / 2 - 0.55, z);
  } else {
    ctx.moveTo(x, z - d / 2 + 0.55);
    ctx.lineTo(x, z + d / 2 - 0.55);
  }
  ctx.stroke();
  ctx.fillStyle = 'rgba(200,224,255,0.9)';
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(x + sx * (w / 2 - 0.34), z + sz * (d / 2 - 0.34), 0.12, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.strokeStyle = 'rgba(125,239,255,0.32)';
  ctx.lineWidth = 0.06;
  ctx.beginPath();
  ctx.moveTo(x - w / 2 + 0.5, z - d / 2 + 0.15);
  ctx.lineTo(x - w * 0.12, z - d / 2 + 0.15);
  ctx.stroke();
}

function drawObject(ctx: CanvasRenderingContext2D, obj: ForgeObject) {
  if (obj.kind === 'weaponPad') {
    drawWeaponPad(ctx, obj);
    return;
  }
  const dims = objectDims(obj);
  drawRoundedSlab(ctx, obj, dims.w, dims.d, obj.rot, obj.kind);
}

function drawSelection(ctx: CanvasRenderingContext2D, obj: ForgeObject) {
  const dims = objectDims(obj);
  const pad = obj.kind === 'weaponPad' ? 1.18 : 0.44;
  const w = obj.kind === 'weaponPad' ? 1.25 : dims.w / 2 + pad;
  const d = obj.kind === 'weaponPad' ? 1.25 : dims.d / 2 + pad;
  const x = obj.x - w;
  const z = obj.z - d;
  const bw = w * 2;
  const bd = d * 2;

  ctx.save();
  rr(ctx, x, z, bw, bd, obj.kind === 'weaponPad' ? 1 : 0.34);
  ctx.strokeStyle = '#7defff';
  ctx.lineWidth = 0.13;
  ctx.shadowColor = 'rgba(98,232,255,0.9)';
  ctx.shadowBlur = 20;
  ctx.stroke();
  ctx.shadowBlur = 0;

  // Corner brackets.
  const len = Math.min(0.85, Math.min(bw, bd) * 0.28);
  ctx.strokeStyle = '#d6fbff';
  ctx.lineWidth = 0.22;
  ctx.lineCap = 'round';
  const corners: [number, number, number, number][] = [
    [x, z, 1, 1],
    [x + bw, z, -1, 1],
    [x, z + bd, 1, -1],
    [x + bw, z + bd, -1, -1],
  ];
  for (const [cx, cz, sx, sz] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx + sx * len, cz);
    ctx.lineTo(cx, cz);
    ctx.lineTo(cx, cz + sz * len);
    ctx.stroke();
  }
  ctx.restore();

  // Coordinate pill above the object.
  const label = `${kindLabel(obj.kind).toUpperCase()}  ·  ${fmtCoord(obj.x)}, ${fmtCoord(obj.z)}`;
  ctx.save();
  ctx.font = '700 0.98px Rajdhani, sans-serif';
  const tw = ctx.measureText(label).width;
  const pw = tw + 1.2;
  const ph = 1.55;
  const px = obj.x - pw / 2;
  const py = z - ph - 0.4;
  rr(ctx, px, py, pw, ph, 0.36);
  ctx.fillStyle = 'rgba(5,9,22,0.94)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(125,239,255,0.64)';
  ctx.lineWidth = 0.09;
  ctx.stroke();
  centeredText(ctx, label, obj.x, py + ph / 2 + 0.04, '700 0.98px Rajdhani, sans-serif', '#d9fbff');
  ctx.restore();
}

function drawGrid(ctx: CanvasRenderingContext2D) {
  const half = VIEW_HALF;
  ctx.fillStyle = '#060817';
  ctx.fillRect(-half - 2, -half - 2, CANVAS_SPAN, CANVAS_SPAN);

  // Floor base.
  const floor = ctx.createRadialGradient(-12, -15, 2, 0, 0, 58);
  floor.addColorStop(0, '#1b2354');
  floor.addColorStop(0.45, '#101633');
  floor.addColorStop(1, '#080b1e');
  rr(ctx, -half, -half, half * 2, half * 2, 2.2);
  ctx.fillStyle = floor;
  ctx.fill();

  ctx.save();
  rr(ctx, -half, -half, half * 2, half * 2, 2.2);
  ctx.clip();

  // Soft diagonal light sweep.
  const sweep = ctx.createLinearGradient(-half, -half, half, half);
  sweep.addColorStop(0, 'rgba(139,125,255,0.11)');
  sweep.addColorStop(0.4, 'rgba(139,125,255,0.0)');
  sweep.addColorStop(0.75, 'rgba(98,232,255,0.05)');
  sweep.addColorStop(1, 'rgba(98,232,255,0)');
  ctx.fillStyle = sweep;
  ctx.fillRect(-half, -half, half * 2, half * 2);

  // 1 m grid.
  for (let i = -half; i <= half; i++) {
    const heavy = i % 5 === 0;
    ctx.strokeStyle = heavy ? 'rgba(122,154,255,0.17)' : 'rgba(112,140,230,0.075)';
    ctx.lineWidth = heavy ? 0.055 : 0.028;
    ctx.beginPath();
    ctx.moveTo(i, -half);
    ctx.lineTo(i, half);
    ctx.moveTo(-half, i);
    ctx.lineTo(half, i);
    ctx.stroke();
  }

  // Axis lines.
  ctx.strokeStyle = 'rgba(125,239,255,0.18)';
  ctx.lineWidth = 0.06;
  ctx.setLineDash([0.5, 0.35]);
  ctx.beginPath();
  ctx.moveTo(0, -half);
  ctx.lineTo(0, half);
  ctx.moveTo(-half, 0);
  ctx.lineTo(half, 0);
  ctx.stroke();
  ctx.setLineDash([]);

  // Faint topographic rings.
  ctx.strokeStyle = 'rgba(139,125,255,0.075)';
  ctx.lineWidth = 0.06;
  for (const r of [12, 17, 22, 27]) {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // Border.
  rr(ctx, -half, -half, half * 2, half * 2, 2.2);
  ctx.strokeStyle = 'rgba(124,156,255,0.52)';
  ctx.lineWidth = 0.16;
  ctx.stroke();

  // Outer limit frame ticks/labels.
  const labels: [number, string][] = [
    [-30, '-30'],
    [-20, '-20'],
    [-10, '-10'],
    [0, '0'],
    [10, '+10'],
    [20, '+20'],
    [30, '+30'],
  ];
  ctx.save();
  ctx.font = '600 0.9px Rajdhani, sans-serif';
  ctx.fillStyle = 'rgba(166,190,235,0.68)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const [labelVal, text] of labels) {
    ctx.fillText(text, labelVal, -half - 0.82);
    ctx.fillText(text, labelVal, half + 0.82);
  }
  ctx.restore();

  centeredText(ctx, 'N', 0, -half - 1.5, '700 1.05px Orbitron, sans-serif', 'rgba(255,196,87,0.92)');

  // Forge build limit.
  ctx.save();
  const lim = FORGE_LIMIT;
  rr(ctx, -lim, -lim, lim * 2, lim * 2, 0.8);
  ctx.strokeStyle = 'rgba(255,196,87,0.42)';
  ctx.lineWidth = 0.085;
  ctx.setLineDash([0.55, 0.4]);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.font = '700 0.95px Orbitron, sans-serif';
  ctx.fillStyle = 'rgba(255,204,120,0.86)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`FORGE LIMIT  ±${FORGE_LIMIT}M`, -lim + 0.5, -lim - 0.3);
  ctx.restore();

  // Spawn rooms.
  const zones: { team: string; x: number; z: number; color: string }[] = [
    { team: 'ALPHA SPAWN', x: 0, z: -31, color: '#4cc9f0' },
    { team: 'BRAVO SPAWN', x: 0, z: 31, color: '#ff7b54' },
  ];
  for (const zone of zones) {
    ctx.save();
    const zg = ctx.createRadialGradient(zone.x, zone.z, 0.5, zone.x, zone.z, 6);
    zg.addColorStop(0, `${zone.color}26`);
    zg.addColorStop(1, `${zone.color}07`);
    ctx.fillStyle = zg;
    ctx.beginPath();
    ctx.arc(zone.x, zone.z, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `${zone.color}99`;
    ctx.lineWidth = 0.12;
    ctx.setLineDash([0.5, 0.36]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Player markers.
    for (const dx of [0, -2.1, 2.1]) {
      ctx.beginPath();
      ctx.arc(zone.x + dx, zone.z + (zone.z < 0 ? -0.6 : 0.6), 0.38, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(7,11,27,0.85)';
      ctx.fill();
      ctx.strokeStyle = zone.color;
      ctx.lineWidth = 0.1;
      ctx.stroke();
    }
    // Direction chevron toward center.
    const dir = zone.z < 0 ? 1 : -1;
    ctx.beginPath();
    ctx.moveTo(zone.x - 0.55, zone.z + dir * 1.55);
    ctx.lineTo(zone.x, zone.z + dir * 2.25);
    ctx.lineTo(zone.x + 0.55, zone.z + dir * 1.55);
    ctx.strokeStyle = zone.color;
    ctx.lineWidth = 0.15;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    centeredText(ctx, zone.team, zone.x, zone.z - dir * 4.05, '700 1.25px Orbitron, sans-serif', zone.color);
    centeredText(ctx, 'KEEP CLEAR  ·  R 6M', zone.x, zone.z - dir * 5.55, '600 0.86px Rajdhani, sans-serif', `${zone.color}bb`);
    ctx.restore();
  }

  // Center objective.
  ctx.save();
  ctx.beginPath();
  ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,200,87,0.07)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,200,87,0.85)';
  ctx.lineWidth = 0.11;
  ctx.setLineDash([0.36, 0.26]);
  ctx.stroke();
  ctx.setLineDash([]);
  poly(ctx, [
    [0, -1.25],
    [1.25, 0],
    [0, 1.25],
    [-1.25, 0],
  ]);
  ctx.strokeStyle = 'rgba(255,213,130,0.85)';
  ctx.lineWidth = 0.12;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, 0.32, 0, Math.PI * 2);
  ctx.fillStyle = '#ffc857';
  ctx.fill();
  centeredText(ctx, 'OBJECTIVE', 0, 3.65, '700 1.15px Orbitron, sans-serif', 'rgba(255,212,128,0.95)');
  centeredText(ctx, 'CENTER  ·  R 2.5M', 0, 4.95, '600 0.86px Rajdhani, sans-serif', 'rgba(255,212,128,0.68)');
  ctx.restore();
}

function drawForgeCanvas(
  canvas: HTMLCanvasElement,
  cssSize: number,
  design: ForgeDesign,
  selectedId: string | null,
  hover: Cell | null,
  tool: Tool,
  padItem: PadItem,
) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pixelSize = Math.max(240, Math.round(cssSize * dpr));
  if (canvas.width !== pixelSize || canvas.height !== pixelSize) {
    canvas.width = pixelSize;
    canvas.height = pixelSize;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#060817';
  ctx.fillRect(0, 0, cssSize, cssSize);

  const scale = cssSize / CANVAS_SPAN;
  ctx.save();
  ctx.translate(cssSize / 2, cssSize / 2);
  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';

  drawGrid(ctx);

  // Objects.
  for (const obj of design.objects) drawObject(ctx, obj);

  // Empty-state hint.
  if (design.objects.length === 0) {
    centeredText(
      ctx,
      'EMPTY ARENA  //  PICK A PIECE ON THE LEFT AND CLICK THE GRID',
      0,
      18,
      '700 1.05px Orbitron, sans-serif',
      'rgba(190,210,255,0.55)',
    );
    centeredText(
      ctx,
      'Spawns and the center objective stay clear automatically.',
      0,
      20.3,
      '600 0.95px Rajdhani, sans-serif',
      'rgba(160,185,235,0.5)',
    );
  }

  const selected = selectedId ? design.objects.find((o) => o.id === selectedId) : null;
  if (selected) drawSelection(ctx, selected);

  // Placement ghost.
  if (tool !== 'select' && hover) {
    const pos = clampForgePosition(hover.x, hover.z);
    const err = validatePlacement(design, tool, pos.x, pos.z);
    const atLimit = design.objects.length >= FORGE_MAX_OBJECTS;
    const valid = !err && !atLimit;
    const color = valid ? '#62e8ff' : '#ff6b6b';

    ctx.save();
    ctx.fillStyle = valid ? 'rgba(98,232,255,0.11)' : 'rgba(255,107,107,0.14)';
    rr(ctx, pos.x - 0.5, pos.z - 0.5, 1, 1, 0.16);
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 0.1;
    ctx.stroke();

    const ghost: ForgeObject = {
      id: 'ghost-preview',
      kind: tool,
      x: pos.x,
      z: pos.z,
      rot: 0,
      ...(tool === 'weaponPad' ? { item: padItem } : {}),
    };
    ctx.globalAlpha = valid ? 0.66 : 0.38;
    if (tool === 'weaponPad') {
      drawWeaponPad(ctx, ghost);
    } else {
      const dims = objectDims(ghost);
      drawRoundedSlab(ctx, ghost, dims.w, dims.d, ghost.rot, tool);
    }
    ctx.restore();

    const dims = objectDims(ghost);
    ctx.save();
    if (valid) {
      ctx.strokeStyle = 'rgba(125,239,255,0.9)';
      ctx.lineWidth = 0.12;
      ctx.setLineDash([0.34, 0.26]);
      if (tool === 'weaponPad') {
        ctx.beginPath();
        ctx.arc(pos.x, pos.z, 1.5, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        rr(ctx, pos.x - dims.w / 2 - 0.38, pos.z - dims.d / 2 - 0.38, dims.w + 0.76, dims.d + 0.76, 0.26);
        ctx.stroke();
      }
    } else {
      // Invalid marker.
      ctx.strokeStyle = '#ff6b6b';
      ctx.lineWidth = 0.16;
      ctx.beginPath();
      ctx.arc(pos.x, pos.z, 1.42, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(pos.x - 0.55, pos.z - 0.55);
      ctx.lineTo(pos.x + 0.55, pos.z + 0.55);
      ctx.moveTo(pos.x + 0.55, pos.z - 0.55);
      ctx.lineTo(pos.x - 0.55, pos.z + 0.55);
      ctx.stroke();
      const reason = atLimit ? 'OBJECT LIMIT' : 'BLOCKED';
      centeredText(ctx, reason, pos.x, pos.z - 2.65, '700 0.92px Orbitron, sans-serif', '#ff8f8f');
    }
    ctx.restore();
  }

  ctx.restore();
}

// ---------- Component ----------

export default function ForgeView({ profile, onExit, onPlaytest }: ForgeViewProps) {
  const bootRef = useRef<{ design: ForgeDesign; currentId: string | null } | null>(null);
  if (!bootRef.current) {
    const saved = loadForgeDesigns();
    const lastId = loadLastForgeId();
    const last = lastId ? saved.find((d) => d.id === lastId) : undefined;
    bootRef.current = last
      ? { design: cloneDesign(last.design), currentId: last.id }
      : { design: createDefaultForgeDesign('My Forge Map'), currentId: null };
  }

  const [designs, setDesigns] = useState<SavedForgeDesign[]>(() => loadForgeDesigns());
  const [currentId, setCurrentId] = useState<string | null>(bootRef.current.currentId);
  const [design, setDesign] = useState<ForgeDesign>(bootRef.current.design);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [padItem, setPadItem] = useState<PadItem>('pulse');
  const [hoverCell, setHoverCell] = useState<Cell | null>(null);
  const [dirty, setDirty] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [hint, setHint] = useState<Hint | null>(null);
  const [canvasPx, setCanvasPx] = useState(560);
  const [importOpen, setImportOpen] = useState(false);
  const [importCode, setImportCode] = useState('');
  const [importError, setImportError] = useState('');

  const designRef = useRef(design);
  designRef.current = design;
  const currentIdRef = useRef(currentId);
  currentIdRef.current = currentId;
  const dragRef = useRef<DragState | null>(null);
  const pastRef = useRef<ForgeDesign[]>([]);
  const futureRef = useRef<ForgeDesign[]>([]);
  const [historyTick, setHistoryTick] = useState(0);
  const hintTimer = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const selected = useMemo(() => design.objects.find((o) => o.id === selectedId) ?? null, [design, selectedId]);
  const colliderCount = design.objects.length - design.objects.filter((o) => o.kind === 'weaponPad').length;
  const padCount = design.objects.filter((o) => o.kind === 'weaponPad').length;
  const atLimit = design.objects.length >= FORGE_MAX_OBJECTS;

  const notify = useCallback((msg: string, tone: Hint['tone'] = 'info') => {
    setHint({ msg, tone });
    if (hintTimer.current !== null) window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => {
      setHint((cur) => (cur && cur.msg === msg ? null : cur));
    }, 2800);
  }, []);

  useEffect(
    () => () => {
      if (hintTimer.current !== null) window.clearTimeout(hintTimer.current);
    },
    [],
  );

  // Resize the square canvas wrapper.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const size = Math.floor(Math.min(r.width, r.height));
      if (size > 100) setCanvasPx((prev) => (Math.abs(prev - size) > 1 ? size : prev));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  // Draw.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    drawForgeCanvas(canvas, canvasPx, design, selectedId, hoverCell, tool, padItem);
  }, [design, selectedId, hoverCell, tool, padItem, canvasPx]);

  // History helpers.
  const pushPast = useCallback((prev: ForgeDesign) => {
    pastRef.current = [...pastRef.current.slice(-(50 - 1)), cloneDesign(prev)];
    futureRef.current = [];
    setHistoryTick((v) => v + 1);
  }, []);

  const applyDesign = useCallback((next: ForgeDesign, markDirty = true) => {
    designRef.current = next;
    setDesign(next);
    if (markDirty) setDirty(true);
  }, []);

  const commitDesign = useCallback(
    (next: ForgeDesign) => {
      pushPast(designRef.current);
      applyDesign(next);
    },
    [applyDesign, pushPast],
  );

  const resetHistory = useCallback(() => {
    pastRef.current = [];
    futureRef.current = [];
    setHistoryTick((v) => v + 1);
  }, []);

  const persistEntry = useCallback(
    (id: string, nextDesign: ForgeDesign, silent = false): boolean => {
      const safe = cleanDesign(nextDesign);
      const list = saveForgeDesign({ id, name: safe.name, design: safe, updatedAt: Date.now() });
      currentIdRef.current = id;
      setDesigns(list);
      setSavedAt(Date.now());
      setDirty(false);
      setCurrentId(id);
      if (!silent) notify(`Saved "${safe.name}"`, 'ok');
      return true;
    },
    [notify],
  );

  // Autosave edits to an already-saved design.
  useEffect(() => {
    if (!dirty || !currentId) return;
    const timer = window.setTimeout(() => {
      const id = currentIdRef.current;
      if (!id) return;
      persistEntry(id, designRef.current, true);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [design, dirty, currentId, persistEntry]);

  // ---------- Actions ----------

  const handleSave = useCallback(() => {
    const cur = designRef.current;
    const safeName = (cur.name.trim().slice(0, 32) || 'My Forge Map').slice(0, 32);
    const normalized = safeName === cur.name ? cur : { ...cur, name: safeName };
    if (normalized !== cur) applyDesign(normalized, false);
    const id = currentIdRef.current ?? makeForgeId();
    persistEntry(id, normalized, false);
  }, [applyDesign, persistEntry]);

  const handleSaveAsNew = useCallback(() => {
    const cur = designRef.current;
    const safeName = (cur.name.trim().slice(0, 32) || 'My Forge Map').slice(0, 32);
    const normalized = safeName === cur.name ? cur : { ...cur, name: safeName };
    if (normalized !== cur) applyDesign(normalized, false);
    const id = makeForgeId();
    persistEntry(id, normalized, false);
  }, [applyDesign, persistEntry]);

  const handleShare = useCallback(async () => {
    const cur = designRef.current;
    const safeName = (cur.name.trim().slice(0, 32) || 'My Forge Map').slice(0, 32);
    const code = encodeForgeShare(cleanDesign({ ...cur, name: safeName }));
    const copied = await copyText(code);
    if (copied) {
      notify('Share code copied. Paste it into Forge > Import Code on another browser.', 'ok');
    } else {
      notify('Could not copy the share code. Allow clipboard access and try again.', 'error');
    }
  }, [notify]);

  const handleImportCode = useCallback(() => {
    const decoded = decodeForgeShare(importCode);
    if (!decoded) {
      setImportError('That share code is not valid. Paste the full BU-FORGE-1: code and try again.');
      notify('Invalid Forge share code.', 'error');
      return;
    }
    if (dirty && !window.confirm('Import this map? Unsaved changes to the current layout will be lost.')) {
      return;
    }
    const next = cloneDesign(decoded);
    const id = makeForgeId();
    persistEntry(id, next, true);
    applyDesign(next, false);
    setSelectedId(null);
    resetHistory();
    setTool('select');
    setImportOpen(false);
    setImportCode('');
    setImportError('');
    setHint(null);
    notify(`Imported "${next.name}" as a new saved Forge map.`, 'ok');
  }, [applyDesign, dirty, importCode, notify, persistEntry, resetHistory]);

  const handleLoad = (id: string) => {
    if (!id || id === currentId) return;
    if (dirty && !window.confirm('Load another map? Unsaved changes to this draft will be lost.')) return;
    const entry = loadForgeDesigns().find((d) => d.id === id);
    if (!entry) {
      notify('That saved map no longer exists.', 'error');
      setDesigns(loadForgeDesigns());
      return;
    }
    const next = cloneDesign(entry.design);
    applyDesign(next, false);
    setCurrentId(entry.id);
    setLastForgeId(entry.id);
    setSelectedId(null);
    setDirty(false);
    setSavedAt(entry.updatedAt || Date.now());
    resetHistory();
    setTool('select');
    notify(`Loaded "${entry.name}"`, 'ok');
  };

  const handleDeleteSaved = () => {
    if (!currentId) {
      notify('This draft has not been saved yet.', 'info');
      return;
    }
    const entry = designs.find((d) => d.id === currentId);
    if (!entry) return;
    if (!window.confirm(`Delete saved map "${entry.name}"? This cannot be undone.`)) return;
    const list = deleteForgeDesign(currentId);
    setDesigns(list);
    setCurrentId(null);
    setDirty(true);
    notify('Saved slot deleted. The current layout is now an unsaved draft.', 'info');
  };

  const handleClear = () => {
    if (designRef.current.objects.length === 0) {
      notify('The arena is already empty.', 'info');
      return;
    }
    if (!window.confirm('Clear every object from this map? You can undo this action.')) return;
    commitDesign({ ...designRef.current, objects: [] });
    setSelectedId(null);
  };

  const undo = useCallback(() => {
    const prev = pastRef.current.pop();
    if (!prev) return;
    futureRef.current = [cloneDesign(designRef.current), ...futureRef.current].slice(0, 50);
    const next = { ...cloneDesign(prev), name: designRef.current.name };
    applyDesign(next);
    setSelectedId((sel) => (sel && next.objects.some((o) => o.id === sel) ? sel : null));
    setHistoryTick((v) => v + 1);
  }, [applyDesign]);

  const redo = useCallback(() => {
    const nextStored = futureRef.current.shift();
    if (!nextStored) return;
    pastRef.current = [...pastRef.current.slice(-49), cloneDesign(designRef.current)];
    const next = { ...cloneDesign(nextStored), name: designRef.current.name };
    applyDesign(next);
    setSelectedId((sel) => (sel && next.objects.some((o) => o.id === sel) ? sel : null));
    setHistoryTick((v) => v + 1);
  }, [applyDesign]);

  const placeAt = (rawX: number, rawZ: number) => {
    const kind = tool;
    if (kind === 'select') return;
    const cur = designRef.current;
    const pos = clampForgePosition(rawX, rawZ);
    if (cur.objects.length >= FORGE_MAX_OBJECTS) {
      notify(`Object limit reached (${FORGE_MAX_OBJECTS}). Remove an object first.`, 'error');
      return;
    }
    const err = validatePlacement(cur, kind, pos.x, pos.z);
    if (err) {
      notify(err, 'error');
      return;
    }
    const obj = newForgeObject(kind, pos.x, pos.z, 0, kind === 'weaponPad' ? padItem : undefined);
    commitDesign({ ...cur, objects: [...cur.objects, obj] });
    setSelectedId(obj.id);
  };

  const rotateSelected = useCallback(() => {
    const id = selectedId;
    if (!id) return;
    const cur = designRef.current;
    const target = cur.objects.find((o) => o.id === id);
    if (!target) return;
    const nextRot = ((target.rot + 1) % 4) as 0 | 1 | 2 | 3;
    const err = validatePlacement(cur, target.kind, target.x, target.z, target.id, nextRot);
    if (err) {
      notify(err, 'error');
      return;
    }
    commitDesign({
      ...cur,
      objects: cur.objects.map((o) => (o.id === id ? { ...o, rot: nextRot } : o)),
    });
  }, [commitDesign, notify, selectedId]);

  const deleteSelected = useCallback(() => {
    const id = selectedId;
    if (!id) return;
    const cur = designRef.current;
    if (!cur.objects.some((o) => o.id === id)) return;
    commitDesign({ ...cur, objects: cur.objects.filter((o) => o.id !== id) });
    setSelectedId(null);
  }, [commitDesign, selectedId]);

  const duplicateSelected = useCallback(() => {
    const id = selectedId;
    if (!id) return;
    const cur = designRef.current;
    const src = cur.objects.find((o) => o.id === id);
    if (!src) return;
    if (cur.objects.length >= FORGE_MAX_OBJECTS) {
      notify(`Object limit reached (${FORGE_MAX_OBJECTS}).`, 'error');
      return;
    }
    const offsets: [number, number][] = [];
    for (let r = 1; r <= 9; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) === r) offsets.push([dx, dz]);
        }
      }
    }
    for (const [dx, dz] of offsets) {
      const pos = clampForgePosition(src.x + dx, src.z + dz);
      if (cur.objects.some((o) => o.x === pos.x && o.z === pos.z)) continue;
      const err = validatePlacement(cur, src.kind, pos.x, pos.z, undefined, src.rot);
      if (err) continue;
      const copy = newForgeObject(src.kind, pos.x, pos.z, src.rot, src.item);
      commitDesign({ ...cur, objects: [...cur.objects, copy] });
      setSelectedId(copy.id);
      return;
    }
    notify('No free cell near the selected object.', 'error');
  }, [commitDesign, notify, selectedId]);

  const nudgeSelected = useCallback(
    (dx: number, dz: number) => {
      const id = selectedId;
      if (!id) return;
      const cur = designRef.current;
      const src = cur.objects.find((o) => o.id === id);
      if (!src) return;
      const pos = clampForgePosition(src.x + dx, src.z + dz);
      if (pos.x === src.x && pos.z === src.z) return;
      const err = validatePlacement(cur, src.kind, pos.x, pos.z, id, src.rot);
      if (err) {
        notify(err, 'error');
        return;
      }
      commitDesign({
        ...cur,
        objects: cur.objects.map((o) => (o.id === id ? { ...o, x: pos.x, z: pos.z } : o)),
      });
    },
    [commitDesign, notify, selectedId],
  );

  const changeSelectedItem = (item: PadItem) => {
    const id = selectedId;
    if (!id) return;
    const cur = designRef.current;
    const target = cur.objects.find((o) => o.id === id);
    if (!target || target.kind !== 'weaponPad' || target.item === item) return;
    commitDesign({
      ...cur,
      objects: cur.objects.map((o) => (o.id === id ? { ...o, item } : o)),
    });
    setPadItem(item);
  };

  const handlePlaytest = () => {
    const cur = designRef.current;
    const clean = cleanDesign({ ...cur, name: cur.name.trim().slice(0, 32) || 'My Forge Map' });
    if (clean.objects.length === 0) {
      notify('Add at least one object before you playtest.', 'error');
      return;
    }
    if (currentIdRef.current) persistEntry(currentIdRef.current, clean, true);
    notify('Deploying Forge playtest…', 'ok');
    onPlaytest(clean);
  };

  // ---------- Keyboard shortcuts ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && key === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if (mod && key === 's') {
        e.preventDefault();
        handleSave();
        return;
      }
      if (e.key === 'Escape') {
        if (tool !== 'select') setTool('select');
        else setSelectedId(null);
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedId) {
          e.preventDefault();
          deleteSelected();
        }
        return;
      }
      if (key === 'r' && selectedId) {
        e.preventDefault();
        rotateSelected();
        return;
      }
      if (key === 'd' && selectedId) {
        e.preventDefault();
        duplicateSelected();
        return;
      }
      if (e.key.startsWith('Arrow') && selectedId) {
        e.preventDefault();
        if (e.key === 'ArrowLeft') nudgeSelected(-1, 0);
        else if (e.key === 'ArrowRight') nudgeSelected(1, 0);
        else if (e.key === 'ArrowUp') nudgeSelected(0, -1);
        else if (e.key === 'ArrowDown') nudgeSelected(0, 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tool, selectedId, undo, redo, handleSave, deleteSelected, rotateSelected, duplicateSelected, nudgeSelected]);

  // ---------- Pointer helpers ----------
  const pointerMetrics = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { wx: 0, wz: 0, cell: { x: 0, z: 0 } };
    const rect = canvas.getBoundingClientRect();
    const size = Math.min(rect.width, rect.height);
    const scale = size / CANVAS_SPAN;
    const wx = (clientX - (rect.left + rect.width / 2)) / scale;
    const wz = (clientY - (rect.top + rect.height / 2)) / scale;
    const snapped = clampForgePosition(wx, wz);
    return { wx, wz, cell: snapped };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const { wx, wz, cell } = pointerMetrics(e.clientX, e.clientY);
    if (tool !== 'select') {
      placeAt(cell.x, cell.z);
      return;
    }
    const hit = hitTestObject(designRef.current, wx, wz);
    if (!hit) {
      setSelectedId(null);
      return;
    }
    setSelectedId(hit.id);
    if (hit.kind === 'weaponPad' && hit.item) setPadItem(hit.item);
    dragRef.current = {
      id: hit.id,
      pointerId: e.pointerId,
      offsetX: wx - hit.x,
      offsetZ: wz - hit.z,
      startDesign: cloneDesign(designRef.current),
      moved: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const { wx, wz, cell } = pointerMetrics(e.clientX, e.clientY);
    setHoverCell((prev) => (prev && prev.x === cell.x && prev.z === cell.z ? prev : cell));

    const drag = dragRef.current;
    if (!drag) return;
    const pos = clampForgePosition(wx - drag.offsetX, wz - drag.offsetZ);
    const cur = designRef.current;
    const target = cur.objects.find((o) => o.id === drag.id);
    if (!target || (target.x === pos.x && target.z === pos.z)) return;
    const err = validatePlacement(cur, target.kind, pos.x, pos.z, drag.id, target.rot);
    if (err) return;
    if (!drag.moved) {
      pushPast(drag.startDesign);
      drag.moved = true;
    }
    applyDesign({
      ...cur,
      objects: cur.objects.map((o) => (o.id === drag.id ? { ...o, x: pos.x, z: pos.z } : o)),
    });
  };

  const endDrag = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag && drag.pointerId === e.pointerId) {
      dragRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }
  };

  const onPointerLeave = () => {
    if (!dragRef.current) setHoverCell(null);
  };

  const onContextMenu = (e: ReactPointerEvent<HTMLCanvasElement> | ReactMouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (tool !== 'select') {
      setTool('select');
      setHoverCell(null);
    }
  };

  // ---------- Derived UI ----------
  const canUndo = pastRef.current.length > 0;
  const canRedo = futureRef.current.length > 0;
  void historyTick;

  const checks = useMemo(() => {
    const items: { tone: 'ok' | 'warn' | 'error'; text: string }[] = [];
    if (!design.name.trim()) items.push({ tone: 'error', text: 'Map name is empty. It will save as "My Forge Map".' });
    if (design.objects.length === 0) items.push({ tone: 'warn', text: 'Empty arena. Add cover and weapon pads.' });
    if (design.objects.length > 0 && colliderCount === 0) items.push({ tone: 'warn', text: 'No cover objects. Add walls, crates, rocks or towers.' });
    if (padCount === 0) items.push({ tone: 'warn', text: 'No weapon pads. Players will only have starting loadouts.' });
    if (padCount === 1) items.push({ tone: 'warn', text: 'Only one weapon pad. Add more for map control.' });
    if (atLimit) items.push({ tone: 'warn', text: `${FORGE_MAX_OBJECTS} object limit reached.` });
    if (items.length === 0) items.push({ tone: 'ok', text: 'Layout passes Forge checks. Ready for playtest.' });
    return items;
  }, [design.name, design.objects.length, colliderCount, padCount, atLimit]);

  const savedEntry = currentId ? designs.find((d) => d.id === currentId) ?? null : null;
  const activeTool = TOOL_DEFS.find((t) => t.id === tool) ?? TOOL_DEFS[0];
  const savedLabel = savedAt
    ? `SAVED ${new Date(savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
    : currentId
      ? 'SAVED'
      : 'DRAFT';
  const initials = profile.name
    .split(/\s+/)
    .map((s) => s[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const updateName = (value: string) => {
    applyDesign({ ...designRef.current, name: value.slice(0, 32) });
  };

  const handleExitClick = () => {
    if (dirty && !currentId && !window.confirm('Exit Forge? This unsaved draft will be lost.')) return;
    onExit();
  };

  const inspectorDims = selected ? objectDims(selected) : null;

  return (
    <div className="forge-shell">
      <header className="forge-topbar">
        <div className="forge-topbar-left">
          <button type="button" className="fbtn fbtn-ghost forge-exit" onClick={handleExitClick} title="Return to main menu">
            <ArrowLeft size={16} /> EXIT FORGE
          </button>
          <div className="forge-brand">
            <span className="forge-brand-icon">
              <Hammer size={18} />
            </span>
            <span className="forge-brand-copy">
              <b>FORGE</b>
              <em>MAP LAB // BUILD 1.0</em>
            </span>
          </div>
        </div>

        <div className="forge-name-wrap">
          <span className="forge-name-eyebrow">MAP NAME</span>
          <div className="forge-name-field">
            <input
              className="forge-name-input"
              type="text"
              value={design.name}
              maxLength={32}
              spellCheck={false}
              aria-label="Map name"
              placeholder="My Forge Map"
              onChange={(e) => updateName(e.target.value)}
              onBlur={() => {
                if (!designRef.current.name.trim()) applyDesign({ ...designRef.current, name: 'My Forge Map' });
              }}
            />
            <span className="forge-name-count">{design.name.length}/32</span>
          </div>
        </div>

        <div className="forge-topbar-actions">
          <div className="forge-action-group">
            <button type="button" className="fbtn fbtn-icon" onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">
              <Undo2 size={17} />
            </button>
            <button type="button" className="fbtn fbtn-icon" onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Y)" aria-label="Redo">
              <Redo2 size={17} />
            </button>
          </div>

          <select
            className="forge-select forge-load-select"
            aria-label="Saved map"
            value={currentId ?? ''}
            onChange={(e) => handleLoad(e.target.value)}
            title="Load a saved map"
          >
            <option value="">{currentId ? 'SAVED MAPS…' : 'UNSAVED DRAFT'}</option>
            {designs.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="fbtn fbtn-icon fbtn-danger-ghost"
            onClick={handleDeleteSaved}
            disabled={!currentId}
            title="Delete saved slot"
            aria-label="Delete saved map"
          >
            <Trash2 size={16} />
          </button>

          <button type="button" className="fbtn fbtn-ghost" onClick={handleSave} title="Save (Ctrl+S)">
            <Save size={16} /> SAVE
          </button>
          <button type="button" className="fbtn fbtn-ghost" onClick={handleSaveAsNew} title="Save as a new map">
            <Copy size={15} /> SAVE AS NEW
          </button>
          <button type="button" className="fbtn fbtn-ghost" onClick={() => { void handleShare(); }} title="Copy a share code for this map">
            <Share2 size={15} /> SHARE
          </button>
          <button
            type="button"
            className={`fbtn fbtn-ghost${importOpen ? ' is-active' : ''}`}
            onClick={() => {
              setImportOpen((open) => !open);
              setImportError('');
            }}
            aria-expanded={importOpen}
            title="Import a shared Forge map code"
          >
            <ClipboardPaste size={15} /> IMPORT CODE
          </button>
          <button type="button" className="fbtn fbtn-amber forge-playtest" onClick={handlePlaytest} title="Start a Forge playtest match">
            <Play size={16} fill="currentColor" /> PLAYTEST
          </button>
        </div>
      </header>

      {importOpen ? (
        <section className="forge-share-panel" aria-label="Import Forge share code">
          <div className="forge-share-panel-copy">
            <span className="forge-eyebrow">SHARE CODE IMPORT</span>
            <b>Paste a BU-FORGE-1 code</b>
            <p>The imported map is saved as a new Forge design and loaded into the editor.</p>
          </div>
          <div className="forge-share-panel-form">
            <textarea
              className="forge-share-input"
              value={importCode}
              onChange={(e) => {
                setImportCode(e.target.value);
                if (importError) setImportError('');
              }}
              placeholder="BU-FORGE-1:..."
              spellCheck={false}
              autoComplete="off"
              aria-label="Forge share code"
            />
            {importError ? <span className="forge-share-error" role="alert">{importError}</span> : null}
            <div className="forge-share-actions">
              <button type="button" className="fbtn fbtn-amber" onClick={handleImportCode} disabled={!importCode.trim()}>
                IMPORT MAP
              </button>
              <button
                type="button"
                className="fbtn fbtn-ghost"
                onClick={() => {
                  setImportOpen(false);
                  setImportCode('');
                  setImportError('');
                }}
              >
                CANCEL
              </button>
            </div>
          </div>
        </section>
      ) : null}

      <div className="forge-body">
        <aside className="forge-sidebar forge-sidebar--left">
          <div className="forge-panel-head">
            <span className="forge-eyebrow">BUILD TOOLS</span>
            <h2>
              <Layers size={17} /> PLACEMENT
            </h2>
          </div>

          <div className="forge-tool-list">
            {TOOL_DEFS.map((t) => {
              const Icon = t.icon;
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`forge-tool${tool === t.id ? ' is-active' : ''}`}
                  onClick={() => setTool(t.id)}
                  aria-pressed={tool === t.id}
                >
                  <span className="forge-tool-icon">
                    <Icon size={19} />
                  </span>
                  <span className="forge-tool-copy">
                    <b>{t.label}</b>
                    <em>{t.sub}</em>
                  </span>
                  {tool === t.id ? <span className="forge-tool-dot" /> : null}
                </button>
              );
            })}
          </div>

          <div className={`forge-pad-picker${tool === 'weaponPad' ? ' is-highlighted' : ''}`}>
            <div className="forge-panel-subhead">
              <span>PAD PAYLOAD</span>
              <em>{padMeta(padItem).label}</em>
            </div>
            <div className="forge-pad-grid">
              {PAD_ITEMS.map((p) => (
                <button
                  key={p.item}
                  type="button"
                  className={`forge-pad-item${padItem === p.item ? ' is-active' : ''}`}
                  style={{ '--pad-color': p.color } as CSSProperties}
                  onClick={() => {
                    setPadItem(p.item);
                    setTool('weaponPad');
                  }}
                  title={p.label}
                  aria-pressed={padItem === p.item}
                >
                  <span className="forge-pad-glyph">{p.glyph}</span>
                  <span className="forge-pad-name">{p.short}</span>
                </button>
              ))}
            </div>
            <p className="forge-side-note">
              Select this tool, then click the grid to place pads. Pads do not block movement.
            </p>
          </div>

          <div className="forge-controls-card">
            <div className="forge-panel-subhead">
              <span>SHORTCUTS</span>
            </div>
            <ul className="forge-key-list">
              <li><kbd>Click</kbd><span>Place / select</span></li>
              <li><kbd>Drag</kbd><span>Move object</span></li>
              <li><kbd>R</kbd><span>Rotate 90°</span></li>
              <li><kbd>D</kbd><span>Duplicate</span></li>
              <li><kbd>Arrows</kbd><span>Nudge 1 m</span></li>
              <li><kbd>Del</kbd><span>Delete object</span></li>
              <li><kbd>Ctrl Z / Y</kbd><span>Undo / redo</span></li>
              <li><kbd>Esc</kbd><span>Back to Select</span></li>
            </ul>
          </div>

          <div className="forge-user-chip" title={`Operator: ${profile.name}`}>
            <span className="forge-user-badge" style={{ ['--user-color']: profile.color } as CSSProperties}>
              {initials || 'OP'}
            </span>
            <span className="forge-user-copy">
              <b>{profile.name}</b>
              <em>FORGE OPERATOR</em>
            </span>
          </div>
        </aside>

        <main className="forge-stage">
          <div className="forge-canvas-card">
            <div className="forge-canvas-head">
              <div className="forge-mode-pill">
                <span className={`forge-mode-dot${tool !== 'select' ? ' is-placing' : ''}`} />
                {tool === 'select' ? 'SELECT MODE' : `PLACING: ${activeTool.label.toUpperCase()}`}
              </div>
              <div className="forge-head-chips">
                <span><Grid3X3 size={13} /> GRID 1 M</span>
                <span>LIMIT ±{FORGE_LIMIT} M</span>
                <span className={dirty ? 'is-dirty' : 'is-saved'}>
                  {dirty ? 'UNSAVED CHANGES' : savedLabel}
                </span>
              </div>
            </div>

            <div className="forge-canvas-wrap" ref={wrapRef}>
              <canvas
                ref={canvasRef}
                className={`forge-canvas${tool !== 'select' ? ' is-placing' : ''}`}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onPointerLeave={onPointerLeave}
                onContextMenu={onContextMenu}
                aria-label="Top-down Forge map canvas. Use tools on the left to place objects."
              />
            </div>

            <div className="forge-canvas-foot">
              <div className="forge-foot-hint">
                <Info size={14} />
                {tool === 'select'
                  ? 'Click an object to select it. Drag to move. Hold nothing — pieces snap to the 1 m grid.'
                  : `Click a free cell to place ${activeTool.label.toLowerCase()}. Right-click or Esc to return to Select.`}
              </div>
              <div className="forge-foot-stats">
                <span><Box size={13} /> {design.objects.length} / {FORGE_MAX_OBJECTS} OBJECTS</span>
                <span>{colliderCount} COVER</span>
                <span>{padCount} PADS</span>
              </div>
            </div>
          </div>
        </main>

        <aside className="forge-sidebar forge-sidebar--right">
          <section className="forge-card inspector-card">
            <div className="forge-panel-head">
              <span className="forge-eyebrow">INSPECTOR</span>
              <h2>
                <MousePointer2 size={17} /> SELECTION
              </h2>
            </div>

            {selected && inspectorDims ? (
              <div className="forge-inspector">
                <div className={`inspector-banner inspector-banner--${selected.kind}`}>
                  <span className="inspector-kind-icon">
                    {selected.kind === 'weaponPad' ? <Crosshair size={18} /> : selected.kind === 'wall' ? <Square size={18} /> : selected.kind === 'crate' ? <Box size={18} /> : selected.kind === 'rock' ? <Mountain size={18} /> : <Building2 size={18} />}
                  </span>
                  <div>
                    <b>{selected.kind === 'weaponPad' ? padMeta(selected.item).label : kindLabel(selected.kind)}</b>
                    <em>{kindLabel(selected.kind)} · {selected.kind === 'weaponPad' ? 'Pickup' : `${inspectorDims.w.toFixed(1)} × ${inspectorDims.d.toFixed(1)} m · ${inspectorDims.h.toFixed(1)} m tall`}</em>
                  </div>
                </div>

                <div className="inspector-grid">
                  <div>
                    <span>GRID X</span>
                    <b>{fmtCoord(selected.x)}</b>
                  </div>
                  <div>
                    <span>GRID Z</span>
                    <b>{fmtCoord(selected.z)}</b>
                  </div>
                  <div>
                    <span>ROTATION</span>
                    <b>{selected.rot * 90}°</b>
                  </div>
                </div>

                {selected.kind === 'weaponPad' ? (
                  <label className="inspector-field">
                    <span>PAD PAYLOAD</span>
                    <select
                      className="forge-select"
                      value={selected.item ?? 'pulse'}
                      onChange={(e) => changeSelectedItem(e.target.value as PadItem)}
                    >
                      {PAD_ITEMS.map((p) => (
                        <option key={p.item} value={p.item}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}

                <div className="inspector-actions">
                  <button type="button" className="fbtn fbtn-ghost" onClick={rotateSelected} title="Rotate 90° (R)">
                    <RotateCw size={15} /> ROTATE
                  </button>
                  <button type="button" className="fbtn fbtn-ghost" onClick={duplicateSelected} title="Duplicate (D)">
                    <Copy size={15} /> DUPLICATE
                  </button>
                  <button type="button" className="fbtn fbtn-danger" onClick={deleteSelected} title="Delete (Del)">
                    <Trash2 size={15} /> DELETE
                  </button>
                </div>
              </div>
            ) : (
              <div className="forge-inspector-empty">
                <MousePointer2 size={26} />
                <b>NO OBJECT SELECTED</b>
                <p>Pick a build tool and click the arena, or click an existing object to inspect it.</p>
              </div>
            )}
          </section>

          <section className="forge-card">
            <div className="forge-panel-subhead">
              <span>MAP STATS</span>
              <em>{currentId ? 'SYNCED' : 'LOCAL DRAFT'}</em>
            </div>
            <div className="forge-stat-grid">
              <div className="forge-stat">
                <span>OBJECTS</span>
                <b className={atLimit ? 'is-danger' : ''}>{design.objects.length}<em>/{FORGE_MAX_OBJECTS}</em></b>
              </div>
              <div className="forge-stat">
                <span>COVER</span>
                <b>{colliderCount}</b>
              </div>
              <div className="forge-stat">
                <span>WEAPON PADS</span>
                <b>{padCount}</b>
              </div>
              <div className="forge-stat">
                <span>ARENA SIZE</span>
                <b>76<em>m²</em></b>
              </div>
            </div>
            <div className="forge-capacity">
              <div className="forge-capacity-label">
                <span>FORGE CAPACITY</span>
                <span>{Math.round((design.objects.length / FORGE_MAX_OBJECTS) * 100)}%</span>
              </div>
              <div className="forge-capacity-track">
                <div
                  className={`forge-capacity-fill${atLimit ? ' is-full' : ''}`}
                  style={{ width: `${Math.min(100, (design.objects.length / FORGE_MAX_OBJECTS) * 100)}%` }}
                />
              </div>
            </div>
            <div className="forge-save-row">
              <span className={`forge-save-state${dirty ? ' is-dirty' : ''}`}>
                {dirty ? <AlertTriangle size={13} /> : <CheckCircle2 size={13} />}
                {dirty ? (currentId ? 'AUTOSAVING…' : 'UNSAVED DRAFT') : savedLabel}
              </span>
              {savedEntry ? <em>{savedEntry.name}</em> : <em>Not saved yet</em>}
            </div>
          </section>

          <section className="forge-card">
            <div className="forge-panel-subhead">
              <span>VALIDATION</span>
              <em>{checks.some((c) => c.tone !== 'ok') ? 'CHECK' : 'CLEAR'}</em>
            </div>
            <ul className="forge-check-list">
              {checks.map((c, i) => (
                <li key={i} className={`forge-check forge-check--${c.tone}`}>
                  {c.tone === 'ok' ? <CheckCircle2 size={14} /> : c.tone === 'error' ? <X size={14} /> : <AlertTriangle size={14} />}
                  <span>{c.text}</span>
                </li>
              ))}
            </ul>
            <ul className="forge-check-list forge-check-list--rules">
              <li className="forge-check forge-check--ok"><CheckCircle2 size={14} /><span>Spawn rooms and the center stay clear automatically.</span></li>
              <li className="forge-check forge-check--ok"><CheckCircle2 size={14} /><span>One object per grid cell. Pads never block movement.</span></li>
            </ul>
          </section>

          <section className="forge-card forge-card--tips">
            <div className="forge-panel-subhead">
              <span>FORGE NOTES</span>
            </div>
            <p>
              Symmetry plays well in arena combat. Mirror cover around the center and place power weapons where both teams can contest them.
            </p>
            <button type="button" className="forge-clear-btn" onClick={handleClear}>
              <Trash2 size={14} /> CLEAR ALL OBJECTS
            </button>
          </section>
        </aside>
      </div>

      {hint ? (
        <div className={`forge-toast forge-toast--${hint.tone}`} role="status" aria-live="polite">
          {hint.tone === 'error' ? <AlertTriangle size={16} /> : hint.tone === 'ok' ? <CheckCircle2 size={16} /> : <Info size={16} />}
          <span>{hint.msg}</span>
        </div>
      ) : null}

      {/* Profile color provides a subtle accent while editing. */}
      <style>{`.forge-shell { --forge-user-accent: ${profile.color || '#62e8ff'}; }`}</style>
    </div>
  );
}
