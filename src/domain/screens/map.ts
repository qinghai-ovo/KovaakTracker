import { categoryRankPosition, overallRankPosition } from "../category.ts";
import { weekComparison, weeklyAverages, type WeekComparison } from "../metrics.ts";
import { average } from "../stats.ts";
import { rankNames, rankViewFromProgress, resolveSettings, scenarioSnapshot, type RankView, type ScreenInput } from "./shared.ts";

export interface MapScenarioView {
  name: string;
  category: string;
  subcategory: string;
  thresholds: number[];
  personalBest: number | null;
  /** Rank by personal best. */
  rank: RankView;
  stable: number | null;
  stableProgress: number | null;
  week: WeekComparison;
  /** Average score of the last 6 training weeks, oldest first. */
  weeklyAverages: Array<number | null>;
  /** Counted runs of all time. */
  totalRuns: number;
  /** Counted runs up to now, oldest first, for the score trend. */
  runs: TrendRun[];
  /** Trained this week. */
  trained: boolean;
}

export type TrendRun = { score: number; date: string };
/** The score trend's ranges: the last 10 runs, the last 7 or 30 days, or weekly averages over 6 training weeks. */
export type TrendRange = "runs10" | "days7" | "days30" | "weeks6";

export interface ScoreTrend {
  /** One point per run, or per training week for "weeks6" (null for a week without runs). */
  points: Array<{ score: number | null; date: string | null }>;
  /** Trailing average of the last 5 points; empty with fewer than 4 runs (never for weekly points). */
  movingAverage: Array<number | null>;
}

const DAY_MS = 86_400_000;
const MOVING_WINDOW = 5;

export function scoreTrend(runs: TrendRun[], range: TrendRange, weekly: Array<number | null>, now: Date): ScoreTrend {
  if (range === "weeks6") return { points: weekly.map((score) => ({ score, date: null })), movingAverage: [] };
  const since = range === "days7" ? now.getTime() - 7 * DAY_MS : range === "days30" ? now.getTime() - 30 * DAY_MS : -Infinity;
  const inRange = runs.filter((run) => new Date(run.date).getTime() >= since);
  const shown = range === "runs10" ? inRange.slice(-10) : inRange;
  const movingAverage =
    shown.length < 4 ? [] : shown.map((_, index) => average(shown.slice(Math.max(0, index - MOVING_WINDOW + 1), index + 1).map((run) => run.score)));
  return { points: shown.map((run) => ({ score: run.score, date: run.date })), movingAverage };
}

export interface MapSubcategoryView {
  name: string;
  scenarios: MapScenarioView[];
}

export interface MapCategoryView {
  name: string;
  /** Category rank from the average PB ladder progress of its scenarios. */
  rank: RankView;
  /** Average weekly score change (%) of the scenarios trained this week; null when none were. */
  deltaPercent: number | null;
  scenarioCount: number;
  trainedCount: number;
  weekRuns: number;
  subcategories: MapSubcategoryView[];
}

export interface MapView {
  categories: MapCategoryView[];
  /** Sidebar overall rank, computed like KovaaK's benchmark page: average progress of all scenarios. */
  overall: RankView;
  insights: {
    weakestCategory: MapCategoryView | null;
    /** Scenario whose PB is proportionally closest to the next rank line. */
    closestRankUp: MapScenarioView | null;
    coverage: { trained: number; total: number };
  };
}

function groupInOrder<T>(items: T[], keyOf: (item: T) => string): Array<{ key: string; items: T[] }> {
  const groups = new Map<string, T[]>();
  items.forEach((item) => {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) || []), item]);
  });
  return [...groups].map(([key, groupItems]) => ({ key, items: groupItems }));
}

export function mapScreen(input: ScreenInput): MapView {
  const settings = resolveSettings(input.settings);
  const names = rankNames(input.rankColors);

  const scenarios: MapScenarioView[] = input.scenarios.map((scenario) => {
    const snapshot = scenarioSnapshot(scenario, input, settings);
    const week = weekComparison(snapshot.counted, { now: input.now, dayStartHour: settings.dayStartHour });
    return {
      name: scenario.name,
      category: scenario.category || "",
      subcategory: scenario.subcategory || "",
      thresholds: snapshot.thresholds,
      personalBest: snapshot.personalBest,
      rank: snapshot.rank,
      stable: snapshot.stable,
      stableProgress: snapshot.stableProgress,
      week,
      weeklyAverages: weeklyAverages(snapshot.counted, 6, { now: input.now, dayStartHour: settings.dayStartHour }),
      totalRuns: snapshot.counted.length,
      runs: snapshot.counted.map((record) => ({ score: record.score, date: record.date })),
      trained: week.currentRuns > 0,
    };
  });

  const categories: MapCategoryView[] = groupInOrder(scenarios, (scenario) => scenario.category).map(({ key, items }) => {
    const trained = items.filter((item) => item.trained);
    const deltas = trained.map((item) => item.week.deltaPercent).filter((delta): delta is number => delta !== null);
    const position = categoryRankPosition(items.map((item) => item.rank.progress), names.length);
    return {
      name: key,
      rank: rankViewFromProgress(position.progress, names),
      deltaPercent: deltas.length ? average(deltas) : null,
      scenarioCount: items.length,
      trainedCount: trained.length,
      weekRuns: items.reduce((sum, item) => sum + item.week.currentRuns, 0),
      subcategories: groupInOrder(items, (item) => item.subcategory).map((group) => ({ name: group.key, scenarios: group.items })),
    };
  });

  const overallPosition = overallRankPosition(
    scenarios.map((scenario) => scenario.rank.progress),
    names.length,
  );

  const weakestCategory = categories.slice().sort((a, b) => a.rank.progress - b.rank.progress)[0] ?? null;
  const closestRankUp =
    scenarios
      .filter((scenario) => scenario.personalBest !== null && scenario.rank.next !== null)
      .sort((a, b) => b.rank.inRank - a.rank.inRank)[0] ?? null;

  return {
    categories,
    overall: rankViewFromProgress(overallPosition.progress, names),
    insights: {
      weakestCategory,
      closestRankUp,
      coverage: { trained: scenarios.filter((scenario) => scenario.trained).length, total: scenarios.length },
    },
  };
}
