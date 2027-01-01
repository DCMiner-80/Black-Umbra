import type { CSSProperties } from 'react';
import {
  Bot,
  Clapperboard,
  Clock,
  Crown,
  Home,
  LogOut,
  Map as MapIcon,
  Medal,
  RotateCcw,
  Sparkles,
  Star,
  Target,
  Trophy,
} from 'lucide-react';
import type { MatchPlayerResult, MatchSummary, RoomState, Team } from '../../shared/types';
import { MODES } from '../../shared/weapons';
import type { AppliedMatch, Progress } from './progression';
import { getProgress } from './progression';
import { EmblemBadge, formatClock, modeLabel, teamColor, teamName } from './ui';

export interface ResultsOverlayProps {
  summary: MatchSummary;
  room: RoomState;
  selfId: string;
  applied: AppliedMatch | null;
  onReturnToLobby: () => void;
  onRematch: () => void;
  onLeave: () => void;
}

function fmtScore(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function fmtMedal(raw: string): string {
  return raw
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function TeamScoreCard({
  team,
  score,
  winner,
  mode,
}: {
  team: Team;
  score: number;
  winner: Team | null;
  mode: MatchSummary['mode'];
}) {
  const isWinner = winner === team;
  const color = teamColor(team, mode);
  return (
    <div
      className={`results-score-card${isWinner ? ' is-winner' : ''}`}
      style={{ '--team-color': color } as CSSProperties}
    >
      <div className="results-score-card-head">
        <span className="results-score-team">{teamName(team, mode)}</span>
        {isWinner ? (
          <span className="results-score-crown">
            <Crown size={15} /> WINNER
          </span>
        ) : null}
      </div>
      <div className="results-score-value">{fmtScore(score)}</div>
      <div className="results-score-glow" aria-hidden="true" />
    </div>
  );
}

function PlayerRow({
  player,
  rank,
  selfId,
  mode,
}: {
  player: MatchPlayerResult;
  rank: number;
  selfId: string;
  mode: MatchSummary['mode'];
}) {
  const isMe = player.id === selfId;
  const color = pColor(player);
  return (
    <tr
      className={`results-row${isMe ? ' is-you' : ''}`}
      style={{ '--team-color': teamColor(player.team, mode), '--player-color': color } as CSSProperties}
    >
      <td className="results-col-rank">
        <span className="results-rank-num">{rank}</span>
      </td>
      <td className="results-col-player">
        <div className="results-player-cell">
          <EmblemBadge emblem={player.emblem || (player.team === 'alpha' ? '▲' : '◆')} color={color} size={30} />
          <span className="results-player-name">
            {player.name}
            {player.isBot ? (
              <em className="results-bot-tag">
                <Bot size={12} /> BOT
              </em>
            ) : null}
            {isMe ? <em className="results-you-tag">YOU</em> : null}
          </span>
        </div>
      </td>
      <td>{player.kills}</td>
      <td>{player.deaths}</td>
      <td>{player.assists}</td>
      <td className="results-col-score">{player.score}</td>
      <td className="results-col-xp">+{player.xp}</td>
      <td className="results-col-medals">
        {player.medals.length === 0 ? (
          <span className="results-no-medals">—</span>
        ) : (
          <span className="results-medal-list" title={player.medals.map(fmtMedal).join(', ')}>
            {player.medals.slice(0, 3).map((m, i) => (
              <span key={`${m}-${i}`} className="results-medal-chip">
                <Medal size={11} /> {fmtMedal(m)}
              </span>
            ))}
            {player.medals.length > 3 ? <span className="results-medal-more">+{player.medals.length - 3}</span> : null}
          </span>
        )}
      </td>
    </tr>
  );
}

function pColor(player: MatchPlayerResult): string {
  if (/^#[0-9a-fA-F]{6}$/.test(player.color ?? '')) return player.color;
  return '#62e8ff';
}

export function ResultsOverlay({
  summary,
  room,
  selfId,
  applied,
  onReturnToLobby,
  onRematch,
  onLeave,
}: ResultsOverlayProps) {
  const myResult = summary.players.find((p) => p.id === selfId) ?? null;
  const myTeam = applied?.myTeam ?? myResult?.team ?? null;
  const draw = summary.winner === null;
  const won = !draw && myTeam !== null && summary.winner === myTeam;
  const outcome = draw ? 'draw' : won ? 'win' : 'loss';
  const headline = draw ? 'DRAW' : won ? 'VICTORY' : 'DEFEAT';
  const subline = draw
    ? 'No clear victor. The fight remains even.'
    : won
      ? 'Objective secured. Strong work.'
      : 'The enemy took this one. Regroup and hit them back.';
  const modeDef = MODES[summary.mode];
  const sorted = [...summary.players].sort((a, b) => b.score - a.score || b.kills - a.kills);
  const isHost = room.hostId === selfId;
  const xpEarned = applied?.xpGained ?? myResult?.xp ?? 0;
  const progressAfter: Progress = applied?.progressAfter ?? getProgress(0);
  const progressBefore = applied?.progressBefore ?? null;
  const myColor = myResult ? pColor(myResult) : '#62e8ff';
  const scoreLabel =
    summary.mode === 'infection'
      ? `${teamName('alpha', summary.mode)} remaining vs ${teamName('bravo', summary.mode)} converted`
      : summary.mode === 'slayer'
        ? 'Team kills'
        : summary.mode === 'koth'
          ? 'Hill seconds'
          : summary.mode === 'oddball'
            ? 'Skull seconds'
            : modeDef.goalLabel.toLowerCase();

  return (
    <div className={`results-overlay results-overlay--${outcome}`} role="dialog" aria-modal="true" aria-label="Match results">
      <div className="results-backdrop" aria-hidden="true" />
      <div className="results-panel">
        <header className={`results-header results-header--${outcome}`}>
          <div className="results-header-glow" aria-hidden="true" />
          <div className="results-kicker">
            <span className="results-kicker-line" />
            AFTER ACTION REPORT
            <span className="results-kicker-sep">//</span>
            {modeDef.shortName}
          </div>
          <div className="results-title-row">
            <div className={`results-emblem results-emblem--${outcome}`} aria-hidden="true">
              {draw ? <Target size={38} /> : won ? <Trophy size={38} /> : <Star size={34} />}
            </div>
            <div>
              <h1 className="results-title">{headline}</h1>
              <p className="results-subtitle">{subline}</p>
            </div>
          </div>
          <div className="results-meta">
            <span>
              <MapIcon size={14} /> {summary.mapName}
            </span>
            <span>
              <Target size={14} /> {modeLabel(summary.mode)}
            </span>
            <span>
              <Clock size={14} /> {formatClock(summary.duration)}
            </span>
            <span className="results-meta-scorelabel">{scoreLabel}</span>
          </div>
        </header>

        <section className="results-scoreboard" aria-label="Final score">
          <TeamScoreCard team="alpha" score={summary.score.alpha} winner={summary.winner} mode={summary.mode} />
          <div className="results-score-vs" aria-hidden="true">
            <span>FINAL</span>
            <b>VS</b>
          </div>
          <TeamScoreCard team="bravo" score={summary.score.bravo} winner={summary.winner} mode={summary.mode} />
        </section>

        <div className="results-body">
          <section className="results-table-panel">
            <div className="results-section-head">
              <div>
                <div className="eyebrow">SCOREBOARD</div>
                <h2>OPERATOR PERFORMANCE</h2>
              </div>
              <span className="results-team-count">{summary.players.length} OPERATORS</span>
            </div>
            <div className="results-table-wrap">
              <table className="results-table">
                <thead>
                  <tr>
                    <th aria-label="Rank">#</th>
                    <th>OPERATOR</th>
                    <th>K</th>
                    <th>D</th>
                    <th>A</th>
                    <th>SCORE</th>
                    <th>XP</th>
                    <th>MEDALS</th>
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((player, index) => (
                    <PlayerRow key={player.id} player={player} rank={index + 1} selfId={selfId} mode={summary.mode} />
                  ))}
                </tbody>
              </table>
            </div>
            <p className="results-table-note">
              <Clapperboard size={13} /> This match was saved to your Theater library.
            </p>
          </section>

          <aside className="results-personal-panel">
            <div className="results-personal-card" style={{ '--player-color': myColor } as CSSProperties}>
              <div className="results-personal-head">
                <div className="eyebrow">YOUR REPORT</div>
                <EmblemBadge emblem={myResult?.emblem || (myTeam === 'alpha' ? '▲' : myTeam === 'bravo' ? '◆' : '✦')} color={myColor} size={42} />
              </div>
              <div className="results-personal-name">{myResult?.name ?? 'OPERATOR'}</div>
              <div className="results-personal-rank">
                {progressAfter.rank} <span>·</span> LEVEL {progressAfter.level}
              </div>

              <div className="results-xp-block">
                <div className="results-xp-head">
                  <span>
                    <Sparkles size={14} /> XP EARNED
                  </span>
                  <b>+{xpEarned}</b>
                </div>
                <div className="results-xp-track">
                  <div className="results-xp-fill" style={{ width: `${progressAfter.percent}%` }} />
                </div>
                <div className="results-xp-foot">
                  <span>
                    {progressAfter.xpInLevel} / {progressAfter.xpForNext} XP
                  </span>
                  <span>{Math.round(progressAfter.percent)}%</span>
                </div>
                {applied?.levelUp || applied?.rankUp ? (
                  <div className="results-promo">
                    <Star size={14} />
                    {applied.rankUp && applied.newRank
                      ? `RANK UP — ${applied.newRank.toUpperCase()}`
                      : `LEVEL UP — LEVEL ${progressBefore ? applied.progressAfter.level : progressAfter.level}`}
                  </div>
                ) : null}
              </div>

              {myResult ? (
                <div className="results-personal-stats">
                  <div>
                    <b>{myResult.kills}</b>
                    <span>KILLS</span>
                  </div>
                  <div>
                    <b>{myResult.deaths}</b>
                    <span>DEATHS</span>
                  </div>
                  <div>
                    <b>{myResult.assists}</b>
                    <span>ASSISTS</span>
                  </div>
                  <div>
                    <b>{myResult.score}</b>
                    <span>SCORE</span>
                  </div>
                </div>
              ) : null}

              <div className="results-medals-block">
                <div className="eyebrow">MEDALS</div>
                {myResult && myResult.medals.length > 0 ? (
                  <div className="results-medals-grid">
                    {myResult.medals.map((m, i) => (
                      <span key={`${m}-${i}`} className="results-medal-big">
                        <Medal size={15} />
                        {fmtMedal(m)}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="results-no-medals-copy">No medals this match. Break shields and finish with precision.</p>
                )}
              </div>
            </div>
          </aside>
        </div>

        <footer className="results-actions">
          <div className="results-actions-copy">
            {isHost ? (
              <span>
                <Crown size={14} /> You are the host. Start a rematch or return to the lobby.
              </span>
            ) : (
              <span>Only the host can start a rematch. You can return to the lobby and wait.</span>
            )}
          </div>
          <div className="results-actions-buttons">
            <button type="button" className="btn btn-ghost results-btn-leave" onClick={onLeave}>
              <LogOut size={16} /> LEAVE MATCH
            </button>
            <button type="button" className="btn btn-secondary results-btn-lobby" onClick={onReturnToLobby}>
              <Home size={16} /> RETURN TO LOBBY
            </button>
            {isHost ? (
              <button
                type="button"
                className="btn btn-primary results-btn-rematch"
                onClick={onRematch}
                disabled={room.status !== 'ended'}
              >
                <RotateCcw size={16} /> REMATCH
              </button>
            ) : null}
          </div>
        </footer>
      </div>
    </div>
  );
}

export default ResultsOverlay;
