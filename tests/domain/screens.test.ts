import { test } from "node:test";
import assert from "node:assert/strict";
import { bandSide, scenarioKey, subGoalFor, suggestNextScenario, todayAcross, todayScreen } from "../../src/domain/screens/today.ts";
import { mapScreen, scoreTrend } from "../../src/domain/screens/map.ts";
import { rankSheet } from "../../src/domain/screens/rankSheet.ts";
import { NOW, mapFixture, rankColors, recordsLookup, todayFixture } from "../../src/data/fixtures/designSample.ts";

const close = (actual: number | null, expected: number, message?: string) =>
  assert.ok(actual !== null && Math.abs(actual - expected) < 1e-6, `${message ?? ""} expected ${expected}, got ${actual}`);

function buildToday(overrides: Partial<Parameters<typeof todayScreen>[0]> = {}) {
  const { scenarios, records } = todayFixture();
  return todayScreen({ scenarios, rankColors, recordsForScenario: recordsLookup(records), exclusions: {}, now: NOW, ...overrides });
}

test("today: Smoothbot Arm matches the design (rank by PB, stable marker, in-rank progress)", () => {
  const view = buildToday();
  assert.equal(view.dayKey, "2026-11-03");
  const arm = view.scenarios.find((s) => s.name === "Smoothbot Arm")!;
  assert.equal(arm.rank.name, "Puffin");
  close(arm.rank.inRank, 20 / 240);
  assert.deepEqual(arm.rank.next, { index: 4, name: "Penguin", points: 220 });
  assert.equal(arm.personalBest, 2740);
  assert.equal(arm.previousBest, 2720);
  assert.equal(arm.newPersonalBest, true);
  assert.equal(arm.personalBestGain, 20);
  assert.equal(arm.runs.length, 4);
  assert.equal(arm.countedRuns, 3, "980 is suspicious and ignored by default");
  assert.deepEqual(arm.runs.map((r) => [r.score, r.excluded, r.suspicious]), [[2610, false, false], [2702, false, false], [980, true, true], [2740, false, false]]);
  assert.equal(arm.latest, 2740);
  close(arm.todayAverage, (2610 + 2702 + 2740) / 3);
  close(arm.stable, 2677.2, "stable = last 10 counted runs");
  close(arm.stableGap, 2740 - 2677.2);
  assert.ok(arm.stableProgress! < arm.personalBestProgress);

  // Today against the usual level (the stable window over the runs before today) and the PB.
  const average = (2610 + 2702 + 2740) / 3;
  close(arm.usual, 2647, "last 10 runs before today");
  close(arm.averageVsUsual, average - 2647);
  close(arm.averageOfBest, average / 2740);
  assert.ok(arm.todayAverageProgress! > arm.usualProgress! && arm.todayAverageProgress! < arm.personalBestProgress);
});

test("today: played scenarios, totals, feed and suggestion", () => {
  const view = buildToday();
  assert.deepEqual(view.scenarios.map((s) => [s.name, s.rank.name]), [
    ["Smoothbot Arm", "Puffin"],
    ["Wrist Strafe", "Ermine"],
    ["Speed Switch", "Ermine"],
    ["Pasu Reading", "Ermine"],
    ["Micro Flick", "Lemming"],
    ["Controlsphere", "Ermine"],
  ]);
  assert.deepEqual(view.played.map((s) => s.name), ["Pasu Reading", "Speed Switch", "Wrist Strafe", "Smoothbot Arm"], "only played scenarios, most recent first");
  assert.deepEqual(view.totals, { countedRuns: 9, newPersonalBests: 3, playedScenarios: 4 });
  const micro = view.scenarios.find((s) => s.name === "Micro Flick")!;
  assert.deepEqual([micro.runs.length, micro.lastPlayed, micro.todayAverage, micro.averageVsUsual], [0, null, null, null]);
  assert.equal(view.feed.length, 10);
  assert.equal(view.feed[0].scenarioName, "Pasu Reading", "newest first");
  assert.deepEqual(view.feed.filter((r) => r.isPersonalBest).map((r) => `${r.scenarioName} ${r.score}`).sort(), [
    "Smoothbot Arm 2740",
    "Speed Switch 1420",
    "Wrist Strafe 1955",
  ]);
  assert.equal(suggestNextScenario(view, "Smoothbot Arm")?.name, "Micro Flick");
  assert.equal(suggestNextScenario(view, "Micro Flick")?.name, "Controlsphere");
});

