import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ChangeEvent, type MouseEvent as ReactMouseEvent } from 'react';
import {
  Activity,
  ArrowLeft,
  Award,
  Calendar,
  Check,
  CircleDot,
  Clapperboard,
  Clock,
  Copy,
  Crosshair,
  Download,
  Eye,
  Film,
  Flag,
  Megaphone,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  Target,
  Trash2,
  Upload,
  Users,
  X,
  Zap,
} from 'lucide-react';
import '../styles/theater.css';
import type {
  GameMode,
  MapCollider,
  MapTheme,
  ReplayData,
  ReplayEvent,
  ReplayFrame,
  ReplayPlayerFrame,
  Team,
} from '../../shared/types';
import {
  INFECTION_TEAM_COLORS,
  MODES,
  TEAM_COLORS,
  TEAM_NAMES,
} from '../../shared/weapons';
import { emblemSvg } from '../app/emblemArt';
import { copyText } from '../app/ui';
import {
  MAX_IMPORT_BYTES,
  clearFilms,
  deleteFilm,
  loadFilms,
  parseImportedFilm,
  saveFilmToLibrary,
  serializeFilm,
} from './filmStore';

const SPEEDS = [0.5, 1, 2, 4] as const;
type PlaybackSpeed = (typeof SPEEDS)[number];
type ConfirmKind = 'one' | 'all';

// ---------- Formatting + team helpers ----------

function fmtTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds + 0.0001));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function fmtDate(ts: number): string {
  try {
    return new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'Unknown date';
  }
}

function fmtScore(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Math.abs(value - Math.round(value)) < 0.05 ? String(Math.round(value)) : value.toFixed(1);
}

function modeName(mode: GameMode): string {
  return MODES[mode]?.name ?? mode.toUpperCase();
}

function modeShort(mode: GameMode): string {
  return MODES[mode]?.shortName ?? mode.toUpperCase();
}

function modeAccent(mode: GameMode): string {
  return MODES[mode]?.accent ?? '#62e8ff';
}

function teamNameFor(team: Team, mode: GameMode): string {
  if (mode === 'infection') return team === 'alpha' ? 'SURVIVORS' : 'INFECTED';
  return TEAM_NAMES[team];
}

function teamColorFor(team: Team, mode: GameMode): string {
  return mode === 'infection' ? INFECTION_TEAM_COLORS[team] : TEAM_COLORS[team];
}

function winnerLabel(film: ReplayData): string {
  if (film.winner === 'alpha') return `${teamNameFor('alpha', film.mode)} WIN`;
  if (film.winner === 'bravo') return `${teamNameFor('bravo', film.mode)} WIN`;
  return 'DRAW';
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function eventColor(type: ReplayEvent['type']): string {
  switch (type) {
    case 'kill':
      return '#ff6b6b';
    case 'flag':
      return '#62e8ff';
    case 'ball':
      return '#c79bff';
    case 'medal':
      return '#ffc857';
    case 'moab':
      return '#ffd166';
    case 'explosion':
      return '#ff9f43';
    case 'vehicle':
      return '#ffb454';
    default:
      return '#94b3c4';
  }
}

function eventLabel(type: ReplayEvent['type']): string {
  switch (type) {
    case 'moab':
      return 'M.O.A.B.';
    case 'explosion':
      return 'EXPLOSION';
    case 'vehicle':
      return 'VEHICLE';
    default:
      return type.toUpperCase();
  }
}

function EventIcon({ type, size = 13 }: { type: ReplayEvent['type']; size?: number }) {
  switch (type) {
    case 'kill':
      return <Crosshair size={size} />;
    case 'flag':
      return <Flag size={size} />;
    case 'ball':
      return <CircleDot size={size} />;
    case 'medal':
      return <Award size={size} />;
    case 'moab':
      return <Target size={size} />;
    case 'explosion':
      return <Zap size={size} />;
    case 'vehicle':
      return <Activity size={size} />;
    default:
      return <Megaphone size={size} />;
  }
}

// ---------- Canvas emblem image cache ----------

interface CachedEmblem {
  image: HTMLImageElement;
  ready: boolean;
}

const emblemImageCache = new Map<string, CachedEmblem>();
const emblemLoadListeners = new Set<() => void>();

function onEmblemLoaded(): void {
  for (const listener of emblemLoadListeners) listener();
}

function subscribeEmblemLoads(listener: () => void): () => void {
  emblemLoadListeners.add(listener);
  return () => {
    emblemLoadListeners.delete(listener);
  };
}

/** Data URL of the colored vector crest, cached as a loaded Image for canvas drawing. */
function emblemCanvasImage(emblem: string, color: string): HTMLImageElement | null {
  const key = `${emblem}|${color}`;
  let entry = emblemImageCache.get(key);
  if (!entry) {
    const safeColor = /^#[0-9a-fA-F]{6}$/.test(color) ? color : '#e9fbff';
    const markup = emblemSvg(emblem, 'emblem-art').replace(/currentColor/g, safeColor);
    const image = new Image();
    const next: CachedEmblem = { image, ready: false };
    image.onload = () => {
      next.ready = true;
      onEmblemLoaded();
    };
    image.onerror = () => {
      next.ready = false;
    };
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
    entry = next;
    emblemImageCache.set(key, entry);
  }
  return entry.ready ? entry.image : null;
}

function safeDownloadName(film: ReplayData): string {
  const map = (film.mapName || 'replay').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'replay';
  return `black-umbra-${map}-${film.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'film'}.json`;
}

function ModeIcon({ mode, size = 14 }: { mode: GameMode; size?: number }) {
  switch (mode) {
    case 'ctf':
      return <Flag size={size} />;
    case 'oddball':
      return <CircleDot size={size} />;
    case 'koth':
      return <Target size={size} />;
    case 'infection':
      return <Activity size={size} />;
    default:
      return <Crosshair size={size} />;
  }
}

// ---------- Replay sampling ----------

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function blendFrames(a: ReplayFrame, b: ReplayFrame, t: number): ReplayFrame {
  const byIdA = new Map(a.players.map((p) => [p.id, p]));
  const byIdB = new Map(b.players.map((p) => [p.id, p]));
  const ids = new Set<string>([...byIdA.keys(), ...byIdB.keys()]);
  const players: ReplayPlayerFrame[] = [];
  for (const id of ids) {
    const pa = byIdA.get(id);
    const pb = byIdB.get(id);
    if (pa && pb) {
      const base = t < 0.5 ? pa : pb;
      players.push({
        ...base,
        x: lerp(pa.x, pb.x, t),
        y: lerp(pa.y, pb.y, t),
        z: lerp(pa.z, pb.z, t),
        yaw: lerpAngle(pa.yaw, pb.yaw, t),
        shield: lerp(pa.shield, pb.shield, t),
        health: lerp(pa.health, pb.health, t),
      });
    } else if (pb) {
      players.push(pb);
    } else if (pa) {
      players.push(pa);
    }
  }

  let ball: ReplayFrame['ball'] = null;
  if (a.ball && b.ball) {
    ball = { x: lerp(a.ball.x, b.ball.x, t), z: lerp(a.ball.z, b.ball.z, t), state: t < 0.5 ? a.ball.state : b.ball.state };
  } else {
    ball = b.ball ?? a.ball ?? null;
  }

  let flags: ReplayFrame['flags'] = null;
  if (a.flags && b.flags) {
    flags = {
      alpha: {
        x: lerp(a.flags.alpha.x, b.flags.alpha.x, t),
        z: lerp(a.flags.alpha.z, b.flags.alpha.z, t),
        state: t < 0.5 ? a.flags.alpha.state : b.flags.alpha.state,
      },
      bravo: {
        x: lerp(a.flags.bravo.x, b.flags.bravo.x, t),
        z: lerp(a.flags.bravo.z, b.flags.bravo.z, t),
        state: t < 0.5 ? a.flags.bravo.state : b.flags.bravo.state,
      },
    };
  } else {
    flags = b.flags ?? a.flags ?? null;
  }

  return {
    t: lerp(a.t, b.t, t),
    scoreAlpha: lerp(a.scoreAlpha, b.scoreAlpha, t),
    scoreBravo: lerp(a.scoreBravo, b.scoreBravo, t),
    players,
    ball,
    flags,
    hillIndex: b.hillIndex,
  };
}

function sampleFrame(frames: ReplayFrame[], time: number): ReplayFrame | null {
  if (!frames.length) return null;
  if (frames.length === 1 || time <= frames[0].t) return frames[0];
  const last = frames[frames.length - 1];
  if (time >= last.t) return last;
  let lo = 0;
  let hi = frames.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].t <= time) lo = mid;
    else hi = mid;
  }
  const a = frames[lo];
  const b = frames[hi];
  const span = b.t - a.t;
  const alpha = span <= 0.0001 ? 0 : Math.max(0, Math.min(1, (time - a.t) / span));
  return blendFrames(a, b, alpha);
}

