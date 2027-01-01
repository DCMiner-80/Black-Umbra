// Pure daily challenges shared by the server (progress and bonus XP) and the UI.
// No node, React or DOM imports. Selection is deterministic from the UTC day key.

export const DAILY_CHALLENGES_PER_DAY = 3;

export type DailyChallengeMetric = 'kills' | 'matches' | 'wins' | 'assists' | 'captures' | 'medals' | 'xp';

export interface DailyChallengeDefinition {
  id: string;
  title: string;
  detail: string;
  metric: DailyChallengeMetric;
  target: number;
  rewardXp: number;
}

export interface DailyMatchResult {
  won: boolean;
  kills: number;
  assists: number;
  captures: number;
  medals: number;
  xp: number;
}

/** Stored on the account. Progress and completed ids belong to the UTC day `day`. */
export interface DailyChallengeProgress {
  day: string;
  progress: Record<string, number>;
  completed: string[];
  bonusXpAwarded: number;
}

export interface DailyChallengeView {
  id: string;
  title: string;
  detail: string;
  metric: DailyChallengeMetric;
  target: number;
  progress: number;
  rewardXp: number;
  completed: boolean;
}

export interface DailyChallengeBoard {
  day: string;
  resetsAt: number;
  challenges: DailyChallengeView[];
  completedCount: number;
  totalRewardXp: number;
  earnedRewardXp: number;
}

const DAY_MS = 86_400_000;

const CHALLENGE_POOL: readonly DailyChallengeDefinition[] = [
  {
    id: 'kills-10',
    title: 'ELIMINATE 10 OPERATORS',
    detail: 'Get 10 kills in matches that finish while you are signed in.',
    metric: 'kills',
    target: 10,
    rewardXp: 250,
  },
  {
    id: 'kills-20',
    title: 'ELIMINATE 20 OPERATORS',
    detail: 'Get 20 kills in matches that finish while you are signed in.',
    metric: 'kills',
    target: 20,
    rewardXp: 400,
  },
  {
    id: 'matches-2',
    title: 'FINISH 2 MATCHES',
    detail: 'Finish 2 matches while you are signed in.',
    metric: 'matches',
    target: 2,
    rewardXp: 200,
  },
  {
    id: 'matches-4',
    title: 'FINISH 4 MATCHES',
    detail: 'Finish 4 matches while you are signed in.',
    metric: 'matches',
    target: 4,
    rewardXp: 350,
  },
  {
    id: 'wins-1',
    title: 'WIN A MATCH',
    detail: 'Win 1 match while you are signed in.',
    metric: 'wins',
    target: 1,
    rewardXp: 200,
  },
  {
    id: 'wins-2',
    title: 'WIN 2 MATCHES',
    detail: 'Win 2 matches while you are signed in.',
    metric: 'wins',
    target: 2,
    rewardXp: 400,
  },
  {
    id: 'assists-6',
    title: 'SUPPORT 6 ASSISTS',
    detail: 'Get 6 assists in matches that finish while you are signed in.',
    metric: 'assists',
    target: 6,
    rewardXp: 250,
  },
  {
    id: 'assists-12',
    title: 'SUPPORT 12 ASSISTS',
    detail: 'Get 12 assists in matches that finish while you are signed in.',
    metric: 'assists',
    target: 12,
    rewardXp: 400,
  },
  {
    id: 'captures-2',
    title: 'CAPTURE 2 FLAGS',
    detail: 'Capture 2 flags in Capture the Flag matches that finish while you are signed in.',
    metric: 'captures',
    target: 2,
    rewardXp: 350,
  },
  {
    id: 'medals-5',
    title: 'EARN 5 MEDALS',
    detail: 'Earn 5 medals in matches that finish while you are signed in.',
    metric: 'medals',
    target: 5,
    rewardXp: 200,
  },
  {
    id: 'medals-10',
    title: 'EARN 10 MEDALS',
    detail: 'Earn 10 medals in matches that finish while you are signed in.',
    metric: 'medals',
    target: 10,
    rewardXp: 350,
  },
  {
    id: 'xp-2500',
    title: 'SCORE 2,500 MATCH XP',
    detail: 'Earn 2,500 match XP in matches that finish while you are signed in.',
    metric: 'xp',
    target: 2500,
    rewardXp: 250,
  },
  {
    id: 'xp-5000',
    title: 'SCORE 5,000 MATCH XP',
    detail: 'Earn 5,000 match XP in matches that finish while you are signed in.',
    metric: 'xp',
    target: 5000,
    rewardXp: 400,
  },
];