test("today: settings change the result everywhere", () => {
  const warn = buildToday({ settings: { suspiciousPolicy: "warn" } });
  const arm = warn.scenarios.find((s) => s.name === "Smoothbot Arm")!;
  assert.equal(arm.countedRuns, 4, "suspicious runs count when the policy is 'warn'");
  assert.equal(arm.runs[2].excluded, false);
  assert.equal(arm.runs[2].suspicious, true);

  const last20 = buildToday({ settings: { stableWindow: "last20" } });
  close(last20.scenarios[0].stable, (26_470 + 2610 + 2702 + 2740) / 13);
});

test("today: a run at 02:30 still belongs to the previous training day", () => {
  const { scenarios, records } = todayFixture();
  records.push({ id: "late", scenario: "Pasu Reading", score: 875, date: "2026-11-04T02:30:00", source: "csv" });
  const view = todayScreen({ scenarios, rankColors, recordsForScenario: recordsLookup(records), exclusions: {}, now: new Date(2026, 10, 4, 3, 0) });
  assert.equal(view.dayKey, "2026-11-03");
  assert.equal(view.scenarios.find((s) => s.name === "Pasu Reading")!.countedRuns, 2);
});

test("today: level, normal range, rank status and the gap to the next rank", () => {
  const view = buildToday();
  const pasu = view.scenarios.find((s) => s.name === "Pasu Reading")!;
  close(pasu.usual, 858.5);
  assert.deepEqual(pasu.usualBand, [851.25, 864.25]);
  assert.equal(pasu.latest, 870);
  assert.equal(pasu.latestSide, "above");
  close(pasu.latestVsUsual, 11.5);
  assert.equal(pasu.bestSide, "above");
  assert.equal(pasu.personalBestDate, "2026-10-30T20:00:00");
  assert.equal(pasu.rankSettled, "settling", "PB 880 passed Ermine 870, the usual level has not");
  assert.deepEqual(pasu.baseRank, { index: 2, name: "Ermine", score: 870 });
  assert.deepEqual(pasu.nextRank, { index: 3, name: "Puffin", score: 950, pbGap: 70, usualGap: 91.5 });
  assert.deepEqual(pasu.subGoal, { score: 870, reason: "settle" });
  assert.equal(pasu.weeklyUsual.length, 6);
  assert.equal(pasu.trend4w, null, "the sample has only ten days of history");

  const micro = view.scenarios.find((s) => s.name === "Micro Flick")!;
  assert.deepEqual([micro.latestSide, micro.bestSide, micro.latestVsUsual], [null, null, null], "not played today");
});

test("today: four-week trend of the usual level and the time to the sub-goal", () => {
  const scenarios = [{ name: "Trend", category: "C", subcategory: "S", rankMaxes: [100, 200, 300] }];
  const days = [new Date(2026, 8, 30), new Date(2026, 9, 7), new Date(2026, 9, 14), new Date(2026, 9, 21), new Date(2026, 9, 28), new Date(2026, 10, 2)];
  const pad = (value: number) => String(value).padStart(2, "0");
  const records = days.flatMap((day, week) =>
    Array.from({ length: 10 }, (_, i) => ({
      id: `t${week}-${i}`,
      scenario: "Trend",
      score: 100 + 10 * week,
      date: `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}T20:${pad(i)}:00`,
      source: "csv" as const,
    })),
  );
  const view = todayScreen({ scenarios, rankColors, recordsForScenario: recordsLookup(records), exclusions: {}, now: NOW });
  const trend = view.scenarios[0];
  assert.deepEqual(trend.weeklyUsual, [100, 110, 120, 130, 140, 150]);
  assert.deepEqual(trend.weeklyBest, [100, 110, 120, 130, 140, 150]);
  assert.equal(trend.trend4w, 40);
  assert.equal(trend.rankSettled, "solid");
  assert.deepEqual(trend.subGoal, { score: 155, reason: "raise-normal" }, "every run is 150, so the goal is one step above");
  assert.equal(trend.etaWeeks, 1, "10 points a week, 5 to go");
});

