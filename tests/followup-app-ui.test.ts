import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KEYBINDS, DEFAULT_SETTINGS, type GameSettings, type PlayerProfile } from '../shared/types';
import {
  decodeBackup,
  encodeBackup,
  normalizeCloudCode,
  BACKUP_PREFIX,
  CLOUD_CODE_PATTERN,
  type BackupData,
} from '../src/app/backup';
import { toggleMutedId } from '../src/app/moderation';
import { sanitizeCareer, sanitizeKeybinds, sanitizeSettings } from '../src/app/storage';

const root = path.resolve(import.meta.dirname, '..');
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');

function sampleBackup(): BackupData {
  const profile: PlayerProfile = {
    name: 'TEST-OPS',
    color: '#4cc9f0',
    emblem: '✦',
    operator: 'recon',
    primaryWeapon: 'sniper',
  };
  const settings: GameSettings = {
    ...DEFAULT_SETTINGS,
    sensitivity: 1.4,
    fov: 100,
    developerKey: 'super-secret-key',
    developerMode: true,
    keybinds: { ...DEFAULT_KEYBINDS, reload: 'KeyT', interact: 'KeyF' },
    gamepadEnabled: false,
    touchControls: false,
  };
  return {
    profile,
    career: {
      matches: 12,
      wins: 7,
      kills: 140,
      deaths: 60,
      assists: 33,
      captures: 4,
      medals: 22,
      xp: 9100,
      winStreak: 2,
    },
    settings,
    forge: [
      {
        id: 'forge-test',
        name: 'Test Arena',
        updatedAt: 123456,
        design: {
          version: 1,
          name: 'Test Arena',
          objects: [
            { id: 'obj-1', kind: 'wall', x: 4, z: -2, rot: 1 },
            { id: 'obj-2', kind: 'weaponPad', x: 0, z: 0, rot: 0, item: 'sniper' },
          ],
        },
      },
    ],
  };
}

