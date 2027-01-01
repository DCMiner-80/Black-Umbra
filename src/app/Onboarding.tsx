import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Rocket,
  Shield,
  X,
} from 'lucide-react';
import '../styles/onboarding.css';

export interface OnboardingProps {
  /** Opens the private Practice Range room. */
  onPractice: () => void;
  /** Opens the full field manual (How to Play). */
  onOpenHowTo: () => void;
  /** Marks the briefing as seen and closes it. */
  onDismiss: () => void;
}

interface GuideStep {
  id: string;
  title: string;
  tagline: string;
  icon: typeof Crosshair;
  rows: { keys: string; label: string }[];
}

const STEPS: GuideStep[] = [
  {
    id: 'move',
    title: 'MOVE & FIGHT',
    tagline: 'Fast boots and clean shots win the first fight.',
    icon: Crosshair,
    rows: [
      { keys: 'W A S D', label: 'Move. Hold forward to build into a tactical sprint.' },
      { keys: 'MOUSE', label: 'Aim. Left click fires. Right click throws a frag grenade.' },
      { keys: 'SPACE', label: 'Jump. Shift or middle click zooms and aims down sights.' },
      { keys: 'R / 1 2', label: 'Reload with R. Swap weapons with 1, 2 or the mouse wheel.' },
    ],
  },
  {
    id: 'vehicles',
    title: 'VEHICLES & LANDING',
    tagline: 'Drive, fly, land and hold the arena.',
    icon: Rocket,
    rows: [
      { keys: 'E', label: 'Enter or exit the Raider, Skybike, Goliath, Prowler, Vanguard tank or Kestrel Gunship.' },
      { keys: 'SPACE', label: 'Rise or lift off in the Skybike and Kestrel Gunship. Ground vehicles boost with Space.' },
      { keys: 'C', label: 'Hold C in the Skybike or Gunship to descend and land. A landed flyer stays down until you press Space.' },
      { keys: 'RMB / SHIFT', label: 'Skybike right click releases the M.O.A.B. Shift boosts the Skybike and Gunship.' },
    ],
  },
  {
    id: 'play',
    title: 'PLAY & PROGRESS',
    tagline: 'Pick a mode, play your way and come back stronger.',
    icon: Shield,
    rows: [
      { keys: 'PLAY', label: 'FIND MATCH queues a playlist. PRACTICE RANGE opens a private training room with bots and vehicles.' },
      { keys: 'X', label: 'Deploy a bubble shield. Destroyed vehicles rebuild at their spawn pad after 15 seconds.' },
      { keys: 'VOICE', label: 'Voice is opt-in. Click ENABLE VOICE in a lobby or the mic button in a match first.' },
      { keys: 'FORGE / THEATER', label: 'Build custom maps and replay saved matches. Rebind keys or use gamepad and touch controls in Settings.' },
    ],
  },
];

export function Onboarding({ onPractice, onOpenHowTo, onDismiss }: OnboardingProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  const step = STEPS[stepIndex];
  const StepIcon = step.icon;
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === STEPS.length - 1;

  const dismiss = (action?: () => void) => {
    onDismissRef.current();
    action?.();
  };

  // Any press outside the card closes the guide and lets the normal click continue.
  // The screen behind stays usable, so the briefing never traps new or returning players.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const card = cardRef.current;
      if (!card) return;
      const target = event.target as Node | null;
      if (target && card.contains(target)) return;
      onDismissRef.current();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => window.removeEventListener('pointerdown', onPointerDown, true);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onDismissRef.current();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  // Move focus into the guide, then hand it back only if focus is still inside it.
  useEffect(() => {
    const dialog = dialogRef.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog?.focus({ preventScroll: true });
    return () => {
      if (previous && previous !== document.body && document.contains(previous)) {
        const active = document.activeElement;
        if (!active || active === document.body || dialogRef.current?.contains(active)) {
          previous.focus({ preventScroll: true });
        }
      }
    };
  }, []);

  return (
    <div className="onboarding-guide">
      <div
        ref={dialogRef}
        className="onboarding-card glass-panel"
        role="dialog"
        aria-modal="false"
        aria-labelledby="onboarding-title"
        aria-describedby="onboarding-tagline"
        tabIndex={-1}
      >
        <div ref={cardRef}>
          <header className="onboarding-head">
            <div className="onboarding-head-copy">
              <span className="onboarding-eyebrow">NEW OPERATOR BRIEFING</span>
              <span className="onboarding-step-count">
                STEP {stepIndex + 1} OF {STEPS.length}
              </span>
            </div>
            <button
              type="button"
              className="onboarding-close"
              onClick={() => dismiss()}
              aria-label="Close briefing"
              title="Close briefing"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </header>

          <div className="onboarding-dots" aria-hidden="true">
            {STEPS.map((item, index) => (
              <span key={item.id} className={`onboarding-dot${index === stepIndex ? ' is-active' : ''}${index < stepIndex ? ' is-done' : ''}`} />
            ))}
          </div>

          <div className="onboarding-body">
            <div className="onboarding-step-icon" aria-hidden="true">
              <StepIcon size={26} />
            </div>
            <h2 id="onboarding-title" className="onboarding-title">{step.title}</h2>
            <p id="onboarding-tagline" className="onboarding-tagline">{step.tagline}</p>

            <ul className="onboarding-rows">
              {step.rows.map((row) => (
                <li key={row.keys} className="onboarding-row">
                  <span className="onboarding-keys">{row.keys}</span>
                  <span className="onboarding-label">{row.label}</span>
                </li>
              ))}
            </ul>
          </div>

          <footer className="onboarding-actions">
            <button type="button" className="btn btn-ghost btn-sm onboarding-skip" onClick={() => dismiss()}>
              GOT IT
            </button>

            <div className="onboarding-nav">
              {!isFirst ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setStepIndex((index) => Math.max(0, index - 1))}
                >
                  <ChevronLeft size={15} aria-hidden="true" /> BACK
                </button>
              ) : null}

              {!isLast ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setStepIndex((index) => Math.min(STEPS.length - 1, index + 1))}
                >
                  NEXT <ChevronRight size={15} aria-hidden="true" />
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm onboarding-manual"
                    onClick={() => dismiss(onOpenHowTo)}
                  >
                    OPEN FIELD MANUAL
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm onboarding-practice"
                    onClick={() => dismiss(onPractice)}
                  >
                    <Check size={15} aria-hidden="true" /> START PRACTICE RANGE
                  </button>
                </>
              )}
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
}

export default Onboarding;