function frameIndexFor(frames: ReplayFrame[], time: number): number {
  if (!frames.length) return 0;
  let idx = 0;
  for (let i = 0; i < frames.length; i++) {
    if (frames[i].t <= time + 0.0001) idx = i;
    else break;
  }
  return idx;
}

// ---------- Canvas drawing ----------

interface PlayerHitbox {
  id: string;
  x: number;
  y: number;
  r: number;
}

const FLOOR_PALETTE: Record<MapTheme, { a: string; b: string; grid: string; glow: string; border: string }> = {
  canyon: { a: '#14292e', b: '#091216', grid: 'rgba(122, 214, 232, 0.09)', glow: 'rgba(255, 160, 84, 0.20)', border: 'rgba(255, 180, 104, 0.55)' },
  citadel: { a: '#121831', b: '#070914', grid: 'rgba(139, 125, 255, 0.12)', glow: 'rgba(139, 125, 255, 0.22)', border: 'rgba(150, 138, 255, 0.6)' },
  frost: { a: '#102936', b: '#061119', grid: 'rgba(130, 215, 245, 0.10)', glow: 'rgba(130, 215, 245, 0.17)', border: 'rgba(130, 215, 245, 0.55)' },
  forge: { a: '#1d1536', b: '#0b0718', grid: 'rgba(255, 200, 87, 0.10)', glow: 'rgba(255, 200, 87, 0.16)', border: 'rgba(255, 200, 87, 0.5)' },
  desert: { a: '#272018', b: '#13100c', grid: 'rgba(214, 177, 116, 0.10)', glow: 'rgba(214, 177, 116, 0.18)', border: 'rgba(214, 177, 116, 0.55)' },
  harbor: { a: '#141e26', b: '#091016', grid: 'rgba(127, 163, 184, 0.11)', glow: 'rgba(127, 163, 184, 0.18)', border: 'rgba(127, 163, 184, 0.55)' },
};

