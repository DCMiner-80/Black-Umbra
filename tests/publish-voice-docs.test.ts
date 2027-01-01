// Regression tests for the PC publish script, voice docs and How to Play copy.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const publishScript = readFileSync(`${root}/scripts/tunnel-publish.ps1`, 'utf8');
const builtinMaps = readFileSync(`${root}/shared/builtinMaps.ts`, 'utf8');
const readme = readFileSync(`${root}/README.md`, 'utf8');
const modals = readFileSync(`${root}/src/app/Modals.tsx`, 'utf8');

const allArenas = [
  ['umbra_basin', 'Umbra Basin'],
  ['citadel_nine', 'Citadel Nine'],
  ['frostline', 'Frostline'],
  ['umbra_depths', 'Umbra Depths'],
  ['kestrel_airfield', 'Kestrel Airbase'],
  ['iron_harbor', 'Ironclad Dockyard'],
  ['cinder_reach', 'Cinder Reach'],
  ['harbor_zero', 'Harbor Zero'],
] as const;

describe('tunnel-publish.ps1 preflight', () => {
  it('checks for all 8 arenas and the tank and gunship vehicles before building or stopping the stable server', () => {
    expect(publishScript).toContain("shared\\builtinMaps.ts");
    expect(publishScript).toContain("shared\\types.ts");
    expect(publishScript).toContain("shared\\weapons.ts");
    expect(publishScript).toContain('$requiredArenas = @(');
    for (const [id, name] of allArenas) {
      expect(publishScript).toContain(`@{ Id = '${id}'; Name = '${name}' }`);
    }
    const builtinIds = [...builtinMaps.matchAll(/^  id: '([^']+)'/gm)].map((m) => m[1]);
    expect(builtinIds).toHaveLength(8);
    expect(new Set(builtinIds)).toEqual(new Set(allArenas.map(([id]) => id)));
    expect(publishScript).toContain("$requiredVehicleKinds = @('goliath', 'prowler', 'tank', 'gunship')");
    expect(publishScript).toContain('[string]$mapsSource = Get-Content $mapsSourcePath -Raw');
    expect(publishScript).toContain(`if (-not $mapsSource.Contains("id: '" + $arena.Id + "'")) {`);
    expect(publishScript).toContain(`if (-not ($typesSource.Contains("'" + $kind + "'") -and $weaponsSource.Contains("kind: '" + $kind + "'"))) {`);
    expect(publishScript).toContain('$arenaList = ($requiredArenas | ForEach-Object');
    expect(publishScript).toContain('OLD build');
    expect(publishScript).toContain('Kestrel Airbase');
    expect(publishScript).toContain('Ironclad Dockyard');
    expect(publishScript).toContain('tank and gunship');
    expect(publishScript).toContain('git switch main');
    expect(publishScript).not.toContain('freebuff/halo-3-hybrid-shooter-orchestration-plan');
    expect(publishScript).toContain('The stable server was not changed.');

    const preflightAt = publishScript.indexOf('Project source check passed');
    const buildAt = publishScript.indexOf('Checking the game build...');
    const stopAt = publishScript.indexOf('Stopping the stable tunnel stack');
    expect(preflightAt).toBeGreaterThan(-1);
    expect(buildAt).toBeGreaterThan(preflightAt);
    expect(stopAt).toBeGreaterThan(buildAt);

    // Preflight failure must exit through Fail (non-zero) before the stop script runs.
    const preflightBlock = publishScript.slice(0, buildAt);
    expect(preflightBlock).toMatch(/if \(\$missingArenas\.Count -gt 0 -or \$missingVehicles\.Count -gt 0\) \{\s*\$missingParts = @\(\)/);
    expect(preflightBlock).not.toContain('& powershell.exe');
  });

  it('records the old served game file and prints old -> new', () => {
    expect(publishScript).toContain('function Get-AssetPathFromHtml');
    expect(publishScript).toContain("$oldAssetPath = Get-AssetPathFromHtml $oldHome.Content");
    expect(publishScript).toContain("$oldAssetPath = Get-AssetPathFromHtml $oldHtml");
    expect(publishScript).toContain('Old public game file:');
    expect(publishScript).toContain('New game file:');
    expect(publishScript).toContain('Game file change:');
    expect(publishScript).toContain('$oldAssetPath + " -> " + $newAssetPath');
    expect(publishScript.indexOf('Old public game file:')).toBeLessThan(
      publishScript.indexOf('Stopping the stable tunnel stack'),
    );
  });

  it('verifies the public home page points at the new asset and the asset has all 8 arenas and the tank and gunship vehicles', () => {
    expect(publishScript).toContain('$homeAsset = Get-AssetPathFromHtml $r.Content');
    expect(publishScript).toContain('$homeAssetOk = ($homeAsset -eq $newAssetPath)');
    expect(publishScript).toContain('foreach ($arena in $requiredArenas) {');
    expect(publishScript).toContain('foreach ($kind in $requiredVehicleKinds) {');
    expect(publishScript).toContain('$r.Content.IndexOf($arena.Id, [System.StringComparison]::Ordinal) -lt 0');
    expect(publishScript).toContain("$kindPattern = 'kind");
    expect(publishScript).toContain('$r.Content -notmatch $kindPattern');
    expect(publishScript).toContain('$assetContentOk = ($r.StatusCode -eq 200 -and $missingAssetContent.Count -eq 0)');
    expect(publishScript).toContain('$allOk = ($healthOk -and $homeOk -and $homeAssetOk -and $assetOk -and $assetContentOk)');
    expect(publishScript).toContain("public home page still serves ");
    expect(publishScript).toContain('required arena or vehicle ids missing inside');
    expect(publishScript).toContain('all 8 arenas, including Kestrel Airbase and Ironclad Dockyard, plus the tank and gunship vehicles');
    expect(publishScript).toContain('watch.log and tunnel.log');
    expect(publishScript).toContain("Get-AssetPathFromHtml $newHtml");
  });

  it('stays PowerShell 5.1 compatible (no null-coalescing, ternary or bash operators)', () => {
    expect(publishScript).not.toMatch(/\?\?/);
    expect(publishScript).not.toMatch(/&&|\|\|/);
    expect(publishScript).not.toMatch(/\$\w+\s*\?\s*[^?]/);
    expect(publishScript).not.toContain('\\e[0m');
  });
});

describe('README publish and voice docs', () => {
  it('documents the exact PC publish steps from main and warns against old folders', () => {
    const publishSection = readme.slice(readme.indexOf('To publish newer game changes'), readme.indexOf('Freebuff community page'));
    expect(publishSection).toContain('git fetch origin');
    expect(publishSection).toContain('git switch main');
    expect(publishSection).toContain('git pull');
    expect(publishSection).toContain('npm run tunnel:publish');
    expect(publishSection).toContain('Do not publish from an old branch or old checkout');
    expect(publishSection).toContain('Publish from `main`, the merged current build');
    expect(publishSection).not.toContain('The publish script also refuses old folders');
    expect(publishSection).not.toContain('git switch freebuff/halo-3-hybrid-shooter-orchestration-plan');
    expect(publishSection).toContain('Before it stops anything');
    expect(publishSection).toContain('After the restart');
    for (const [id, name] of allArenas) {
      expect(publishSection).toContain(id);
      expect(publishSection).toContain(name);
    }
    expect(publishSection).toContain('Goliath, Prowler, tank and gunship');
    expect(publishSection).toContain('all 8 arena ids');
    expect(publishSection).toContain('assets/index-<hash>.js');
    expect(publishSection).toContain('.tools\\watch.log');
    expect(publishSection).toContain('.tools\\tunnel.log');
  });

  it('explains the old PC server behind the community page and the new warning banner', () => {
    expect(readme).toMatch(/Online rooms on the community page use the public PC server/);
    expect(readme).toMatch(/revert to Umbra Basin/);
    expect(readme).toMatch(/out-of-date server warning/);
    expect(readme).toContain('warning banner');
  });

  it('has voice troubleshooting steps for mic permission, iframe limits, Windows privacy and keys', () => {
    const start = readme.indexOf('**Microphone or voice chat does not work:**');
    expect(start).toBeGreaterThan(-1);
    const micBullet = readme.slice(start, readme.indexOf('\n- **', start + 10));
    expect(micBullet).toContain('ENABLE VOICE');
    expect(micBullet).toContain('mic button in a match');
    expect(micBullet).toContain('microphone permission');
    expect(micBullet).toContain('HTTPS or localhost');
    expect(micBullet).toMatch(/community page, preview panel or another iframe/);
    expect(micBullet).toContain('own browser tab');
    expect(micBullet).toContain('Settings → Privacy & security → Microphone');
    expect(micBullet).toContain('Push-to-Talk');
    expect(micBullet).toContain('Hold `V`');
    expect(micBullet).toContain('`M` mutes game audio, not the mic');
    expect(micBullet).toContain('peer-to-peer WebRTC');
    expect(micBullet).toMatch(/strict NAT/);
  });

  it('keeps the voice and audio control legend accurate', () => {
    expect(readme).toContain(
      '- `V` (hold) — push-to-talk for voice chat when **Push-to-Talk** is on in Settings. Click **ENABLE VOICE** in a lobby or the mic button in a match first.',
    );
    expect(readme).toContain('- `M` — mute or unmute game audio. It does not mute or unmute your microphone.');
    expect(readme).not.toContain('Voice / mute microphone');
    expect(readme).not.toContain('`ENTER / M`');
  });

  it('documents the voice chat flow and embedded-page limit', () => {
    const voiceSection = readme.slice(readme.indexOf('## Voice chat'), readme.indexOf('## Developer Mode'));
    expect(voiceSection).toContain('ENABLE VOICE');
    expect(voiceSection).toContain('allow microphone access');
    expect(voiceSection).toContain('Push-to-Talk');
    expect(voiceSection).toContain('own browser tab');
    expect(voiceSection).toContain('peer-to-peer');
  });
});

describe('How to Play and Settings voice copy', () => {
  it('maps V to push-to-talk (when enabled) and M to game audio mute, not mic mute', () => {
    expect(modals).toContain("['V', 'Push-to-talk (hold, when Push-to-Talk is on)']");
    expect(modals).toContain("['M', 'Mute or unmute game audio']");
    expect(modals).not.toContain('ENTER / M');
    expect(modals).not.toContain('Voice / mute microphone');
    expect(modals).not.toContain("['V', 'Push-to-talk (hold)']");
  });

  it('explains opt-in voice, microphone permission and embedded-tab fallback in Settings and tips', () => {
    expect(modals).toContain('Voice is opt-in. Turn it on, then click ENABLE VOICE in the lobby or the mic button in a match and allow microphone permission.');
    expect(modals).toContain('Hold V to transmit while Push-to-Talk is on. When off, voice chat uses an open mic.');
    expect(modals).toContain('Voice needs HTTPS or localhost and microphone permission.');
    expect(modals).toContain('Click ENABLE VOICE in the lobby or the mic button in a match to start it.');
    expect(modals).toContain('If the game is open inside another page and mic access is blocked, open it in its own browser tab.');
    expect(modals).toContain('M mutes game audio, not your microphone.');
    expect(modals).toContain('Voice chat is opt-in.');
  });
});
