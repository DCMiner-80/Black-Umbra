import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DAILY_CHALLENGES_PER_DAY,
  applyMatchToDailyProgress,
  dailyChallengeDefinitions,
  dayKeyForTime,
  emptyDailyProgress,
  resetsAtForTime,
  sanitizeDailyProgress,
  toDailyChallengeBoard,
  type DailyChallengeDefinition,
  type DailyChallengeProgress,
  type DailyMatchResult,
} from '../shared/challenges';

const DAY_MS = 86_400_000;

function result(partial: Partial<DailyMatchResult> = {}): DailyMatchResult {
  return { won: false, kills: 0, assists: 0, captures: 0, medals: 0, xp: 0, ...partial };
}

function maxedResult(): DailyMatchResult {
  return result({ won: true, kills: 500, assists: 500, captures: 50, medals: 100, xp: 100_000 });
}

function utc(year: number, month: number, day: number, hour = 0, minute = 0, second = 0): number {
  return Date.UTC(year, month - 1, day, hour, minute, second);
}

describe('daily challenge day keys and resets', () => {
  it('uses UTC calendar days', () => {
    expect(dayKeyForTime(utc(2026, 12, 29, 0, 0, 0))).toBe('2026-12-29');
    expect(dayKeyForTime(utc(2026, 12, 29, 23, 59, 59))).toBe('2026-12-29');
    expect(dayKeyForTime(utc(2026, 12, 30, 0, 0, 0))).toBe('2026-12-30');
    expect(dayKeyForTime(utc(2027, 1, 1, 0, 0, 0))).toBe('2027-01-01');
  });

  it('resets at the next UTC midnight', () => {
    const before = resetsAtForTime(utc(2026, 12, 29, 23, 59, 59));
    expect(before).toBe(utc(2026, 12, 30, 0, 0, 0));
    const midnight = resetsAtForTime(utc(2026, 12, 30, 0, 0, 0));
    expect(midnight).toBe(utc(2026, 12, 31, 0, 0, 0));
    expect(resetsAtForTime(utc(2026, 12, 29, 12, 0, 0))).toBe(utc(2026, 12, 30, 0, 0, 0));
    expect(resetsAtForTime(1337) % DAY_MS).toBe(0);
  });

  it('handles non-finite times without throwing', () => {
    expect(dayKeyForTime(Number.NaN)).toBe('1970-01-01');
    expect(dayKeyForTime(Number.POSITIVE_INFINITY)).toBe('1970-01-01');
    expect(resetsAtForTime(Number.NaN)).toBe(DAY_MS);
  });
});