test("today: sub-goal and normal-range rules", () => {
  const ermine = { index: 2, name: "Ermine", score: 870 };
  const puffin = { index: 3, name: "Puffin", score: 950 };
  assert.deepEqual(subGoalFor(851, [842, 860], ermine, puffin), { score: 870, reason: "settle" });
  assert.deepEqual(subGoalFor(905, [893, 914], ermine, puffin), { score: 915, reason: "raise-normal" });
  assert.deepEqual(subGoalFor(940, [930, 948], ermine, puffin), { score: 950, reason: "next-rank" });
  assert.equal(subGoalFor(905, null, ermine, puffin), null, "no normal range yet");
  assert.equal(subGoalFor(null, [1, 2], null, puffin), null);

  assert.equal(bandSide(870, [842, 860], 851), "above");
  assert.equal(bandSide(850, [842, 860], 851), "in");
  assert.equal(bandSide(842, [842, 860], 851), "in", "the edges belong to the range");
  assert.equal(bandSide(800, [842, 860], 851), "below");
  assert.equal(bandSide(855, null, 851), "in", "without a range: within 1% of the usual level");
  assert.equal(bandSide(870, null, 851), "above");
  assert.equal(bandSide(null, [842, 860], 851), null);
});

test("today across benchmarks: each keeps its own ranks, a shared scenario shows once", () => {
  const { scenarios, records } = todayFixture();
  const lookup = recordsLookup(records);
  const input = (list: typeof scenarios) => ({ scenarios: list, rankColors, recordsForScenario: lookup, exclusions: {}, now: NOW });
  const first = scenarios.slice(0, 4);
  const second = scenarios.slice(3);
  const view = todayAcross([{ id: "a", input: input(first) }, { id: "b", input: input(second) }]);
  const single = buildToday();

  assert.equal(view.scenarios.length, 6, "the shared scenario once, under the first benchmark");
  assert.deepEqual(view.scenarios.filter((s) => s.name === "Pasu Reading").map((s) => s.benchmarkId), ["a"]);
  assert.equal(scenarioKey(view.scenarios[0]), "a|Smoothbot Arm");
  assert.deepEqual(view.benchmarkRuns, { a: 9, b: 1 }, "each benchmark still counts its own runs");
  assert.deepEqual(view.totals, single.totals, "same runs, same totals: the shared scenario is not counted twice");
  assert.equal(view.feed.length, single.feed.length);
  assert.deepEqual(view.feed.map((run) => run.key), single.feed.map((run) => run.key));
  assert.equal(view.feed.find((run) => run.scenarioName === "Smoothbot Arm")?.benchmarkId, "a");
  assert.deepEqual(view.played.map((s) => s.name), ["Pasu Reading", "Speed Switch", "Wrist Strafe", "Smoothbot Arm"]);

  const onlyB = todayAcross([{ id: "b", input: input(second) }]);
  assert.deepEqual(onlyB.played.map((s) => s.name), ["Pasu Reading"]);
  assert.equal(onlyB.totals.countedRuns, 1);
});

test("rank sheet: every metric under the new UI's rules", () => {
  const { scenarios, records } = todayFixture();
  const input = { scenarios, rankColors, recordsForScenario: recordsLookup(records), exclusions: {}, now: NOW };
  const row = (metric: Parameters<typeof rankSheet>[1], name = "Smoothbot Arm") => rankSheet(input, metric).rows.find((r) => r.name === name)!;

  assert.equal(rankSheet(input, "pb").day, "2026-11-03", "the latest training day with a counted run");
  assert.equal(row("pb").score, 2740);
  close(row("dayAvg").score, (2610 + 2702 + 2740) / 3);
  assert.equal(row("dayBest").score, 2740);
  assert.equal(row("dayWorst").score, 2610, "the suspicious 980 does not count");
  assert.equal(row("dayMedian").score, 2702);
  close(row("runs10").score, 2677.2, "same as the stable level over the last 10 counted runs");
  close(row("days1").score, (2610 + 2702 + 2740) / 3);
  close(row("days3").score, (2640 + 2700 + (2610 + 2702 + 2740) / 3) / 3, "Nov 1, Nov 2 and today");
  assert.equal(row("pb").dayRuns, 3);
  close(row("pb").trend, (2610 + 2702 + 2740) / 3 - 2690, "today's average minus Oct 30's");

  const pb = row("pb");
  assert.equal(pb.rank.name, "Puffin");
  assert.deepEqual(pb.fills.slice(0, 5).map(Math.round), [100, 100, 100, 100, 8], "full up to Puffin, 20 of 240 into the next cell");

  const micro = row("dayAvg", "Micro Flick");
  assert.deepEqual([micro.score, micro.dayRuns, micro.rank.name], [null, 0, "未定级"], "not played on the sheet's day");
  assert.equal(row("pb", "Micro Flick").score, 990);
});

