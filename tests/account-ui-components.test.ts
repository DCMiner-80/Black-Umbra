import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DailyChallengesPanel } from '../src/app/DailyChallengesPanel';
import { AccountSecurity } from '../src/app/AccountSecurity';
import { AccountRecovery } from '../src/app/AccountRecovery';
import type { DailyChallengeBoard } from '../shared/challenges';

const ROOT = process.cwd();

function read(file: string): string {
  return fs.readFileSync(path.join(ROOT, file), 'utf8');
}

describe('DailyChallengesPanel component', () => {
  const src = read('src/app/DailyChallengesPanel.tsx');

  it('exports the component and its props, and imports the shared board type', () => {
    expect(src).toContain('export interface DailyChallengesPanelProps');
    expect(src).toContain('export function DailyChallengesPanel');
    expect(src).toContain("import type { DailyChallengeBoard } from '../../shared/challenges'");
    expect(src).toContain("import '../styles/challenges.css'");
  });

  it('has the daily orders header, rows, progress and completed state', () => {
    expect(src).toContain('DAILY ORDERS');
    expect(src).toContain("TODAY'S CHALLENGES");
    expect(src).toContain('Resets at 00:00 UTC');
    expect(src).toContain("aria-label=\"Daily challenges\"");
    expect(src).toContain('daily-challenges-panel');
    expect(src).toContain('is-compact');
    expect(src).toContain('daily-challenge-row');
    expect(src).toContain('data-completed');
    expect(src).toContain('role="progressbar"');
    expect(src).toContain('COMPLETED');
    expect(src).toContain('+');
    expect(src).toContain('XP');
  });

  it('shows the signed-out prompt and open rankings button', () => {
    expect(src).toContain('Sign in under RANKINGS to track daily orders.');
    expect(src).toContain('OPEN RANKINGS');
    expect(src).toContain('onOpenAccount');
  });

  it('has neutral empty states for signed-in players instead of a sign-in prompt', () => {
    expect(src).toContain('signedIn?: boolean');
    expect(src).toContain('Daily orders load when ONLINE.');
    expect(src).toContain('Daily orders are not available from this server.');
    expect(src).toContain("data-signed-in={signedIn ? 'true' : 'false'}");
  });
});

describe('AccountSecurity component', () => {
  const src = read('src/app/AccountSecurity.tsx');

  it('exports the component and its props', () => {
    expect(src).toContain('export interface AccountSecurityProps');
    expect(src).toContain('export function AccountSecurity');
    expect(src).toContain("import '../styles/security.css'");
  });

  it('contains the passphrase change form and labels', () => {
    expect(src).toContain('ACCOUNT SECURITY');
    expect(src).toContain('PASSPHRASE &amp; RECOVERY');
    expect(src).toContain('security-passphrase-form');
    expect(src).toContain('CHANGE PASSPHRASE');
    expect(src).toContain('CHANGING…');
    expect(src).toContain('Passphrase changed. Other devices are signed out.');
    expect(src).toContain('validateAccountPassphrase');
    expect(src).toContain('onChangePassphrase');
  });

  it('contains the recovery codes block with one-time display and copy', () => {
    expect(src).toContain('RECOVERY CODES');
    expect(src).toContain('Use a one-time code to set a new passphrase if you forget it. Each code works once.');
    expect(src).toContain('codes remaining');
    expect(src).toContain('GENERATE RECOVERY CODES');
    expect(src).toContain('NEW RECOVERY CODES');
    expect(src).toContain('recovery-code-list');
    expect(src).toContain('Save these codes now. They will not be shown again. New codes replace the old codes.');
    expect(src).toContain('COPY CODES');
    expect(src).toContain('Could not copy. Select the codes and copy them manually.');
    expect(src).toContain('I SAVED THESE CODES');
    expect(src).toContain('onGenerateRecoveryCodes');
    expect(src).toContain('recoveryCodesRemaining');
  });

  it('asks for the current passphrase and confirms replacing existing codes', () => {
    expect(src).toContain('onGenerateRecoveryCodes: (currentPassphrase: string)');
    expect(src).toContain('codes-current-passphrase');
    expect(src).toContain("autoComplete=\"current-password\"");
    expect(src).toContain("Enter your current passphrase.");
    expect(src).toContain('recovery-confirm');
    expect(src).toContain('Replace all saved codes? Old codes stop working.');
    expect(src).toContain('YES, REPLACE CODES');
    expect(src).toContain('recovery-confirm-yes');
    expect(src).toContain('recovery-confirm-cancel');
    expect(src).toContain('CANCEL');
    expect(src).toContain('Save or dismiss these codes before generating new ones.');
    expect(src).toContain('onBusyChange');
    expect(src).toContain('const busy = passBusy || codesBusy');
  });
});

