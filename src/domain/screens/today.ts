import { trainingDayKey } from "../day.ts";
import { recordKey } from "../exclusions.ts";
import { normalBand, stableLevel, weeklyBests, weeklyStableLevels, type StableWindow } from "../metrics.ts";
import { average } from "../stats.ts";
import { progressPercentForScore, rankIndexForScore } from "../rank.ts";
import { sameScenario } from "../scenario.ts";
import { rankNames, resolveSettings, scenarioSnapshot, type RankView, type ScreenInput } from "./shared.ts";

export interface TodayRunView {
  key: string;
  scenarioName: string;
  score: number;
  date: string;
  excluded: boolean;
  suspicious: boolean;
  /** Counts toward metrics under the current suspicious policy. */
  counts: boolean;
  /** Beat every earlier counted run of this scenario. */
  isPersonalBest: boolean;
  /** Rank index this single score reaches (-1 when unranked). */
  rankIndex: number;
  /** Which followed benchmark the run was counted under (set by todayAcross). */
  benchmarkId?: string;
}

export interface TodayScenarioView {
  /** Which followed benchmark this scenario belongs to (set by todayAcross); its ranks and colours are that benchmark's. */
  benchmarkId?: string;
  name: string;
  category: string;
  subcategory: string;
  thresholds: number[];
  /** Today's runs, oldest first, including excluded ones. */
  runs: TodayRunView[];
  countedRuns: number;
  /** Time of today's last run (counted or not), null when not played today. */
  lastPlayed: string | null;
  latest: number | null;
  todayAverage: number | null;
  todayBest: number | null;
  /** Best counted score before today. */
  previousBest: number | null;
  personalBest: number | null;
  newPersonalBest: boolean;
  personalBestGain: number | null;
  /** Rank by personal best. */
  rank: RankView;
  /** Ladder position (0..100) of the personal best. */
  personalBestProgress: number;
  /** Ladder position (0..100) of today's average, null when nothing counted today. */
  todayAverageProgress: number | null;
  stable: number | null;
  stableProgress: number | null;
  /** Personal best minus stable level: "occasionally hits" vs "reliably hits". */
  stableGap: number | null;
  /** Stable level from the runs before today: what a normal day looks like. */
  usual: number | null;
  /** Window the usual level was measured over: the stable window, or the last 10 runs when that window is empty. */
  usualWindow: StableWindow;
  /** Ladder position (0..100) of the usual level, for the hollow marker. */
  usualProgress: number | null;
  /** Today's average as a fraction of the personal best. */
  averageOfBest: number | null;
  /** Today's average minus the usual level. */
  averageVsUsual: number | null;

  // ---- Level, goal and progress (the redesigned hero) ----
  /** Normal range of the usual window: 25th and 75th percentile, null with fewer than 5 runs. */
  usualBand: [number, number] | null;
  /** Where the latest run, today's best and today's average fall against the normal range. */
  latestSide: BandSide | null;
  bestSide: BandSide | null;
  averageSide: BandSide | null;
  /** Latest run minus the usual level. */
  latestVsUsual: number | null;
  /** When the personal best was set (its first run at that score). */
  personalBestDate: string | null;
  /** Whether the usual level has caught up with the rank the personal best reached. */
  rankSettled: RankSettled;
  /** The rank line the personal best passed; null when unranked. */
  baseRank: RankLine | null;
  /** The next rank line, with what the personal best and the usual level still need; null at the top rank. */
  nextRank: (RankLine & { pbGap: number; usualGap: number | null }) | null;
  /** A near goal for the usual level. */
  subGoal: SubGoal | null;
  /** Usual level (measured over runs before today) and personal best at the end of each of the last 6 training weeks, oldest first. */
  weeklyUsual: Array<number | null>;
  weeklyBest: Array<number | null>;
  /** Change of the usual level over the last 4 weeks. */
  trend4w: number | null;
  /** Weeks until the usual level reaches the sub-goal at the 4-week pace; null when not improving. */
  etaWeeks: number | null;
}

