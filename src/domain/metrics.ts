import { average, quantile } from "./stats.ts";
import { DEFAULT_DAY_START_HOUR, isDayInRange, previousTrainingWeek, trainingDayKey, trainingWeekRange } from "./day.ts";
import type { ScoreRecord } from "./types.ts";

/** How the "stable level" (hollow marker) is measured. */
export type StableWindow = "last10" | "last20" | "week";

export interface MetricsContext {
  now: Date;
  dayStartHour?: number;
}

type Run = Pick<ScoreRecord, "score" | "date">;

function time(run: Run): number {
  return new Date(run.date).getTime();
}

/** Oldest first; runs without a valid date are dropped. */
export function chronological<T extends Run>(runs: T[]): T[] {
  return runs.filter((run) => Number.isFinite(time(run))).sort((a, b) => time(a) - time(b));
}

export function personalBest(runs: Run[]): number | null {
  const scores = runs.map((run) => run.score).filter((score) => Number.isFinite(score));
  return scores.length ? Math.max(...scores) : null;
}

export interface WeekComparison {
  current: number | null;
  previous: number | null;
  currentRuns: number;
  previousRuns: number;
  /** Change of the weekly average score in percent, null unless both weeks have runs. */
  deltaPercent: number | null;
}

export function weekComparison(runs: Run[], { now, dayStartHour = DEFAULT_DAY_START_HOUR }: MetricsContext): WeekComparison {
  const currentRange = trainingWeekRange(now, dayStartHour);
  const previousRange = previousTrainingWeek(currentRange);
  const currentScores: number[] = [];
  const previousScores: number[] = [];
  runs.forEach((run) => {
    if (time(run) > now.getTime()) return;
    const dayKey = trainingDayKey(run.date, dayStartHour);
    if (isDayInRange(dayKey, currentRange)) currentScores.push(run.score);
    else if (isDayInRange(dayKey, previousRange)) previousScores.push(run.score);
  });
  const current = average(currentScores);
  const previous = average(previousScores);
  return {
    current,
    previous,
    currentRuns: currentScores.length,
    previousRuns: previousScores.length,
    deltaPercent: current !== null && previous ? ((current - previous) / previous) * 100 : null,
  };
}

/**
 * The runs the stable level is measured over: the last 10 or 20 runs, or this training week's runs
 * ("week" falls back to last week's when nothing was played this week).
 */
export function stableWindowRuns<T extends Run>(runs: T[], window: StableWindow, { now, dayStartHour = DEFAULT_DAY_START_HOUR }: MetricsContext): T[] {
  const past = chronological(runs).filter((run) => time(run) <= now.getTime());
  if (window === "week") {
    const current = trainingWeekRange(now, dayStartHour);
    const inWeek = (range: ReturnType<typeof trainingWeekRange>) => past.filter((run) => isDayInRange(trainingDayKey(run.date, dayStartHour), range));
    const thisWeek = inWeek(current);
    return thisWeek.length ? thisWeek : inWeek(previousTrainingWeek(current));
  }
  return past.slice(window === "last20" ? -20 : -10);
}

/**
 * The score a player reliably hits, shown as the hollow marker next to the personal best.
 * "week" falls back to last week's average when nothing was played this week.
 */
export function stableLevel(runs: Run[], window: StableWindow, context: MetricsContext): number | null {
  return average(stableWindowRuns(runs, window, context).map((run) => run.score));
}

/** Fewest runs a normal range is computed from; with fewer the quartiles say little. */
export const NORMAL_BAND_MIN_RUNS = 5;

/** The normal range of the stable window: its 25th and 75th percentile, null with fewer than NORMAL_BAND_MIN_RUNS runs. */
export function normalBand(runs: Run[], window: StableWindow, context: MetricsContext): [number, number] | null {
  const scores = stableWindowRuns(runs, window, context).map((run) => run.score);
  if (scores.length < NORMAL_BAND_MIN_RUNS) return null;
  const low = quantile(scores, 0.25);
  const high = quantile(scores, 0.75);
  return low === null || high === null ? null : [low, high];
}

/** Last moment of each of the last `weeks` training weeks (the current one capped at `now`), oldest first. */
function weekEnds(weeks: number, { now, dayStartHour = DEFAULT_DAY_START_HOUR }: MetricsContext): Date[] {
  const ranges = [trainingWeekRange(now, dayStartHour)];
  while (ranges.length < weeks) ranges.unshift(previousTrainingWeek(ranges[0]));
  return ranges.map((range) => {
    const [year, month, day] = range.end.split("-").map(Number);
    const end = new Date(year, month - 1, day + 1, dayStartHour, 0, 0, -1);
    return end.getTime() > now.getTime() ? now : end;
  });
}

/** The stable level as it stood at the end of each of the last `weeks` training weeks, oldest first. */
export function weeklyStableLevels(runs: Run[], weeks: number, window: StableWindow, context: MetricsContext): Array<number | null> {
  return weekEnds(weeks, context).map((end) => stableLevel(runs, window, { ...context, now: end }));
}

/** The personal best as it stood at the end of each of the last `weeks` training weeks, oldest first. */
export function weeklyBests(runs: Run[], weeks: number, context: MetricsContext): Array<number | null> {
  return weekEnds(weeks, context).map((end) => personalBest(runs.filter((run) => time(run) <= end.getTime())));
}

/** Average score of each of the last `weeks` training weeks, oldest first (null for weeks without runs). */
export function weeklyAverages(runs: Run[], weeks: number, { now, dayStartHour = DEFAULT_DAY_START_HOUR }: MetricsContext): Array<number | null> {
  const ranges = [trainingWeekRange(now, dayStartHour)];
  while (ranges.length < weeks) ranges.unshift(previousTrainingWeek(ranges[0]));
  const buckets = ranges.map(() => [] as number[]);
  runs.forEach((run) => {
    if (time(run) > now.getTime()) return;
    const dayKey = trainingDayKey(run.date, dayStartHour);
    const index = ranges.findIndex((range) => isDayInRange(dayKey, range));
    if (index >= 0) buckets[index].push(run.score);
  });
  return buckets.map((scores) => average(scores));
}
