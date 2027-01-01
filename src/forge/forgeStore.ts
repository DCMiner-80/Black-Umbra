import type {
  ForgeDesign,
  ForgeObject,
  ForgeObjectKind,
  PickupWeaponId,
  PowerupId,
} from '../../shared/types';
import { FORGE_LIMIT, FORGE_MAX_OBJECTS, clampForgePosition } from '../../shared/maps';

export const FORGE_DESIGNS_KEY = 'black-umbra-forge-designs-v1';
export const FORGE_LAST_KEY = 'black-umbra-forge-last-v1';

export type PadItem = PickupWeaponId | PowerupId | 'bubble';

export interface SavedForgeDesign {
  id: string;
  name: string;
  design: ForgeDesign;
  updatedAt: number;
}

const KINDS: ForgeObjectKind[] = ['wall', 'crate', 'rock', 'tower', 'weaponPad'];
const PAD_ITEMS: PadItem[] = [
  'pulse',
  'sidearm',
  'smg',
  'dmr',
  'lmg',
  'gl',
  'shotgun',
  'sniper',
  'rocket',
  'voidblade',
  'overshield',
  'grenades',
  'bubble',
];

function storageAvailable(): boolean {
  try {
    return typeof window !== 'undefined' && !!window.localStorage;
  } catch {
    return false;
  }
}

function readJson(key: string): unknown {
  if (!storageAvailable()) return null;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): boolean {
  if (!storageAvailable()) return false;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function makeForgeId(): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `forge-${Date.now().toString(36)}-${rand}`;
}

export function cleanForgeObjects(input: unknown): ForgeObject[] {
  if (!Array.isArray(input)) return [];
  const out: ForgeObject[] = [];
  const seenIds = new Set<string>();
  for (const raw of input.slice(0, FORGE_MAX_OBJECTS)) {
    if (!raw || typeof raw !== 'object') continue;
    const o = raw as Partial<ForgeObject>;
    if (!o.kind || !KINDS.includes(o.kind)) continue;
    const nx = Number(o.x);
    const nz = Number(o.z);
    if (!Number.isFinite(nx) || !Number.isFinite(nz)) continue;
    const pos = clampForgePosition(nx, nz);
    const rot = (Number.isFinite(Number(o.rot)) ? Math.abs(Math.floor(Number(o.rot))) % 4 : 0) as 0 | 1 | 2 | 3;
    let id = typeof o.id === 'string' && o.id.trim() ? o.id.trim().slice(0, 40) : `fo-${out.length}-${Math.random().toString(36).slice(2, 7)}`;
    while (seenIds.has(id)) id = `${id}-${out.length}`;
    seenIds.add(id);
    const obj: ForgeObject = { id, kind: o.kind, x: pos.x, z: pos.z, rot };
    if (o.kind === 'weaponPad') {
      obj.item = PAD_ITEMS.includes(o.item as PadItem) ? (o.item as PadItem) : 'pulse';
    }
    out.push(obj);
  }
  return out;
}

export function cleanDesign(design: ForgeDesign): ForgeDesign {
  return {
    version: 1,
    name: (design.name || 'My Forge Map').trim().slice(0, 32) || 'My Forge Map',
    objects: cleanForgeObjects(design.objects),
  };
}

/** Reads the shared localStorage shape: { id, name, design, updatedAt }[]. */
export function loadForgeDesigns(): SavedForgeDesign[] {
  const stored = readJson(FORGE_DESIGNS_KEY);
  let list: unknown[] = [];
  if (Array.isArray(stored)) list = stored;
  else if (stored && typeof stored === 'object' && Array.isArray((stored as { designs?: unknown[] }).designs)) {
    list = (stored as { designs: unknown[] }).designs;
  }
  const out: SavedForgeDesign[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const rawDesign = r.design && typeof r.design === 'object' ? (r.design as Partial<ForgeDesign>) : (r as Partial<ForgeDesign>);
    if (!Array.isArray(rawDesign.objects)) continue;
    const name = (
      (typeof r.name === 'string' && r.name.trim()) ||
      (typeof rawDesign.name === 'string' && rawDesign.name.trim()) ||
      'Forge Map'
    ).slice(0, 32);
    const id = typeof r.id === 'string' && r.id.trim() ? r.id : makeForgeId();
    out.push({
      id,
      name,
      design: { version: 1, name, objects: cleanForgeObjects(rawDesign.objects) },
      updatedAt: Number.isFinite(Number(r.updatedAt)) ? Number(r.updatedAt) : 0,
    });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

function persistDesigns(list: SavedForgeDesign[]): boolean {
  return writeJson(FORGE_DESIGNS_KEY, list.slice(0, 60));
}

export function saveForgeDesign(entry: SavedForgeDesign): SavedForgeDesign[] {
  const clean: SavedForgeDesign = {
    ...entry,
    id: entry.id || makeForgeId(),
    name: entry.name.trim().slice(0, 32) || 'Forge Map',
    design: cleanDesign(entry.design),
    updatedAt: Date.now(),
  };
  const list = loadForgeDesigns();
  const idx = list.findIndex((d) => d.id === clean.id);
  if (idx >= 0) list[idx] = clean;
  else list.unshift(clean);
  list.sort((a, b) => b.updatedAt - a.updatedAt);
  persistDesigns(list);
  setLastForgeId(clean.id);
  return list;
}

export function deleteForgeDesign(id: string): SavedForgeDesign[] {
  const list = loadForgeDesigns().filter((d) => d.id !== id);
  persistDesigns(list);
  if (loadLastForgeId() === id) {
    if (storageAvailable()) {
      try {
        window.localStorage.removeItem(FORGE_LAST_KEY);
      } catch {
        /* ignore */
      }
    }
  }
  return list;
}

export function loadLastForgeId(): string | null {
  if (!storageAvailable()) return null;
  try {
    const value = window.localStorage.getItem(FORGE_LAST_KEY);
    return value && value.trim() ? value : null;
  } catch {
    return null;
  }
}

export function setLastForgeId(id: string): void {
  if (!storageAvailable()) return;
  try {
    window.localStorage.setItem(FORGE_LAST_KEY, id);
  } catch {
    /* ignore */
  }
}

export { FORGE_LIMIT, FORGE_MAX_OBJECTS };
