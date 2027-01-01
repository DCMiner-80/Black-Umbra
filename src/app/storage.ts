import type { ForgeDesign, GameSettings, KeybindMap, OperatorClass, PickupWeaponId, PlayerProfile, Quality } from '../../shared/types';
import { DEFAULT_KEYBINDS, DEFAULT_SETTINGS } from '../../shared/types';
import { ARMOR_COLORS, EMBLEMS, LOADOUT_WEAPONS, OPERATOR_CLASSES } from '../../shared/weapons';
import { TUNING_CONFIG } from '../../shared/tuning';
import type { CareerData } from './progression';
import { EMPTY_CAREER } from './progression';

export const PROFILE_KEY = 'black-umbra-profile-v1';
export const SETTINGS_KEY = 'black-umbra-settings-v1';
export const CAREER_KEY = 'black-umbra-stats-v1';
export const FORGE_DESIGNS_KEY = 'black-umbra-forge-designs-v1';
export const ONBOARDING_KEY = 'black-umbra-onboarding-seen-v1';

// Keeps the guide closed for the rest of this page session when browser storage is blocked.
let onboardingSeenInMemory = false;

/** True after the new-operator briefing was dismissed in this browser. */
export function loadOnboardingSeen(): boolean {
  if (onboardingSeenInMemory) return true;
  try {
    const seen = window.localStorage.getItem(ONBOARDING_KEY) === '1';
    if (seen) onboardingSeenInMemory = true;
    return seen;
  } catch {
    return false;
  }
}

/** Marks the new-operator briefing as seen so it stays closed on later visits. */
export function saveOnboardingSeen(): void {
  onboardingSeenInMemory = true;
  try {
    window.localStorage.setItem(ONBOARDING_KEY, '1');
  } catch {
    // Storage can be disabled. The guide still stays closed for this session.
  }
}

/** Clears the seen flag so the new-operator briefing shows again on the next visit. */
export function resetOnboardingSeen(): void {
  onboardingSeenInMemory = false;
  try {
    window.localStorage.removeItem(ONBOARDING_KEY);
  } catch {
    // Storage can be disabled. Nothing else to clear.
  }
}

function readJson(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage can be disabled or full. The app still works for this session.
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

// ---------- Profile ----------

function sanitizeOperator(value: unknown, fallback: OperatorClass = 'assault'): OperatorClass {
  return typeof value === 'string' && (OPERATOR_CLASSES as readonly string[]).includes(value)
    ? (value as OperatorClass)
    : fallback;
}

function sanitizePrimaryWeapon(value: unknown, fallback: PickupWeaponId = 'pulse'): PickupWeaponId {
  return typeof value === 'string' && (LOADOUT_WEAPONS as readonly string[]).includes(value)
    ? (value as PickupWeaponId)
    : fallback;
}

export function generateDefaultProfile(): PlayerProfile {
  const digits = Math.floor(1000 + Math.random() * 9000);
  return {
    name: `RECRUIT-${digits}`,
    color: ARMOR_COLORS[0],
    emblem: EMBLEMS[0],
    operator: 'assault',
    primaryWeapon: 'pulse',
  };
}

export function sanitizeProfile(input: unknown, fallback: PlayerProfile): PlayerProfile {
  const raw = isRecord(input) ? input : {};
  const rawName = typeof raw.name === 'string' ? raw.name.replace(/\s+/g, ' ').trim() : '';
  const name = (rawName || fallback.name).slice(0, 16);
  const color = typeof raw.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color) ? raw.color : fallback.color;
  const emblem = typeof raw.emblem === 'string' && raw.emblem.length > 0 && raw.emblem.length <= 4 ? raw.emblem : fallback.emblem;
  const operator = sanitizeOperator(raw.operator, fallback.operator ?? 'assault');
  const primaryWeapon = sanitizePrimaryWeapon(raw.primaryWeapon, fallback.primaryWeapon ?? 'pulse');
  return { name, color, emblem, operator, primaryWeapon };
}