describe('deterministic challenge selection', () => {
  it('returns three unique challenges in a stable order for the same day', () => {
    const first = dailyChallengeDefinitions('2026-12-29');
    const second = dailyChallengeDefinitions('2026-12-29');
    expect(first).toHaveLength(DAILY_CHALLENGES_PER_DAY);
    expect(first).toEqual(second);
    expect(new Set(first.map((c) => c.id)).size).toBe(DAILY_CHALLENGES_PER_DAY);
    expect(new Set(first.map((c) => c.metric)).size).toBe(DAILY_CHALLENGES_PER_DAY);
  });

  it('varies the set across days', () => {
    const sets = new Set<string>();
    for (let day = 1; day <= 20; day++) {
      const key = `2026-12-${String(day).padStart(2, '0')}`;
      const defs = dailyChallengeDefinitions(key);
      expect(defs).toHaveLength(DAILY_CHALLENGES_PER_DAY);
      expect(new Set(defs.map((c) => c.id)).size).toBe(DAILY_CHALLENGES_PER_DAY);
      sets.add(defs.map((c) => c.id).join(','));
    }
    expect(sets.size).toBeGreaterThan(2);
  });

  it('returns fresh definitions that cannot corrupt the pool', () => {
    const first = dailyChallengeDefinitions('2026-12-29');
    first[0].title = 'MUTATED';
    first[0].target = 999_999;
    first.push({
      id: 'fake',
      title: 'FAKE',
      detail: 'FAKE',
      metric: 'kills',
      target: 1,
      rewardXp: 1,
    });
    const second = dailyChallengeDefinitions('2026-12-29');
    expect(second).toHaveLength(DAILY_CHALLENGES_PER_DAY);
    expect(second.some((c) => c.id === 'fake')).toBe(false);
    expect(second[0].title).not.toBe('MUTATED');
    expect(second[0].target).not.toBe(999_999);
  });

  it('uses valid targets, rewards and stable ids for every pool template across many days', () => {
    const seen = new Map<string, DailyChallengeDefinition>();
    const base = utc(2026, 1, 1);
    for (let i = 0; i < 400; i++) {
      for (const def of dailyChallengeDefinitions(dayKeyForTime(base + i * DAY_MS))) {
        expect(def.id).toMatch(/^[a-z]+-[a-z0-9]+$/);
        expect(Number.isInteger(def.target)).toBe(true);
        expect(def.target).toBeGreaterThan(0);
        expect(Number.isInteger(def.rewardXp)).toBe(true);
        expect(def.rewardXp).toBeGreaterThanOrEqual(150);
        expect(def.rewardXp).toBeLessThanOrEqual(500);
        expect(def.title.length).toBeGreaterThan(4);
        expect(def.detail.length).toBeGreaterThan(10);
        const prior = seen.get(def.id);
        if (prior) expect(def).toEqual(prior);
        seen.set(def.id, def);
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(10);
  });

  it('has a non-empty deterministic fallback for an empty or invalid day key', () => {
    expect(dailyChallengeDefinitions('')).toHaveLength(DAILY_CHALLENGES_PER_DAY);
    expect(dailyChallengeDefinitions('')).toEqual(dailyChallengeDefinitions(''));
    expect(dailyChallengeDefinitions('not-a-day')).toHaveLength(DAILY_CHALLENGES_PER_DAY);
    expect(dailyChallengeDefinitions('not-a-day')).toEqual(dailyChallengeDefinitions('not-a-day'));
  });
});

describe('progress, completion and bonus XP', () => {
  it('starts empty with a fresh object each call', () => {
    const a = emptyDailyProgress('2026-12-29');
    const b = emptyDailyProgress('2026-12-29');
    expect(a).toEqual({ day: '2026-12-29', progress: {}, completed: [], bonusXpAwarded: 0 });
    expect(a).not.toBe(b);
    expect(a.progress).not.toBe(b.progress);
    expect(a.completed).not.toBe(b.completed);
  });

  it('adds match gains per metric and caps at the target', () => {
    const now = utc(2026, 12, 29, 15, 0, 0);
    const day = dayKeyForTime(now);
    const defs = dailyChallengeDefinitions(day);
    const before = emptyDailyProgress(day);
    const snapshot = JSON.stringify(before);

    const applied = applyMatchToDailyProgress(
      before,
      result({ won: true, kills: 3, assists: 2, captures: 1, medals: 4, xp: 400 }),
      now,
    );

    expect(JSON.stringify(before)).toBe(snapshot);
    expect(applied.state.day).toBe(day);
    expect(applied.state).not.toBe(before);
    for (const def of defs) {
      const expectedGain =
        def.metric === 'kills'
          ? 3
          : def.metric === 'assists'
            ? 2
            : def.metric === 'captures'
              ? 1
              : def.metric === 'medals'
                ? 4
                : def.metric === 'xp'
                  ? 400
                  : def.metric === 'matches'
                    ? 1
                    : 1;
      const expected = Math.min(def.target, expectedGain);
      expect(applied.state.progress[def.id]).toBe(expected);
    }
    // No challenge can finish from such a small match for these targets except a 1-win goal.
    for (const def of defs) {
      const done = (applied.state.progress[def.id] ?? 0) >= def.target;
      expect(applied.state.completed.includes(def.id)).toBe(done);
    }
  });

  it('never exceeds the target even with huge results', () => {
    const now = utc(2026, 12, 29, 15, 0, 0);
    const day = dayKeyForTime(now);
    const applied = applyMatchToDailyProgress(undefined, maxedResult(), now);
    for (const def of dailyChallengeDefinitions(day)) {
      expect(applied.state.progress[def.id]).toBeLessThanOrEqual(def.target);
      expect(applied.state.progress[def.id]).toBeGreaterThan(0);
    }
  });

  it('completes every challenge and pays each bonus exactly once', () => {
    const now = utc(2026, 12, 29, 15, 0, 0);
    const day = dayKeyForTime(now);
    const defs = dailyChallengeDefinitions(day);
    let state: DailyChallengeProgress | undefined;
    let paid = 0;
    let paidCount = 0;
    for (let match = 0; match < 6; match++) {
      const applied = applyMatchToDailyProgress(state, maxedResult(), now);
      state = applied.state;
      paid += applied.bonusXp;
      paidCount += applied.newlyCompleted.length;
      const expectedNewly = applied.newlyCompleted.reduce((sum, d) => sum + d.rewardXp, 0);
      expect(applied.bonusXp).toBe(expectedNewly);
    }
    const totalReward = defs.reduce((sum, d) => sum + d.rewardXp, 0);
    expect(paidCount).toBe(DAILY_CHALLENGES_PER_DAY);
    expect(paid).toBe(totalReward);
    expect(state?.completed.sort()).toEqual(defs.map((d) => d.id).sort());
    expect(state?.bonusXpAwarded).toBe(totalReward);
    // Extra matches after completion never pay again.
    const extra = applyMatchToDailyProgress(state, maxedResult(), now);
    expect(extra.bonusXp).toBe(0);
    expect(extra.newlyCompleted).toEqual([]);
    expect(extra.state.bonusXpAwarded).toBe(totalReward);
  });

  it('pays a single challenge when only that one reaches its target', () => {
    const now = utc(2026, 12, 29, 15, 0, 0);
    const day = dayKeyForTime(now);
    const defs = dailyChallengeDefinitions(day);
    const killsDef = defs.find((d) => d.metric === 'kills');
    if (!killsDef) {
      // Pick any challenge and feed only its metric to verify partial completion.
      const target = defs[0];
      const partial: Partial<DailyMatchResult> =
        target.metric === 'assists'
          ? { assists: target.target }
          : target.metric === 'captures'
            ? { captures: target.target }
            : target.metric === 'medals'
              ? { medals: target.target }
              : target.metric === 'xp'
                ? { xp: target.target }
                : target.metric === 'wins'
                  ? { won: true }
                  : {};
      const applied = applyMatchToDailyProgress(undefined, result(partial), now);
      expect(applied.newlyCompleted.map((d) => d.id)).toContain(target.id);
      expect(applied.bonusXp).toBe(target.rewardXp);
      return;
    }
    const applied = applyMatchToDailyProgress(undefined, result({ kills: killsDef.target }), now);
    expect(applied.newlyCompleted.map((d) => d.id)).toEqual([killsDef.id]);
    expect(applied.bonusXp).toBe(killsDef.rewardXp);
    expect(applied.state.completed).toEqual([killsDef.id]);
    // Second match at the same progress does not pay again.
    const again = applyMatchToDailyProgress(applied.state, result({ kills: killsDef.target }), now);
    expect(again.bonusXp).toBe(0);
    expect(again.newlyCompleted).toEqual([]);
  });

  it('resets progress when the UTC day rolls over', () => {
    const day1 = utc(2026, 12, 29, 23, 30, 0);
    const day2 = utc(2026, 12, 30, 0, 30, 0);
    const first = applyMatchToDailyProgress(undefined, maxedResult(), day1);
    // Finish everything on day 1 over several matches.
    let state = first.state;
    for (let i = 0; i < 5; i++) state = applyMatchToDailyProgress(state, maxedResult(), day1).state;
    expect(state.completed).toHaveLength(DAILY_CHALLENGES_PER_DAY);

    const rolled = applyMatchToDailyProgress(state, result({ kills: 1 }), day2);
    expect(rolled.state.day).toBe('2026-12-30');
    expect(rolled.state.completed).toEqual([]);
    expect(rolled.state.bonusXpAwarded).toBe(0);
    for (const value of Object.values(rolled.state.progress)) {
      expect(value).toBeLessThanOrEqual(1);
    }
    const board = toDailyChallengeBoard(state, day2);
    expect(board.day).toBe('2026-12-30');
    expect(board.completedCount).toBe(0);
    expect(board.earnedRewardXp).toBe(0);
    expect(board.challenges.every((c) => c.progress === 0 && !c.completed)).toBe(true);
  });

  it('tolerates missing or malformed match results', () => {
    const now = utc(2026, 12, 29, 15, 0, 0);
    const applied = applyMatchToDailyProgress(undefined, {} as DailyMatchResult, now);
    expect(applied.bonusXp).toBe(0);
    const day = dayKeyForTime(now);
    for (const def of dailyChallengeDefinitions(day)) {
      expect((applied.state.progress[def.id] ?? 0) >= 0).toBe(true);
    }
    const weird = applyMatchToDailyProgress(undefined, {
      won: true,
      kills: Number.NaN,
      assists: -5,
      captures: Number.POSITIVE_INFINITY,
      medals: 2.6,
      xp: -100,
    }, now);
    expect(weird.state.progress['kills-10'] ?? 0).toBe(0);
    for (const value of Object.values(weird.state.progress)) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('sanitizeDailyProgress', () => {
  const day = '2026-12-29';
  const defs = dailyChallengeDefinitions(day);
  const ids = defs.map((d) => d.id);

  it('returns an empty state for malformed input or another day', () => {
    expect(sanitizeDailyProgress(undefined, day)).toEqual(emptyDailyProgress(day));
    expect(sanitizeDailyProgress(null, day)).toEqual(emptyDailyProgress(day));
    expect(sanitizeDailyProgress('nope', day)).toEqual(emptyDailyProgress(day));
    expect(sanitizeDailyProgress([], day)).toEqual(emptyDailyProgress(day));
    expect(sanitizeDailyProgress({ day: '2026-12-28' }, day)).toEqual(emptyDailyProgress(day));
    expect(sanitizeDailyProgress({ day }, day).day).toBe(day);
  });

  it('keeps only today ids, clamps values and drops invalid completed entries', () => {
    const raw = {
      day,
      progress: {
        [ids[0]]: 999_999,
        [ids[1]]: -4,
        [ids[2]]: 2.7,
        'kills-99': 500,
        'not-a-challenge': 10,
      },
      completed: [ids[0], ids[0], ids[1], 'kills-99', 42, null],
      bonusXpAwarded: 1_000_000,
    };
    const clean = sanitizeDailyProgress(raw, day);
    expect(clean.day).toBe(day);
    expect(Object.keys(clean.progress).sort()).toEqual([...ids].sort());
    expect(clean.progress[ids[0]]).toBe(defs[0].target);
    expect(clean.progress[ids[1]]).toBe(0);
    expect(clean.progress[ids[2]]).toBe(Math.min(defs[2].target, 3));
    expect(clean.progress['kills-99']).toBeUndefined();
    // ids[0] reached its target so it stays completed once; ids[1] did not.
    expect(clean.completed).toEqual([ids[0]]);
    expect(clean.completed.includes(ids[1])).toBe(false);
    const total = defs.reduce((sum, d) => sum + d.rewardXp, 0);
    expect(clean.bonusXpAwarded).toBe(total);
  });

  it('returns a fresh state and never mutates the input', () => {
    const raw = {
      day,
      progress: { [ids[0]]: 1 },
      completed: [],
      bonusXpAwarded: 0,
    };
    const snapshot = JSON.stringify(raw);
    const clean = sanitizeDailyProgress(raw, day);
    expect(JSON.stringify(raw)).toBe(snapshot);
    clean.progress[ids[0]] = 999;
    clean.completed.push(ids[0]);
    expect(JSON.stringify(raw)).toBe(snapshot);
  });

  it('is idempotent on already clean state', () => {
    const now = utc(2026, 12, 29, 15, 0, 0);
    const applied = applyMatchToDailyProgress(undefined, result({ won: true, kills: 4, xp: 900 }), now);
    const once = sanitizeDailyProgress(applied.state, day);
    const twice = sanitizeDailyProgress(once, day);
    expect(twice).toEqual(once);
    expect(sanitizeDailyProgress(once, day)).not.toBe(once);
  });
});

describe('daily challenge board', () => {
  it('shows today challenges, progress, rewards and reset time', () => {
    const now = utc(2026, 12, 29, 18, 0, 0);
    const day = dayKeyForTime(now);
    const defs = dailyChallengeDefinitions(day);
    const board = toDailyChallengeBoard(undefined, now);
    expect(board.day).toBe(day);
    expect(board.resetsAt).toBe(utc(2026, 12, 30, 0, 0, 0));
    expect(board.challenges).toHaveLength(DAILY_CHALLENGES_PER_DAY);
    expect(board.challenges.map((c) => c.id)).toEqual(defs.map((d) => d.id));
    expect(board.completedCount).toBe(0);
    expect(board.earnedRewardXp).toBe(0);
    expect(board.totalRewardXp).toBe(defs.reduce((sum, d) => sum + d.rewardXp, 0));
    for (const c of board.challenges) {
      expect(c.progress).toBe(0);
      expect(c.completed).toBe(false);
      expect(c.target).toBeGreaterThan(0);
      expect(c.title.length).toBeGreaterThan(0);
      expect(c.detail.length).toBeGreaterThan(0);
    }
  });

  it('reports completed count and earned XP after a match', () => {
    const now = utc(2026, 12, 29, 18, 0, 0);
    let state: DailyChallengeProgress | undefined;
    for (let i = 0; i < 6; i++) state = applyMatchToDailyProgress(state, maxedResult(), now).state;
    const board = toDailyChallengeBoard(state, now);
    expect(board.completedCount).toBe(DAILY_CHALLENGES_PER_DAY);
    expect(board.earnedRewardXp).toBe(board.totalRewardXp);
    expect(board.challenges.every((c) => c.completed && c.progress === c.target)).toBe(true);
  });

  it('sanitizes stale or malformed state for display', () => {
    const now = utc(2026, 12, 29, 18, 0, 0);
    const stale = { day: '2026-12-01', progress: { 'kills-10': 99 }, completed: ['kills-10'], bonusXpAwarded: 250 };
    const board = toDailyChallengeBoard(stale, now);
    expect(board.day).toBe('2026-12-29');
    expect(board.completedCount).toBe(0);
    expect(board.challenges.every((c) => c.progress === 0)).toBe(true);
    const weird = toDailyChallengeBoard({ day: '2026-12-29', progress: 'bad', completed: 'bad' } as unknown as DailyChallengeProgress, now);
    expect(weird.challenges).toHaveLength(DAILY_CHALLENGES_PER_DAY);
    expect(weird.completedCount).toBe(0);
  });
});

describe('module purity', () => {
  const source = fs.readFileSync(path.resolve('shared/challenges.ts'), 'utf8');

  it('has no randomness, wall clock reads or non-shared imports', () => {
    expect(source).not.toContain('Math.random');
    expect(source).not.toContain('Date.now');
    expect(source).not.toMatch(/from ['"]node:/);
    expect(source).not.toMatch(/from ['"](react|three|\.\.\/src|\.\.\/server)/);
    expect(source).not.toMatch(/^\s*import\s/m);
  });
});
