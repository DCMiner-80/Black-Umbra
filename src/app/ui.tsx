import { useEffect, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  CheckCircle2,
  CircleDot,
  Crosshair,
  Crown,
  Flag,
  Github,
  Info,
  Shield,
  X,
  Zap,
} from 'lucide-react';
import type { GameMode, Team } from '../../shared/types';
import {
  INFECTION_TEAM_COLORS,
  MODES,
  TEAM_COLORS,
  TEAM_NAMES,
} from '../../shared/weapons';
import { EMBLEM_NAMES, emblemSvg } from './emblemArt';
import type { ToastItem } from './types';

export function LogoMark({ size = 34 }: { size?: number }) {
  return (
    <svg
      className="logo-mark"
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="bu-logo-grad" x1="6" y1="4" x2="42" y2="44" gradientUnits="userSpaceOnUse">
          <stop stopColor="#7defff" />
          <stop offset="0.55" stopColor="#42c8f5" />
          <stop offset="1" stopColor="#ffb454" />
        </linearGradient>
      </defs>
      <path d="M24 3.5 41.8 13.8v20.4L24 44.5 6.2 34.2V13.8L24 3.5Z" stroke="url(#bu-logo-grad)" strokeWidth="2.4" />
      <path d="M24 11.5 34 17.3v11.4L24 34.5l-10-5.8V17.3l10-5.8Z" fill="rgba(98,232,255,0.08)" stroke="rgba(125,239,255,0.75)" strokeWidth="1.3" />
      <path d="M17 27.5c1.6-6.7 4.2-9.8 7-9.8s5.4 3.1 7 9.8" stroke="url(#bu-logo-grad)" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M24 19.5v10" stroke="#ffb454" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="24" cy="18.2" r="1.7" fill="#e9fbff" />
    </svg>
  );
}

export function DeveloperCredit() {
  return (
    <aside className="dev-credit" aria-label="Developer credit">
      <div className="dev-credit-copy">
        <p className="dev-credit-name">
          Created By Developer: <b>Doug Cimini</b>
        </p>
        <p className="dev-credit-alias">a.k.a. ~Z3r0~Divisi0n~3rr0r~</p>
        <div className="dev-credit-link">
          <a
            className="dev-credit-github"
            href="https://github.com/DCMiner-80"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Doug Cimini on GitHub"
            title="GitHub profile: DCMiner-80"
          >
            <Github size={20} aria-hidden="true" />
          </a>
          <a
            className="dev-credit-repo"
            href="https://github.com/DCMiner-80/Black-Umbra"
            target="_blank"
            rel="noopener noreferrer"
          >
            github.com/DCMiner-80/Black-Umbra
          </a>
        </div>
      </div>
    </aside>
  );
}

export function ModeGlyph({ mode, size = 20 }: { mode: GameMode; size?: number }) {
  const props = { size, strokeWidth: 1.9 } as const;
  switch (mode) {
    case 'slayer':
      return <Crosshair {...props} />;
    case 'oddball':
      return <CircleDot {...props} />;
    case 'ctf':
      return <Flag {...props} />;
    case 'koth':
      return <Crown {...props} />;
    case 'infection':
      return <Zap {...props} />;
    default:
      return <Crosshair {...props} />;
  }
}

export function modeLabel(mode: GameMode): string {
  return MODES[mode]?.name ?? mode;
}

export function teamName(team: Team, mode?: GameMode): string {
  if (mode === 'infection') return team === 'alpha' ? 'SURVIVORS' : 'INFECTED';
  return TEAM_NAMES[team];
}

export function teamColor(team: Team, mode?: GameMode): string {
  if (mode === 'infection') return INFECTION_TEAM_COLORS[team];
  return TEAM_COLORS[team];
}

export function TeamTag({ team, mode, small }: { team: Team; mode?: GameMode; small?: boolean }) {
  const color = teamColor(team, mode);
  return (
    <span
      className={`team-tag${small ? ' team-tag--sm' : ''}`}
      style={{ '--team-color': color } as CSSProperties}
    >
      <i />
      {teamName(team, mode)}
    </span>
  );
}