/** "above" / "below" the normal range, or "in" it (normal variation). */
export type BandSide = "above" | "in" | "below";
/** solid: the usual level has passed the rank line; settling: only the personal best has; none: unranked. */
export type RankSettled = "solid" | "settling" | "none";
export interface RankLine {
  index: number;
  name: string;
  score: number;
}
export interface SubGoal {
  score: number;
  /** settle: lift the usual level over the current rank line; raise-normal: make the top of the normal range the usual level; next-rank: the next rank line. */
  reason: "settle" | "raise-normal" | "next-rank";
}

export const TREND_WEEKS = 6;

/**
 * Which side of the normal range a score falls on. Without a range (too few runs) a score within 1% of the usual level
 * counts as "in".
 */
export function bandSide(score: number | null, band: [number, number] | null, usual: number | null): BandSide | null {
  if (score === null) return null;
  if (band) return score > band[1] ? "above" : score < band[0] ? "below" : "in";
  if (usual === null) return null;
  if (Math.abs(score - usual) < Math.max(1, Math.abs(usual) * 0.01)) return "in";
  return score > usual ? "above" : "below";
}

const roundUpTo5 = (value: number) => Math.ceil(value / 5) * 5;

/**
 * The near goal: first settle the current rank (usual level over its line), then make today's good form — the top of the
 * normal range — the usual level. Never beyond the next rank line.
 */
export function subGoalFor(usual: number | null, band: [number, number] | null, base: RankLine | null, next: RankLine | null): SubGoal | null {
  if (usual === null) return null;
  if (base && usual < base.score) return { score: base.score, reason: "settle" };
  if (!band) return null;
  const raise = Math.max(roundUpTo5(band[1]), roundUpTo5(usual + 1));
  if (next && raise >= next.score) return { score: next.score, reason: "next-rank" };
  return { score: raise, reason: "raise-normal" };
}

export interface TodayView {
  dayKey: string;
  /** Every benchmark scenario, in benchmark order. */
  scenarios: TodayScenarioView[];
  /** Scenarios played today, most recently played first. */
  played: TodayScenarioView[];
  /** Every benchmark run played today, newest first. */
  feed: TodayRunView[];
  totals: {
    countedRuns: number;
    newPersonalBests: number;
    playedScenarios: number;
  };
  /** Counted runs today per benchmark id (todayAcross only), before shared scenarios are merged. */
  benchmarkRuns?: Record<string, number>;
}

