// Trailer follow-up work: lighter silent menu loop, arena menu music and trailer captions/text.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const mainMenu = read('src/app/MainMenu.tsx');
const modals = read('src/app/Modals.tsx');
const appCss = read('src/styles/app.css');

describe('lighter main-menu visual loop', () => {
  it('ships a small silent MP4 visual loop with faststart', () => {
    const loopPath = path.join(ROOT, 'public/video/menu-loop.mp4');
    expect(fs.existsSync(loopPath), 'public/video/menu-loop.mp4 must exist').toBe(true);
    const stat = fs.statSync(loopPath);
    expect(stat.size).toBeGreaterThan(150_000);
    expect(stat.size).toBeLessThanOrEqual(2 * 1024 * 1024);
    const bytes = fs.readFileSync(loopPath);
    // MP4 files start with an ftyp box, and faststart puts the moov box before mdat.
    expect(bytes.subarray(4, 8).toString('ascii')).toBe('ftyp');
    const moov = bytes.indexOf('moov');
    const mdat = bytes.indexOf('mdat');
    expect(moov).toBeGreaterThan(0);
    expect(mdat).toBeGreaterThan(moov);
    // Music now comes from WebAudio, so the background loop carries no audio track.
    expect(bytes.includes(Buffer.from('soun')), 'menu-loop.mp4 must not have an audio track').toBe(false);
    expect(bytes.includes(Buffer.from('mp4a')), 'menu-loop.mp4 must not contain AAC audio').toBe(false);
    expect(bytes.includes(Buffer.from('avc1')), 'menu-loop.mp4 must keep its H.264 video track').toBe(true);
  });

  it('plays the small loop behind the menu and keeps the full trailer for the modal', () => {
    const videoStart = mainMenu.indexOf('<video');
    const videoEnd = mainMenu.indexOf('/>', videoStart);
    expect(videoStart).toBeGreaterThan(-1);
    expect(videoEnd).toBeGreaterThan(videoStart);
    const menuVideo = mainMenu.slice(videoStart, videoEnd);
    expect(menuVideo).toContain('className="menu-trailer-video"');
    expect(menuVideo).toContain('src="/video/menu-loop.mp4"');
    expect(menuVideo).toContain('poster="/images/trailer-poster.jpg"');
    expect(menuVideo).toContain('autoPlay');
    expect(menuVideo).toContain('muted');
    expect(menuVideo).not.toContain('muted={');
    expect(menuVideo).toContain('loop');
    expect(menuVideo).toContain('playsInline');
    expect(mainMenu).not.toContain('black-umbra-trailer.mp4');

    const modalStart = modals.indexOf('export function TrailerModal');
    const trailerModal = modals.slice(modalStart);
    expect(trailerModal).toContain('className="trailer-video"');
    expect(trailerModal).toContain('src="/video/black-umbra-trailer.mp4"');
    expect(trailerModal).toContain('poster="/images/trailer-poster.jpg"');
    expect(trailerModal).toContain('controls');
  });
});