test("map: score trend ranges and the 5-run moving average", () => {
  const runs = Array.from({ length: 40 }, (_, i) => ({ score: 100 + i, date: new Date(NOW.getTime() - (39 - i) * 86_400_000).toISOString() }));

  const ten = scoreTrend(runs, "runs10", [], NOW);
  assert.deepEqual(ten.points.map((p) => p.score), [130, 131, 132, 133, 134, 135, 136, 137, 138, 139]);
  assert.equal(ten.movingAverage[0], 130, "the first point averages only itself");
  assert.equal(ten.movingAverage[9], (135 + 136 + 137 + 138 + 139) / 5);

  assert.equal(scoreTrend(runs, "days7", [], NOW).points.length, 8, "today and the 7 days before");
  assert.equal(scoreTrend(runs, "days30", [], NOW).points.length, 31);
  assert.deepEqual(scoreTrend(runs.slice(0, 3), "runs10", [], NOW).movingAverage, [], "no moving average under 4 runs");

  const weekly = scoreTrend(runs, "weeks6", [null, 110, 120, null, 130, 135], NOW);
  assert.deepEqual(weekly.points.map((p) => p.score), [null, 110, 120, null, 130, 135]);
  assert.deepEqual(weekly.movingAverage, []);
});

test("map: scenario rows use PB rank, weekly averages and the stable marker", () => {
  const { scenarios, records } = mapFixture();
  const view = mapScreen({ scenarios, rankColors, recordsForScenario: recordsLookup(records), exclusions: {}, now: NOW, settings: { stableWindow: "week" } });
  const rows = view.categories.flatMap((c) => c.subcategories.flatMap((s) => s.scenarios));
  const arm = rows.find((r) => r.name === "Smoothbot Arm")!;
  assert.equal(arm.rank.name, "Puffin");
  assert.equal(arm.week.current, 2700);
  assert.equal(arm.week.previous, 2650);
  close(arm.week.deltaPercent, (50 / 2650) * 100);
  assert.equal(arm.stable, 2700);

  const micro = rows.find((r) => r.name === "Micro Flick")!;
  assert.equal(micro.rank.name, "Lemming");
  close(micro.rank.inRank, 90 / 110);
  close(micro.stableProgress, ((1 + 65 / 110) / 9) * 100);

  const tiny = rows.find((r) => r.name === "Tiny Track")!;
  assert.equal(tiny.trained, false);
  assert.equal(tiny.week.deltaPercent, null);
  assert.equal(tiny.stable, 900, "untrained this week: stable falls back to last week");

  assert.deepEqual(view.categories.map((c) => c.name), ["Control Tracking", "Reactive Tracking", "Flick Tech", "Click Timing"]);
  assert.deepEqual(view.categories[0].subcategories.map((s) => s.name), ["Arm", "Wrist", "Fingertip", "Blending"]);
  assert.deepEqual(view.insights.coverage, { trained: 14, total: 16 });
});

test("map: category ranks, overall rank and insights", () => {
  const { scenarios, records } = mapFixture();
  const view = mapScreen({ scenarios, rankColors, recordsForScenario: recordsLookup(records), exclusions: {}, now: NOW });
  for (const category of view.categories) {
    const rows = category.subcategories.flatMap((s) => s.scenarios);
    const avg = rows.reduce((sum, r) => sum + r.rank.progress, 0) / rows.length;
    close(category.rank.progress, avg, category.name);
    assert.equal(category.rank.index, Math.min(8, Math.floor((avg * 9) / 100 + 1e-9) - 1), category.name);
  }
  const weakest = view.categories.slice().sort((a, b) => a.rank.progress - b.rank.progress)[0];
  assert.equal(view.insights.weakestCategory?.name, weakest.name);

  // Overall rank as KovaaK computes it: every scenario counts the same, so bigger categories weigh more.
  const allRows = view.categories.flatMap((c) => c.subcategories.flatMap((s) => s.scenarios));
  close(view.overall.progress, allRows.reduce((sum, r) => sum + r.rank.progress, 0) / allRows.length);
  assert.notEqual(view.overall.progress, view.categories.reduce((s, c) => s + c.rank.progress, 0) / view.categories.length, "not the average of categories");

  const closest = view.insights.closestRankUp!;
  const rows = view.categories.flatMap((c) => c.subcategories.flatMap((s) => s.scenarios));
  assert.equal(closest.rank.inRank, Math.max(...rows.filter((r) => r.rank.next).map((r) => r.rank.inRank)));
});
