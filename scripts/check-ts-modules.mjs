#!/usr/bin/env node

import assert from "node:assert/strict";

const stats = await import("../src/domain/stats.ts");
const scenario = await import("../src/domain/scenario.ts");
const csv = await import("../src/services/csv.ts");
const rank = await import("../src/domain/rank.ts");
const weeklyReview = await import("../src/domain/weeklyReview.ts");
const exclusions = await import("../src/domain/exclusions.ts");
const reviewInputs = await import("../src/domain/reviewInputs.ts");
const storage = await import("../src/services/storage.ts");
const benchmark = await import("../src/services/benchmark.ts");
const fileImport = await import("../src/services/fileImport.ts");
const fallback = await import("../src/data/benchmarkFallback.ts");
const browserFetch = await import("../src/services/browserFetch.ts");

const scenarios = [
  { name: "VT Smoothbot", rankMaxes: [100, 200, 300] },
  { name: "1wall 6targets small", rankMaxes: [50, 75, 100] },
];

assert.equal(stats.average([1, 2, 3]), 2);
assert.equal(scenario.findBenchmarkScenarioName("VT Smoothbot - Challenge", scenarios), "VT Smoothbot");

const parsed = csv.parseKovaakCsvWithStatus(
  "Scenario,Score,OverShots,Challenge Start,Sensitivity,FOV,DPI\nVT Smoothbot,1234,999,2026-05-21T02:47:26,0.3,103,1600",
  "VT Smoothbot - Challenge - 2026.05.21-02.47.26 Stats.csv",
  Date.UTC(2026, 4, 21),
  { matchScenarioName: (name) => scenario.findBenchmarkScenarioName(name, scenarios) },
);
assert.equal(parsed.status.success, true);
assert.equal(parsed.record?.scenario, "VT Smoothbot");
assert.equal(parsed.record?.metadata?.sourceFile, "VT Smoothbot - Challenge - 2026.05.21-02.47.26 Stats.csv");
assert.equal(parsed.record?.metadata?.sourceType, "csv");
assert.equal(parsed.record?.metadata?.sensitivity, 0.3);
assert.equal(parsed.record?.metadata?.fov, 103);
assert.equal(parsed.record?.metadata?.dpi, 1600);
assert.equal(parsed.record?.metadata?.rawMetadata?.scenario, "VT Smoothbot");
assert.equal(parsed.record?.metadata?.rawMetadata?.overshots, undefined);

assert.deepEqual(rank.rankForScore(220, [100, 200, 300], { Bronze: "#a", Silver: "#b", Gold: "#c" }), {
  name: "Silver",
  next: { name: "Gold", need: 80 },
  color: "#b",
});

const progressThresholds = [100, 200, 300, 400];
assert.equal(rank.progressPercentForScore(null, progressThresholds), 0);
assert.equal(rank.progressPercentForScore(100, []), 0);
assert.equal(rank.progressPercentForScore(0, progressThresholds), 0);
assert.equal(rank.progressPercentForScore(50, progressThresholds), 12.5);
assert.equal(rank.progressPercentForScore(99, progressThresholds), 24.75);
assert.equal(rank.progressPercentForScore(100, progressThresholds), 25);
assert.equal(rank.progressPercentForScore(150, progressThresholds), 37.5);
assert.equal(rank.progressPercentForScore(400, progressThresholds), 100);
assert.equal(rank.progressPercentForScore(500, progressThresholds), 100);
for (let score = 1; score <= 500; score += 1) {
  const progress = rank.progressPercentForScore(score, progressThresholds);
  assert.ok(progress >= rank.progressPercentForScore(score - 1, progressThresholds), `progress should not drop at score ${score}`);
  const segmentAverage = progressThresholds.reduce((total, _, index) => total + rank.rankSegmentFill(score, progressThresholds, index), 0) / progressThresholds.length;
  assert.ok(Math.abs(progress - segmentAverage) < 1e-9, `progress should match rank segment fill at score ${score}`);
}