export function loadProfile(): PlayerProfile {
  const fallback = generateDefaultProfile();
  const stored = readJson(PROFILE_KEY);
  if (!isRecord(stored)) return fallback;
  // Stored profiles keep their exact name, even if it is short. Only missing fields use defaults.
  const rawName = typeof stored.name === 'string' ? stored.name.replace(/\s+/g, ' ').trim() : '';
  return {
    name: (rawName || fallback.name).slice(0, 16),
    color: typeof stored.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(stored.color) ? stored.color : fallback.color,
    emblem: typeof stored.emblem === 'string' && stored.emblem.length > 0 && stored.emblem.length <= 4 ? stored.emblem : fallback.emblem,
    operator: sanitizeOperator(stored.operator, fallback.operator ?? 'assault'),
    primaryWeapon: sanitizePrimaryWeapon(stored.primaryWeapon, fallback.primaryWeapon ?? 'pulse'),
  };
}

export function saveProfile(profile: PlayerProfile): void {
  writeJson(PROFILE_KEY, sanitizeProfile(profile, generateDefaultProfile()));
}

// ---------- Settings ----------

const QUALITIES: Quality[] = ['low', 'medium', 'high', 'ultra'];
const ULTRA_SCALES = [1, 1.25, 1.5] as const;
const ULTRA_SHADOWS = [2048, 4096] as const;

/** Snap saved ultra values to the offered presets so bad or old data loads cleanly. */
function sanitizeUltraScale(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_SETTINGS.ultraResolutionScale;
  let best: number = ULTRA_SCALES[0];
  for (const s of ULTRA_SCALES) {
    if (Math.abs(s - n) < Math.abs(best - n)) best = s;
  }
  return best;
}

function sanitizeUltraShadow(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_SETTINGS.ultraShadowResolution;
  return n < 3072 ? ULTRA_SHADOWS[0] : ULTRA_SHADOWS[1];
}

export function sanitizeKeybinds(input: unknown, fallback: KeybindMap = DEFAULT_KEYBINDS): KeybindMap {
  const raw = isRecord(input) ? input : {};
  const out = { ...fallback };
  for (const key of Object.keys(DEFAULT_KEYBINDS) as (keyof KeybindMap)[]) {
    const value = raw[key];
    if (typeof value === 'string' && /^[A-Za-z0-9]{1,32}$/.test(value.trim())) {
      out[key] = value.trim();
    } else {
      out[key] = fallback[key] ?? DEFAULT_KEYBINDS[key];
    }
  }
  return out;
}

export function sanitizeSettings(input: unknown, fallback: GameSettings = DEFAULT_SETTINGS): GameSettings {
  const raw = isRecord(input) ? input : {};
  const baseBinds = sanitizeKeybinds(fallback.keybinds ?? DEFAULT_KEYBINDS, DEFAULT_KEYBINDS);
  const quality = QUALITIES.includes(raw.quality as Quality) ? (raw.quality as Quality) : fallback.quality;
  const crosshair =
    typeof raw.crosshairColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.crosshairColor)
      ? raw.crosshairColor
      : fallback.crosshairColor;
  const bool = (value: unknown, fallbackValue: boolean) => (typeof value === 'boolean' ? value : fallbackValue);
  return {
    sensitivity: clampNumber(raw.sensitivity, 0.3, 2.5, fallback.sensitivity),
    fov: Math.round(clampNumber(raw.fov, TUNING_CONFIG.player.minFov, TUNING_CONFIG.player.maxFov, fallback.fov)),
    masterVolume: clampNumber(raw.masterVolume, 0, 1, fallback.masterVolume),
    sfxVolume: clampNumber(raw.sfxVolume, 0, 1, fallback.sfxVolume),
    musicVolume: clampNumber(raw.musicVolume, 0, 1, fallback.musicVolume),
    voiceVolume: clampNumber(raw.voiceVolume, 0, 1, fallback.voiceVolume),
    invertY: bool(raw.invertY, fallback.invertY),
    quality,
    ultraResolutionScale: sanitizeUltraScale(raw.ultraResolutionScale),
    ultraShadowResolution: sanitizeUltraShadow(raw.ultraShadowResolution),
    ultraVolumetrics: bool(raw.ultraVolumetrics, DEFAULT_SETTINGS.ultraVolumetrics),
    showFps: bool(raw.showFps, fallback.showFps),
    crosshairColor: crosshair,
    subtitles: bool(raw.subtitles, fallback.subtitles),
    voiceEnabled: bool(raw.voiceEnabled, fallback.voiceEnabled),
    pushToTalk: bool(raw.pushToTalk, fallback.pushToTalk),
    micGain: clampNumber(raw.micGain, 0, 2, fallback.micGain),
    developerKey: typeof raw.developerKey === 'string' ? raw.developerKey.slice(0, 128) : fallback.developerKey,
    developerMode: bool(raw.developerMode, fallback.developerMode),
    keybinds: sanitizeKeybinds(raw.keybinds, baseBinds),
    gamepadEnabled: bool(raw.gamepadEnabled, fallback.gamepadEnabled ?? true),
    touchControls: bool(raw.touchControls, fallback.touchControls ?? true),
  };
}