export function EmblemBadge({
  emblem,
  color,
  size = 42,
  className = '',
}: {
  emblem: string;
  color: string;
  size?: number;
  className?: string;
}) {
  const name = EMBLEM_NAMES[emblem] ?? 'Operator emblem';
  return (
    <span
      className={`emblem-badge ${className}`.trim()}
      style={
        {
          width: size,
          height: size,
          '--emblem-color': color,
        } as CSSProperties
      }
      role="img"
      aria-label={`${name} emblem`}
      title={name}
    >
      <span
        className="emblem-badge-art"
        aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: emblemSvg(emblem, 'emblem-art emblem-badge-svg') }}
      />
    </span>
  );
}

export function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

export function formatGoal(mode: GameMode): string {
  switch (mode) {
    case 'ctf':
      return 'CAPTURES';
    case 'oddball':
    case 'koth':
      return 'POINTS';
    case 'infection':
      return 'SURVIVORS';
    default:
      return 'KILLS';
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path (for denied permissions or plain HTTP).
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

// ---------- Controls ----------

export function Toggle({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  return (
    <label className={`toggle-row${disabled ? ' is-disabled' : ''}`}>
      <span className="toggle-copy">
        <span className="toggle-label">{label}</span>
        {hint ? <span className="toggle-hint">{hint}</span> : null}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        className={`toggle${checked ? ' is-on' : ''}`}
        onClick={() => onChange(!checked)}
      >
        <span className="toggle-knob" />
      </button>
    </label>
  );
}

export function RangeField({
  label,
  value,
  min,
  max,
  step = 1,
  display,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  display: string;
  onChange: (next: number) => void;
}) {
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min || 1)) * 100));
  return (
    <label className="range-field">
      <span className="range-head">
        <span>{label}</span>
        <b>{display}</b>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ '--range-pct': `${pct}%` } as CSSProperties}
      />
    </label>
  );
}

// ---------- Modal ----------

export function Modal({
  title,
  eyebrow,
  onClose,
  children,
  size = 'md',
  footer,
}: {
  title: string;
  eyebrow?: string;
  onClose: () => void;
  children: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  footer?: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const content = (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`modal-card modal-card--${size}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <div>
            {eyebrow ? <div className="eyebrow">{eyebrow}</div> : null}
            <h2>{title}</h2>
          </div>
          <button type="button" className="icon-btn modal-close" onClick={onClose} aria-label="Close">
            <X size={20} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        {footer ? <div className="modal-footer">{footer}</div> : null}
      </div>
    </div>
  );
  // Render at the document root so fixed modals are never clipped by a menu
  // or HUD stacking context and always sit above the footer, credit and HUD.
  if (typeof document === 'undefined' || !document.body) return content;
  return createPortal(content, document.body);
}

// ---------- Toasts ----------

export function ToastStack({ toasts, onDismiss }: { toasts: ToastItem[]; onDismiss: (id: number) => void }) {
  if (toasts.length === 0) return null;
  return (
    <div className="toast-stack" aria-live="polite">
      {toasts.map((toast) => {
        const Icon = toast.kind === 'error' ? AlertTriangle : toast.kind === 'success' ? CheckCircle2 : Info;
        return (
          <div key={toast.id} className={`toast toast--${toast.kind}`} role="status">
            <span className="toast-icon">
              <Icon size={18} />
            </span>
            <div className="toast-copy">
              {toast.title ? <b>{toast.title}</b> : null}
              <span>{toast.message}</span>
            </div>
            <button type="button" className="toast-close" onClick={() => onDismiss(toast.id)} aria-label="Dismiss">
              <X size={15} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function TeamShield({ team, mode, size = 18 }: { team: Team; mode?: GameMode; size?: number }) {
  const color = teamColor(team, mode);
  return (
    <span className="team-shield" style={{ color }} aria-hidden="true">
      <Shield size={size} />
    </span>
  );
}

export function SectionHeading({
  eyebrow,
  title,
  right,
}: {
  eyebrow: string;
  title: string;
  right?: ReactNode;
}) {
  return (
    <div className="section-heading">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h2>{title}</h2>
      </div>
      {right ? <div className="section-heading-right">{right}</div> : null}
    </div>
  );
}
