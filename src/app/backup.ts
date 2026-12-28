import type { ForgeDesign, ForgeObject, GameSettings, PlayerProfile } from '../../shared/types';
import { DEFAULT_SETTINGS } from '../../shared/types';
import { clampForgePosition } from '../../shared/maps';
import { cleanForgeObjects } from '../forge/forgeStore';
import type { CareerData } from './progression';
import { sanitizeCareer, sanitizeProfile, sanitizeSettings, type SavedForgeEntry } from './storage';

export const BACKUP_PREFIX = 'BU-BACKUP-1:';
/** Cloud recovery codes are shown as BU-XXXX-XXXX-XXXX (no I, O, 0 or 1). */
export const CLOUD_CODE_PATTERN = /^BU-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;
const BACKUP_VERSION = 1;
const MAX_BACKUP_CHARS = 600_000;

/** Accepts a code with or without the BU prefix, dashes or spaces and returns the display form. */
export function normalizeCloudCode(raw: unknown): string {
  const text = String(raw ?? '').trim().toUpperCase();
  if (!text) return '';
  const compact = text.replace(/[\s-]+/g, '');
  const body = compact.startsWith('BU') && compact.length === 14 ? compact.slice(2) : compact;
  if (body.length !== 12) return text;
  return `BU-${body.slice(0, 4)}-${body.slice(4, 8)}-${body.slice(8, 12)}`;
}

export interface BackupData {
  profile: PlayerProfile;
  career: CareerData;
  settings: GameSettings;
  forge: SavedForgeEntry[];
}

interface BackupEnvelope {
  v: number;
  exportedAt: number;
  profile: PlayerProfile;
  career: CareerData;
  settings: GameSettings;
  forge: SavedForgeEntry[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('Backup code has invalid characters.');
  const padded = text + '='.repeat((4 - (text.length % 4)) % 4);
  const binary = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function stripSecrets(settings: GameSettings): GameSettings {
  return {
    ...settings,
    developerKey: '',
    developerMode: false,
  };
}

function cleanBackupProfile(input: unknown, fallback: PlayerProfile): PlayerProfile {
  const profile = sanitizeProfile(input, fallback);
  const name = profile.name
    .replace(/[<>]/g, '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
  return { ...profile, name: name || fallback.name };
}

function sanitizeForgeDesign(raw: unknown, fallbackName: string): ForgeDesign | null {
  if (!isRecord(raw) || !Array.isArray(raw.objects)) return null;
  const objects: ForgeObject[] = [];
  for (const item of cleanForgeObjects(raw.objects)) {
    const kind = item.kind;
    if (kind !== 'wall' && kind !== 'crate' && kind !== 'rock' && kind !== 'tower' && kind !== 'weaponPad') continue;
    const pos = clampForgePosition(Number(item.x) || 0, Number(item.z) || 0);
    const obj: ForgeObject = { id: item.id, kind, x: pos.x, z: pos.z, rot: item.rot };
    if (kind === 'weaponPad' && typeof item.item === 'string') obj.item = item.item;
    objects.push(obj);
  }
  if (raw.objects.length > 0 && objects.length === 0) return null;
  const name = (typeof raw.name === 'string' ? raw.name.trim() : fallbackName).slice(0, 32) || fallbackName;
  return { version: 1, name, objects };
}

function sanitizeBackupForge(raw: unknown): SavedForgeEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedForgeEntry[] = [];
  const seen = new Set<string>();
  for (const entry of raw.slice(0, 60)) {
    if (!isRecord(entry)) continue;
    const fallbackName = (typeof entry.name === 'string' && entry.name.trim()) || 'Forge Map';
    const design = sanitizeForgeDesign(entry.design, fallbackName);
    if (!design) continue;
    let id = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim().slice(0, 80) : `forge-import-${out.length}`;
    while (seen.has(id)) id = `${id}-${out.length}`;
    seen.add(id);
    out.push({
      id,
      name: (typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : design.name).slice(0, 32),
      design,
      updatedAt: Number.isFinite(Number(entry.updatedAt)) ? Number(entry.updatedAt) : Date.now(),
    });
  }
  return out;
}

export function encodeBackup(data: BackupData): string {
  const envelope: BackupEnvelope = {
    v: BACKUP_VERSION,
    exportedAt: Date.now(),
    profile: cleanBackupProfile(data.profile, data.profile),
    career: sanitizeCareer(data.career),
    settings: stripSecrets(sanitizeSettings(data.settings, DEFAULT_SETTINGS)),
    forge: sanitizeBackupForge(data.forge),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(envelope));
  return BACKUP_PREFIX + bytesToBase64Url(bytes);
}

export function decodeBackup(raw: string): BackupData {
  if (typeof raw !== 'string') throw new Error('Backup code is missing.');
  const text = raw.trim();
  if (!text.startsWith(BACKUP_PREFIX)) throw new Error('This is not a BLACK UMBRA backup code.');
  if (text.length > MAX_BACKUP_CHARS) throw new Error('Backup code is too large.');
  const payload = text.slice(BACKUP_PREFIX.length);
  if (!payload) throw new Error('Backup code is empty.');
  let parsed: unknown;
  try {
    const bytes = base64UrlToBytes(payload);
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error('Backup code is damaged or incomplete.');
  }
  if (!isRecord(parsed) || parsed.v !== BACKUP_VERSION) {
    throw new Error('Backup code version is not supported.');
  }
  if (!isRecord(parsed.profile) || !isRecord(parsed.career) || !isRecord(parsed.settings)) {
    throw new Error('Backup code is missing profile or career data.');
  }
  const safeDefaults: GameSettings = { ...DEFAULT_SETTINGS, developerKey: '', developerMode: false };
  const profile = cleanBackupProfile(parsed.profile, {
    name: 'RECRUIT-0000',
    color: '#62e8ff',
    emblem: '▲',
    operator: 'assault',
    primaryWeapon: 'pulse',
  });
  const career = sanitizeCareer(parsed.career);
  const settings = stripSecrets(sanitizeSettings(parsed.settings, safeDefaults));
  const forge = sanitizeBackupForge(parsed.forge);
  return { profile, career, settings, forge };
}
