import { Check, ListChecks } from 'lucide-react';
import type { DailyChallengeBoard } from '../../shared/challenges';
import '../styles/challenges.css';

export interface DailyChallengesPanelProps {
  board?: DailyChallengeBoard | null;
  compact?: boolean;
  connected?: boolean;
  signedIn?: boolean;
  onOpenAccount?: () => void;
}

function clampProgress(progress: number, target: number): number {
  const safeTarget = Math.max(0, Number.isFinite(target) ? target : 0);
  const safeProgress = Math.max(0, Number.isFinite(progress) ? progress : 0);
  return Math.min(safeProgress, safeTarget);
}

export function DailyChallengesPanel({
  board,
  compact = false,
  connected,
  signedIn = false,
  onOpenAccount,
}: DailyChallengesPanelProps) {
  const challenges = board?.challenges ?? [];

  if (challenges.length === 0) {
    if (compact && !onOpenAccount && !signedIn) return null;
    const emptyText = signedIn
      ? connected === false
        ? 'Daily orders load when ONLINE.'
        : 'Daily orders are not available from this server.'
      : 'Sign in under RANKINGS to track daily orders.';
    return (
      <section
        className={`daily-challenges-panel daily-challenges-empty${compact ? ' is-compact' : ''}`}
        aria-label="Daily challenges"
        data-daily-challenges=""
        data-connected={connected === false ? 'false' : 'true'}
        data-signed-in={signedIn ? 'true' : 'false'}
      >
        <div className="daily-challenges-head">
          <div>
            <div className="eyebrow">DAILY ORDERS</div>
            <h3>
              <ListChecks size={16} aria-hidden="true" /> TODAY'S CHALLENGES
            </h3>
          </div>
        </div>
        <div className="daily-challenges-empty-row">
          <p>{emptyText}</p>
          {!signedIn && onOpenAccount ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm daily-challenges-open"
              onClick={onOpenAccount}
            >
              OPEN RANKINGS
            </button>
          ) : null}
        </div>
      </section>
    );
  }

  const completedCount = Number.isFinite(board?.completedCount)
    ? Number(board?.completedCount)
    : challenges.filter((challenge) => challenge.completed).length;
  const completed = Math.min(challenges.length, Math.max(0, completedCount));

  return (
    <section
      className={`daily-challenges-panel${compact ? ' is-compact' : ''}`}
      aria-label="Daily challenges"
      data-daily-challenges={board?.day ?? ''}
      data-connected={connected === false ? 'false' : 'true'}
    >
      <div className="daily-challenges-head">
        <div>
          <div className="eyebrow">DAILY ORDERS</div>
          <h3>
            <ListChecks size={16} aria-hidden="true" /> TODAY'S CHALLENGES
          </h3>
        </div>
        <div className="daily-challenges-meta">
          <span className="daily-challenges-count">
            {completed} / {challenges.length} DONE
          </span>
          <span className="daily-challenges-reset">Resets at 00:00 UTC</span>
        </div>
      </div>
      {connected === false ? (
        <p className="daily-challenges-offline">Offline — showing the last synced daily orders.</p>
      ) : null}
      <div className="daily-challenges-list">
        {challenges.map((challenge) => {
          const done = challenge.completed || challenge.progress >= challenge.target;
          const shown = clampProgress(challenge.progress, challenge.target);
          const percent = challenge.target > 0 ? Math.min(100, Math.round((shown / challenge.target) * 100)) : 0;
          return (
            <article
              key={challenge.id}
              className={`daily-challenge-row${done ? ' is-complete' : ''}`}
              data-completed={done ? 'true' : 'false'}
            >
              <div className="daily-challenge-head">
                <h4 className="daily-challenge-title">{challenge.title}</h4>
                <span className="daily-challenge-reward">+{challenge.rewardXp} XP</span>
              </div>
              <p className="daily-challenge-detail">{challenge.detail}</p>
              <div className="daily-challenge-progress">
                <div
                  className="daily-challenge-track"
                  role="progressbar"
                  aria-label={`${challenge.title} progress`}
                  aria-valuemin={0}
                  aria-valuemax={challenge.target}
                  aria-valuenow={shown}
                >
                  <span style={{ width: `${percent}%` }} />
                </div>
                <span className="daily-challenge-value">
                  {shown} / {challenge.target}
                </span>
              </div>
              {done ? (
                <span className="daily-challenge-state">
                  <Check size={12} aria-hidden="true" /> COMPLETED
                </span>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}

export default DailyChallengesPanel;