function colliderPalette(style: MapCollider['style'], theme: MapTheme): { fill: string; stroke: string; detail: string } {
  if (style === 'ice') return { fill: '#25627f', stroke: '#a6e5ff', detail: 'rgba(200, 242, 255, 0.35)' };
  if (style === 'rock') {
    return theme === 'frost'
      ? { fill: '#2b566e', stroke: '#86bdd6', detail: 'rgba(180, 226, 245, 0.25)' }
      : { fill: '#35413f', stroke: '#7e938c', detail: 'rgba(160, 190, 178, 0.22)' };
  }
  switch (style) {
    case 'crate':
      return theme === 'frost'
        ? { fill: '#2f5a72', stroke: '#8bc9e4', detail: 'rgba(190, 235, 255, 0.22)' }
        : { fill: '#68452f', stroke: '#d79763', detail: 'rgba(255, 205, 160, 0.22)' };
    case 'building':
      return { fill: '#1e2c50', stroke: '#6880c4', detail: 'rgba(130, 160, 235, 0.24)' };
    case 'tower':
      return theme === 'forge'
        ? { fill: '#3e2f6b', stroke: '#d9b2ff', detail: 'rgba(230, 200, 255, 0.25)' }
        : { fill: '#2b3d55', stroke: '#91b5d2', detail: 'rgba(170, 220, 245, 0.22)' };
    case 'cover':
      return { fill: '#543d30', stroke: '#d09669', detail: 'rgba(255, 200, 155, 0.2)' };
    case 'metal':
      return { fill: '#38445a', stroke: '#98a8c2', detail: 'rgba(200, 220, 245, 0.2)' };
    default:
      return theme === 'forge'
        ? { fill: '#352a5c', stroke: '#b59bff', detail: 'rgba(215, 200, 255, 0.22)' }
        : { fill: '#263248', stroke: '#7c92b5', detail: 'rgba(170, 200, 235, 0.2)' };
  }
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.arcTo(x + w, y, x + w, y + rad, rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.arcTo(x + w, y + h, x + w - rad, y + h, rad);
  ctx.lineTo(x + rad, y + h);
  ctx.arcTo(x, y + h, x, y + h - rad, rad);
  ctx.lineTo(x, y + rad);
  ctx.arcTo(x, y, x + rad, y, rad);
  ctx.closePath();
}

function drawReplay(
  canvas: HTMLCanvasElement,
  cssW: number,
  cssH: number,
  film: ReplayData,
  frame: ReplayFrame | null,
  selectedId: string | null,
  hitboxes: PlayerHitbox[],
  playhead: number,
): void {
  hitboxes.length = 0;
  if (cssW <= 0 || cssH <= 0) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pixelW = Math.max(1, Math.round(cssW * dpr));
  const pixelH = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== pixelW || canvas.height !== pixelH) {
    canvas.width = pixelW;
    canvas.height = pixelH;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const palette = FLOOR_PALETTE[film.theme] ?? FLOOR_PALETTE.citadel;
  const pad = 20;
  const size = Math.max(60, Math.min(cssW - pad * 2, cssH - pad * 2));
  const mapLeft = (cssW - size) / 2;
  const mapTop = (cssH - size) / 2;
  const half = film.halfSize;
  const scale = size / (half * 2);
  const toX = (x: number): number => mapLeft + ((x + half) / (half * 2)) * size;
  const toY = (z: number): number => mapTop + ((half - z) / (half * 2)) * size;
  const centerX = mapLeft + size / 2;
  const centerY = mapTop + size / 2;

  // Backdrop glow behind the tactical map.
  const backdrop = ctx.createRadialGradient(centerX, centerY, 10, centerX, centerY, size * 0.72);
  backdrop.addColorStop(0, palette.glow);
  backdrop.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = backdrop;
  ctx.fillRect(0, 0, cssW, cssH);

  // Map plate.
  rr(ctx, mapLeft, mapTop, size, size, 10);
  const floor = ctx.createLinearGradient(0, mapTop, 0, mapTop + size);
  floor.addColorStop(0, palette.a);
  floor.addColorStop(1, palette.b);
  ctx.fillStyle = floor;
  ctx.fill();
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.save();
  rr(ctx, mapLeft, mapTop, size, size, 10);
  ctx.clip();

  // Soft center glow.
  const centerGlow = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, size * 0.5);
  centerGlow.addColorStop(0, palette.glow);
  centerGlow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = centerGlow;
  ctx.fillRect(mapLeft, mapTop, size, size);

  // Tactical grid.
  const step = half >= 30 ? 5 : 2;
  ctx.lineWidth = 1;
  for (let g = -Math.floor(half / step) * step; g <= half + 0.001; g += step) {
    const isAxis = Math.abs(g) < 0.001;
    ctx.strokeStyle = isAxis ? palette.border : palette.grid;
    ctx.globalAlpha = isAxis ? 0.4 : 1;
    const gx = toX(g);
    const gy = toY(g);
    ctx.beginPath();
    ctx.moveTo(gx, mapTop);
    ctx.lineTo(gx, mapTop + size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(mapLeft, gy);
    ctx.lineTo(mapLeft + size, gy);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Range rings around the arena center.
  ctx.strokeStyle = palette.grid;
  ctx.setLineDash([4, 8]);
  ctx.lineWidth = 1;
  for (const frac of [0.3, 0.62]) {
    ctx.beginPath();
    ctx.arc(centerX, centerY, (size / 2) * frac, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Zone labels.
  ctx.font = '700 10px Orbitron, Rajdhani, sans-serif';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = teamColorFor('alpha', film.mode);
  ctx.globalAlpha = 0.85;
  ctx.fillText(`${teamNameFor('alpha', film.mode)} ZONE`, mapLeft + 12, mapTop + size - 12);
  ctx.textAlign = 'right';
  ctx.fillStyle = teamColorFor('bravo', film.mode);
  ctx.fillText(`${teamNameFor('bravo', film.mode)} ZONE`, mapLeft + size - 12, mapTop + 20);
  ctx.globalAlpha = 1;
  ctx.textAlign = 'left';

  // Colliders.
  for (const c of film.colliders) {
    const col = colliderPalette(c.style, film.theme);
    const x1 = toX(c.pos[0] - c.size[0] / 2);
    const x2 = toX(c.pos[0] + c.size[0] / 2);
    const y1 = toY(c.pos[2] + c.size[2] / 2);
    const y2 = toY(c.pos[2] - c.size[2] / 2);
    const w = Math.max(2, x2 - x1);
    const h = Math.max(2, y2 - y1);
    const radius = c.style === 'rock' ? Math.min(8, Math.min(w, h) * 0.32) : 3;

    ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
    rr(ctx, x1 + 2.5, y1 + 3.5, w, h, radius);
    ctx.fill();

    rr(ctx, x1, y1, w, h, radius);
    ctx.fillStyle = col.fill;
    ctx.fill();
    ctx.strokeStyle = col.stroke;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Top-edge highlight.
    ctx.strokeStyle = col.detail;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x1 + 3, y1 + 2);
    ctx.lineTo(x2 - 3, y1 + 2);
    ctx.stroke();

    if (c.style === 'crate' && w > 8 && h > 8) {
      ctx.strokeStyle = col.detail;
      ctx.beginPath();
      ctx.moveTo(x1 + 3, y1 + 3);
      ctx.lineTo(x2 - 3, y2 - 3);
      ctx.moveTo(x2 - 3, y1 + 3);
      ctx.lineTo(x1 + 3, y2 - 3);
      ctx.stroke();
    } else if (c.style === 'tower' && w > 12 && h > 12) {
      ctx.strokeStyle = col.detail;
      ctx.beginPath();
      ctx.arc(x1 + w / 2, y1 + h / 2, Math.min(w, h) * 0.26, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x1 + w / 2, y1 + h / 2, Math.min(w, h) * 0.08, 0, Math.PI * 2);
      ctx.fillStyle = col.stroke;
      ctx.fill();
    } else if (c.style === 'building' && w > 12 && h > 12) {
      ctx.strokeStyle = col.detail;
      ctx.strokeRect(x1 + w * 0.22, y1 + h * 0.22, w * 0.56, h * 0.56);
    } else if (c.style === 'wall' && w > 14 && h > 4) {
      ctx.strokeStyle = col.detail;
      ctx.beginPath();
      ctx.moveTo(x1 + w * 0.2, y1 + h / 2);
      ctx.lineTo(x2 - w * 0.2, y1 + h / 2);
      ctx.stroke();
    }
  }

  // Flags.
  if (frame?.flags) {
    (['alpha', 'bravo'] as Team[]).forEach((side) => {
      const f = frame.flags?.[side];
      if (!f) return;
      const fx = toX(f.x);
      const fy = toY(f.z);
      const color = teamColorFor(side, film.mode);
      ctx.save();
      ctx.translate(fx, fy);
      if (f.state === 'carried') ctx.globalAlpha = 0.55;
      if (f.state === 'dropped') {
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = 1.3;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(0, 0, 13, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }
      ctx.shadowColor = color;
      ctx.shadowBlur = 10;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, -7);
      ctx.lineTo(6, 0);
      ctx.lineTo(0, 7);
      ctx.lineTo(-6, 0);
      ctx.closePath();
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#061018';
      ctx.beginPath();
      ctx.arc(0, 0, 1.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }

  // Oddball.
  if (frame?.ball) {
    const bx = toX(frame.ball.x);
    const by = toY(frame.ball.z);
    const glow = ctx.createRadialGradient(bx, by, 0, bx, by, 22);
    glow.addColorStop(0, 'rgba(199, 155, 255, 0.65)');
    glow.addColorStop(1, 'rgba(199, 155, 255, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(bx, by, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#c79bff';
    ctx.strokeStyle = '#f1e5ff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(bx, by, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(241, 229, 255, 0.65)';
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.arc(bx, by, 11, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Blast and vehicle markers from the replay event log.
  for (const ev of film.events) {
    if (typeof ev.x !== 'number' || typeof ev.z !== 'number') continue;
    const age = playhead - ev.t;
    const tx = toX(ev.x);
    const ty = toY(ev.z);

    if (ev.type === 'moab' || ev.type === 'explosion') {
      const windowSec = ev.type === 'moab' ? 5 : 2.4;
      if (age < 0 || age > windowSec) continue;
      const isMoab = ev.type === 'moab';
      const targetR = isMoab ? size * 0.36 : size * 0.075;
      const progress = Math.max(0, Math.min(1, age / (isMoab ? 1.25 : 0.7)));
      const radius = Math.max(4, targetR * progress);
      const fade = Math.max(0, 1 - age / windowSec);
      const ringColor = isMoab ? '#ffd166' : '#ff9f43';
      const coreColor = isMoab ? '#fff8dc' : '#ffe0b0';

      ctx.save();
      ctx.globalAlpha = fade;
      const glow = ctx.createRadialGradient(tx, ty, 0, tx, ty, radius);
      glow.addColorStop(0, isMoab ? 'rgba(255, 248, 220, 0.48)' : 'rgba(255, 190, 110, 0.32)');
      glow.addColorStop(0.55, isMoab ? 'rgba(255, 180, 84, 0.16)' : 'rgba(255, 140, 66, 0.1)');
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(tx, ty, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = ringColor;
      ctx.lineWidth = isMoab ? 2.4 : 1.6;
      ctx.shadowColor = ringColor;
      ctx.shadowBlur = isMoab ? 14 : 8;
      ctx.beginPath();
      ctx.arc(tx, ty, radius, 0, Math.PI * 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
      if (isMoab) {
        ctx.setLineDash([5, 6]);
        ctx.strokeStyle = 'rgba(255, 248, 220, 0.8)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(tx, ty, Math.max(4, radius * 0.72), 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      const core = Math.max(2.5, (isMoab ? 11 : 6) * (1 - progress * 0.55));
      ctx.fillStyle = coreColor;
      ctx.beginPath();
      ctx.arc(tx, ty, core, 0, Math.PI * 2);
      ctx.fill();
      if (isMoab) {
        const label = 'M.O.A.B.';
        const lx = Math.max(mapLeft + 38, Math.min(mapLeft + size - 38, tx));
        const ly = Math.max(mapTop + 20, Math.min(mapTop + size - 12, ty - Math.max(18, core + 12)));
        ctx.font = '800 10px Orbitron, Rajdhani, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const tw = ctx.measureText(label).width;
        rr(ctx, lx - tw / 2 - 6, ly - 8, tw + 12, 16, 5);
        ctx.fillStyle = 'rgba(12, 8, 2, 0.82)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 209, 102, 0.82)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = '#fff6d8';
        ctx.fillText(label, lx, ly + 0.5);
      }
      ctx.restore();
      continue;
    }

    if (ev.type === 'vehicle' && age >= -0.35 && age <= 3.2) {
      const fade = age > 2.2 ? Math.max(0, 1 - (age - 2.2) / 1) : 1;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(tx, ty);
      ctx.strokeStyle = '#ffb454';
      ctx.fillStyle = 'rgba(255, 180, 84, 0.2)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2 + Math.PI / 6;
        const px = Math.cos(ang) * 9;
        const py = Math.sin(ang) * 9;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffe4bd';
      ctx.font = '800 8px Rajdhani, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('V', 0, 0.5);
      ctx.restore();
    }
  }

  const metaById = new Map(film.players.map((p) => [p.id, p]));

  const drawPlayer = (p: ReplayPlayerFrame): void => {
    const meta = metaById.get(p.id);
    const tColor = teamColorFor(p.team, film.mode);
    const px = toX(p.x);
    const py = toY(p.z);

    if (!p.alive) {
      ctx.save();
      ctx.globalAlpha = 0.38;
      ctx.strokeStyle = tColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px - 5, py - 5);
      ctx.lineTo(px + 5, py + 5);
      ctx.moveTo(px + 5, py - 5);
      ctx.lineTo(px - 5, py + 5);
      ctx.stroke();
      ctx.restore();
      return;
    }

    const isSelected = p.id === selectedId;
    const pr = 9.2;

    if (p.vehicleId) {
      ctx.save();
      rr(ctx, px - 15, py - 15, 30, 30, 6);
      ctx.fillStyle = 'rgba(255, 180, 84, 0.14)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 180, 84, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }

    if (isSelected) {
      const halo = ctx.createRadialGradient(px, py, pr, px, py, 28);
      halo.addColorStop(0, 'rgba(255, 255, 255, 0.3)');
      halo.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(px, py, 28, 0, Math.PI * 2);
      ctx.fill();
    }

    // Facing wedge.
    const dx = -Math.sin(p.yaw);
    const dy = Math.cos(p.yaw);
    const tipX = px + dx * (pr + 8);
    const tipY = py + dy * (pr + 8);
    ctx.fillStyle = tColor;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(px + dx * (pr + 1) - dy * 4, py + dy * (pr + 1) + dx * 4);
    ctx.lineTo(px + dx * (pr + 1) + dy * 4, py + dy * (pr + 1) - dx * 4);
    ctx.closePath();
    ctx.fill();

    // Team glow + outer ring.
    ctx.save();
    ctx.shadowColor = tColor;
    ctx.shadowBlur = isSelected ? 16 : 9;
    ctx.fillStyle = tColor;
    ctx.beginPath();
    ctx.arc(px, py, pr + 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Armor-colored body.
    ctx.fillStyle = meta?.color ?? tColor;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();
    const bodyShade = ctx.createRadialGradient(px - 3, py - 4, 1, px, py, pr);
    bodyShade.addColorStop(0, 'rgba(255,255,255,0.35)');
    bodyShade.addColorStop(0.6, 'rgba(255,255,255,0)');
    bodyShade.addColorStop(1, 'rgba(0,0,0,0.4)');
    ctx.fillStyle = bodyShade;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();

    if (isSelected) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(px, py, pr + 5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Emblem: vector crest when loaded, single-glyph fallback while loading.
    const emblemKey = meta?.emblem ?? (p.team === 'alpha' ? '▲' : '◆');
    const crest = emblemCanvasImage(emblemKey, meta?.color ?? tColor);
    if (crest) {
      const crestSize = pr * 1.72;
      ctx.save();
      ctx.beginPath();
      ctx.arc(px, py, pr + 0.4, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(crest, px - crestSize / 2, py - crestSize / 2, crestSize, crestSize);
      ctx.restore();
    } else {
      ctx.fillStyle = '#051018';
      ctx.font = '800 9px Rajdhani, Orbitron, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(truncate(emblemKey, 1), px, py + 0.5);
    }

    // Shield + health bars.
    const barW = 23;
    const barX = px - barW / 2;
    ctx.fillStyle = 'rgba(3, 8, 14, 0.72)';
    ctx.fillRect(barX - 1, py + pr + 4, barW + 2, 6);
    const shieldFrac = Math.max(0, Math.min(1, p.shield / Math.max(70, p.shield)));
    const healthFrac = Math.max(0, Math.min(1, p.health / 70));
    ctx.fillStyle = '#5fe6ff';
    ctx.fillRect(barX, py + pr + 5, barW * shieldFrac, 1.8);
    ctx.fillStyle = healthFrac > 0.35 ? '#e9f7fc' : '#ff6b6b';
    ctx.fillRect(barX, py + pr + 7.7, barW * healthFrac, 1.8);

    // Objective badges on the player.
    if (p.hasBall) {
      ctx.fillStyle = '#c79bff';
      ctx.strokeStyle = '#f1e5ff';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(px + 10, py - 10, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    if (p.hasFlag) {
      ctx.fillStyle = teamColorFor(p.hasFlag, film.mode);
      ctx.beginPath();
      ctx.moveTo(px - 10, py - 14);
      ctx.lineTo(px - 4, py - 11);
      ctx.lineTo(px - 10, py - 8);
      ctx.closePath();
      ctx.fill();
    }

    // Name pill.
    const name = truncate(meta?.name ?? p.id.slice(0, 8), 11);
    ctx.font = '600 11px Rajdhani, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const textW = ctx.measureText(name).width;
    const pillW = textW + 10;
    const pillY = py + pr + 12;
    rr(ctx, px - pillW / 2, pillY, pillW, 14, 4);
    ctx.fillStyle = isSelected ? 'rgba(8, 20, 30, 0.92)' : 'rgba(4, 10, 16, 0.72)';
    ctx.fill();
    if (isSelected) {
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = isSelected ? '#ffffff' : 'rgba(229, 244, 250, 0.9)';
    ctx.fillText(name, px, pillY + 7.4);

    hitboxes.push({ id: p.id, x: px, y: py, r: 17 });
  };

  if (frame) {
    const dead = frame.players.filter((p) => !p.alive);
    const alive = frame.players
      .filter((p) => p.alive && p.id !== selectedId)
      .sort((a, b) => Number(Boolean(metaById.get(a.id)?.isBot)) - Number(Boolean(metaById.get(b.id)?.isBot)));
    const selectedPlayers = frame.players.filter((p) => p.alive && p.id === selectedId);
    for (const p of dead) drawPlayer(p);
    for (const p of alive) drawPlayer(p);
    for (const p of selectedPlayers) drawPlayer(p);
  }

  ctx.restore();

  // Outer corner brackets for a tactical display feel.
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 2;
  const b = 10;
  const corners: [number, number, number, number][] = [
    [mapLeft, mapTop, 1, 1],
    [mapLeft + size, mapTop, -1, 1],
    [mapLeft, mapTop + size, 1, -1],
    [mapLeft + size, mapTop + size, -1, -1],
  ];
  for (const [cx, cy, sx, sy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx + sx * b, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + sy * b);
    ctx.stroke();
  }
}

// ---------- Component ----------

export interface TheaterViewProps {
  onExit: () => void;
}

export default function TheaterView({ onExit }: TheaterViewProps) {
  const [films, setFilms] = useState<ReplayData[]>(() => loadFilms());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [playhead, setPlayhead] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<PlaybackSpeed>(1);
  const [loop, setLoop] = useState(false);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmKind | null>(null);
  const [emblemTick, setEmblemTick] = useState(0);
  const [importError, setImportError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const selected = useMemo(() => films.find((f) => f.id === selectedId) ?? films[0] ?? null, [films, selectedId]);
  const selectedKey = selected?.id ?? null;

  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hitboxesRef = useRef<PlayerHitbox[]>([]);
  const playheadRef = useRef(0);
  const [canvasDims, setCanvasDims] = useState({ w: 0, h: 0 });

  const flashNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => {
      setNotice(null);
      noticeTimerRef.current = null;
    }, 4200);
  }, []);

  useEffect(() => subscribeEmblemLoads(() => setEmblemTick((v) => (v + 1) % 1_000_000)), []);
  useEffect(
    () => () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    },
    [],
  );

  const duration = selected ? Math.max(0.1, selected.duration) : 0.1;
  const frame = useMemo(() => (selected ? sampleFrame(selected.frames, playhead) : null), [selected, playhead]);
  const frameIdx = selected ? frameIndexFor(selected.frames, playhead) : 0;

  const accent = selected ? modeAccent(selected.mode) : '#62e8ff';
  const alphaColor = selected ? teamColorFor('alpha', selected.mode) : TEAM_COLORS.alpha;
  const bravoColor = selected ? teamColorFor('bravo', selected.mode) : TEAM_COLORS.bravo;

  // Reset transport whenever a new film becomes active.
  useEffect(() => {
    setPlayhead(0);
    playheadRef.current = 0;
    setPlaying(false);
    setSelectedPlayerId(null);
  }, [selectedKey]);

  // Track playhead in a ref for the animation loop.
  useEffect(() => {
    playheadRef.current = playhead;
  }, [playhead]);

  const seek = useCallback(
    (t: number) => {
      const clamped = Math.max(0, Math.min(duration, t));
      playheadRef.current = clamped;
      setPlayhead(clamped);
    },
    [duration],
  );

  const togglePlay = useCallback(() => {
    if (!selected) return;
    setPlaying((prev) => {
      if (!prev && playheadRef.current >= duration - 0.03) {
        playheadRef.current = 0;
        setPlayhead(0);
      }
      return !prev;
    });
  }, [selected, duration]);

  const stepBy = useCallback(
    (delta: number) => {
      if (!selected) return;
      setPlaying(false);
      seek(playheadRef.current + delta);
    },
    [selected, seek],
  );

  // Playback clock.
  useEffect(() => {
    if (!playing || !selected) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      let next = playheadRef.current + dt * speed;
      if (next >= duration) {
        if (loop) {
          next = duration > 0 ? next % duration : 0;
        } else {
          playheadRef.current = duration;
          setPlayhead(duration);
          setPlaying(false);
          return;
        }
      }
      playheadRef.current = next;
      setPlayhead(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, selected, speed, loop, duration]);

  // Observe the canvas container size.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setCanvasDims({ w: Math.max(1, Math.round(rect.width)), h: Math.max(1, Math.round(rect.height)) });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    window.addEventListener('resize', update);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
    };
  }, [selectedKey, films.length > 0]);

  // Draw on every frame/playhead change (and when a crest image finishes loading).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !selected || !frame || canvasDims.w <= 0 || canvasDims.h <= 0) return;
    drawReplay(canvas, canvasDims.w, canvasDims.h, selected, frame, selectedPlayerId, hitboxesRef.current, playhead);
  }, [selected, frame, selectedPlayerId, canvasDims.w, canvasDims.h, playhead, emblemTick]);

  // Keyboard shortcuts.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (!selected) return;
      if (e.code === 'Space') {
        if (target?.tagName === 'BUTTON') return;
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepBy(e.shiftKey ? -2 : -0.2);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepBy(e.shiftKey ? 2 : 0.2);
      } else if (e.key.toLowerCase() === 'l') {
        setLoop((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selected, togglePlay, stepBy]);

  const chooseFilm = (id: string) => {
    if (id === selected?.id) return;
    setSelectedId(id);
  };

  const exportFilm = () => {
    if (!selected) return;
    try {
      const json = serializeFilm(selected);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = safeDownloadName(selected);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      setImportError(null);
      flashNotice('Film exported as a JSON file.');
    } catch {
      setImportError('Could not export this film.');
    }
  };

  const openImportPicker = () => {
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      setImportError('The replay file is larger than 5 MB.');
      return;
    }
    try {
      const text = await file.text();
      const result = parseImportedFilm(text);
      if (!result.ok) {
        setImportError(result.error);
        return;
      }
      saveFilmToLibrary(result.film);
      setFilms(loadFilms());
      setSelectedId(result.film.id);
      setSelectedPlayerId(null);
      setPlaying(false);
      setImportError(null);
      flashNotice(`Imported "${result.film.mapName}".`);
    } catch {
      setImportError('Could not read that replay file.');
    }
  };

  const copySummary = async () => {
    if (!selected) return;
    const lines = [
      `BLACK UMBRA — ${modeName(selected.mode)} on ${selected.mapName}`,
      `${fmtDate(selected.date)} · ${fmtTime(selected.duration)} · ${winnerLabel(selected)}`,
      `Final score: ${teamNameFor('alpha', selected.mode)} ${fmtScore(selected.score[0])} — ${fmtScore(selected.score[1])} ${teamNameFor('bravo', selected.mode)}`,
      '',
      ...orderedPlayers.slice(0, 8).map((p, i) => {
        return `${i + 1}. ${p.name} (${teamNameFor(p.team, selected.mode)}) — ${p.kills} kills, ${p.deaths} deaths, ${fmtScore(p.score)} score`;
      }),
      '',
      `${selected.events.length} battle events · ${selected.frames.length} replay frames`,
    ];
    const ok = await copyText(lines.join('\n'));
    flashNotice(ok ? 'Match summary copied.' : 'Could not copy the summary.');
  };

  const confirmDelete = () => {
    if (confirm === 'one' && selected) {
      deleteFilm(selected.id);
      const next = loadFilms();
      setFilms(next);
      setSelectedId(next[0]?.id ?? null);
      setSelectedPlayerId(null);
    } else if (confirm === 'all') {
      clearFilms();
      setFilms([]);
      setSelectedId(null);
      setPlaying(false);
    }
    setConfirm(null);
  };

  const onCanvasClick = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    let best: PlayerHitbox | null = null;
    let bestDist = Infinity;
    for (const h of hitboxesRef.current) {
      const d = Math.hypot(h.x - x, h.y - y);
      if (d <= h.r && d < bestDist) {
        best = h;
        bestDist = d;
      }
    }
    setSelectedPlayerId(best ? best.id : null);
  };

  const orderedPlayers = useMemo(() => {
    if (!selected) return [];
    const seen = new Map<string, ReplayData['players'][number]>();
    for (const p of selected.players) seen.set(p.id, p);
    for (const f of selected.frames) {
      for (const p of f.players) {
        if (!seen.has(p.id)) {
          seen.set(p.id, {
            id: p.id,
            name: p.id.slice(0, 10),
            team: p.team,
            color: teamColorFor(p.team, selected.mode),
            emblem: '◆',
            kills: 0,
            deaths: 0,
            assists: 0,
            score: 0,
            isBot: false,
          });
        }
      }
    }
    return [...seen.values()].sort((a, b) => b.score - a.score);
  }, [selected]);

  const alphaPlayers = orderedPlayers.filter((p) => p.team === 'alpha');
  const bravoPlayers = orderedPlayers.filter((p) => p.team === 'bravo');

  const visibleEvents = useMemo(() => {
    if (!selected) return [];
    return selected.events
      .filter((ev) => ev.t <= playhead + 0.06)
      .slice()
      .reverse()
      .slice(0, 80);
  }, [selected, playhead]);

  const selectedMeta = selectedPlayerId ? orderedPlayers.find((p) => p.id === selectedPlayerId) ?? null : null;
  const selectedFramePlayer = selectedPlayerId && frame ? frame.players.find((p) => p.id === selectedPlayerId) ?? null : null;

  const pct = Math.max(0, Math.min(100, (playhead / duration) * 100));
  const liveAlpha = frame ? frame.scoreAlpha : selected?.score[0] ?? 0;
  const liveBravo = frame ? frame.scoreBravo : selected?.score[1] ?? 0;

  return (
    <div
      className="theater-shell"
      style={{ '--theater-accent': accent, '--team-alpha': alphaColor, '--team-bravo': bravoColor } as CSSProperties}
    >
      <div className="theater-backdrop" aria-hidden="true" />
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="theater-file-input"
        aria-hidden="true"
        tabIndex={-1}
        onChange={handleImportFile}
      />
      <header className="theater-topbar">
        <button type="button" className="theater-back-btn" onClick={onExit}>
          <ArrowLeft size={16} />
          <span>EXIT THEATER</span>
        </button>
        <div className="theater-title">
          <span className="theater-title-icon">
            <Clapperboard size={20} />
          </span>
          <div>
            <div className="theater-eyebrow">ARCHIVE // SAVED FILMS</div>
            <h1>THEATER</h1>
          </div>
        </div>
        <div className="theater-top-right">
          <span className="theater-chip">
            <Film size={13} /> {films.length} {films.length === 1 ? 'FILM' : 'FILMS'}
          </span>
          <span className="theater-chip theater-chip--muted">LOCAL ARCHIVE</span>
          <button type="button" className="theater-btn theater-btn--ghost theater-btn--compact" onClick={openImportPicker}>
            <Upload size={14} /> IMPORT FILM
          </button>
        </div>
      </header>

      {importError || notice ? (
        <div className={`theater-toast${importError ? ' theater-toast--error' : ''}`} role={importError ? 'alert' : 'status'}>
          {importError ? <Zap size={14} /> : <Check size={14} />}
          <span>{importError ?? notice}</span>
          <button
            type="button"
            className="theater-toast-close"
            aria-label="Dismiss message"
            onClick={() => {
              setImportError(null);
              setNotice(null);
            }}
          >
            <X size={13} />
          </button>
        </div>
      ) : null}

      {!selected ? (
        <main className="theater-empty">
          <div className="theater-empty-rings" aria-hidden="true" />
          <div className="theater-empty-icon">
            <Film size={42} />
          </div>
          <div className="theater-eyebrow">THEATER // ARCHIVE EMPTY</div>
          <h2>NO SAVED FILMS</h2>
          <p>
            Finish a match and BLACK UMBRA records a tactical replay automatically. Your latest twelve films are stored
            here in this browser. You can also import a film file shared by another operator.
          </p>
          <div className="theater-empty-actions">
            <button type="button" className="theater-btn theater-btn--primary" onClick={onExit}>
              <ArrowLeft size={16} /> RETURN TO LOBBY
            </button>
            <button type="button" className="theater-btn theater-btn--ghost" onClick={openImportPicker}>
              <Upload size={16} /> IMPORT FILM (.JSON)
            </button>
          </div>
        </main>
      ) : (
        <div className="theater-workspace">
          <aside className="theater-library" aria-label="Saved films">
            <div className="theater-panel-head">
              <div>
                <div className="theater-eyebrow">RECORDED MATCHES</div>
                <h2>
                  <Film size={16} /> SAVED FILMS
                </h2>
              </div>
              <span className="theater-count">{films.length}</span>
            </div>
            <div className="theater-film-list">
              {films.map((film) => {
                const active = selected.id === film.id;
                const resultClass = film.winner === null ? 'draw' : film.winner;
                return (
                  <button
                    key={film.id}
                    type="button"
                    className={`film-card${active ? ' is-active' : ''}`}
                    onClick={() => chooseFilm(film.id)}
                    aria-pressed={active}
                  >
                    <div className="film-card-top">
                      <span className={`film-mode film-mode--${film.mode}`}>
                        <ModeIcon mode={film.mode} size={12} /> {modeShort(film.mode)}
                      </span>
                      <span className={`film-result film-result--${resultClass}`}>{winnerLabel(film)}</span>
                    </div>
                    <div className="film-card-map">{film.mapName}</div>
                    <div className="film-card-score">
                      <b style={{ color: teamColorFor('alpha', film.mode) }}>{fmtScore(film.score[0])}</b>
                      <span>:</span>
                      <b style={{ color: teamColorFor('bravo', film.mode) }}>{fmtScore(film.score[1])}</b>
                      <em>
                        <Clock size={11} /> {fmtTime(film.duration)}
                      </em>
                    </div>
                    <div className="film-card-meta">
                      <span>
                        <Calendar size={11} /> {fmtDate(film.date)}
                      </span>
                      <span>
                        <Users size={11} /> {film.players.length}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
            <div className="theater-library-foot">
              <p>Films are captured at 5 Hz. Playback is smoothed between frames. Export a film to share it, or import a shared .json film.</p>
              <div className="theater-library-actions">
                <button type="button" className="theater-btn theater-btn--ghost" onClick={openImportPicker}>
                  <Upload size={14} /> IMPORT FILM
                </button>
                <button type="button" className="theater-btn theater-btn--danger-ghost" onClick={() => setConfirm('all')}>
                  <Trash2 size={14} /> DELETE ALL FILMS
                </button>
              </div>
            </div>
          </aside>

          <main className="theater-main">
            <section className="theater-replay-head">
              <div className="theater-replay-title">
                <span className={`theater-mode-badge theater-mode-badge--${selected.mode}`}>
                  <ModeIcon mode={selected.mode} size={15} /> {modeName(selected.mode)}
                </span>
                <h2>{selected.mapName}</h2>
                <div className="theater-replay-meta">
                  <span>
                    <Calendar size={12} /> {fmtDate(selected.date)}
                  </span>
                  <span>
                    <Clock size={12} /> {fmtTime(selected.duration)}
                  </span>
                  <span>
                    <Users size={12} /> {orderedPlayers.length} operators
                  </span>
                </div>
              </div>
              <div className="theater-final-score" aria-label="Final score">
                <div className="theater-final-side">
                  <span style={{ color: alphaColor }}>{teamNameFor('alpha', selected.mode)}</span>
                  <b style={{ color: alphaColor }}>{fmtScore(selected.score[0])}</b>
                </div>
                <span className="theater-final-vs">FINAL</span>
                <div className="theater-final-side theater-final-side--right">
                  <b style={{ color: bravoColor }}>{fmtScore(selected.score[1])}</b>
                  <span style={{ color: bravoColor }}>{teamNameFor('bravo', selected.mode)}</span>
                </div>
              </div>
              <div className="theater-replay-actions">
                <button
                  type="button"
                  className="theater-btn theater-btn--ghost theater-btn--compact"
                  onClick={exportFilm}
                  title="Download this film as a .json file"
                >
                  <Download size={14} /> EXPORT FILM
                </button>
                <button
                  type="button"
                  className="theater-btn theater-btn--ghost theater-btn--compact"
                  onClick={copySummary}
                  title="Copy the final score and top players"
                >
                  <Copy size={14} /> COPY SUMMARY
                </button>
                <button
                  type="button"
                  className="theater-btn theater-btn--danger-ghost theater-delete-one"
                  onClick={() => setConfirm('one')}
                  title="Delete this film"
                >
                  <Trash2 size={14} /> DELETE FILM
                </button>
              </div>
            </section>

            <div className="theater-viewer-grid">
              <section className="theater-stage-panel">
                <div className="theater-canvas-wrap" ref={wrapRef}>
                  <canvas
                    ref={canvasRef}
                    className="theater-canvas"
                    onClick={onCanvasClick}
                    aria-label={`Top-down tactical replay of ${selected.mapName}`}
                  />
                  <div className="theater-live-score">
                    <span className="theater-live-side" style={{ color: alphaColor }}>
                      <i style={{ background: alphaColor }} /> {truncate(teamNameFor('alpha', selected.mode), 10)}
                      <b>{fmtScore(liveAlpha)}</b>
                    </span>
                    <span className="theater-live-sep">—</span>
                    <span className="theater-live-side" style={{ color: bravoColor }}>
                      <b>{fmtScore(liveBravo)}</b> {truncate(teamNameFor('bravo', selected.mode), 10)}
                      <i style={{ background: bravoColor }} />
                    </span>
                  </div>
                  <div className="theater-stage-chip">
                    <Eye size={12} /> TOP-DOWN TACTICAL VIEW
                  </div>

                  {selectedMeta && selectedFramePlayer ? (
                    <div className="theater-player-card" style={{ '--p-color': selectedMeta.color } as CSSProperties}>
                      <div className="theater-player-head">
                        <span
                          className="theater-player-emblem"
                          style={{ '--emblem-color': selectedMeta.color } as CSSProperties}
                          aria-hidden="true"
                          dangerouslySetInnerHTML={{ __html: emblemSvg(selectedMeta.emblem, 'emblem-art theater-player-emblem-svg') }}
                        />
                        <div>
                          <b>{selectedMeta.name}</b>
                          <em style={{ color: teamColorFor(selectedMeta.team, selected.mode) }}>
                            {teamNameFor(selectedMeta.team, selected.mode)} · {selectedMeta.isBot ? 'BOT' : 'OPERATOR'}
                          </em>
                        </div>
                      </div>
                      <div className="theater-player-vitals">
                        <div>
                          <span>SHIELD</span>
                          <div className="theater-vital-track">
                            <i
                              style={{
                                width: `${Math.max(0, Math.min(100, (selectedFramePlayer.shield / Math.max(70, selectedFramePlayer.shield)) * 100))}%`,
                                background: '#62e8ff',
                              }}
                            />
                          </div>
                        </div>
                        <div>
                          <span>HEALTH</span>
                          <div className="theater-vital-track">
                            <i
                              style={{
                                width: `${Math.max(0, Math.min(100, (selectedFramePlayer.health / 70) * 100))}%`,
                                background: selectedFramePlayer.health > 24 ? '#e9f7fc' : '#ff6b6b',
                              }}
                            />
                          </div>
                        </div>
                      </div>
                      <div className="theater-player-stats">
                        <div>
                          <b>{selectedMeta.kills}</b>
                          <span>KILLS</span>
                        </div>
                        <div>
                          <b>{selectedMeta.deaths}</b>
                          <span>DEATHS</span>
                        </div>
                        <div>
                          <b>{selectedMeta.assists}</b>
                          <span>ASSISTS</span>
                        </div>
                        <div>
                          <b>{fmtScore(selectedMeta.score)}</b>
                          <span>SCORE</span>
                        </div>
                      </div>
                      <div className="theater-player-state">
                        {!selectedFramePlayer.alive
                          ? 'STATUS: DOWN'
                          : selectedFramePlayer.vehicleId
                            ? 'STATUS: IN RAIDER'
                            : selectedFramePlayer.hasBall
                              ? 'STATUS: CARRYING SKULL'
                              : selectedFramePlayer.hasFlag
                                ? `STATUS: CARRYING ${teamNameFor(selectedFramePlayer.hasFlag, selected.mode)} FLAG`
                                : 'STATUS: ACTIVE'}
                      </div>
                    </div>
                  ) : null}

                  <div className="theater-legend">
                    <span>
                      <i style={{ background: alphaColor }} /> {teamNameFor('alpha', selected.mode)}
                    </span>
                    <span>
                      <i style={{ background: bravoColor }} /> {teamNameFor('bravo', selected.mode)}
                    </span>
                    <span>
                      <i className="theater-legend-flag" /> FLAGS
                    </span>
                    <span>
                      <i className="theater-legend-ball" /> ODD BALL
                    </span>
                    <span>
                      <i className="theater-legend-moab" /> M.O.A.B.
                    </span>
                    <span>
                      <i className="theater-legend-vehicle" /> VEHICLE
                    </span>
                  </div>
                  <div className="theater-grid-chip">GRID // {selected.halfSize >= 30 ? '5M' : '2M'}</div>
                </div>

                <div className="theater-controls">
                  <div className="theater-scrub-row">
                    <span className="theater-time">{fmtTime(playhead)}</span>
                    <div className="theater-timeline">
                      <input
                        className="theater-range"
                        type="range"
                        min={0}
                        max={duration}
                        step={0.05}
                        value={Math.min(playhead, duration)}
                        aria-label="Replay timeline"
                        onPointerDown={() => setPlaying(false)}
                        onChange={(e) => seek(Number(e.target.value))}
                        style={{ '--progress': `${pct}%` } as CSSProperties}
                      />
                      <div className="theater-marker-strip" aria-label="Event markers">
                        {selected.events.slice(0, 350).map((ev, i) => (
                          <button
                            key={`${ev.t}-${i}`}
                            type="button"
                            className={`theater-marker theater-marker--${ev.type}`}
                            style={{ left: `${Math.max(0, Math.min(100, (ev.t / duration) * 100))}%` }}
                            title={`${fmtTime(ev.t)} — ${ev.text}`}
                            aria-label={`Jump to ${ev.type} at ${fmtTime(ev.t)}: ${ev.text}`}
                            onClick={() => {
                              setPlaying(false);
                              seek(ev.t);
                            }}
                          />
                        ))}
                      </div>
                    </div>
                    <span className="theater-time">{fmtTime(duration)}</span>
                  </div>

                  <div className="theater-transport">
                    <div className="theater-transport-buttons">
                      <button
                        type="button"
                        className="theater-icon-btn"
                        onClick={() => stepBy(-0.2)}
                        title="Step back (Left Arrow)"
                        aria-label="Step back"
                      >
                        <SkipBack size={18} />
                      </button>
                      <button
                        type="button"
                        className="theater-play-btn"
                        onClick={togglePlay}
                        title={playing ? 'Pause (Space)' : 'Play (Space)'}
                        aria-label={playing ? 'Pause replay' : 'Play replay'}
                      >
                        {playing ? <Pause size={20} /> : <Play size={20} />}
                      </button>
                      <button
                        type="button"
                        className="theater-icon-btn"
                        onClick={() => stepBy(0.2)}
                        title="Step forward (Right Arrow)"
                        aria-label="Step forward"
                      >
                        <SkipForward size={18} />
                      </button>
                      <button
                        type="button"
                        className={`theater-icon-btn theater-loop-btn${loop ? ' is-active' : ''}`}
                        onClick={() => setLoop((v) => !v)}
                        title="Loop playback (L)"
                        aria-label="Toggle loop"
                        aria-pressed={loop}
                      >
                        <Repeat size={17} />
                      </button>
                    </div>

                    <div className="theater-speed-group" role="group" aria-label="Playback speed">
                      <span>SPEED</span>
                      {SPEEDS.map((s) => (
                        <button
                          key={s}
                          type="button"
                          className={`theater-speed-btn${speed === s ? ' is-active' : ''}`}
                          onClick={() => setSpeed(s)}
                          aria-pressed={speed === s}
                        >
                          {s}×
                        </button>
                      ))}
                    </div>

                    <div className="theater-readout">
                      <span>
                        FRAME {String(Math.min(frameIdx + 1, Math.max(1, selected.frames.length))).padStart(3, '0')} /{' '}
                        {String(selected.frames.length).padStart(3, '0')}
                      </span>
                      <em className={playing ? 'is-playing' : ''}>{playing ? 'PLAYING' : 'PAUSED'}</em>
                    </div>
                  </div>
                  <div className="theater-hints">
                    <span>
                      <kbd>Space</kbd> Play / Pause
                    </span>
                    <span>
                      <kbd>←</kbd> <kbd>→</kbd> Step
                    </span>
                    <span>
                      <kbd>L</kbd> Loop
                    </span>
                    <span>Click an operator on the map to inspect them.</span>
                  </div>
                </div>
              </section>

              <aside className="theater-side">
                <section className="theater-side-card theater-scoreboard-card">
                  <div className="theater-panel-head theater-panel-head--compact">
                    <div>
                      <div className="theater-eyebrow">MATCH SUMMARY</div>
                      <h3>
                        <Users size={15} /> SCOREBOARD
                      </h3>
                    </div>
                  </div>
                  <div className="theater-scoreboard">
                    {([['alpha', alphaPlayers], ['bravo', bravoPlayers]] as [Team, typeof alphaPlayers][]).map(([side, list]) => (
                      <div key={side} className="theater-team-block">
                        <div className="theater-team-head" style={{ color: teamColorFor(side, selected.mode) }}>
                          <span>
                            <i style={{ background: teamColorFor(side, selected.mode) }} />
                            {teamNameFor(side, selected.mode)}
                          </span>
                          <b>{fmtScore(side === 'alpha' ? selected.score[0] : selected.score[1])}</b>
                        </div>
                        <div className="theater-score-table">
                          <div className="theater-score-row theater-score-row--head">
                            <span>OPERATOR</span>
                            <span>K</span>
                            <span>D</span>
                            <span>A</span>
                            <span>PTS</span>
                          </div>
                          {list.length === 0 ? (
                            <div className="theater-score-empty">No operators recorded.</div>
                          ) : (
                            list.map((p) => (
                              <div
                                key={p.id}
                                className={`theater-score-row${selectedPlayerId === p.id ? ' is-selected' : ''}`}
                              >
                                <span className="theater-score-name">
                                  <i className="theater-score-swatch" style={{ background: p.color }} />
                                  <span
                                    className="theater-score-emblem"
                                    style={{ '--emblem-color': p.color } as CSSProperties}
                                    aria-hidden="true"
                                    dangerouslySetInnerHTML={{ __html: emblemSvg(p.emblem, 'emblem-art theater-score-svg') }}
                                  />
                                  <b title={p.name}>{truncate(p.name, 13)}</b>
                                </span>
                                <span>{p.kills}</span>
                                <span>{p.deaths}</span>
                                <span>{p.assists}</span>
                                <span className="theater-score-pts">{fmtScore(p.score)}</span>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                <section className="theater-side-card theater-feed-card">
                  <div className="theater-panel-head theater-panel-head--compact">
                    <div>
                      <div className="theater-eyebrow">BATTLE LOG</div>
                      <h3>
                        <Activity size={15} /> EVENT TIMELINE
                      </h3>
                    </div>
                    <span className="theater-count">{selected.events.length}</span>
                  </div>
                  <div className="theater-feed">
                    {selected.events.length === 0 ? (
                      <div className="theater-feed-empty">
                        <Activity size={20} />
                        <span>No events were recorded for this match.</span>
                      </div>
                    ) : visibleEvents.length === 0 ? (
                      <div className="theater-feed-empty">
                        <Clock size={20} />
                        <span>Press play or scrub forward to see battle events.</span>
                      </div>
                    ) : (
                      visibleEvents.map((ev, i) => {
                        const color = eventColor(ev.type);
                        return (
                          <button
                            key={`${ev.t}-${ev.type}-${i}`}
                            type="button"
                            className={`theater-feed-item${i === 0 ? ' is-latest' : ''}`}
                            style={{ '--ev-color': color } as CSSProperties}
                            onClick={() => {
                              setPlaying(false);
                              seek(ev.t);
                            }}
                            title="Jump to this moment"
                          >
                            <span className="theater-feed-time">{fmtTime(ev.t)}</span>
                            <span className="theater-feed-icon" title={eventLabel(ev.type)}>
                              <EventIcon type={ev.type} size={13} />
                            </span>
                            <span className="theater-feed-text">
                              {ev.type === 'moab' || ev.type === 'explosion' || ev.type === 'vehicle' ? (
                                <em className="theater-feed-kind">{eventLabel(ev.type)} · </em>
                              ) : null}
                              {ev.text}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </section>
              </aside>
            </div>
          </main>
        </div>
      )}

      {confirm ? (
        <div className="theater-confirm-backdrop" role="dialog" aria-modal="true" aria-label="Confirm delete">
          <div className="theater-confirm-box">
            <div className="theater-confirm-icon">
              <Trash2 size={22} />
            </div>
            <h3>{confirm === 'all' ? 'DELETE ALL SAVED FILMS?' : 'DELETE THIS FILM?'}</h3>
            <p>
              {confirm === 'all'
                ? 'Every saved film in this browser will be removed. This cannot be undone.'
                : `"${selected?.mapName ?? 'Replay'}" will be removed from your Theater archive. This cannot be undone.`}
            </p>
            <div className="theater-confirm-actions">
              <button type="button" className="theater-btn theater-btn--ghost" onClick={() => setConfirm(null)}>
                <X size={15} /> CANCEL
              </button>
              <button type="button" className="theater-btn theater-btn--danger" onClick={confirmDelete}>
                <Trash2 size={15} /> {confirm === 'all' ? 'DELETE ALL' : 'DELETE FILM'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