describe('AccountRecovery component', () => {
  const src = read('src/app/AccountRecovery.tsx');

  it('exports the submission shape, props and component', () => {
    expect(src).toContain('export interface AccountRecoverySubmission');
    expect(src).toContain('export interface AccountRecoveryProps');
    expect(src).toContain('export function AccountRecovery');
    expect(src).toContain("import '../styles/security.css'");
  });

  it('has the four inputs, validation and recover button', () => {
    expect(src).toContain('account-recover-form');
    expect(src).toContain('autoComplete="username"');
    expect(src).toContain('autoComplete="one-time-code"');
    expect(src).toContain('RC-XXXX-XXXX-XXXX');
    expect(src).toContain('autoComplete="new-password"');
    expect(src).toContain('validateAccountName');
    expect(src).toContain('validateAccountPassphrase');
    expect(src).toContain('RECOVER ACCOUNT');
    expect(src).toContain('RECOVERING…');
    expect(src).toContain('No email needed. Enter one of your saved one-time recovery codes and choose a new passphrase.');
    expect(src).toContain('onSubmit');
    expect(src).toContain('role="alert"');
  });
});

describe('component render smoke', () => {
  const board: DailyChallengeBoard = {
    day: '2026-12-29',
    resetsAt: 1,
    completedCount: 1,
    totalRewardXp: 450,
    earnedRewardXp: 250,
    challenges: [
      { id: 'a', title: 'KILL 10', detail: 'Get 10 kills.', metric: 'kills', target: 10, progress: 10, rewardXp: 250, completed: true },
      { id: 'b', title: 'FINISH 2', detail: 'Finish 2 matches.', metric: 'matches', target: 2, progress: 1, rewardXp: 200, completed: false },
    ],
  };

  it('renders the daily board and the signed-out prompt', () => {
    const signedIn = renderToStaticMarkup(
      createElement(DailyChallengesPanel, { board, onOpenAccount: () => {} }),
    );
    expect(signedIn).toContain('DAILY ORDERS');
    expect(signedIn).toContain('1 / 2 DONE');
    expect(signedIn).toContain('Resets at 00:00 UTC');
    expect(signedIn).toContain('data-completed="true"');
    expect(signedIn).toContain('data-completed="false"');
    expect(signedIn).toContain('COMPLETED');
    expect(signedIn).toContain('+250 XP');
    expect(signedIn).toContain('10 / 10');
    expect(signedIn).toContain('1 / 2');

    const signedOut = renderToStaticMarkup(
      createElement(DailyChallengesPanel, { compact: true, onOpenAccount: () => {} }),
    );
    expect(signedOut).toContain('Sign in under RANKINGS to track daily orders.');
    expect(signedOut).toContain('OPEN RANKINGS');
    expect(renderToStaticMarkup(createElement(DailyChallengesPanel, { compact: true }))).toBe('');

    const signedInOffline = renderToStaticMarkup(
      createElement(DailyChallengesPanel, { compact: true, signedIn: true, connected: false }),
    );
    expect(signedInOffline).toContain('Daily orders load when ONLINE.');
    expect(signedInOffline).not.toContain('Sign in under RANKINGS');
    expect(signedInOffline).not.toContain('OPEN RANKINGS');

    const signedInOldServer = renderToStaticMarkup(
      createElement(DailyChallengesPanel, { signedIn: true, connected: true, onOpenAccount: () => {} }),
    );
    expect(signedInOldServer).toContain('Daily orders are not available from this server.');
    expect(signedInOldServer).not.toContain('Sign in under RANKINGS');
    expect(signedInOldServer).not.toContain('OPEN RANKINGS');
  });

  it('renders the security and recovery forms', () => {
    const security = renderToStaticMarkup(
      createElement(AccountSecurity, {
        connected: true,
        recoveryCodesRemaining: 3,
        onChangePassphrase: async () => ({ ok: true }),
        onGenerateRecoveryCodes: async () => ({ ok: true, codes: [] }),
      }),
    );
    expect(security).toContain('ACCOUNT SECURITY');
    expect(security).toContain('CHANGE PASSPHRASE');
    expect(security).toContain('3 of 8 codes remaining');
    expect(security).toContain('NEW RECOVERY CODES');
    expect(security).toContain('codes-current-passphrase');
    expect(security).toContain('Confirm with your passphrase');

    const recovery = renderToStaticMarkup(
      createElement(AccountRecovery, { connected: true, onSubmit: () => {} }),
    );
    expect(recovery).toContain('RC-XXXX-XXXX-XXXX');
    expect(recovery).toContain('RECOVER ACCOUNT');
    expect(recovery).toContain('No email needed.');
  });
});

describe('new CSS files', () => {
  it('uses existing theme variables and phone-friendly layouts', () => {
    const challenges = read('src/styles/challenges.css');
    const security = read('src/styles/security.css');
    expect(challenges).toContain('.daily-challenges-panel');
    expect(challenges).toContain('.daily-challenge-row.is-complete');
    expect(challenges).toContain('var(--accent)');
    expect(challenges).toContain('@media (max-width: 640px)');
    expect(security).toContain('.account-security');
    expect(security).toContain('.recovery-code-list');
    expect(security).toContain('var(--panel-soft)');
    expect(security).toContain('@media (max-width: 640px)');
  });
});
