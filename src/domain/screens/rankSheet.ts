import { trainingDayKey } from "../day.ts";
import { rankSegmentFill } from "../rank.ts";
import { average, median } from "../stats.ts";
import { rankNames, rankViewForScore, resolveSettings, scenarioSnapshot, type RankView, type ScreenInput } from "./shared.ts";

/**
 * The score each row of the rank table is ranked by: the personal best, a statistic of the sheet's training day, the
 * average of the last N runs, or the average of the last N training days' averages.
 */
export type SheetMetric = "pb" | "dayAvg" | "dayBest" | "dayWorst" | "dayMedian" | "runs10" | "runs20" | "runs30" | "days1" | "days3" | "days5";

export interface RankSheetRow {
  name: string;
  category: string;
  subcategory: string;
  score: number | null;
  /** Rank reached by `score` (not necessarily the PB rank). */
  rank: RankView;
  /** How far `score` fills each rank's cell, 0..100, one per threshold. */
  fills: number[];
  thresholds: number[];
  /** Counted runs on the sheet's day. */
  dayRuns: number;
  /** Change of the daily average over the last 5 training days up to the sheet's day; null with fewer than 2 days. */
  trend: number | null;
}

export interface RankSheet {
  /** The training day the day metrics use: the latest one with a counted run in this benchmark. */
  day: string | null;
  rankNames: string[];
  rows: RankSheetRow[];
}

interface MetricInput {
  personalBest: number | null;
  scores: number[];
  dayScores: number[];
  dailyAverages: number[];
}

const lastRuns = (n: number) => ({ scores }: MetricInput) => average(scores.slice(-n));
const lastDays = (n: number) => ({ dailyAverages }: MetricInput) => average(dailyAverages.slice(-n));

const METRICS: Record<SheetMetric, (input: MetricInput) => number | null> = {
  pb: ({ personalBest }) => personalBest,
  dayAvg: ({ dayScores }) => average(dayScores),
  dayBest: ({ dayScores }) => (dayScores.length ? Math.max(...dayScores) : null),
  dayWorst: ({ dayScores }) => (dayScores.length ? Math.min(...dayScores) : null),
  dayMedian: ({ dayScores }) => median(dayScores),
  runs10: lastRuns(10),
  runs20: lastRuns(20),
  runs30: lastRuns(30),
  days1: lastDays(1),
  days3: lastDays(3),
  days5: lastDays(5),
};

const TREND_DAYS = 5;

/** The classic app's rank table under the new UI's rules: counted runs only, training days starting at the day-start hour. */
export function rankSheet(input: ScreenInput, metric: SheetMetric): RankSheet {
  const settings = resolveSettings(input.settings);
  const names = rankNames(input.rankColors);
  const dayOf = (date: string) => trainingDayKey(date, settings.dayStartHour);
  const snapshots = input.scenarios.map((scenario) => scenarioSnapshot(scenario, input, settings));
  const day = snapshots.flatMap((snapshot) => snapshot.counted.map((record) => dayOf(record.date))).sort().at(-1) ?? null;

  const rows = snapshots.map((snapshot): RankSheetRow => {
    const byDay = new Map<string, number[]>();
    snapshot.counted.forEach((record) => {
      const key = dayOf(record.date);
      byDay.set(key, [...(byDay.get(key) ?? []), record.score]);
    });
    const days = [...byDay.keys()].sort().filter((key) => day === null || key <= day);
    const dailyAverages = days.map((key) => average(byDay.get(key)!)!);
    const dayScores = day ? byDay.get(day) ?? [] : [];
    const score = METRICS[metric]({ personalBest: snapshot.personalBest, scores: snapshot.counted.map((record) => record.score), dayScores, dailyAverages });
    const recent = dailyAverages.slice(-TREND_DAYS);
    return {
      name: snapshot.scenario.name,
      category: snapshot.scenario.category || "",
      subcategory: snapshot.scenario.subcategory || "",
      score,
      rank: rankViewForScore(score, snapshot.thresholds, names),
      fills: snapshot.thresholds.map((_, index) => rankSegmentFill(score, snapshot.thresholds, index)),
      thresholds: snapshot.thresholds,
      dayRuns: dayScores.length,
      trend: recent.length >= 2 ? recent[recent.length - 1] - recent[0] : null,
    };
  });

  return { day, rankNames: names, rows };
}
