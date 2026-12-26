import type { MatchPlayerResult, MatchSummary, PlayerStats, Team } from '../../shared/types';
import { RANKS, XP_PER_LEVEL } from '../../shared/weapons';

export interface CareerData {
  matches: number;
  wins: number;
  kills: number;
  deaths: number;
  assists: number;
  captures: number;
  medals: number;
  xp: number;
  winStreak: number;
}

export const EMPTY_CAREER: CareerData = {
  matches: 0,
  wins: 0,
  kills: 0,
  deaths: 0,
  assists: 0,
  captures: 0,
  medals: 0,
  xp: 0,
  winStreak: 0,
};

export interface Progress {
  level: number;
  rank: string;
  xpInLevel: number;
  xpForNext: number;
  totalXp: number;
  percent: number;
}

export function getProgress(xp: number): Progress {
  const safeXp = Math.max(0, Math.floor(Number.isFinite(xp) ? xp : 0));
  const level = Math.floor(safeXp / XP_PER_LEVEL) + 1;
  let rank = RANKS[0].name;
  for (const entry of RANKS) {
    if (safeXp >= entry.minXp) rank = entry.name;
  }
  const xpInLevel = safeXp % XP_PER_LEVEL;
  return {
    level,
    rank,
    xpInLevel,
    xpForNext: XP_PER_LEVEL,
    totalXp: safeXp,
    percent: Math.round((xpInLevel / XP_PER_LEVEL) * 1000) / 10,
  };
}

export function toPlayerStats(career: CareerData): PlayerStats {
  const progress = getProgress(career.xp);
  return {
    matches: career.matches,
    wins: career.wins,
    kills: career.kills,
    deaths: career.deaths,
    assists: career.assists,
    captures: career.captures,
    medals: career.medals,
    xp: career.xp,
    level: progress.level,
    rank: progress.rank,
    xpInLevel: progress.xpInLevel,
    xpForNext: progress.xpForNext,
    winStreak: career.winStreak,
  };
}

export function kdRatio(kills: number, deaths: number): string {
  if (deaths <= 0) return kills > 0 ? kills.toFixed(2) : '0.00';
  return (kills / deaths).toFixed(2);
}

export function winRate(wins: number, matches: number): string {
  if (matches <= 0) return '0%';
  return `${Math.round((wins / matches) * 100)}%`;
}

export interface AppliedMatch {
  career: CareerData;
  personal: MatchPlayerResult | null;
  myTeam: Team | null;
  won: boolean;
  draw: boolean;
  xpGained: number;
  progressBefore: Progress;
  progressAfter: Progress;
  levelUp: boolean;
  rankUp: boolean;
  newRank: string | null;
}

/**
 * Applies one match summary to the local career. Pure: returns a new career object.
 * The local XP is the player's own result XP when present, not the room-wide total.
 */
export function applyMatchResult(career: CareerData, summary: MatchSummary, selfId: string, fallbackName: string): AppliedMatch {
  const me =
    summary.players.find((p) => p.id === selfId) ??
    summary.players.find((p) => p.name === fallbackName && !p.isBot) ??
    null;
  const myTeam = me?.team ?? null;
  const draw = summary.winner === null;
  const won = myTeam !== null && summary.winner === myTeam;
  const xpGained = Math.max(0, Math.round(me?.xp ?? 0));
  const flagMedals = me ? me.medals.filter((m) => m.toLowerCase().includes('flag')).length : 0;
  const inferredCaptures = summary.mode === 'ctf' ? Math.max(flagMedals, won ? 1 : 0) : flagMedals;
  const progressBefore = getProgress(career.xp);

  const next: CareerData = {
    matches: career.matches + 1,
    wins: career.wins + (won ? 1 : 0),
    kills: career.kills + (me?.kills ?? 0),
    deaths: career.deaths + (me?.deaths ?? 0),
    assists: career.assists + (me?.assists ?? 0),
    captures: career.captures + inferredCaptures,
    medals: career.medals + (me?.medals.length ?? 0),
    xp: career.xp + xpGained,
    winStreak: won ? career.winStreak + 1 : 0,
  };
  const progressAfter = getProgress(next.xp);

  return {
    career: next,
    personal: me,
    myTeam,
    won,
    draw,
    xpGained,
    progressBefore,
    progressAfter,
    levelUp: progressAfter.level > progressBefore.level,
    rankUp: progressAfter.rank !== progressBefore.rank,
    newRank: progressAfter.rank !== progressBefore.rank ? progressAfter.rank : null,
  };
}