function safeTime(nowMs: number): number {
  return Number.isFinite(nowMs) ? Math.floor(nowMs) : 0;
}

/** UTC day key in YYYY-MM-DD form. */
export function dayKeyForTime(nowMs: number): string {
  return new Date(safeTime(nowMs)).toISOString().slice(0, 10);
}

/** Next UTC midnight in milliseconds after nowMs. */
export function resetsAtForTime(nowMs: number): number {
  const ms = safeTime(nowMs);
  return Math.floor(ms / DAY_MS) * DAY_MS + DAY_MS;
}

/** FNV-1a 32-bit hash of a string. */
function hashString(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Deterministic Fisher-Yates shuffle driven by a 32-bit LCG seed. */
function shuffleWithSeed<T>(items: readonly T[], seed: number): T[] {
  const out = items.slice();
  let state = (seed >>> 0) || 1;
  for (let i = out.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    const j = state % (i + 1);
    const swap = out[i];
    out[i] = out[j];
    out[j] = swap;
  }
  return out;
}

function cloneDefinition(def: DailyChallengeDefinition): DailyChallengeDefinition {
  return {
    id: def.id,
    title: def.title,
    detail: def.detail,
    metric: def.metric,
    target: def.target,
    rewardXp: def.rewardXp,
  };
}

/**
 * Three challenges for one UTC day key. Same key always gives the same three
 * in the same order. Every template comes from the pool, and the first picks
 * prefer different metrics so a day is not two kill goals.
 */
export function dailyChallengeDefinitions(dayKey: string): DailyChallengeDefinition[] {
  const key = typeof dayKey === 'string' && dayKey.length > 0 ? dayKey : '1970-01-01';
  const seeded = shuffleWithSeed(CHALLENGE_POOL, hashString(key));
  const chosen: DailyChallengeDefinition[] = [];
  const usedMetrics = new Set<DailyChallengeMetric>();
  for (const def of seeded) {
    if (chosen.length >= DAILY_CHALLENGES_PER_DAY) break;
    if (usedMetrics.has(def.metric)) continue;
    chosen.push(cloneDefinition(def));
    usedMetrics.add(def.metric);
  }
  for (const def of seeded) {
    if (chosen.length >= DAILY_CHALLENGES_PER_DAY) break;
    if (chosen.some((c) => c.id === def.id)) continue;
    chosen.push(cloneDefinition(def));
  }
  return chosen;
}

export function emptyDailyProgress(dayKey: string): DailyChallengeProgress {
  const key = typeof dayKey === 'string' && dayKey.length > 0 ? dayKey : '1970-01-01';
  return { day: key, progress: {}, completed: [], bonusXpAwarded: 0 };
}

function clampInt(value: unknown, min: number, max: number, fallback = 0): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/**
 * Return a clean, fresh progress state for `dayKey`. A stale day or malformed
 * input becomes an empty state for that day. Completed ids must belong to the
 * day and must have reached their target.
 */
export function sanitizeDailyProgress(raw: unknown, dayKey: string): DailyChallengeProgress {
  const key = typeof dayKey === 'string' && dayKey.length > 0 ? dayKey : '1970-01-01';
  const empty = emptyDailyProgress(key);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return empty;
  const record = raw as Record<string, unknown>;
  if (record.day !== key) return empty;
  const defs = dailyChallengeDefinitions(key);
  const rawProgress =
    record.progress && typeof record.progress === 'object' && !Array.isArray(record.progress)
      ? (record.progress as Record<string, unknown>)
      : {};
  const progress: Record<string, number> = {};
  for (const def of defs) {
    progress[def.id] = clampInt(rawProgress[def.id], 0, def.target, 0);
  }
  const rawCompleted = Array.isArray(record.completed) ? record.completed : [];
  const completed: string[] = [];
  for (const entry of rawCompleted) {
    if (typeof entry !== 'string') continue;
    const def = defs.find((d) => d.id === entry);
    if (!def) continue;
    if ((progress[def.id] ?? 0) < def.target) continue;
    if (completed.includes(def.id)) continue;
    completed.push(def.id);
  }
  const totalRewardXp = defs.reduce((sum, def) => sum + def.rewardXp, 0);
  const bonusXpAwarded = clampInt(record.bonusXpAwarded, 0, totalRewardXp, 0);
  return { day: key, progress, completed, bonusXpAwarded };
}

function metricGain(metric: DailyChallengeMetric, result: DailyMatchResult, won: boolean): number {
  switch (metric) {
    case 'kills':
      return clampInt(result.kills, 0, 1_000_000, 0);
    case 'assists':
      return clampInt(result.assists, 0, 1_000_000, 0);
    case 'captures':
      return clampInt(result.captures, 0, 1_000_000, 0);
    case 'medals':
      return clampInt(result.medals, 0, 1_000_000, 0);
    case 'xp':
      return clampInt(result.xp, 0, 10_000_000, 0);
    case 'matches':
      return 1;
    case 'wins':
      return won ? 1 : 0;
    default:
      return 0;
  }
}

/**
 * Add one finished match to today's challenge progress. Completed challenges
 * pay bonus XP exactly once. The input state is never mutated.
 */
export function applyMatchToDailyProgress(
  state: DailyChallengeProgress | undefined,
  result: DailyMatchResult,
  nowMs: number,
): { state: DailyChallengeProgress; bonusXp: number; newlyCompleted: DailyChallengeDefinition[] } {
  const day = dayKeyForTime(nowMs);
  const base = sanitizeDailyProgress(state, day);
  const defs = dailyChallengeDefinitions(day);
  const raw = result && typeof result === 'object' ? result : ({} as Partial<DailyMatchResult>);
  const cleanResult: DailyMatchResult = {
    won: raw.won === true,
    kills: clampInt(raw.kills, 0, 1_000_000, 0),
    assists: clampInt(raw.assists, 0, 1_000_000, 0),
    captures: clampInt(raw.captures, 0, 1_000_000, 0),
    medals: clampInt(raw.medals, 0, 1_000_000, 0),
    xp: clampInt(raw.xp, 0, 10_000_000, 0),
  };
  const newlyCompleted: DailyChallengeDefinition[] = [];
  let bonusXp = 0;
  for (const def of defs) {
    const gain = metricGain(def.metric, cleanResult, cleanResult.won);
    if (gain <= 0) continue;
    const before = base.progress[def.id] ?? 0;
    const after = Math.min(def.target, before + gain);
    base.progress[def.id] = after;
    if (after >= def.target && !base.completed.includes(def.id)) {
      base.completed.push(def.id);
      newlyCompleted.push(cloneDefinition(def));
      bonusXp += def.rewardXp;
    }
  }
  base.bonusXpAwarded += bonusXp;
  return { state: base, bonusXp, newlyCompleted };
}

/** Public view of today's challenges for the signed-in account panel and Play tab. */
export function toDailyChallengeBoard(state: DailyChallengeProgress | undefined, nowMs: number): DailyChallengeBoard {
  const day = dayKeyForTime(nowMs);
  const clean = sanitizeDailyProgress(state, day);
  const defs = dailyChallengeDefinitions(day);
  const challenges: DailyChallengeView[] = defs.map((def) => {
    const progress = Math.min(def.target, Math.max(0, clean.progress[def.id] ?? 0));
    return {
      id: def.id,
      title: def.title,
      detail: def.detail,
      metric: def.metric,
      target: def.target,
      progress,
      rewardXp: def.rewardXp,
      completed: clean.completed.includes(def.id),
    };
  });
  let totalRewardXp = 0;
  let earnedRewardXp = 0;
  for (const challenge of challenges) {
    totalRewardXp += challenge.rewardXp;
    if (challenge.completed) earnedRewardXp += challenge.rewardXp;
  }
  return {
    day,
    resetsAt: resetsAtForTime(nowMs),
    challenges,
    completedCount: challenges.filter((c) => c.completed).length,
    totalRewardXp,
    earnedRewardXp,
  };
}
