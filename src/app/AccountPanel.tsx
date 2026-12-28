import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CloudUpload,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Trophy,
  UserPlus,
} from 'lucide-react';
import type { AccountView, ClientMessage, LeaderboardEntry, PlayerProfile, ServerMessage } from '../../shared/types';
import type { CareerData } from './progression';
import { getProgress } from './progression';
import {
  formatLeaderboardXp,
  newRequestId,
  readAccountToken,
  validateAccountName,
  validateAccountPassphrase,
  writeAccountToken,
} from './account';
import { Modal } from './ui';
import '../styles/account.css';

export interface AccountPanelProps {
  open: boolean;
  onClose: () => void;
  connected: boolean;
  profile: PlayerProfile;
  career: CareerData;
  cloudCode?: string;
  /** Current portable BU-BACKUP-1 code, uploaded on register and sync. */
  exportBackup?: () => string;
  /** Sends a message to the game server and resolves with the matching server reply. */
  request: (message: ClientMessage) => Promise<ServerMessage>;
  /** Restores local progress from a cloud recovery code after sign-in. */
  onRestoreCloudCode: (code: string) => Promise<{ ok: boolean; message?: string }>;
  /** Keeps the app's cloud recovery code in step with the account's linked code. */
  onCloudCodeChange?: (code: string) => void;
  pushToast?: (message: string, kind?: 'info' | 'error' | 'success') => void;
}

type AuthMode = 'signin' | 'register';
type BusyKind = 'signin' | 'register' | 'sync' | 'logout' | null;

