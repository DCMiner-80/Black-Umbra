import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  LifeBuoy,
  Loader2,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { validateAccountPassphrase } from './account';
import { copyText } from './ui';
import '../styles/security.css';

export interface AccountSecurityProps {
  connected: boolean;
  recoveryCodesRemaining: number;
  onChangePassphrase: (currentPassphrase: string, newPassphrase: string) => Promise<{ ok: boolean; message?: string }>;
  onGenerateRecoveryCodes: (currentPassphrase: string) => Promise<{ ok: boolean; codes?: string[]; message?: string }>;
  pushToast?: (message: string, kind?: 'info' | 'error' | 'success') => void;
  onBusyChange?: (busy: boolean) => void;
}

function errorMessageOf(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export function AccountSecurity({
  connected,
  recoveryCodesRemaining,
  onChangePassphrase,
  onGenerateRecoveryCodes,
  pushToast,
  onBusyChange,
}: AccountSecurityProps) {
  const [currentPassphrase, setCurrentPassphrase] = useState('');
  const [newPassphrase, setNewPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [passBusy, setPassBusy] = useState(false);
  const [passError, setPassError] = useState('');
  const [passNotice, setPassNotice] = useState('');

  const [codes, setCodes] = useState<string[] | null>(null);
  const [codesPassphrase, setCodesPassphrase] = useState('');
  const [codesBusy, setCodesBusy] = useState(false);
  const [codesError, setCodesError] = useState('');
  const [codesNotice, setCodesNotice] = useState('');
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [copied, setCopied] = useState(false);

  const remaining = Math.max(0, Math.floor(Number.isFinite(recoveryCodesRemaining) ? recoveryCodesRemaining : 0));
  const busy = passBusy || codesBusy;

  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;
  useEffect(() => {
    onBusyChangeRef.current?.(busy);
    return () => {
      if (busy) onBusyChangeRef.current?.(false);
    };
  }, [busy]);

  const submitPassphrase = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setPassError('');
    setPassNotice('');
    if (!currentPassphrase) {
      setPassError('Enter your current passphrase.');
      return;
    }
    const nextError = validateAccountPassphrase(newPassphrase);
    if (nextError) {
      setPassError(nextError);
      return;
    }
    if (newPassphrase !== confirmPassphrase) {
      setPassError('New passphrases do not match.');
      return;
    }
    if (!connected) {
      setPassError('Not connected to the game server yet. Wait for ONLINE and try again.');
      return;
    }
    setPassBusy(true);
    try {
      const res = await onChangePassphrase(currentPassphrase, newPassphrase);
      if (!res.ok) {
        setPassError(res.message || 'Could not change the passphrase.');
        return;
      }
      setCurrentPassphrase('');
      setNewPassphrase('');
      setConfirmPassphrase('');
      setPassNotice('Passphrase changed. Other devices are signed out.');
      pushToast?.('Passphrase changed. Other devices are signed out.', 'success');
    } catch (err) {
      setPassError(errorMessageOf(err, 'Could not change the passphrase. Try again.'));
    } finally {
      setPassBusy(false);
    }
  };

  const startGenerateCodes = async () => {
    if (busy || codes) return;
    setCodesError('');
    setCodesNotice('');
    setCopied(false);
    if (!codesPassphrase) {
      setCodesError('Enter your current passphrase.');
      return;
    }
    if (!connected) {
      setCodesError('Not connected to the game server yet. Wait for ONLINE and try again.');
      return;
    }
    if (remaining > 0 && !confirmReplace) {
      setConfirmReplace(true);
      return;
    }
    setConfirmReplace(false);
    setCodesBusy(true);
    try {
      const res = await onGenerateRecoveryCodes(codesPassphrase);
      if (!res.ok || !res.codes || res.codes.length === 0) {
        setCodesError(res.message || 'Could not generate recovery codes.');
        return;
      }
      setCodes(res.codes);
      setCodesPassphrase('');
      setCodesNotice(res.message || 'New recovery codes generated. Old codes no longer work.');
      pushToast?.('New recovery codes generated. Save them now.', 'success');
    } catch (err) {
      setCodesError(errorMessageOf(err, 'Could not generate recovery codes. Try again.'));
    } finally {
      setCodesBusy(false);
    }
  };

  const copyCodes = async () => {
    if (!codes || codes.length === 0) return;
    const ok = await copyText(codes.join('\n'));
    if (ok) {
      setCopied(true);
      setCodesError('');
    } else {
      setCodesError('Could not copy. Select the codes and copy them manually.');
    }
  };

  return (
    <section className="account-security" aria-label="Account security">
      <div className="security-head">
        <div className="eyebrow">ACCOUNT SECURITY</div>
        <h3>
          <ShieldAlert size={16} aria-hidden="true" /> PASSPHRASE &amp; RECOVERY
        </h3>
      </div>
      <div className="security-grid">
        <div className="security-block security-passphrase-block">
          <h4>
            <KeyRound size={14} aria-hidden="true" /> CHANGE PASSPHRASE
          </h4>
          <p className="security-copy">Pick a new passphrase. Other devices signed in to this account are signed out.</p>
          <form
            className="security-form security-passphrase-form"
            onSubmit={(e) => {
              void submitPassphrase(e);
            }}
            noValidate
          >
            <label className="field">
              <span className="field-label">Current passphrase</span>
              <input
                className="text-input"
                type="password"
                name="current-passphrase"
                value={currentPassphrase}
                maxLength={64}
                autoComplete="current-password"
                placeholder="Current passphrase"
                disabled={!connected || busy}
                onChange={(e) => {
                  setCurrentPassphrase(e.target.value);
                  setPassError('');
                  setPassNotice('');
                }}
              />
            </label>
            <label className="field">
              <span className="field-label">New passphrase</span>
              <input
                className="text-input"
                type="password"
                name="new-passphrase"
                value={newPassphrase}
                maxLength={64}
                autoComplete="new-password"
                placeholder="6-64 characters"
                disabled={!connected || busy}
                onChange={(e) => {
                  setNewPassphrase(e.target.value);
                  setPassError('');
                  setPassNotice('');
                }}
              />
            </label>
            <label className="field">
              <span className="field-label">Confirm new passphrase</span>
              <input
                className="text-input"
                type="password"
                name="confirm-passphrase"
                value={confirmPassphrase}
                maxLength={64}
                autoComplete="new-password"
                placeholder="Repeat new passphrase"
                disabled={!connected || busy}
                onChange={(e) => {
                  setConfirmPassphrase(e.target.value);
                  setPassError('');
                  setPassNotice('');
                }}
              />
            </label>
            <div className="security-actions">
              <button
                type="submit"
                className="btn btn-primary btn-sm security-submit"
                disabled={!connected || busy}
              >
                {passBusy ? (
                  <Loader2 size={14} className="account-spin" aria-hidden="true" />
                ) : (
                  <KeyRound size={14} aria-hidden="true" />
                )}
                {passBusy ? 'CHANGING…' : 'CHANGE PASSPHRASE'}
              </button>
            </div>
            {passError ? (
              <p className="account-error" role="alert">
                <AlertTriangle size={14} aria-hidden="true" /> {passError}
              </p>
            ) : null}
            {passNotice ? (
              <p className="account-notice" role="status">
                {passNotice}
              </p>
            ) : null}
          </form>
        </div>

        <div className="recovery-codes">
          <h4>
            <LifeBuoy size={14} aria-hidden="true" /> RECOVERY CODES
          </h4>
          <p className="security-copy">
            Use a one-time code to set a new passphrase if you forget it. Each code works once.
          </p>
          <p className="recovery-remaining">{remaining} of 8 codes remaining</p>
          <div className="security-form">
            <label className="field">
              <span className="field-label">Current passphrase</span>
              <input
                className="text-input"
                type="password"
                name="codes-current-passphrase"
                value={codesPassphrase}
                maxLength={64}
                autoComplete="current-password"
                placeholder="Confirm with your passphrase"
                disabled={!connected || busy || codes !== null}
                onChange={(e) => {
                  setCodesPassphrase(e.target.value);
                  setCodesError('');
                  setCodesNotice('');
                  setConfirmReplace(false);
                }}
              />
            </label>
          </div>
          <div className="security-actions">
            <button
              type="button"
              className="btn btn-primary btn-sm recovery-generate"
              onClick={() => {
                void startGenerateCodes();
              }}
              disabled={!connected || busy || codes !== null || confirmReplace}
            >
              {codesBusy ? (
                <Loader2 size={14} className="account-spin" aria-hidden="true" />
              ) : (
                <RefreshCw size={14} aria-hidden="true" />
              )}
              {codesBusy ? 'GENERATING…' : remaining > 0 ? 'NEW RECOVERY CODES' : 'GENERATE RECOVERY CODES'}
            </button>
          </div>
          {codes !== null ? (
            <p className="security-copy">Save or dismiss these codes before generating new ones.</p>
          ) : null}
          {confirmReplace && remaining > 0 && codes === null ? (
            <div className="recovery-confirm recovery-code-box" role="alert">
              <p className="recovery-warning">Replace all saved codes? Old codes stop working.</p>
              <div className="security-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-sm recovery-confirm-yes"
                  onClick={() => {
                    void startGenerateCodes();
                  }}
                  disabled={!connected || busy}
                >
                  YES, REPLACE CODES
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm recovery-confirm-cancel"
                  onClick={() => {
                    setConfirmReplace(false);
                    setCodesError('');
                  }}
                  disabled={busy}
                >
                  CANCEL
                </button>
              </div>
            </div>
          ) : null}
          {codesError ? (
            <p className="account-error" role="alert">
              <AlertTriangle size={14} aria-hidden="true" /> {codesError}
            </p>
          ) : null}
          {codesNotice ? (
            <p className="account-notice" role="status">
              {codesNotice}
            </p>
          ) : null}
          {codes && codes.length > 0 ? (
            <div className="recovery-code-box" role="group" aria-label="New recovery codes">
              <ol className="recovery-code-list">
                {codes.map((code) => (
                  <li key={code}>
                    <code>{code}</code>
                  </li>
                ))}
              </ol>
              <p className="recovery-warning">
                Save these codes now. They will not be shown again. New codes replace the old codes.
              </p>
              <div className="security-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-sm recovery-copy"
                  onClick={() => {
                    void copyCodes();
                  }}
                  disabled={codesBusy}
                >
                  {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                  {copied ? 'COPIED' : 'COPY CODES'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm recovery-dismiss"
                  onClick={() => {
                    setCodes(null);
                    setCopied(false);
                  }}
                >
                  I SAVED THESE CODES
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

export default AccountSecurity;