export function loadSettings(): GameSettings {
  const stored = readJson(SETTINGS_KEY);
  return sanitizeSettings(isRecord(stored) ? stored : {}, DEFAULT_SETTINGS);
}

export function saveSettings(settings: GameSettings): void {
  writeJson(SETTINGS_KEY, sanitizeSettings(settings, DEFAULT_SETTINGS));
}

// ---------- Career ----------

export function sanitizeCareer(input: unknown): CareerData {
  const stored = isRecord(input) ? input : {};
  return {
    matches: Math.max(0, Math.floor(clampNumber(stored.matches, 0, 1e7, 0))),
    wins: Math.max(0, Math.floor(clampNumber(stored.wins, 0, 1e7, 0))),
    kills: Math.max(0, Math.floor(clampNumber(stored.kills, 0, 1e8, 0))),
    deaths: Math.max(0, Math.floor(clampNumber(stored.deaths, 0, 1e8, 0))),
    assists: Math.max(0, Math.floor(clampNumber(stored.assists, 0, 1e8, 0))),
    captures: Math.max(0, Math.floor(clampNumber(stored.captures, 0, 1e7, 0))),
    medals: Math.max(0, Math.floor(clampNumber(stored.medals, 0, 1e7, 0))),
    xp: Math.max(0, Math.floor(clampNumber(stored.xp, 0, 1e9, 0))),
    winStreak: Math.max(0, Math.floor(clampNumber(stored.winStreak, 0, 1e5, 0))),
  };
}

export function loadCareer(): CareerData {
  const stored = readJson(CAREER_KEY);
  if (!isRecord(stored)) return { ...EMPTY_CAREER };
  return sanitizeCareer(stored);
}

export function saveCareer(career: CareerData): void {
  writeJson(CAREER_KEY, sanitizeCareer(career));
}

// ---------- Saved Forge designs (written by the Forge view) ----------

export interface SavedForgeEntry {
  id: string;
  name: string;
  design: ForgeDesign;
  updatedAt: number;
}

export function replaceSavedForgeDesigns(entries: SavedForgeEntry[]): void {
  writeJson(FORGE_DESIGNS_KEY, entries.slice(0, 60));
}

export function loadSavedForgeDesigns(): SavedForgeEntry[] {
  const stored = readJson(FORGE_DESIGNS_KEY);
  let list: unknown[] = [];
  if (Array.isArray(stored)) list = stored;
  else if (isRecord(stored) && Array.isArray(stored.designs)) list = stored.designs;

  const out: SavedForgeEntry[] = [];
  for (const raw of list) {
    if (!isRecord(raw)) continue;
    const designCandidate = isRecord(raw.design) ? raw.design : raw;
    const objects = Array.isArray(designCandidate.objects) ? designCandidate.objects : null;
    if (!objects) continue;
    const name =
      (typeof raw.name === 'string' && raw.name.trim()) ||
      (typeof designCandidate.name === 'string' && designCandidate.name.trim()) ||
      'Forge Map';
    const id = typeof raw.id === 'string' && raw.id ? raw.id : `forge-${out.length}-${name}`;
    const design: ForgeDesign = {
      version: 1,
      name: name.slice(0, 32),
      objects: (objects as ForgeDesign['objects']).slice(0, 90),
    };
    out.push({
      id,
      name: design.name,
      design,
      updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : 0,
    });
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}
