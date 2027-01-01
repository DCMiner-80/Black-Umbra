import { createContext, useContext, type CSSProperties } from 'react';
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

/** Arenas that only the updated game server knows about. */
export const NEW_ARENA_IDS = ['cinder_reach', 'harbor_zero'] as const;
export const OUTDATED_SERVER_FALLBACK_MAP = 'umbra_basin';

const NEW_ARENA_SET = new Set<string>(NEW_ARENA_IDS);

export function isNewArenaId(mapId: string | null | undefined): boolean {
  return typeof mapId === 'string' && NEW_ARENA_SET.has(mapId);
}

export interface ArenaRevertGuard {
  /** The server reverted a requested new arena to Umbra Basin. */
  outdated: boolean;
  /** Newest arena the client asked the server for. */
  pendingMapId: string | null;
}

export const INITIAL_ARENA_REVERT_GUARD: ArenaRevertGuard = {
  outdated: false,
  pendingMapId: null,
};

/** Remember the newest arena the client sent to the server. */
export function noteArenaRequest(guard: ArenaRevertGuard, mapId: string | null | undefined): ArenaRevertGuard {
  if (typeof mapId !== 'string' || mapId.length === 0) return guard;
  if (guard.pendingMapId === mapId) return guard;
  return { ...guard, pendingMapId: mapId };
}

/** Drop a request that failed or no longer needs an answer. */
export function clearPendingArenaRequest(guard: ArenaRevertGuard): ArenaRevertGuard {
  if (guard.pendingMapId === null) return guard;
  return { ...guard, pendingMapId: null };
}

/**
 * Update the outdated-server flag from one room state.
 *
 * - A new-arena request answered with Cinder Reach or Harbor Zero proves the
 *   server is new, so the flag clears.
 * - A new-arena request answered with Umbra Basin means the old server fell
 *   back to its default arena, so the flag turns on.
 * - Leaving or switching rooms clears the old verdict first.
 * - Room states that follow no map request never set the flag.
 */
export function resolveArenaRoomState(
  guard: ArenaRevertGuard,
  nextRoomId: string | null,
  previousRoomId: string | null,
  roomMapId: string | null | undefined,
): ArenaRevertGuard {
  let outdated = guard.outdated;
  let pendingMapId = guard.pendingMapId;
  if (nextRoomId !== previousRoomId) outdated = false;

  if (isNewArenaId(roomMapId)) {
    // The server can only hold a new arena if it is updated.
    outdated = false;
    pendingMapId = null;
  } else if (pendingMapId !== null) {
    if (isNewArenaId(pendingMapId)) {
      if (roomMapId === OUTDATED_SERVER_FALLBACK_MAP) outdated = true;
      // Keep the pending arena: another room broadcast may arrive before the
      // update reply. A later accepted new arena clears the flag.
    } else {
      // An old-arena request was answered; nothing to verify.
      pendingMapId = null;
    }
  }

  if (outdated === guard.outdated && pendingMapId === guard.pendingMapId) return guard;
  return { outdated, pendingMapId };
}

export const SERVER_OUTDATED_TITLE = 'OLD GAME SERVER';
export const SERVER_OUTDATED_MESSAGE =
  'This game server is old and does not support Cinder Reach or Harbor Zero yet, so it reverted the arena to Umbra Basin. The server host must publish the update (run npm run tunnel:publish on the host PC), then reload this page.';

export const ServerOutdatedContext = createContext(false);

export function useServerOutdated(): boolean {
  return useContext(ServerOutdatedContext);
}

export function ServerOutdatedBanner({ placement = 'lobby' }: { placement?: 'lobby' | 'custom' }) {
  return (
    <div
      className={`server-outdated-banner server-outdated-banner--${placement}`}
      role="status"
      aria-live="polite"
    >
      <strong>{SERVER_OUTDATED_TITLE}</strong>
      <p>{SERVER_OUTDATED_MESSAGE}</p>
    </div>
  );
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