const week = weeklyReview.naturalWeekRange(new Date("2026-05-27T12:00:00+09:00"));
assert.deepEqual(week, { start: "2026-05-25", end: "2026-05-31" });
assert.deepEqual(weeklyReview.previousWeekRange(week), { start: "2026-05-18", end: "2026-05-24" });

const weeklyScenarios = [
  { name: "Smooth Easy", category: "Tracking", subcategory: "Smooth", rankMaxes: [100, 200, 300] },
  { name: "Smooth Hard", category: "Tracking", subcategory: "Smooth", rankMaxes: [100, 200, 300] },
  { name: "Speed Click", category: "Clicking", subcategory: "Speed", rankMaxes: [50, 100, 150] },
  { name: "No Lines", category: "Utility", subcategory: "Missing", rankMaxes: [] },
];
const weeklyRecords = [
  { scenario: "Smooth Easy", score: 90, date: "2026-05-26T10:00:00.000Z" },
  { scenario: "Smooth Easy", score: 110, date: "2026-05-27T10:00:00.000Z" },
  { scenario: "Smooth Easy", score: 0, date: "2026-05-27T11:00:00.000Z" },
  { scenario: "Smooth Hard", score: 150, date: "2026-05-27T10:00:00.000Z" },
  { scenario: "Speed Click", score: 130, date: "2026-05-26T10:00:00.000Z" },
  { scenario: "No Lines", score: 999, date: "2026-05-26T10:00:00.000Z" },
  { scenario: "Smooth Easy", score: 250, date: "2026-05-20T10:00:00.000Z" },
  { scenario: "Smooth Hard", score: 200, date: "2026-05-20T10:00:00.000Z" },
  { scenario: "Speed Click", score: 100, date: "2026-05-20T10:00:00.000Z" },
];
const weekly = weeklyReview.buildWeeklyReview({
  currentRange: week,
  previousRange: weeklyReview.previousWeekRange(week),
  rankColors: { Bronze: "#a", Silver: "#b", Gold: "#c" },
  recordsForScenario: (name) => weeklyRecords.filter((record) => record.scenario === name),
  scenarios: weeklyScenarios,
});
assert.equal(weekly.currentRange.start, "2026-05-25");
assert.equal(weekly.previousRange.start, "2026-05-18");
assert.equal(weekly.weakCategories[0].label, "Utility / Missing");
assert.equal(weekly.weakCategories[0].currentProgressAvg, 0);
assert.equal(weekly.weakCategories[1].label, "Tracking / Smooth");
assert.equal(weekly.weakCategories[1].trainedScenarioCount, 2);
assert.equal(weekly.weakCategories[1].scenarioCount, 2);
assert.equal(weekly.weakCategories[1].weakScenarios[0].scenarioName, "Smooth Easy");
assert.equal(weekly.weakCategories[1].weakScenarios[0].avgScore, 100);
assert.ok(weekly.weakCategories[1].delta < 0, "Tracking / Smooth should regress compared with previous week");
assert.equal(weekly.weakCategories.at(-1).label, "Clicking / Speed");
assert.match(weeklyReview.weeklyReviewMarkdown(weekly, 2), /^## Weekly Review: 2026-05-25 - 2026-05-31/);
assert.match(weeklyReview.weeklyReviewMarkdown(weekly, 2), /### 最弱分类/);
assert.match(weeklyReview.weeklyReviewMarkdown(weekly, 2), /1\. Utility \/ Missing/);

const normalized = storage.normalizeState({ selectedScenario: "VT Smoothbot" }, [{ benchmarkName: "Fallback" }]);
assert.equal(normalized.selectedScenario, "VT Smoothbot");
assert.equal(normalized.benchmarks[0].benchmarkName, "Fallback");
assert.equal(normalized.dailyReviewTableSettings.density, "compact");
assert.equal(normalized.dailyReviewTableSettings.progressStyle, "normal");
assert.equal(normalized.dailyReviewTableSettings.skew, 45);
assert.equal(normalized.dailyReviewTableSettings.boldText, true);
assert.equal(normalized.dailyReviewTableSettings.showProgressPercent, true);
const normalizedCustomTable = storage.normalizeState({
  dailyReviewTableSettings: {
    density: "wide",
    skew: 18,
    textSize: 115,
    showProgressPercent: false,
    useRankColumnColors: true,
  },
});
assert.equal(normalizedCustomTable.dailyReviewTableSettings.density, "wide");
assert.equal(normalizedCustomTable.dailyReviewTableSettings.skew, 18);
assert.equal(normalizedCustomTable.dailyReviewTableSettings.textSize, 115);
assert.equal(normalizedCustomTable.dailyReviewTableSettings.showProgressPercent, false);
assert.equal(normalizedCustomTable.dailyReviewTableSettings.useRankColumnColors, true);
assert.equal(normalizedCustomTable.dailyReviewTableSettings.outerRadius, 8);
const migratedCachedBenchmark = storage.normalizeState({
  benchmarks: [
    {
      benchmarkName: "Cached",
      difficulties: [
        {
          difficultyName: "Easier",
          scenarios: [
            { name: "ww4t Voltaic", category: "Speed", subcategory: "Speed", rankMaxes: [90, 102] },
            { name: "VT Aether Novice S5 Hard Bot 1 90%", category: "Speed", subcategory: "Speed", rankMaxes: [1550, 2150] },
          ],
        },
      ],
    },
  ],
});
assert.equal(migratedCachedBenchmark.benchmarks[0].difficulties[0].scenarios[0].category, "Flick Tech");
assert.equal(migratedCachedBenchmark.benchmarks[0].difficulties[0].scenarios[0].subcategory, "Speed");
assert.equal(migratedCachedBenchmark.benchmarks[0].difficulties[0].scenarios[1].category, "Reactive Tracking");
assert.equal(migratedCachedBenchmark.benchmarks[0].difficulties[0].scenarios[1].subcategory, "Speed");

const emptyStorageState = storage.loadState(
  "missing",
  fallback.benchmarkFallback,
  {
    getItem: () => null,
    setItem: () => {},
  },
);
assert.equal(emptyStorageState.benchmarks[0].benchmarkName, "Viscose Benchmarks S2");
assert.equal(emptyStorageState.benchmarks[0].difficulties.length, 4);
assert.deepEqual(emptyStorageState.dailyReviews, {});
assert.equal(emptyStorageState.defaultSetupProfile.mouse, "");
assert.equal(typeof emptyStorageState.recordExclusions, "object");
assert.doesNotThrow(() => storage.saveState("key", emptyStorageState, {
  selectedBenchmark: emptyStorageState.selectedBenchmark,
  selectedDifficulty: emptyStorageState.selectedDifficulty,
  selectedScenario: emptyStorageState.selectedScenario,
  dailyReviewDate: emptyStorageState.dailyReviewDate,
  dailyReviewDateIsManual: false,
  dailyReviewMetric: emptyStorageState.dailyReviewMetric,
  dailyReviewScope: emptyStorageState.dailyReviewScope,
}, {
  getItem: () => null,
  setItem: () => {
    throw new Error("quota");
  },
}));

const exclusionRecords = [
  { id: "old-1", scenario: "Good", score: 100, date: "2026-05-01T08:00:00.000Z", source: "csv" },
  ...Array.from({ length: 30 }, (_, index) => ({ id: `base-${index}`, scenario: "Good", score: 100, date: `2026-05-${String(index + 2).padStart(2, "0")}T08:00:00.000Z`, source: "csv" })),
  { id: "low", scenario: "Good", score: 40, date: "2026-06-10T08:00:00.000Z", source: "csv" },
  { id: "zero", scenario: "Good", score: 0, date: "2026-06-11T08:00:00.000Z", source: "csv" },
];
const generatedExclusions = exclusions.buildRecordExclusions(exclusionRecords, {});
assert.equal(generatedExclusions.zero.status, "excluded");
assert.equal(generatedExclusions.zero.reason, "zero-score");
assert.equal(generatedExclusions.low.status, "suspicious");
assert.equal(generatedExclusions.low.reason, "low-vs-median");
assert.equal(exclusions.effectiveRecords(exclusionRecords, generatedExclusions).some((record) => record.id === "zero"), false);
assert.equal(exclusions.effectiveRecords(exclusionRecords, generatedExclusions).some((record) => record.id === "low"), true);
const manualExcluded = exclusions.excludeRecordManually(exclusionRecords[0], generatedExclusions, "bad run", "2026-06-12T00:00:00.000Z");
assert.equal(manualExcluded["old-1"].status, "excluded");
assert.equal(exclusions.restoreRecordExclusion(exclusionRecords[0], manualExcluded)["old-1"], undefined);
const excludedBaselineRecords = [
  ...Array.from({ length: 30 }, (_, index) => ({ id: `excluded-base-${index}`, scenario: "Excluded Base", score: 100, date: `2026-05-${String(index + 1).padStart(2, "0")}T08:00:00.000Z`, source: "csv" })),
  { id: "excluded-base-low", scenario: "Excluded Base", score: 40, date: "2026-06-01T08:00:00.000Z", source: "csv" },
];
const excludedBaselineMap = Object.fromEntries(
  excludedBaselineRecords.slice(0, 30).map((record) => [record.id, { recordKey: record.id, status: "excluded", reason: "manual", updatedAt: "2026-06-01T00:00:00.000Z" }]),
);
assert.equal(exclusions.buildRecordExclusions(excludedBaselineRecords, excludedBaselineMap)["excluded-base-low"], undefined);
assert.equal(exclusions.recordKey({ scenario: "A", score: 1, date: "2026-05-01", source: "manual" }), "manual:A:2026-05-01:1");
const inferred = reviewInputs.inferTrainingTimeForDate(exclusionRecords, generatedExclusions, "2026-05-02");
assert.equal(inferred?.start, "17:00");
assert.equal(inferred?.end, "17:00");
const normalizedReview = reviewInputs.normalizeDailyReviewEntry({ dateKey: "2026-05-02", note: "ok", setupOverride: { dpi: "1600" } }, "2026-05-02");
assert.equal(normalizedReview.note, "ok");
assert.equal(normalizedReview.setupOverride.dpi, "1600");

assert.equal(benchmark.mergeBenchmarks([{ benchmarkName: "A" }], [{ benchmarkName: "B" }]).length, 2);
assert.deepEqual(
  benchmark.flattenBenchmarkApiData({
    categories: {
      "Speed ": {
        scenarios: {
          "ww4t Voltaic": { rank_maxes: [90, 100] },
        },
      },
    },
  })[0],
  {
    name: "ww4t Voltaic",
    category: "Flick Tech",
    subcategory: "Speed",
    leaderboardId: undefined,
    rankMaxes: [90, 100],
  },
);
assert.deepEqual(
  benchmark.flattenBenchmarkApiData({
    categories: {
      Speed: {
        scenarios: {
          "VT Aether Novice S5 Hard Bot 1 90%": { rank_maxes: [1550, 2150] },
        },
      },
    },
  })[0],
  {
    name: "VT Aether Novice S5 Hard Bot 1 90%",
    category: "Reactive Tracking",
    subcategory: "Speed",
    leaderboardId: undefined,
    rankMaxes: [1550, 2150],
  },
);
assert.equal(fileImport.mergeImportedCsvRecords([], [{ source: "csv", note: "a.csv", scenario: "A", score: 1, date: "2026-05-21" }]).length, 1);
globalThis.window = { location: { hostname: "127.0.0.1", port: "5173" } };
assert.equal(browserFetch.localDevProxyUrl("https://evxl.app/benchmarks/Viscose%20Benchmarks%20S2"), "/evxl-proxy/benchmarks/Viscose%20Benchmarks%20S2");
assert.equal(
  browserFetch.localDevProxyUrl("https://kovaaks.com/webapp-backend/benchmarks/player-progress-rank-benchmark"),
  "/kovaaks-proxy/webapp-backend/benchmarks/player-progress-rank-benchmark",
);
globalThis.window = { location: { hostname: "localhost", port: "4173" } };
assert.equal(browserFetch.needsLocalDevProxy("https://kovaaks.com/webapp-backend/benchmarks/player-progress-rank-benchmark"), true);
delete globalThis.window;

console.log("TypeScript module checks passed");
