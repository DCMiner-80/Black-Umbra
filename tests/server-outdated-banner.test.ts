// Regression tests: a new client must warn when an old server reverts Cinder
// Reach or Harbor Zero to Umbra Basin.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  INITIAL_ARENA_REVERT_GUARD,
  SERVER_OUTDATED_MESSAGE,
  SERVER_OUTDATED_TITLE,
  ServerOutdatedBanner,
  clearPendingArenaRequest,
  isNewArenaId,
  noteArenaRequest,
  resolveArenaRoomState,
} from '../src/app/mapChoices';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

describe('arena revert guard', () => {
  it('flags an old server that turns Cinder Reach or Harbor Zero into Umbra Basin', () => {
    for (const arena of ['cinder_reach', 'harbor_zero']) {
      const requested = noteArenaRequest(INITIAL_ARENA_REVERT_GUARD, arena);
      expect(requested.pendingMapId).toBe(arena);
      const result = resolveArenaRoomState(requested, 'room-1', null, 'umbra_basin');
      expect(result.outdated, arena).toBe(true);
      expect(result.pendingMapId, arena).toBe(arena);
    }
  });

  it('does not flag a new server that keeps the requested arena', () => {
    for (const arena of ['cinder_reach', 'harbor_zero']) {
      const requested = noteArenaRequest(INITIAL_ARENA_REVERT_GUARD, arena);
      const result = resolveArenaRoomState(requested, 'room-1', null, arena);
      expect(result.outdated, arena).toBe(false);
      expect(result.pendingMapId, arena).toBeNull();
    }
  });

  it('never flags old-arena requests or room states that follow no map request', () => {
    const plain = resolveArenaRoomState(INITIAL_ARENA_REVERT_GUARD, 'room-1', null, 'umbra_basin');
    expect(plain.outdated).toBe(false);

    const oldRequest = noteArenaRequest(INITIAL_ARENA_REVERT_GUARD, 'umbra_basin');
    const result = resolveArenaRoomState(oldRequest, 'room-1', null, 'umbra_basin');
    expect(result.outdated).toBe(false);
    expect(result.pendingMapId).toBeNull();

    // Later room updates (bot count, mode, etc.) have no new map request and
    // must not clear or set the flag by themselves.
    const requested = noteArenaRequest(INITIAL_ARENA_REVERT_GUARD, 'cinder_reach');
    const flagged = resolveArenaRoomState(requested, 'room-1', null, 'umbra_basin');
    expect(flagged.outdated).toBe(true);
    const sameRoomNoPending = resolveArenaRoomState({ outdated: true, pendingMapId: null }, 'room-1', 'room-1', 'umbra_basin');
    expect(sameRoomNoPending.outdated).toBe(true);
  });

  it('clears the flag when a later accepted new-arena request proves the server is new', () => {
    let guard = noteArenaRequest(INITIAL_ARENA_REVERT_GUARD, 'cinder_reach');
    guard = resolveArenaRoomState(guard, 'room-1', null, 'umbra_basin');
    expect(guard.outdated).toBe(true);

    guard = noteArenaRequest(guard, 'harbor_zero');
    guard = resolveArenaRoomState(guard, 'room-1', 'room-1', 'harbor_zero');
    expect(guard.outdated).toBe(false);
    expect(guard.pendingMapId).toBeNull();
  });

  it('waits through an earlier room broadcast before deciding', () => {
    let guard = noteArenaRequest(INITIAL_ARENA_REVERT_GUARD, 'cinder_reach');
    guard = resolveArenaRoomState(guard, 'room-1', 'room-1', 'umbra_basin');
    expect(guard.outdated).toBe(true);

    guard = resolveArenaRoomState(guard, 'room-1', 'room-1', 'cinder_reach');
    expect(guard.outdated).toBe(false);
    expect(guard.pendingMapId).toBeNull();
  });

  it('clears on room switch, leave, reconnect, and rejected requests', () => {
    const flagged = { outdated: true, pendingMapId: 'cinder_reach' };
    expect(clearPendingArenaRequest(flagged)).toEqual({ outdated: true, pendingMapId: null });

    // Leaving resets to the initial guard used by App.resetSession().
    expect(resolveArenaRoomState(INITIAL_ARENA_REVERT_GUARD, null, 'room-1', undefined).outdated).toBe(false);
    // Joining a different room after a reset cannot keep a stale verdict.
    expect(resolveArenaRoomState(INITIAL_ARENA_REVERT_GUARD, 'room-2', 'room-1', 'umbra_basin').outdated).toBe(false);
    expect(resolveArenaRoomState({ outdated: true, pendingMapId: null }, 'room-2', 'room-1', 'umbra_basin').outdated).toBe(false);

    expect(isNewArenaId('cinder_reach')).toBe(true);
    expect(isNewArenaId('harbor_zero')).toBe(true);
    expect(isNewArenaId('umbra_basin')).toBe(false);
    expect(isNewArenaId('forge_custom')).toBe(false);
  });
});

describe('outdated server banner', () => {
  it('explains the old server, new arenas, publish command, and reload', () => {
    expect(SERVER_OUTDATED_TITLE).toMatch(/OLD/i);
    for (const part of ['old', 'Cinder Reach', 'Harbor Zero', 'npm run tunnel:publish', 'host PC', 'reload']) {
      expect(SERVER_OUTDATED_MESSAGE, part).toContain(part);
    }
  });

  it('renders as a non-dismissible status banner', () => {
    const html = renderToStaticMarkup(createElement(ServerOutdatedBanner, { placement: 'lobby' }));
    expect(html).toContain('server-outdated-banner--lobby');
    expect(html).toContain('role="status"');
    expect(html).toContain('Cinder Reach');
    expect(html).toContain('Harbor Zero');
    expect(html).not.toContain('<button');
  });

  it('wires the guard and banner in App, Lobby, and CustomGamesTab', () => {
    const app = read('src/App.tsx');
    expect(app).toContain('resolveArenaRoomState(');
    expect(app).toContain('noteArenaRequest(');
    expect(app).toContain('clearPendingArenaRequest(');
    expect(app).toContain('setServerOutdated');
    expect(app).toContain('serverOutdated={serverOutdated}');
    expect(app).toMatch(/<ServerOutdatedContext\.Provider value=\{serverOutdated\}>/);
    expect(app).toMatch(/message\.type === 'createRoom'[\s\S]*?noteArenaRequest/);
    expect(app).toMatch(/message\.type === 'roomUpdate'[\s\S]*?noteArenaRequest/);
    expect(app).toMatch(/message\.type === 'joinRoom' \|\| message\.type === 'leaveRoom'[\s\S]*?resetArenaGuard\(\)/);
    expect((app.match(/resetArenaGuard\(\)/g) ?? []).length).toBeGreaterThanOrEqual(2);

    const lobby = read('src/app/Lobby.tsx');
    expect(lobby).toContain('serverOutdated?: boolean');
    expect(lobby).toContain('<ServerOutdatedBanner placement="lobby" />');
    expect(lobby).toContain("onSend({ type: 'roomUpdate', patch });");
    expect(lobby).toContain('patch: { mapId: option.mapId, customMap: option.customMap },');

    const custom = read('src/app/CustomGamesTab.tsx');
    expect(custom).toContain('useServerOutdated()');
    expect(custom).toContain('<ServerOutdatedBanner placement="custom" />');
    expect(custom).toContain('const mapValue = mapSelectionValue(settings.mapId, settings.customMap, mapOptions);');

    const css = read('src/styles/app.css');
    expect(css).toContain('.server-outdated-banner');
  });
});
