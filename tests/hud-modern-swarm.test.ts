// Worker 4 — modern tactical HUD, compass, developer badge and menu theme.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const hud = read('src/game/hud.ts');
const gameCss = read('src/game/game.css');
const appCss = read('src/styles/app.css');
const menuFiles = [
  'src/game/hud.ts',
  'src/game/game.css',
  'src/styles/app.css',
  'src/styles/forge.css',
  'src/styles/theater.css',
  'src/styles/voice.css',
  'src/app/MainMenu.tsx',
  'src/app/PlayTab.tsx',
  'src/app/CustomGamesTab.tsx',
  'src/app/ResultsOverlay.tsx',
  'src/app/Lobby.tsx',
];

describe('modern tactical HUD theme', () => {
  it('adds a cached compass strip that follows localYaw with north at -Z', () => {
    expect(hud).toContain('data-ref="compassStrip"');
    expect(hud).toContain('data-ref="compassTrack"');
    expect(hud).toContain('data-ref="compassBearing"');
    expect(hud).toContain('COMPASS_CARDINALS');
    expect(hud).toContain('this.buildCompass()');
    expect(hud).toMatch(/const rawBearing = \(\(\(-info\.localYaw \* 180\) \/ Math\.PI\) % 360 \+ 360\) % 360;/);
    expect(hud).toMatch(/this\.refs\.compassTrack\.style\.transform = `translate3d\(\$\{x\.toFixed\(1\)\}px,0,0\)`;/);
    expect(hud).toMatch(/this\.refs\.compassBearing\.textContent = /);
    expect(hud).toContain('this.compassBearingLast = roundedBearing');
    // Three-turn tape built once in the constructor, not per frame.
    expect(hud).toMatch(/for \(let heading = -360; heading <= 1080; heading \+= 15\)/);
  });

  it('shows the Developer Mode badge only from authoritative local.developerMode', () => {
    expect(hud).toContain('data-ref="devBadge"');
    expect(hud).toMatch(/class="bu-dev-badge" data-ref="devBadge"/);
    expect(hud).toContain('DEVELOPER MODE');
    expect(hud).toContain('ACTIVE // INVULNERABLE');
    expect(hud).toMatch(/this\.refs\.devBadge\.classList\.toggle\('show', Boolean\(local\.developerMode\)\)/);
    expect(hud).toMatch(/if \(!local\) \{\s*this\.refs\.devBadge\.classList\.remove\('show'\);/);
    // Hidden by default; only the .show state displays it.
    expect(gameCss).toMatch(/\.bu-dev-badge \{[^}]*display: none;/s);
    expect(gameCss).toMatch(/\.bu-dev-badge\.show \{ display: inline-flex; \}/);
    expect(gameCss).not.toMatch(/\.bu-dev-badge[^{]*\{[^}]*display: inline-flex;[^}]*\}\s*\.bu-dev-badge\.show/s);
  });

  it('keeps every existing HUD ref, control binding and layout contract', () => {
    const requiredRefs = [
      'scoreAlpha', 'scoreBravo', 'modeLine', 'timer', 'barAlpha', 'barBravo', 'rosterAlpha', 'rosterBravo',
      'objArrow', 'objDist', 'objText', 'objExtra', 'killfeed', 'announce', 'announceMain', 'announceSub',
      'medals', 'popups', 'crosshair', 'damageLayer', 'lockMsg', 'emblem', 'playerName', 'ping',
      'shieldFill', 'shieldNum', 'healthFill', 'healthNum', 'fragCount', 'plasmaCount', 'bubbleCount',
      'radar', 'lockedNote', 'weaponRole', 'weaponName', 'ammoCur', 'ammoMax', 'reloadFill', 'reloadLabel',
      'slotPrimary', 'slotSecondary', 'vehSpeed', 'vehAlt', 'vehFlight', 'vehHullFill', 'vehHullNum', 'vehBoostFill', 'countdown',
      'respawn', 'respawnKicker', 'respawnCount', 'respawnSub', 'scoreboard', 'controlsHint', 'fps', 'mutedTag',
      'fatalMsg', 'briefCode', 'briefMode', 'briefTitle', 'briefDesc', 'briefObjective', 'briefRoster',
    ];
    const refsInHtml = new Set([...hud.matchAll(/data-ref="([^"]+)"/g)].map((m) => m[1]));
    for (const ref of requiredRefs) expect(refsInHtml.has(ref), `missing data-ref=${ref}`).toBe(true);
    // Exact markup contracts used by the controls/grenade and browser tests.
    expect(hud).toMatch(/<kbd>RMB<\/kbd> FRAG <b data-ref="fragCount">5<\/b>/);
    expect(hud).toMatch(/<kbd>G<\/kbd> PLASMA <b data-ref="plasmaCount">1<\/b>/);
    expect(hud).toMatch(/<kbd>RMB<\/kbd> FRAG \/ SKYBIKE M\.O\.A\.B\.<\/span><span><kbd>SHIFT<\/kbd>\/<kbd>MMB<\/kbd> ZOOM/);
    expect(hud).toMatch(/<kbd>RMB<\/kbd><span>Throw frag grenade · Skybike launches M\.O\.A\.B\.<\/span>/);
    expect(hud).toMatch(/<kbd>RMB<\/kbd> M\.O\.A\.B\. <b>∞<\/b>/);
    expect(hud).toMatch(/<kbd>SHIFT \/ MMB<\/kbd><span>Zoom \/ aim · Shift boosts Skybike only<\/span>/);
    expect(hud).toMatch(/const canZoomView = Boolean\([^\n]*info\.zoomed/);
    expect(hud).toMatch(/root\.classList\.toggle\('ads', Boolean\(canZoomView/);
    expect(hud).toContain('data-ref="weaponName">MK-4 CARBINE');
    expect(hud).toContain('data-ref="weaponRole">ASSAULT RIFLE');
    expect(hud).toContain("case 'moab': return 'M.O.A.B.';");
    // Existing classes engine and browser scripts toggle must remain.
    for (const cls of ['bu-hud', 'bu-hud-main', 'bu-labels', 'bu-briefing', 'bu-pause', 'bu-scope', 'bu-dev-badge']) {
      expect(hud).toContain(cls);
    }
  });

  it('keeps HUD live updates free of new per-frame DOM or object allocation', () => {
    const start = hud.indexOf('updateLive(dt: number, info: HudLiveInfo): void {');
    const end = hud.indexOf('private drawRadar(', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const live = hud.slice(start, end);
    expect(live).not.toMatch(/new\s+[A-Z]\w*\(|document\.createElement|\.map\(|\.filter\(|\.slice\(/);
    expect(hud).toContain('private compassBearingQ = -1');
    expect(hud).toContain('private compassX = Number.NaN');
  });

  it('uses a restrained tactical palette and avoids neon HUD accents in the override layer', () => {
    const themeStart = gameCss.indexOf('MODERN TACTICAL THEME');
    expect(themeStart).toBeGreaterThan(-1);
    const theme = gameCss.slice(themeStart);
    expect(theme).toContain('--hud-sand: #d6b37a');
    expect(theme).toContain('--hud-bone: #ece6d8');
    expect(theme).toContain('.bu-compass {');
    expect(theme).toContain('.bu-dev-badge {');
    expect(theme).not.toMatch(/#7df9ff|#4cc9f0|#62e8ff/i);
    expect(gameCss).toMatch(/\.bu-controls-hint \{[^}]*max-width: 560px;/s);
    expect(gameCss).toMatch(/\.bu-vitals \{[^}]*width: 244px;/s);
    // HUD display colours are muted and do not rely on the bright arena team hexes.
    expect(hud).toContain("HUD_TEAM_COLORS: Record<Team, string> = { alpha: '#8db4c4', bravo: '#d9915c' }");
    expect(hud).not.toMatch(/INFECTION_TEAM_COLORS|(?<!HUD_)TEAM_COLORS/);
  });

  it('applies the graphite, bone and sand theme to menus and updates the tagline', () => {
    expect(appCss).toContain('--bg: #0b0c0c;');
    expect(appCss).toContain('--accent: #d6b37a;');
    expect(appCss).toContain("--font-display: 'Rajdhani'");
    expect(appCss).toContain('MODERN TACTICAL THEME');
    expect(appCss).toMatch(/\.menu-bg \{ filter: saturate\(0\.5\)/);
    expect(appCss).toMatch(/\.glass-panel \{[^}]*backdrop-filter: blur\(9px\);/s);
    expect(appCss).toContain('.playlist-card {');
    expect(appCss).toContain('.results-header-glow { display: none; }');
    const mainMenu = read('src/app/MainMenu.tsx');
    expect(mainMenu).toContain('An original modern tactical arena shooter. Not affiliated with any existing franchise.');
    expect(mainMenu).toContain('TACTICAL OPERATIONS GROUP');
    expect(mainMenu).not.toContain('ORBITAL ASSAULT PROTOCOL');
    const playTab = read('src/app/PlayTab.tsx');
    expect(playTab).toContain('TACTICAL OPERATIONS');
    expect(playTab).not.toContain('ORBITAL ASSAULT PROTOCOL');
    expect(read('src/app/Lobby.tsx')).not.toContain('orbital drop');
    // No trademarked franchise branding in the restyled UI files.
    for (const rel of menuFiles) {
      const text = read(rel);
      expect(text, `${rel} contains a franchise name`).not.toMatch(/\b(call of duty|black ops|treyarch|activision)\b/i);
    }
  });
});