function errorMessageOf(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export function AccountPanel({
  open,
  onClose,
  connected,
  profile,
  career,
  cloudCode,
  exportBackup,
  request,
  onRestoreCloudCode,
  onCloudCodeChange,
  pushToast,
}: AccountPanelProps) {
  const [mode, setMode] = useState<AuthMode>('signin');
  const [name, setName] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState<BusyKind>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [token, setToken] = useState('');
  const [account, setAccount] = useState<AccountView | null>(null);
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [boardLoading, setBoardLoading] = useState(false);
  const [boardLoaded, setBoardLoaded] = useState(false);
  const [boardError, setBoardError] = useState('');

  const requestRef = useRef(request);
  requestRef.current = request;
  const exportBackupRef = useRef(exportBackup);
  exportBackupRef.current = exportBackup;
  const restoreRef = useRef(onRestoreCloudCode);
  restoreRef.current = onRestoreCloudCode;
  const cloudCodeChangeRef = useRef(onCloudCodeChange);
  cloudCodeChangeRef.current = onCloudCodeChange;
  const pushToastRef = useRef(pushToast);
  pushToastRef.current = pushToast;
  const careerRef = useRef(career);
  careerRef.current = career;
  const cloudCodeRef = useRef(cloudCode);
  cloudCodeRef.current = cloudCode;

  const loadLeaderboard = useCallback(async (): Promise<void> => {
    setBoardLoading(true);
    setBoardError('');
    try {
      const res = await requestRef.current({ type: 'leaderboardGet', requestId: newRequestId('board') });
      if (res.type === 'leaderboard') {
        setEntries(res.entries);
        setBoardLoaded(true);
      } else if (res.type === 'error') {
        setBoardError(res.message || 'Could not load the leaderboard.');
      }
    } catch (err) {
      setBoardError(errorMessageOf(err, 'Could not load the leaderboard.'));
    } finally {
      setBoardLoading(false);
    }
  }, []);

  // On open: load the public leaderboard and verify a saved session token.
  useEffect(() => {
    if (!open) return;
    setError('');
    setNotice('');
    setBoardError('');
    setEntries([]);
    setBoardLoaded(false);
    const savedToken = readAccountToken();
    setToken(savedToken);
    if (!connected) return;
    let cancelled = false;
    void (async () => {
      await loadLeaderboard();
      if (!savedToken || cancelled) return;
      try {
        const res = await requestRef.current({ type: 'accountMe', requestId: newRequestId('me'), token: savedToken });
        if (cancelled) return;
        if (res.type === 'accountState' && res.ok && res.account) {
          setAccount(res.account);
          setToken(savedToken);
          if (res.account.cloudCode) {
            cloudCodeRef.current = res.account.cloudCode;
            cloudCodeChangeRef.current?.(res.account.cloudCode);
          }
          if (res.leaderboard) {
            setEntries(res.leaderboard);
            setBoardLoaded(true);
          }
        } else if (res.type === 'accountState' && !res.ok) {
          writeAccountToken(null);
          setToken('');
          setAccount(null);
        }
      } catch {
        if (!cancelled) setError('Could not reach the account server. Check your connection and try again.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, connected, loadLeaderboard]);

  if (!open) return null;

  const submitAuth = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const nameError = validateAccountName(name);
    if (nameError) {
      setError(nameError);
      return;
    }
    const passError = validateAccountPassphrase(passphrase);
    if (passError) {
      setError(passError);
      return;
    }
    if (!connected) {
      setError('Not connected to the game server yet. Wait for ONLINE and try again.');
      return;
    }
    const currentMode = mode;
    setBusy(currentMode);
    setError('');
    setNotice('');
    const requestId = newRequestId(currentMode === 'register' ? 'register' : 'login');
    try {
      let message: ClientMessage;
      if (currentMode === 'register') {
        let saveData: string | undefined;
        try {
          saveData = exportBackupRef.current?.();
        } catch {
          saveData = undefined;
        }
        message = {
          type: 'accountRegister',
          requestId,
          name: name.replace(/\s+/g, ' ').trim(),
          passphrase,
          career: careerRef.current,
          ...(cloudCodeRef.current ? { cloudCode: cloudCodeRef.current } : {}),
          ...(saveData ? { saveData } : {}),
        };
      } else {
        message = {
          type: 'accountLogin',
          requestId,
          name: name.replace(/\s+/g, ' ').trim(),
          passphrase,
        };
      }
      const res = await requestRef.current(message);
      if (res.type === 'error') {
        setError(res.message || (currentMode === 'register' ? 'Could not create the account.' : 'Sign in failed.'));
        return;
      }
      if (res.type !== 'accountState' || res.requestId !== requestId) {
        throw new Error('Unexpected account response. Try again.');
      }
      if (!res.ok) {
        setError(res.message || (currentMode === 'register' ? 'Could not create the account.' : 'Sign in failed.'));
        return;
      }
      if (res.token) {
        writeAccountToken(res.token);
        setToken(res.token);
      }
      if (res.account) {
        setAccount(res.account);
        if (res.account.cloudCode) {
          cloudCodeRef.current = res.account.cloudCode;
          cloudCodeChangeRef.current?.(res.account.cloudCode);
        }
      }
      if (res.leaderboard) {
        setEntries(res.leaderboard);
        setBoardLoaded(true);
      }
      setPassphrase('');
      const displayName = res.account?.name ?? name.trim();
      const base = currentMode === 'register' ? `Account created for ${displayName}.` : `Signed in as ${displayName}.`;
      let restored = false;
      const linkedCode = res.account?.cloudCode;
      if (linkedCode) {
        try {
          const restoreResult = await restoreRef.current(linkedCode);
          restored = restoreResult.ok;
        } catch {
          restored = false;
        }
      }
      const noticeText = restored
        ? `${base} Cloud progress restored.`
        : res.message
          ? `${base} ${res.message}`
          : currentMode === 'register'
            ? `${base} Career points update after each match you finish while signed in; SYNC PROGRESS uploads your cloud save.`
            : `${base} Career points update after each match you finish while signed in.`;
      setNotice(noticeText);
      pushToastRef.current?.(restored ? `${base} Cloud progress restored.` : base, 'success');
      void loadLeaderboard();
    } catch (err) {
      setError(errorMessageOf(err, 'Account request failed. Try again.'));
    } finally {
      setBusy(null);
    }
  };

  const syncProgress = async () => {
    if (busy || !token) return;
    if (!connected) {
      setError('Not connected to the game server yet. Wait for ONLINE and try again.');
      return;
    }
    setBusy('sync');
    setError('');
    setNotice('');
    let saveData: string | undefined;
    try {
      saveData = exportBackupRef.current?.();
    } catch {
      saveData = undefined;
    }
    const requestId = newRequestId('sync');
    // Prefer the account's own linked recovery code so a sync never creates a
    // second cloud save that the account does not point at.
    const codeForSync = account?.cloudCode ?? cloudCodeRef.current;
    try {
      const res = await requestRef.current({
        type: 'accountSync',
        requestId,
        token,
        career: careerRef.current,
        ...(codeForSync ? { cloudCode: codeForSync } : {}),
        ...(saveData ? { saveData } : {}),
      });
      if (res.type === 'error') {
        setError(res.message || 'Could not sync progress.');
        return;
      }
      if (res.type !== 'accountState' || res.requestId !== requestId) {
        throw new Error('Unexpected account response. Try again.');
      }
      if (!res.ok) {
        if (/session expired/i.test(res.message ?? '')) {
          writeAccountToken(null);
          setToken('');
          setAccount(null);
        }
        setError(res.message || 'Could not sync progress.');
        return;
      }
      if (res.token) {
        writeAccountToken(res.token);
        setToken(res.token);
      }
      if (res.account) {
        setAccount(res.account);
        if (res.account.cloudCode) {
          cloudCodeRef.current = res.account.cloudCode;
          cloudCodeChangeRef.current?.(res.account.cloudCode);
        }
      }
      if (res.leaderboard) {
        setEntries(res.leaderboard);
        setBoardLoaded(true);
      }
      const warning = Boolean(res.message && /could not/i.test(res.message));
      const text = res.message || 'Cloud save and account refreshed. Career points update after each match you finish while signed in.';
      setNotice(text);
      pushToastRef.current?.(text, warning ? 'error' : 'success');
    } catch (err) {
      setError(errorMessageOf(err, 'Could not sync progress. Try again.'));
    } finally {
      setBusy(null);
    }
  };

  const signOut = async () => {
    if (busy) return;
    setBusy('logout');
    setError('');
    setNotice('');
    const currentToken = token;
    try {
      if (currentToken && connected) {
        try {
          await requestRef.current({ type: 'accountLogout', requestId: newRequestId('logout'), token: currentToken });
        } catch {
          // Signing out locally still works if the socket dropped.
        }
      }
      writeAccountToken(null);
      setToken('');
      setAccount(null);
      setPassphrase('');
      setMode('signin');
      setError('');
      setNotice('Signed out. Your local progress stays on this device.');
      pushToastRef.current?.('Signed out of cloud account.', 'info');
    } finally {
      setBusy(null);
    }
  };

  const refreshLeaderboard = () => {
    if (boardLoading || !connected) return;
    void loadLeaderboard();
  };

  const signedIn = Boolean(account && token);
  const localProgress = getProgress(career.xp);
  const accountProgress = account ? getProgress(account.career.xp) : null;
  const authBusy = busy === 'signin' || busy === 'register';
  const ownName = signedIn && account ? account.name.toLowerCase() : '';

  return (
    <Modal
      title="Operator Account"
      eyebrow="CLOUD CAREER // LEADERBOARD"
      onClose={onClose}
      size="lg"
      footer={
        <button type="button" className="btn btn-ghost" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="account-panel" data-account-state={signedIn ? 'signed-in' : 'signed-out'}>
        {!connected ? (
          <p className="account-banner account-banner--warn" role="status">
            <AlertTriangle size={14} aria-hidden="true" /> Not connected to the game server yet. Sign in and sync unlock when the link is ONLINE.
          </p>
        ) : null}

        {signedIn && account ? (
          <section className="account-card" aria-label="Signed in account">
            <div className="account-card-main">
              <span className="account-card-icon" aria-hidden="true">
                <ShieldCheck size={22} />
              </span>
              <div className="account-card-copy">
                <div className="eyebrow">CLOUD OPERATOR</div>
                <h3>{account.name}</h3>
                <p>
                  {accountProgress?.rank ?? localProgress.rank} · LEVEL {accountProgress?.level ?? localProgress.level} ·{' '}
                  {account.career.xp.toLocaleString('en-US')} XP
                </p>
              </div>
            </div>
            <div className="account-card-meta">
              <span>
                LOCAL CAREER: {localProgress.rank} · LVL {localProgress.level}
              </span>
              <span>
                {account.cloudCode ? (
                  <>
                    CLOUD SAVE LINKED: <b>{account.cloudCode}</b>
                  </>
                ) : (
                  'NO CLOUD SAVE LINKED YET'
                )}
              </span>
            </div>
            <div className="account-actions">
              <button
                type="button"
                className="btn btn-primary btn-sm account-sync"
                onClick={() => void syncProgress()}
                disabled={!connected || busy !== null}
              >
                {busy === 'sync' ? <Loader2 size={14} className="account-spin" aria-hidden="true" /> : <CloudUpload size={14} aria-hidden="true" />}
                {busy === 'sync' ? 'SYNCING…' : 'SYNC CLOUD SAVE'}
              </button>
              <button type="button" className="btn btn-ghost btn-sm account-signout" onClick={() => void signOut()} disabled={busy !== null}>
                {busy === 'logout' ? <Loader2 size={14} className="account-spin" aria-hidden="true" /> : <LogOut size={14} aria-hidden="true" />}
                SIGN OUT
              </button>
            </div>
          </section>
        ) : (
          <section className="account-auth" aria-label="Account sign in">
            <div className="account-tabs" role="tablist" aria-label="Account options">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'signin'}
                className={`account-tab${mode === 'signin' ? ' is-active' : ''}`}
                onClick={() => {
                  setMode('signin');
                  setError('');
                  setNotice('');
                }}
              >
                <LogIn size={14} aria-hidden="true" /> SIGN IN
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                className={`account-tab${mode === 'register' ? ' is-active' : ''}`}
                onClick={() => {
                  setMode('register');
                  setError('');
                  setNotice('');
                }}
              >
                <UserPlus size={14} aria-hidden="true" /> CREATE ACCOUNT
              </button>
            </div>
            <p className="account-note">
              An optional callsign and passphrase keep your cloud save and leaderboard spot. There is no email. Leaderboard career points start at zero and update from matches you finish while signed in. Local play works without an account.
            </p>
            <form className="account-form" onSubmit={submitAuth}>
              <label className="field">
                <span className="field-label">Callsign</span>
                <input
                  className="text-input"
                  type="text"
                  value={name}
                  maxLength={16}
                  autoComplete="username"
                  spellCheck={false}
                  autoCapitalize="none"
                  placeholder={profile.name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setError('');
                  }}
                />
              </label>
              <label className="field">
                <span className="field-label">Passphrase</span>
                <input
                  className="text-input"
                  type="password"
                  value={passphrase}
                  maxLength={64}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  placeholder={mode === 'register' ? '6-64 characters' : 'Your passphrase'}
                  onChange={(e) => {
                    setPassphrase(e.target.value);
                    setError('');
                  }}
                />
              </label>
              <button type="submit" className="btn btn-primary btn-block account-submit" disabled={!connected || busy !== null}>
                {authBusy ? <Loader2 size={15} className="account-spin" aria-hidden="true" /> : mode === 'register' ? <UserPlus size={15} aria-hidden="true" /> : <LogIn size={15} aria-hidden="true" />}
                {busy === 'register' ? 'CREATING ACCOUNT…' : busy === 'signin' ? 'SIGNING IN…' : mode === 'register' ? 'CREATE ACCOUNT' : 'SIGN IN'}
              </button>
              <p className="account-hint">
                {mode === 'register'
                  ? 'Your callsign is public on the leaderboard. Keep your passphrase private; it cannot be reset.'
                  : 'Sign in on another device to restore your cloud save, then finish a match while signed in to add leaderboard points.'}
              </p>
            </form>
          </section>
        )}

        {error ? (
          <p className="account-error" role="alert">
            <AlertTriangle size={14} aria-hidden="true" /> {error}
          </p>
        ) : null}
        {notice ? (
          <p className="account-notice" role="status">
            {notice}
          </p>
        ) : null}

        <section className="leaderboard-section" aria-label="Global leaderboard">
          <div className="leaderboard-head">
            <div>
              <div className="eyebrow">GLOBAL RANKINGS</div>
              <h3>
                <Trophy size={16} aria-hidden="true" /> TOP OPERATORS
              </h3>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm leaderboard-refresh"
              onClick={refreshLeaderboard}
              disabled={boardLoading || !connected}
              aria-label="Refresh leaderboard"
            >
              <RefreshCw size={14} className={boardLoading ? 'account-spin' : undefined} aria-hidden="true" />
              {boardLoading ? 'LOADING…' : 'REFRESH'}
            </button>
          </div>
          {boardError ? (
            <p className="account-error" role="alert">
              <AlertTriangle size={14} aria-hidden="true" /> {boardError}
            </p>
          ) : null}
          {!boardLoaded && boardLoading ? <p className="leaderboard-empty">Loading leaderboard…</p> : null}
          {boardLoaded && entries.length === 0 ? (
            <p className="leaderboard-empty">No ranked operators yet. Create an account and finish a match while signed in.</p>
          ) : null}
          {entries.length > 0 ? (
            <div className="leaderboard-list" role="table" aria-label="Global leaderboard">
              <div className="leaderboard-row leaderboard-row--head" role="row">
                <span className="leaderboard-rank">#</span>
                <span className="leaderboard-name">CALLSIGN</span>
                <span className="leaderboard-rank-name">RANK</span>
                <span className="leaderboard-xp">XP</span>
                <span className="leaderboard-wins">WINS</span>
                <span className="leaderboard-kills">KILLS</span>
              </div>
              {entries.map((entry) => {
                const isMe = ownName !== '' && entry.name.toLowerCase() === ownName;
                return (
                  <div
                    key={`${entry.rank}-${entry.name}`}
                    className={`leaderboard-row${isMe ? ' is-me' : ''}`}
                    role="row"
                    data-rank={entry.rank}
                  >
                    <span className="leaderboard-rank">{entry.rank}</span>
                    <span className="leaderboard-name">
                      {entry.name}
                      {isMe ? <em className="leaderboard-you">YOU</em> : null}
                    </span>
                    <span className="leaderboard-rank-name">
                      {entry.rankName} · LVL {entry.level}
                    </span>
                    <span className="leaderboard-xp">{formatLeaderboardXp(entry)}</span>
                    <span className="leaderboard-wins">{entry.wins}</span>
                    <span className="leaderboard-kills">{entry.kills}</span>
                  </div>
                );
              })}
            </div>
          ) : null}
        </section>
      </div>
    </Modal>
  );
}

export default AccountPanel;