describe('menu music hint and gesture start', () => {
  it('shows TAP FOR SOUND while menu music is off and hides it when music is on', () => {
    expect(mainMenu).toContain('menu-music-hint');
    expect(mainMenu).toContain('TAP FOR SOUND');
    expect(mainMenu).toMatch(/!musicOn && !suppressed \? \([\s\S]*?menu-music-hint/);
    expect(mainMenu).toContain('MENU MUSIC OFF');
    expect(mainMenu).toContain('MENU MUSIC ON');
    expect(mainMenu).toContain('menu-music-toggle${musicOn && !suppressed ? \' is-on\' : \'\'}');
    expect(mainMenu).toMatch(/data-menu-music=\{musicOn \? \(suppressed \? 'paused' : 'on'\) : 'off'\}/);
  });

  it('starts the non-looping arena score directly inside the gesture and toggle handlers', () => {
    const start = mainMenu.indexOf('const playMenuMusic = () => {');
    expect(start).toBeGreaterThan(-1);
    const end = mainMenu.indexOf('const connectionText =', start);
    expect(end).toBeGreaterThan(start);
    const block = mainMenu.slice(start, end);
    expect(block).toContain('const attempt = ++musicAttemptRef.current;');
    expect(block).toContain('const music = musicRef.current;');
    expect(block).toContain('music.play()');
    expect(block).toContain('musicRef.current?.stop()');
    expect(block).toContain('if (musicOn) {');
    expect(mainMenu).toContain('onClick={toggleMenuMusic}');
    expect(mainMenu).toContain('new ArenaMusic()');
    expect(mainMenu).toContain("import { ArenaMusic } from './arenaMusic';");
    // The arena score is held while the trailer or Settings is open.
    expect(mainMenu).toMatch(/const suppressed = trailerCinema \|\| activePanel === 'settings';/);
    expect(mainMenu).toContain('musicRef.current?.setSuppressed(suppressed)');
    // The hint pill is styled near the toggle on desktop and phones, with reduced-motion support.
    expect(appCss).toMatch(/\.menu-music-hint \{[^}]*position: fixed;[^}]*pointer-events: none;/s);
    expect(appCss).toMatch(/@media \(max-width: 720px\) \{[\s\S]*?\.menu-music-hint \{/);
    expect(appCss).toMatch(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.menu-music-hint \{ animation: none; \}/);
  });
});

describe('trailer sound captions and text version', () => {
  it('adds a captions toggle and synced sound-cue overlay to the trailer player', () => {
    const trailerModal = modals.slice(modals.indexOf('export function TrailerModal'));
    expect(trailerModal).toContain('className={`trailer-cc-toggle${captionsOn ? \' is-on\' : \'\'}`}');
    expect(trailerModal).toContain('aria-pressed={captionsOn}');
    expect(trailerModal).toContain('CC {captionsOn ? \'ON\' : \'OFF\'}');
    expect(trailerModal).toContain('onTimeUpdate={syncCaptions}');
    expect(trailerModal).toContain('onSeeked={syncCaptions}');
    expect(trailerModal).toContain('className="trailer-cc-line" role="status" aria-live="polite"');
    expect(trailerModal).toContain('{activeCue.text}');
    expect(modals).toContain('const TRAILER_CC_CUES: { start: number; end: number; text: string }[] = [');
    expect(modals).toContain("{ start: 32, end: 35.2, text: '[M.O.A.B. detonation · massive blast]' },");
  });

  it('covers the full 40 seconds with ordered, non-overlapping sound cues', () => {
    const cuesBlock = modals.slice(modals.indexOf('const TRAILER_CC_CUES'), modals.indexOf('// Complete timed text version'));
    const cues = [...cuesBlock.matchAll(/\{ start: ([\d.]+), end: ([\d.]+), text: '([^']+)' \}/g)].map((m) => ({
      start: Number(m[1]),
      end: Number(m[2]),
      text: m[3],
    }));
    expect(cues.length).toBeGreaterThanOrEqual(10);
    expect(cues[0].start).toBe(0);
    expect(cues[cues.length - 1].end).toBeGreaterThanOrEqual(40);
    for (let i = 0; i < cues.length; i++) {
      expect(cues[i].end).toBeGreaterThan(cues[i].start);
      if (i > 0) expect(cues[i].start).toBeGreaterThanOrEqual(cues[i - 1].end);
    }
    // Key audio moments are captioned for sound-off players.
    const allText = cues.map((c) => c.text).join(' ');
    expect(allText).toContain('Tank cannon blast');
    expect(allText).toContain('Frag grenade blast');
    expect(allText).toContain('M.O.A.B. detonation');
    expect(allText).toContain('Battle music');
  });

  it('shows a full timed text version with the real trailer lines and sound cues', () => {
    const trailerModal = modals.slice(modals.indexOf('const TRAILER_TEXT_VERSION'));
    expect(trailerModal).toContain('className="trailer-text-version"');
    expect(trailerModal).toContain('TEXT VERSION // TIMED LINES &amp; SOUND CUES');
    expect(trailerModal).toContain('The trailer has no spoken words.');
    expect(trailerModal).toContain("kind: 'line'");
    expect(trailerModal).toContain("kind: 'sound'");
    expect(trailerModal).toContain('LIVE GAMEPLAY // HARBOR ZERO');
    expect(trailerModal).toContain('KESTREL AH-9 // ROCKET RUN');
    expect(trailerModal).toContain('HEX SHIELD // LIVE FIREFIGHT');
    expect(trailerModal).toContain('VANGUARD MBT // SECOND VOLLEY');
    expect(trailerModal).toContain('M.O.A.B. INBOUND');
    expect(trailerModal).toContain('M.O.A.B. DETONATED');
    expect(trailerModal).toContain('BLACK-UMBRA.DCMINER80.DPDNS.ORG');
    expect(trailerModal).toContain('PLAY FREE NOW');
    expect(trailerModal).toContain('NO DOWNLOAD // DESKTOP AND MOBILE BROWSER');
    expect(trailerModal).toContain('Massive M.O.A.B. detonation');

    const textBlock = modals.slice(modals.indexOf('const TRAILER_TEXT_VERSION'), modals.indexOf('export function TrailerModal'));
    const entries = [...textBlock.matchAll(/\{ time: '(\d+:\d{2})', kind: '(line|sound)', text: /g)];
    expect(entries.length).toBeGreaterThanOrEqual(25);
    expect(entries[0][1]).toBe('0:00');
  });

  it('styles the captions overlay and text version for desktop and small screens', () => {
    expect(appCss).toMatch(/\.trailer-player \{[^}]*position: relative;/s);
    expect(appCss).toMatch(/\.trailer-cc-toggle \{[^}]*position: absolute;[^}]*cursor: pointer;/s);
    expect(appCss).toMatch(/\.trailer-cc-line \{[^}]*position: absolute;[^}]*pointer-events: none;/s);
    expect(appCss).toMatch(/\.trailer-text-version \{[^}]*border:/s);
    expect(appCss).toMatch(/\.trailer-text-version summary \{[^}]*cursor: pointer;/s);
    expect(appCss).toMatch(/\.trailer-text-item \{[^}]*display: grid;/s);
    expect(appCss).toMatch(/@media \(max-width: 720px\) \{[\s\S]*?\.trailer-cc-toggle \{/);
    expect(appCss).toMatch(/@media \(max-width: 720px\) \{[\s\S]*?\.trailer-cc-line \{/);
  });
});

describe('rankings entry point', () => {
  it('adds an optional RANKINGS topnav button wired to onOpenAccount', () => {
    expect(mainMenu).toContain('Trophy,');
    expect(mainMenu).toContain('onOpenAccount?: () => void;');
    expect(mainMenu).toContain('onOpenAccount,');
    expect(mainMenu).toContain('<Trophy size={15} /> RANKINGS');
    expect(mainMenu).toContain('onClick={() => onOpenAccount?.()}');
    const navStart = mainMenu.indexOf('<nav className="topnav"');
    const navEnd = mainMenu.indexOf('</nav>', navStart);
    expect(mainMenu.slice(navStart, navEnd)).toContain('RANKINGS');
  });
});