export function todayScreen(input: ScreenInput): TodayView {
  const settings = resolveSettings(input.settings);
  const dayKey = trainingDayKey(input.now, settings.dayStartHour);
  const isToday = (date: string) => trainingDayKey(date, settings.dayStartHour) === dayKey;

  const scenarios: TodayScenarioView[] = input.scenarios.map((scenario) => {
    const snapshot = scenarioSnapshot(scenario, input, settings);
    let bestSoFar: number | null = null;
    const runs: TodayRunView[] = [];
    snapshot.runs.forEach((run) => {
      const { record } = run;
      const isPersonalBest = run.counts && (bestSoFar === null || record.score > bestSoFar);
      if (isToday(record.date)) {
        runs.push({
          key: recordKey(record),
          scenarioName: scenario.name,
          score: record.score,
          date: record.date,
          excluded: run.excluded || (run.suspicious && !run.counts),
          suspicious: run.suspicious,
          counts: run.counts,
          // The very first run ever is not announced as a new PB.
          isPersonalBest: isPersonalBest && bestSoFar !== null,
          rankIndex: rankIndexForScore(record.score, snapshot.thresholds),
        });
      }
      if (run.counts) bestSoFar = bestSoFar === null ? record.score : Math.max(bestSoFar, record.score);
    });

    const counted = runs.filter((run) => run.counts).map((run) => run.score);
    const before = snapshot.counted.filter((record) => !isToday(record.date));
    const todayBest = counted.length ? Math.max(...counted) : null;
    const todayAverage = average(counted);
    const previousBest = before.length ? Math.max(...before.map((record) => record.score)) : null;
    const newPersonalBest = todayBest !== null && previousBest !== null && todayBest > previousBest;
    const context = { now: input.now, dayStartHour: settings.dayStartHour };
    // On the first training day of a week "this week before today" is empty; the last 10 runs still say what is normal.
    const windowed = stableLevel(before, settings.stableWindow, context);
    const usualWindow: StableWindow = windowed === null && settings.stableWindow === "week" ? "last10" : settings.stableWindow;
    const usual = usualWindow === settings.stableWindow ? windowed : stableLevel(before, usualWindow, context);
    const { personalBest, thresholds } = snapshot;
    const latest = counted.length ? counted[counted.length - 1] : null;

    const usualBand = normalBand(before, usualWindow, context);
    const names = rankNames(input.rankColors);
    const rankIndex = snapshot.rank.index;
    const baseRank: RankLine | null = rankIndex >= 0 ? { index: rankIndex, name: snapshot.rank.name, score: thresholds[rankIndex] } : null;
    const nextIndex = rankIndex + 1;
    const nextLine: RankLine | null = nextIndex < thresholds.length ? { index: nextIndex, name: snapshot.rank.next?.name ?? names[nextIndex] ?? "", score: thresholds[nextIndex] } : null;
    const nextRank = nextLine
      ? { ...nextLine, pbGap: nextLine.score - (personalBest ?? 0), usualGap: usual === null ? null : Math.max(0, nextLine.score - usual) }
      : null;
    const subGoal = subGoalFor(usual, usualBand, baseRank, nextLine);
    const weeklyUsual = weeklyStableLevels(before, TREND_WEEKS, usualWindow, context);
    const weeklyBest = weeklyBests(snapshot.counted, TREND_WEEKS, context);
    const now4 = weeklyUsual[TREND_WEEKS - 1];
    const then4 = weeklyUsual[TREND_WEEKS - 5];
    const trend4w = now4 !== null && then4 !== null ? now4 - then4 : null;
    const pace = trend4w === null ? 0 : trend4w / 4;
    const etaWeeks = subGoal && usual !== null && pace > 0 && subGoal.score > usual ? Math.ceil((subGoal.score - usual) / pace) : null;
    const pbRecord = personalBest === null ? undefined : snapshot.counted.find((record) => record.score === personalBest);

    return {
      name: scenario.name,
      category: scenario.category || "",
      subcategory: scenario.subcategory || "",
      thresholds,
      runs,
      countedRuns: counted.length,
      lastPlayed: runs.at(-1)?.date ?? null,
      latest,
      todayAverage,
      todayBest,
      previousBest,
      personalBest,
      newPersonalBest,
      personalBestGain: newPersonalBest && previousBest !== null && todayBest !== null ? todayBest - previousBest : null,
      rank: snapshot.rank,
      personalBestProgress: snapshot.rank.progress,
      todayAverageProgress: todayAverage === null || !thresholds.length ? null : progressPercentForScore(todayAverage, thresholds),
      stable: snapshot.stable,
      stableProgress: snapshot.stableProgress,
      stableGap: personalBest !== null && snapshot.stable !== null ? personalBest - snapshot.stable : null,
      usual,
      usualWindow,
      usualProgress: usual === null || !thresholds.length ? null : progressPercentForScore(usual, thresholds),
      averageOfBest: todayAverage !== null && personalBest ? todayAverage / personalBest : null,
      averageVsUsual: todayAverage !== null && usual !== null ? todayAverage - usual : null,
      usualBand,
      latestSide: bandSide(latest, usualBand, usual),
      bestSide: bandSide(todayBest, usualBand, usual),
      averageSide: bandSide(todayAverage, usualBand, usual),
      latestVsUsual: latest !== null && usual !== null ? latest - usual : null,
      personalBestDate: pbRecord?.date ?? null,
      rankSettled: !baseRank ? "none" : usual !== null && usual >= baseRank.score ? "solid" : "settling",
      baseRank,
      nextRank,
      subGoal,
      weeklyUsual,
      weeklyBest,
      trend4w,
      etaWeeks,
    };
  });

  const played = scenarios
    .filter((scenario) => scenario.runs.length)
    .sort((a, b) => new Date(b.lastPlayed!).getTime() - new Date(a.lastPlayed!).getTime());

  const feed = scenarios
    .flatMap((scenario) => scenario.runs)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const scenariosWithNewBest = new Set(feed.filter((run) => run.isPersonalBest).map((run) => run.scenarioName));

  return {
    dayKey,
    scenarios,
    played,
    feed,
    totals: {
      countedRuns: feed.filter((run) => run.counts).length,
      newPersonalBests: scenariosWithNewBest.size,
      playedScenarios: played.length,
    },
  };
}

