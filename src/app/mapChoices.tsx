import type { CSSProperties } from 'react';
import type { ForgeDesign, GameMode, MapDef, RoomSettings } from '../../shared/types';
import { BUILTIN_MAPS, defaultSettingsForMode, getBuiltinMap } from '../../shared/maps';
import type { MapTheme } from '../../shared/types';
import type { SavedForgeEntry } from './storage';

export interface MapOption {
  value: string;
  label: string;
  sublabel: string;
  mapId: string;
  customMap: ForgeDesign | null;
  theme: MapTheme;
  accent: string;
}

const THEME_META: Record<MapTheme, { accent: string; sublabel: string }> = {
  canyon: { accent: '#ffb454', sublabel: 'Canyon arena' },
  citadel: { accent: '#8b7dff', sublabel: 'Urban grid' },
  frost: { accent: '#62d9ff', sublabel: 'Arctic outpost' },
  forge: { accent: '#ffc857', sublabel: 'Community Forge' },
  desert: { accent: '#d6b174', sublabel: 'Desert airbase' },
  harbor: { accent: '#7fa3b8', sublabel: 'Coastal dockyard' },
};

export function buildMapOptions(entries: SavedForgeEntry[], currentCustomMap?: ForgeDesign | null): MapOption[] {
  const out: MapOption[] = BUILTIN_MAPS.map((m: MapDef) => ({
    value: m.id,
    label: m.name,
    sublabel: m.tagline,
    mapId: m.id,
    customMap: null,
    theme: m.theme,
    accent: THEME_META[m.theme].accent,
  }));
  for (const entry of entries) {
    out.push({
      value: `forge:${entry.id}`,
      label: entry.name,
      sublabel: THEME_META.forge.sublabel,
      mapId: 'forge_custom',
      customMap: entry.design,
      theme: 'forge',
      accent: THEME_META.forge.accent,
    });
  }
  const hasCurrent =
    currentCustomMap &&
    entries.some((entry) => entry.design.name.trim().toLowerCase() === currentCustomMap.name.trim().toLowerCase());
  if (currentCustomMap && !hasCurrent) {
    out.push({
      value: 'forge:current',
      label: currentCustomMap.name || 'Forge Map',
      sublabel: THEME_META.forge.sublabel,
      mapId: 'forge_custom',
      customMap: currentCustomMap,
      theme: 'forge',
      accent: THEME_META.forge.accent,
    });
  }
  return out;
}

export function mapSelectionValue(mapId: string, customMap: ForgeDesign | null | undefined, options: MapOption[]): string {
  if (mapId !== 'forge_custom') {
    return options.some((o) => o.value === mapId) ? mapId : options[0]?.value ?? 'umbra_basin';
  }
  const targetName = (customMap?.name ?? '').trim().toLowerCase();
  const match = options.find((o) => o.mapId === 'forge_custom' && (o.customMap?.name ?? '').trim().toLowerCase() === targetName);
  if (match) return match.value;
  return options.find((o) => o.mapId === 'forge_custom')?.value ?? options[0]?.value ?? 'umbra_basin';
}

export function applyModeChange(prev: RoomSettings, mode: GameMode): RoomSettings {
  const base = defaultSettingsForMode(mode);
  const keepMap = prev.mapId === 'forge_custom' ? prev.customMap : null;
  return {
    ...base,
    mode,
    mapId: prev.mapId,
    customMap: prev.mapId === 'forge_custom' ? keepMap : null,
    botCount: prev.botCount,
    botDifficulty: prev.botDifficulty,
    isPrivate: prev.isPrivate,
    maxPlayers: prev.maxPlayers,
  };
}

export function goalLimits(mode: GameMode): { min: number; max: number; step: number; label: string } {
  switch (mode) {
    case 'ctf':
      return { min: 1, max: 5, step: 1, label: 'Flag Captures to Win' };
    case 'slayer':
      return { min: 10, max: 100, step: 5, label: 'Kills to Win' };
    case 'infection':
      return { min: 0, max: 0, step: 1, label: 'Survivors Win at Time-Out' };
    default:
      return { min: 30, max: 120, step: 10, label: 'Points to Win' };
  }
}

export function timeLimits(mode: GameMode): { min: number; max: number; step: number } {
  return mode === 'infection' ? { min: 60, max: 300, step: 15 } : { min: 120, max: 900, step: 30 };
}

export function mapInfoForSettings(settings: Pick<RoomSettings, 'mapId' | 'customMap'>): { name: string; tagline: string; description: string; theme: MapTheme; accent: string } {
  if (settings.mapId === 'forge_custom') {
    const name = settings.customMap?.name || 'Forge Map';
    return {
      name,
      tagline: 'Community Forge creation',
      description: `${settings.customMap?.objects.length ?? 0} placed objects. Custom arena built in Forge.`,
      theme: 'forge',
      accent: THEME_META.forge.accent,
    };
  }
  const map = getBuiltinMap(settings.mapId) ?? BUILTIN_MAPS[0];
  return {
    name: map.name,
    tagline: map.tagline,
    description: map.description,
    theme: map.theme,
    accent: THEME_META[map.theme].accent,
  };
}

export function MapThumb({
  theme,
  size = 'md',
  label,
}: {
  theme: MapTheme;
  size?: 'sm' | 'md' | 'lg';
  label?: string;
}) {
  return (
    <div
      className={`map-thumb map-thumb--${theme} map-thumb--${size}`}
      style={{ '--thumb-accent': THEME_META[theme].accent } as CSSProperties}
      aria-hidden="true"
    >
      <span className="map-thumb-sun" />
      <span className="map-thumb-ring" />
      <span className="map-thumb-block map-thumb-block--a" />
      <span className="map-thumb-block map-thumb-block--b" />
      <span className="map-thumb-block map-thumb-block--c" />
      <span className="map-thumb-grid" />
      {label ? <span className="map-thumb-label">{label}</span> : null}
    </div>
  );
}
