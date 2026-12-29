import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function read(file: string): string {
  return fs.readFileSync(path.join(ROOT, file), 'utf8');
}

describe('account features UI wiring', () => {
  const panel = read('src/app/AccountPanel.tsx');
  const app = read('src/App.tsx');
  const mainMenu = read('src/app/MainMenu.tsx');
  const playTab = read('src/app/PlayTab.tsx');
  const types = read('shared/types.ts');

  it('adds the RECOVER ACCOUNT tab and recovery protocol messages to the account panel', () => {
    expect(panel).toContain('RECOVER ACCOUNT');
    expect(panel).toContain("'recover'");
    expect(panel).toContain('<AccountRecovery');
    expect(panel).toContain("type: 'accountRecover'");
    expect(panel).toContain('recoveryCode: args.recoveryCode');
    expect(panel).toContain('newPassphrase: args.newPassphrase');
    expect(panel).toContain('Account recovered as');
    expect(panel).toContain('Cloud progress restored.');
  });

  it('adds passphrase change and recovery code generation handlers', () => {
    expect(panel).toContain("type: 'accountChangePassphrase'");
    expect(panel).toContain("type: 'accountGenerateRecoveryCodes'");
    expect(panel).toContain('handleChangePassphrase');
    expect(panel).toContain('handleGenerateRecoveryCodes');
    expect(panel).toContain('writeAccountToken(res.token)');
    expect(panel).toContain('res.recoveryCodes');
    expect(panel).toContain('currentPassphrase,');
    expect(panel).toContain('tokenRef.current !== requestToken');
    expect(panel).toContain('setError(res.message || \'Session expired. Sign in again.\')');
    expect(panel).toContain('securityBusy');
    expect(panel).toContain('onBusyChange={setSecurityBusy}');
    expect(panel).not.toContain("cannot be reset");
  });

  it('clears app account state on local sign out and tracks the signed-in flag', () => {
    expect(panel).toContain('onSignedOut?: () => void');
    expect(panel).toContain('signedOutRef.current?.()');
    expect(app).toContain('const [accountSignedIn, setAccountSignedIn] = useState<boolean>(() => Boolean(readAccountToken()));');
    expect(app).toContain('accountSignedIn={accountSignedIn}');
    expect(app).toContain('setAccountSignedIn(false)');
    expect(app).toContain('onSignedOut={() => {');
    expect(panel).toContain('id="account-auth-panel"');
    expect(panel).toContain('role="tabpanel"');
    expect(panel).toContain('id="account-tab-recover"');
    expect(panel).toContain('aria-controls="account-auth-panel"');
  });

  it('shows daily challenges and account security for signed-in players', () => {
    expect(panel).toContain("import { DailyChallengesPanel } from './DailyChallengesPanel'");
    expect(panel).toContain("import { AccountSecurity } from './AccountSecurity'");
    expect(panel).toContain('<DailyChallengesPanel board={account.dailyChallenges} connected={connected} signedIn />');
    expect(panel).toContain('account.recoveryCodesRemaining !== undefined');
    expect(panel).toContain('<AccountSecurity');
    expect(panel).toContain('recoveryCodesRemaining={account.recoveryCodesRemaining ?? 0}');
    expect(panel).toContain('onChangePassphrase={handleChangePassphrase}');
    expect(panel).toContain('onGenerateRecoveryCodes={handleGenerateRecoveryCodes}');
  });

  it('tracks daily challenges from account replies in App and passes them to the menu', () => {
    expect(app).toContain("import type { DailyChallengeBoard } from '../shared/challenges'");
    expect(app).toContain('const [dailyChallenges, setDailyChallenges] = useState<DailyChallengeBoard | null>(null);');
    expect(app).toContain('message.account?.dailyChallenges');
    expect(app).toContain('setDailyChallenges(message.account.dailyChallenges)');
    expect(app).toContain("message.action === 'logout'");
    expect(app).toContain('dailyChallenges={dailyChallenges}');
    expect(app).toContain("onOpenAccount={() => setActivePanel('account')}");
  });

  it('passes the daily board and rankings action through MainMenu to PlayTab', () => {
    expect(mainMenu).toContain("import type { DailyChallengeBoard } from '../../shared/challenges'");
    expect(mainMenu).toContain('dailyChallenges?: DailyChallengeBoard | null');
    expect(mainMenu).toContain('accountSignedIn?: boolean');
    expect(mainMenu).toContain('dailyChallenges={dailyChallenges}');
    expect(mainMenu).toContain('signedIn={accountSignedIn}');
    expect(mainMenu).toContain('onOpenAccount={onOpenAccount}');
    expect(playTab).toContain("import { DailyChallengesPanel } from './DailyChallengesPanel'");
    expect(playTab).toContain('dailyChallenges?: DailyChallengeBoard | null');
    expect(playTab).toContain('signedIn?: boolean');
    expect(playTab).toContain('onOpenAccount?: () => void');
    expect(playTab).toContain('<DailyChallengesPanel');
    expect(playTab).toContain('board={dailyChallenges}');
    expect(playTab).toContain('compact');
    expect(playTab).toContain('signedIn={signedIn}');
    expect(playTab).toContain('onOpenAccount={onOpenAccount}');
  });

  it('wraps the account tabs for narrow phone screens', () => {
    const css = read('src/styles/account.css');
    expect(css).toContain('.account-tabs {\n  display: flex;\n  flex-wrap: wrap;');
    expect(css).toContain('.account-tab {\n    flex: 1 1 auto;');
  });

  it('declares the new shared message and account view fields', () => {
    for (const type of [
      'accountChangePassphrase',
      'accountGenerateRecoveryCodes',
      'accountRecover',
      'changePassphrase',
      'recoveryCodes',
      'recover',
    ]) {
      expect(types).toContain(type);
    }
    expect(types).toContain('dailyChallenges?: DailyChallengeBoard');
    expect(types).toContain('recoveryCodes?: string[]');
    expect(types).toContain('recoveryCodesRemaining?: number');
  });
});