export interface BenchmarkInput {
  id: string;
  input: ScreenInput;
}

/**
 * Today across several followed benchmarks. Each is computed with its own thresholds and rank names, then merged in the
 * given order. A scenario followed in two benchmarks shows once, under the first; its runs count once. `benchmarkRuns`
 * still counts each benchmark's own runs, for the filter buttons.
 */
export function todayAcross(benchmarks: BenchmarkInput[]): TodayView {
  if (!benchmarks.length) throw new Error("todayAcross needs at least one benchmark");
  const views = benchmarks.map(({ id, input }) => {
    const view = todayScreen(input);
    return { ...view, scenarios: view.scenarios.map((scenario) => ({ ...scenario, benchmarkId: id, runs: scenario.runs.map((run) => ({ ...run, benchmarkId: id })) })) };
  });
  const benchmarkRuns: Record<string, number> = {};
  views.forEach((view, index) => (benchmarkRuns[benchmarks[index].id] = view.scenarios.reduce((sum, scenario) => sum + scenario.countedRuns, 0)));
  const names = new Set<string>();
  const scenarios = views.flatMap((view) => view.scenarios).filter((scenario) => (names.has(scenario.name) ? false : (names.add(scenario.name), true)));
  const played = scenarios
    .filter((scenario) => scenario.runs.length)
    .sort((a, b) => new Date(b.lastPlayed!).getTime() - new Date(a.lastPlayed!).getTime());
  const seen = new Set<string>();
  const feed = scenarios
    .flatMap((scenario) => scenario.runs)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .filter((run) => (seen.has(run.key) ? false : (seen.add(run.key), true)));
  return {
    dayKey: views[0].dayKey,
    scenarios,
    played,
    feed,
    totals: {
      countedRuns: feed.filter((run) => run.counts).length,
      newPersonalBests: new Set(feed.filter((run) => run.isPersonalBest).map((run) => run.scenarioName)).size,
      playedScenarios: played.length,
    },
    benchmarkRuns,
  };
}

/** Stable key of a scenario across benchmarks: the same scenario can be followed in two of them. */
export function scenarioKey(scenario: Pick<TodayScenarioView, "benchmarkId" | "name">): string {
  return `${scenario.benchmarkId ?? ""}|${scenario.name}`;
}

/**
 * "Next up" suggestion: the lowest-ranked scenario (by PB ladder progress) not played today.
 * Falls back to the lowest-ranked other scenario once everything has been played.
 */
export function suggestNextScenario(view: TodayView, currentName?: string): TodayScenarioView | null {
  const others = view.scenarios.filter((scenario) => !currentName || !sameScenario(scenario.name, currentName));
  const unplayed = others.filter((scenario) => !scenario.runs.length);
  const pool = unplayed.length ? unplayed : others;
  return pool.slice().sort((a, b) => a.personalBestProgress - b.personalBestProgress)[0] ?? null;
}
