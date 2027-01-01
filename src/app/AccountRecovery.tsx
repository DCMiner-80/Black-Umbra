import { useState, type FormEvent } from 'react';
import { AlertTriangle, LifeBuoy, Loader2 } from 'lucide-react';
import { validateAccountName, validateAccountPassphrase } from './account';
import '../styles/security.css';

export interface AccountRecoverySubmission {
  name: string;
  recoveryCode: string;
  newPassphrase: string;
}

export interface AccountRecoveryProps {
  connected: boolean;
  busy?: boolean;
  onSubmit: (args: AccountRecoverySubmission) => void;
}

export function AccountRecovery({ connected, busy = false, onSubmit }: AccountRecoveryProps) {
  const [name, setName] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [newPassphrase, setNewPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [error, setError] = useState('');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const nameError = validateAccountName(name);
    if (nameError) {
      setError(nameError);
      return;
    }
    if (!recoveryCode.trim()) {
      setError('Enter a recovery code.');
      return;
    }
    const passError = validateAccountPassphrase(newPassphrase);
    if (passError) {
      setError(passError);
      return;
    }
    if (newPassphrase !== confirmPassphrase) {
      setError('New passphrases do not match.');
      return;
    }
    if (!connected) {
      setError('Not connected to the game server yet. Wait for ONLINE and try again.');
      return;
    }
    setError('');
    onSubmit({
      name: name.replace(/\s+/g, ' ').trim(),
      recoveryCode: recoveryCode.trim(),
      newPassphrase,
    });
  };

  return (
    <form className="account-form account-recover-form" onSubmit={submit} noValidate aria-label="Recover account">
      <p className="account-hint">
        No email needed. Enter one of your saved one-time recovery codes and choose a new passphrase.
      </p>
      <label className="field">
        <span className="field-label">Callsign</span>
        <input
          className="text-input"
          type="text"
          name="recover-name"
          value={name}
          maxLength={16}
          autoComplete="username"
          spellCheck={false}
          autoCapitalize="none"
          placeholder="Your callsign"
          onChange={(e) => {
            setName(e.target.value);
            setError('');
          }}
        />
      </label>
      <label className="field">
        <span className="field-label">Recovery code</span>
        <input
          className="text-input"
          type="text"
          name="recover-code"
          value={recoveryCode}
          maxLength={24}
          autoComplete="one-time-code"
          spellCheck={false}
          autoCapitalize="characters"
          placeholder="RC-XXXX-XXXX-XXXX"
          onChange={(e) => {
            setRecoveryCode(e.target.value);
            setError('');
          }}
        />
      </label>
      <label className="field">
        <span className="field-label">New passphrase</span>
        <input
          className="text-input"
          type="password"
          name="recover-new-passphrase"
          value={newPassphrase}
          maxLength={64}
          autoComplete="new-password"
          placeholder="6-64 characters"
          onChange={(e) => {
            setNewPassphrase(e.target.value);
            setError('');
          }}
        />
      </label>
      <label className="field">
        <span className="field-label">Confirm new passphrase</span>
        <input
          className="text-input"
          type="password"
          name="recover-confirm-passphrase"
          value={confirmPassphrase}
          maxLength={64}
          autoComplete="new-password"
          placeholder="Repeat new passphrase"
          onChange={(e) => {
            setConfirmPassphrase(e.target.value);
            setError('');
          }}
        />
      </label>
      {error ? (
        <p className="account-error" role="alert">
          <AlertTriangle size={14} aria-hidden="true" /> {error}
        </p>
      ) : null}
      <button
        type="submit"
        className="btn btn-primary btn-block account-submit account-recover-submit"
        disabled={!connected || busy}
      >
        {busy ? (
          <Loader2 size={15} className="account-spin" aria-hidden="true" />
        ) : (
          <LifeBuoy size={15} aria-hidden="true" />
        )}
        {busy ? 'RECOVERING…' : 'RECOVER ACCOUNT'}
      </button>
      <p className="account-hint">
        Your passphrase changes right away and other signed-in devices are signed out. Each recovery code works once.
      </p>
    </form>
  );
}

export default AccountRecovery;