describe('portable backup codes', () => {
  it('round-trips profile, career, settings and Forge maps', () => {
    const source = sampleBackup();
    const code = encodeBackup(source);
    expect(code.startsWith(BACKUP_PREFIX)).toBe(true);
    const decoded = decodeBackup(code);
    expect(decoded.profile).toEqual(source.profile);
    expect(decoded.career).toEqual(source.career);
    expect(decoded.settings.sensitivity).toBe(1.4);
    expect(decoded.settings.fov).toBe(100);
    expect(decoded.settings.keybinds).toMatchObject({ reload: 'KeyT', interact: 'KeyF' });
    expect(decoded.settings.gamepadEnabled).toBe(false);
    expect(decoded.settings.touchControls).toBe(false);
    expect(decoded.forge).toHaveLength(1);
    expect(decoded.forge[0].name).toBe('Test Arena');
    expect(decoded.forge[0].design.objects).toHaveLength(2);
  });

  it('always strips developer credentials from exported and imported backups', () => {
    const code = encodeBackup(sampleBackup());
    expect(code).not.toContain('super-secret-key');
    const decoded = decodeBackup(code);
    expect(decoded.settings.developerKey).toBe('');
    expect(decoded.settings.developerMode).toBe(false);
  });

  it('rejects missing, malformed and wrong-version codes', () => {
    expect(() => decodeBackup('')).toThrow();
    expect(() => decodeBackup('not-a-backup')).toThrow();
    expect(() => decodeBackup(`${BACKUP_PREFIX}***`)).toThrow();
    expect(() => decodeBackup(`${BACKUP_PREFIX}AAAA`)).toThrow();
    const oldVersion = btoa(JSON.stringify({ v: 99, profile: {}, career: {}, settings: {} }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
    expect(() => decodeBackup(`${BACKUP_PREFIX}${oldVersion}`)).toThrow(/version/i);
  });

  it('clamps hostile career and Forge data from an imported backup', () => {
    const hostile = {
      v: 1,
      profile: { name: '<script>alert(1)</script>', color: 'red', emblem: '' },
      career: { matches: -5, wins: 1e20, kills: 'NaN', xp: -10 },
      settings: { sensitivity: 999, fov: 999, developerKey: 'leak', developerMode: true },
      forge: [{ id: 'x', name: 'Bad', design: { objects: [{ id: 'o', kind: 'nope', x: 0, z: 0 }] } }],
    };
    const payload = Buffer.from(JSON.stringify(hostile), 'utf8')
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
    const decoded = decodeBackup(BACKUP_PREFIX + payload);
    expect(decoded.profile.name).not.toContain('<');
    expect(decoded.career.matches).toBe(0);
    expect(decoded.career.wins).toBeLessThanOrEqual(1e7);
    expect(decoded.career.xp).toBe(0);
    expect(decoded.settings.developerKey).toBe('');
    expect(decoded.settings.developerMode).toBe(false);
    expect(decoded.settings.sensitivity).toBeLessThanOrEqual(2.5);
    expect(decoded.settings.fov).toBeLessThanOrEqual(120);
    expect(decoded.forge).toEqual([]);
  });
});

describe('settings and moderation helpers', () => {
  it('sanitizes keybinds and falls back per missing or bad entry', () => {
    const binds = sanitizeKeybinds({ reload: 'KeyT', forward: 'bad key!', jump: 42 } as unknown);
    expect(binds.reload).toBe('KeyT');
    expect(binds.forward).toBe(DEFAULT_KEYBINDS.forward);
    expect(binds.jump).toBe(DEFAULT_KEYBINDS.jump);
    expect(binds.plasma).toBe(DEFAULT_KEYBINDS.plasma);
  });

  it('defaults gamepad and touch controls on, and keeps keybind defaults', () => {
    const clean = sanitizeSettings({});
    expect(clean.gamepadEnabled).toBe(true);
    expect(clean.touchControls).toBe(true);
    expect(clean.keybinds).toEqual(DEFAULT_KEYBINDS);
  });

  it('sanitizes career counters', () => {
    const career = sanitizeCareer({ matches: 3.9, wins: -2, kills: 1e99, xp: '12' });
    expect(career.matches).toBe(3);
    expect(career.wins).toBe(0);
    expect(career.kills).toBe(1e8);
    expect(career.xp).toBe(12);
  });

  it('toggles muted ids without duplicates', () => {
    const once = toggleMutedId([], 'p-1');
    expect(once).toEqual(['p-1']);
    expect(toggleMutedId(once, 'p-1')).toEqual([]);
    expect(toggleMutedId(['p-1', 'p-1'], 'p-2')).toEqual(['p-1', 'p-2']);
  });
});

describe('client wiring', () => {
  it('sends resume token and level, keeps active matches on reconnect, and clears on leave', () => {
    const app = read('src/App.tsx');
    expect(app).toContain("const RESUME_TOKEN_KEY = 'black-umbra-resume-token'");
    expect(app).toContain('resumeToken: token');
    expect(app).toContain('level: getProgress(careerRef.current.xp).level');
    expect(app).toContain('if (message.resumed)');
    expect(app).toContain('Could not resume the match.');
    expect(app).toContain('activeGameRef.current');
    expect(app).toContain("roomRef.current.status !== 'ended'");
    expect(app).toContain('!resumePendingRef.current');
    expect(app).toContain('const RESUME_GRACE_MS = 90_000');
    expect(app).toContain('clearResumeState();');
    expect(app).toContain('onExportBackup={handleExportBackup}');
    expect(app).toContain('onImportBackup={handleImportBackup}');
  });

  it('passes the safety roster contract to GameView', () => {
    const app = read('src/App.tsx');
    for (const prop of ['selfId=', 'hostId=', 'members=', 'mutedIds=', 'onToggleMute=', 'onReportPlayer=', 'onKickPlayer=']) {
      expect(app).toContain(prop);
    }
    expect(app).toContain("type: 'reportPlayer'");
  });

  it('adds squad queue, lobby mute/report, and the practice range entry', () => {
    const lobby = read('src/app/Lobby.tsx');
    const app = read('src/App.tsx');
    const play = read('src/app/PlayTab.tsx');
    const main = read('src/app/MainMenu.tsx');
    expect(lobby).toContain("type: 'roomQueue', playlist: 'quick'");
    expect(lobby).toContain('QUEUE SQUAD');
    expect(lobby).toContain('onToggleMute');
    expect(lobby).toContain('onReportPlayer');
    expect(app).toContain("name: 'Training Range'");
    expect(app).toContain("mapId: 'kestrel_airfield'");
    expect(app).toContain('handlePractice');
    expect(play).toContain('PRACTICE RANGE');
    expect(main).toContain('onPractice={onPractice}');
  });

  it('renders player emblems in results and shows squad size in queue', () => {
    const results = read('src/app/ResultsOverlay.tsx');
    const modals = read('src/app/Modals.tsx');
    expect(results).toContain('player.emblem ||');
    expect(results).toContain('myResult?.emblem ||');
    expect(modals).toContain('Squad of ${queue.squad}');
  });

  it('lazy-loads Forge and Theater and exposes keybind, gamepad and backup UI', () => {
    const app = read('src/App.tsx');
    const modals = read('src/app/Modals.tsx');
    expect(app).toContain("lazy(() => import('./forge/ForgeView'))");
    expect(app).toContain("lazy(() => import('./theater/TheaterView'))");
    expect(app).toContain('<Suspense fallback=');
    expect(modals).toContain('Key Binds');
    expect(modals).toContain('Gamepad Support');
    expect(modals).toContain('Touch Controls');
    expect(modals).toContain('Export Backup Code');
    expect(modals).toContain('Restore Backup');
  });

  it('keeps the resume token through room transitions but clears it on kick and leave', () => {
    const app = read('src/App.tsx');
    const roomBlock = app.slice(app.indexOf("case 'room': {"), app.indexOf("case 'matchStart': {"));
    const kickedBlock = app.slice(app.indexOf("case 'kicked': {"), app.indexOf("case 'error': {"));
    const leaveBlock = app.slice(app.indexOf('function leaveRoom()'), app.indexOf('function handleReturnToLobby()'));
    expect(roomBlock).not.toContain('clearResumeState');
    expect(kickedBlock).toContain('clearResumeState();');
    expect(leaveBlock).toContain('clearResumeState();');
  });

  it('keeps the grace timer and match mounted when a reconnect drops before welcome', () => {
    const app = read('src/App.tsx');
    const statusBlock = app.slice(app.indexOf('function handleStatus('), app.indexOf('function handleMessage('));
    expect(statusBlock).toContain('const canResumeActiveMatch');
    expect(statusBlock).toContain('if (!resumePendingRef.current)');
    expect(statusBlock).toMatch(/if \(canResumeActiveMatch\) \{[\s\S]*?if \(!resumePendingRef\.current\) \{[\s\S]*?clearResumeTimer\(\);[\s\S]*?\} else \{[\s\S]*?resetSession\(\);/);
    expect(statusBlock).not.toMatch(/&& !resumePendingRef\.current[\s\S]*?\} else \{[\s\S]*?resetSession\(\);/);
  });

  it('applies per-player mute to chat, voice toasts, and remote audio', () => {
    const app = read('src/App.tsx');
    const lobby = read('src/app/Lobby.tsx');
    const panel = read('src/voice/VoicePanel.tsx');
    const client = read('src/voice/VoiceClient.ts');
    const roomBlock = app.slice(app.indexOf("case 'room': {"), app.indexOf("case 'matchStart': {"));
    expect(roomBlock).not.toContain('setMutedIds');
    expect(app).toContain('mutedIdsRef.current.includes(message.from)');
    expect(app).toContain('mutedIds={mutedIds}');
    expect(lobby).toContain('Message hidden — you muted this player.');
    expect(panel).toContain('mutedIds = EMPTY_MUTED_IDS');
    expect(panel).toContain('client.setMutedPeers');
    expect(client).toContain('setMutedPeers(ids: string[])');
    expect(client).toContain('outputGainFor(rec.id)');
    expect(client).toContain('this.mutedPeers.has(peerId) ? 0 : this.outputVolume');
  });

  it('uses the rebindable push-to-talk key and rejects bad key binds before saving', () => {
    const panel = read('src/voice/VoicePanel.tsx');
    const client = read('src/voice/VoiceClient.ts');
    const modals = read('src/app/Modals.tsx');
    expect(panel).toContain('settings.keybinds?.voice ?? DEFAULT_KEYBINDS.voice');
    expect(panel).toContain('client.setPushToTalkKey');
    expect(client).toContain('setPushToTalkKey(code: string)');
    expect(client).toContain('private matchesPttKey(');
    expect(client).not.toContain("event.code !== 'KeyV'");
    expect(modals).toContain('function keybindProblem(');
    expect(modals).toContain("if (code === 'KeyM')");
    expect(modals).toContain("if (code === 'Digit1' || code === 'Digit2')");
    expect(modals).toContain('e.stopImmediatePropagation()');
    expect(modals).toContain('is already used by');
    expect(modals).toContain('Control, Alt, Meta and Escape cannot be bound');
  });

  it('memoizes the safety roster passed to GameView', () => {
    const app = read('src/App.tsx');
    expect(app).toContain('const safetyMembers = useMemo(');
    expect(app).toContain('members={safetyMembers}');
  });

  it('normalizes cloud recovery codes into the BU-XXXX-XXXX-XXXX display form', () => {
    expect(normalizeCloudCode(' bu-abcd-efgh-jkmn ')).toBe('BU-ABCD-EFGH-JKMN');
    expect(normalizeCloudCode('abcd2345efgh')).toBe('BU-ABCD-2345-EFGH');
    expect(normalizeCloudCode('BU abcd 2345 efgh')).toBe('BU-ABCD-2345-EFGH');
    expect(normalizeCloudCode('')).toBe('');
    expect(normalizeCloudCode('short')).toBe('SHORT');
    expect(CLOUD_CODE_PATTERN.test(normalizeCloudCode('abcd2345efgh'))).toBe(true);
  });

  it('wires cloud save requests, matching results, timeout cleanup and the recovery-code UI', () => {
    const app = read('src/App.tsx');
    const modals = read('src/app/Modals.tsx');
    expect(app).toContain('const CLOUD_CODE_KEY = \'black-umbra-cloud-code-v1\'');
    expect(app).toContain('const CLOUD_REQUEST_TIMEOUT_MS = 10_000');
    expect(app).toContain('const pendingCloudRef = useRef<Map<string, PendingCloudRequest>>(new Map())');
    expect(app).toContain('function settleCloudRequest(');
    expect(app).toContain('function failPendingCloud(');
    expect(app).toContain('function requestCloud(');
    expect(app).toContain("type: 'cloudSave'");
    expect(app).toContain("type: 'cloudLoad'");
    expect(app).toContain("case 'cloudResult':");
    expect(app).toContain('settleCloudRequest(message.requestId, message)');
    expect(app).toContain('Cloud request timed out. Try again.');
    expect(app).toContain('window.clearTimeout(pending.timer)');
    expect(app).toContain('failPendingCloud(\'Connection lost. Cloud request cancelled.\')');
    expect(app).toContain('async function handleCloudSave()');
    expect(app).toContain('async function handleCloudLoad(rawCode: string)');
    expect(app).toContain('/code not found/i');
    expect(app).toContain('onCloudSave={handleCloudSave}');
    expect(app).toContain('onCloudLoad={handleCloudLoad}');
    expect(app).toContain('cloudCode={cloudCode}');
    expect(modals).toContain('Cloud Save');
    expect(modals).toContain('UPLOAD TO CLOUD');
    expect(modals).toContain('SAVE TO CLOUD');
    expect(modals).toContain('LOAD FROM CLOUD');
    expect(modals).toContain('Recovery code:');
    expect(modals).toContain('BU-XXXX-XXXX-XXXX');
    expect(modals).toContain('normalizeCloudCode');
  });

  it('keeps developer credentials out of cloud backup payloads', () => {
    const source = sampleBackup();
    const code = encodeBackup(source);
    expect(source.settings.developerKey).toBe('super-secret-key');
    expect(code).not.toContain('super-secret-key');
    expect(decodeBackup(code).settings.developerKey).toBe('');
    expect(decodeBackup(code).settings.developerMode).toBe(false);
  });
});
