import { test } from "node:test";
import assert from "node:assert/strict";
import { dataScreen, resolveScenarioName } from "../../src/domain/screens/data.ts";
import { csvSetup, currentTrainingWeek, daySetupValue, filterTimeline, journalScreen, trainingMinutes, weeklyReviewScreen } from "../../src/domain/screens/journal.ts";
import { excludeRecordManually } from "../../src/domain/exclusions.ts";
import { weeklyReviewMarkdown } from "../../src/domain/weeklyReview.ts";
import { NOW, rankColors, recordsLookup, todayFixture, unmatchedRecords } from "../../src/data/fixtures/designSample.ts";

test("data: statuses, filters and unmatched scenarios", () => {
  const { scenarios, records } = todayFixture();
  const extra = unmatchedRecords();
  const manual = { id: "m1", scenario: "Wrist Strafe", score: 1700, date: "2026-11-02T21:00:00", source: "manual" as const };
  const ignored = records.find((record) => record.scenario === "Pasu Reading" && record.date.startsWith("2026-11-03"))!;
  const view = dataScreen({
    scenarios,
    rankColors,
    records: [...records, ...extra, manual],
    exclusions: excludeRecordManually(ignored, {}),
    aliases: {},
  });

  assert.equal(view.totals.imported, records.length + extra.length + 1);
  assert.equal(view.totals.unmatched, extra.length);
  assert.equal(view.totals.unmatchedNames, 4);
  assert.equal(view.records[0].date >= view.records[1].date, true, "newest first");

  const byScore = (scenario: string, score: number) => view.records.find((row) => row.record.scenario === scenario && row.score === score)!;
  assert.equal(byScore("Smoothbot Arm", 980).status, "suspicious-ignored");
  assert.equal(byScore("Smoothbot Arm", 2740).status, "pb");
  assert.equal(byScore("Smoothbot Arm", 2740).rankName, "Puffin");
  assert.equal(view.records.find((row) => row.record === ignored)!.status, "ignored");
  assert.equal(byScore("Wrist Strafe", 1700).source, "manual");
  assert.equal(view.counts.manual, 1);
  assert.equal(view.counts.ignored, 2);

  const vt = view.unmatched.find((item) => item.rawName === "VT Smoothbot Arm Easy")!;
  assert.equal(vt.suggestion, "Smoothbot Arm");
  assert.equal(view.unmatched.find((item) => item.rawName === "1wall6targets TE")!.suggestion, null);
});

test("data: a match is suggested only when the names differ by a leading VT or a trailing difficulty", () => {
  const suggestions = (benchmark: string[], rawNames: string[]) => {
    const records = rawNames.map((scenario, i) => ({ id: `r${i}`, scenario, score: 100, date: "2026-11-03T20:00:00", source: "csv" as const }));
    const view = dataScreen({ scenarios: benchmark.map((name) => ({ name, rankMaxes: [50, 100] })), rankColors, records, exclusions: {}, aliases: {} });
    return Object.fromEntries(view.unmatched.map((item) => [item.rawName, item.suggestion]));
  };
  const benchmark = ["Whisphere Viscose Easier", "PGTI Voltaic Easy Smoother", "Smoothsphere Viscose Easier", "Controlsphere", "场景"];

  assert.deepEqual(suggestions(benchmark, ["VT Whisphere Viscose Easier", "Smoothsphere Viscose", "VT Controlsphere Expert"]), {
    "VT Whisphere Viscose Easier": "Whisphere Viscose Easier",
    "Smoothsphere Viscose": "Smoothsphere Viscose Easier",
    "VT Controlsphere Expert": "Controlsphere",
  });
  assert.deepEqual(suggestions(benchmark, ["Whisphere", "PGTI Voltaic Easy", "Controlsphere 90%", "其他"]), {
    Whisphere: null,
    "PGTI Voltaic Easy": null,
    "Controlsphere 90%": null,
    其他: null,
  });
  assert.deepEqual(suggestions(benchmark, ["Smoothsphere Viscose Medium"]), { "Smoothsphere Viscose Medium": null }, "the same scenario at another difficulty has its own scores");
  assert.deepEqual(suggestions(["Pasu Easy", "Pasu Hard"], ["VT Pasu"]), { "VT Pasu": null }, "two scenarios fit");
});

test("data: a hidden scenario name is marked in the unmatched list and changes nothing else", () => {
  const { scenarios, records } = todayFixture();
  const input = { scenarios, rankColors, records: [...records, ...unmatchedRecords()], exclusions: {}, aliases: {} };
  const shown = dataScreen(input);
  const view = dataScreen({ ...input, hiddenScenarios: ["1wall6targets TE", "Smoothbot Arm", "never played"] });
  assert.deepEqual(view.unmatched.map((item) => [item.rawName, item.count, item.hidden]), [
    ["VT Smoothbot Arm Easy", 6, false],
    ["1wall6targets TE", 5, true],
    ["Pasu Angelic", 4, false],
    ["Tile Frenzy 180", 3, false],
  ]);
  assert.deepEqual(view.totals, shown.totals);
  assert.deepEqual(view.counts, shown.counts);
  assert.deepEqual(view.records, shown.records);
});

test("data: a confirmed alias makes runs count toward the scenario", () => {
  const { scenarios, records } = todayFixture();
  const extra = unmatchedRecords();
  const aliases = { "VT Smoothbot Arm Easy": "Smoothbot Arm" };
  assert.equal(resolveScenarioName("VT Smoothbot Arm Easy", scenarios, aliases), "Smoothbot Arm");
  const view = dataScreen({ scenarios, rankColors, records: [...records, ...extra], exclusions: {}, aliases });
  assert.equal(view.unmatched.some((item) => item.rawName === "VT Smoothbot Arm Easy"), false);
  assert.equal(view.totals.unmatched, extra.length - 6);

  const empty = dataScreen({ scenarios, rankColors, records: extra, exclusions: {}, aliases: { "Pasu Angelic": "" } });
  assert.equal(empty.unmatched.find((item) => item.rawName === "Pasu Angelic")?.count, 4, "an empty alias leaves the name in the list, to be assigned");
});

test("journal: today's timeline, totals and heatmap", () => {
  const { scenarios, records } = todayFixture();
  const view = journalScreen({ scenarios, rankColors, recordsForScenario: recordsLookup(records), exclusions: {}, now: NOW });
  assert.equal(view.selectedDay, "2026-11-03");
  assert.deepEqual(view.blocks.map((block) => block.scenarioName), ["Smoothbot Arm", "Wrist Strafe", "Speed Switch", "Pasu Reading"]);
  assert.equal(view.totals.minutes, 20, "19:31 to 19:49 plus one run");
  assert.equal(view.totals.countedRuns, 9);
  assert.equal(view.totals.ignoredRuns, 1);
  assert.equal(view.totals.scenarios, 4);
  assert.deepEqual(view.totals.newPersonalBests, ["Smoothbot Arm", "Wrist Strafe", "Speed Switch"]);
  const arm = view.blocks[0];
  assert.equal(arm.personalBestGain, 20);
  assert.equal(arm.suspiciousIgnored, 1);
  assert.deepEqual(arm.runs.filter((run) => run.isBlockBest).map((run) => run.score), [2740]);

  assert.equal(view.weeks.length, 16);
  assert.equal(view.weeks[15][0].dayKey, "2026-11-02", "last column is the current week, Monday first");
  assert.equal(view.weeks[15][2].minutes, null, "Wednesday is in the future");
  assert.equal(view.streak, 11, "ten history days plus today");
  assert.equal(view.trainedLast30, 11);
  assert.equal(view.totals.minutesDelta, 20 - 2, "previous day had one run");
});

test("journal: a day's timeline narrowed to one scenario", () => {
  const { scenarios, records } = todayFixture();
  // Back to Smoothbot Arm at the end of the day.
  records.push({ id: "again", scenario: "Smoothbot Arm", score: 2600, date: "2026-11-03T20:30:00", source: "csv" });
  const { blocks } = journalScreen({ scenarios, rankColors, recordsForScenario: recordsLookup(records), exclusions: {}, now: NOW });

  const all = filterTimeline(blocks, null);
  assert.deepEqual(all.scenarios, ["Smoothbot Arm", "Wrist Strafe", "Speed Switch", "Pasu Reading"], "each scenario played that day, once");
  assert.deepEqual([all.shown, all.blocks], [null, blocks]);

  const arm = filterTimeline(blocks, "Smoothbot Arm");
  assert.equal(arm.shown, "Smoothbot Arm");
  assert.deepEqual(arm.blocks.map((block) => block.runs.map((run) => run.score)), [[2610, 2702, 980, 2740], [2600]]);
  assert.deepEqual(arm.scenarios, all.scenarios, "the others can still be picked");

  const notPlayed = filterTimeline(blocks, "Micro Flick");
  assert.deepEqual([notPlayed.shown, notPlayed.blocks], [null, blocks], "a scenario not played that day falls back to the whole day");
  assert.deepEqual(filterTimeline([], "Smoothbot Arm"), { scenarios: [], shown: null, blocks: [] });
});

test("journal: selecting a past day and the minutes helper", () => {
  const { scenarios, records } = todayFixture();
  const view = journalScreen({ scenarios, rankColors, recordsForScenario: recordsLookup(records), exclusions: {}, now: NOW, dayKey: "2026-11-01" });
  assert.equal(view.selectedDay, "2026-11-01");
  assert.equal(view.totals.countedRuns, 6, "one history run per plan scenario");
  assert.equal(view.totals.minutesDelta, 0);
  assert.equal(trainingMinutes([]), 0);
  assert.equal(trainingMinutes(["2026-11-03T19:00:00", "2026-11-03T19:30:00"]), 32);
});

test("journal: a day's setup is the player's entry, then the stats files, then the default", () => {
  const defaults = { mouse: "Viper", mousepad: "", sensitivity: "0.32", dpi: "1600", fov: "103", notes: "" };
  const run = (date: string, metadata?: { sensitivity?: number; dpi?: number; fov?: number }) => ({
    scenario: "Smoothbot Arm",
    score: 1,
    date,
    ...(metadata ? { metadata: { sourceFile: "a.csv", sourceType: "csv" as const, ...metadata } } : {}),
  });
  const records = [
    run("2026-11-02T20:00:00", { dpi: 400 }),
    run("2026-11-03T19:00:00"),
    run("2026-11-03T20:00:00", { sensitivity: 0, dpi: 1600 }),
    run("2026-11-04T02:30:00", { sensitivity: 0, fov: 90 }),
  ];
  const csv = csvSetup(records, "2026-11-03", 4);
  const value = (key: keyof typeof defaults, entered = {}) => daySetupValue(key, entered, csv, defaults);

  assert.deepEqual(value("sensitivity"), { value: "0.32", source: "default", differs: false }, "0 means the file gave none");
  assert.deepEqual(value("dpi"), { value: "1600", source: "csv", differs: false }, "that day's files only");
  assert.deepEqual(value("fov"), { value: "90", source: "csv", differs: true }, "a 02:30 run belongs to the day before");
  assert.deepEqual(value("fov", { fov: "95" }), { value: "95", source: "day", differs: true });
  assert.deepEqual(value("fov", { fov: "103" }), { value: "103", source: "day", differs: false }, "correcting a file back to the default");
  assert.deepEqual(value("mouse", { mousepad: "Saturn" }), { value: "Viper", source: "default", differs: false }, "a field left blank");
  assert.deepEqual(value("mousepad"), { value: "", source: "default", differs: false }, "filled in nowhere");
});

test("journal: weekly review counts only runs that count, by training day", () => {
  const { scenarios, records } = todayFixture();
  records.push({ id: "late", scenario: "Pasu Reading", score: 999, date: "2026-11-02T02:30:00", source: "csv" });
  const todayRun = records.find((r) => r.scenario === "Pasu Reading" && r.date.startsWith("2026-11-03"))!;
  const input = { scenarios, rankColors, recordsForScenario: recordsLookup(records), exclusions: {}, now: NOW };
  const week = currentTrainingWeek(input);
  assert.deepEqual(week, { start: "2026-11-02", end: "2026-11-08" });

  const pasu = (review: ReturnType<typeof weeklyReviewScreen>) =>
    review.weakCategories.flatMap((c) => c.weakScenarios).find((s) => s.scenarioName === "Pasu Reading")!;
  const review = weeklyReviewScreen(input, week);
  assert.equal(pasu(review).avgScore, (858 + 870) / 2, "Nov 2 20:00 and Nov 3, not the 02:30 run");
  assert.equal(review.previousRange.start, "2026-10-26");

  const ignored = weeklyReviewScreen({ ...input, exclusions: excludeRecordManually(todayRun, {}) }, week);
  assert.equal(pasu(ignored).avgScore, 858, "an ignored run leaves the weekly average");
});

test("journal: weekly review puts the weakest category first and copies as Markdown", () => {
  const scenarios = [
    { name: "Smooth Easy", category: "Tracking", subcategory: "Smooth", rankMaxes: [100, 200, 300] },
    { name: "Smooth Hard", category: "Tracking", subcategory: "Smooth", rankMaxes: [100, 200, 300] },
    { name: "Speed Click", category: "Clicking", subcategory: "Speed", rankMaxes: [50, 100, 150] },
  ];
  const runs: Array<[string, number, string]> = [
    ["Smooth Easy", 150, "2026-05-20T20:00:00"], // last week
    ["Smooth Hard", 200, "2026-05-20T20:00:00"],
    ["Speed Click", 100, "2026-05-20T20:00:00"],
    ["Smooth Easy", 90, "2026-05-26T20:00:00"], // this week
    ["Smooth Easy", 110, "2026-05-27T20:00:00"],
    ["Smooth Easy", 0, "2026-05-27T20:30:00"],
    ["Smooth Hard", 150, "2026-05-27T20:00:00"],
    ["Speed Click", 130, "2026-05-26T20:00:00"],
  ];
  const records = runs.map(([scenario, score, date], i) => ({ id: `r${i}`, scenario, score, date, source: "csv" as const }));
  const input = { scenarios, rankColors: { Bronze: "#a", Silver: "#b", Gold: "#c" }, recordsForScenario: recordsLookup(records), exclusions: {}, now: new Date(2026, 4, 27, 22) };
  const review = weeklyReviewScreen(input, currentTrainingWeek(input));

  assert.deepEqual(review.weakCategories.map((c) => [c.label, c.trainedScenarioCount, c.scenarioCount]), [["Tracking / Smooth", 2, 2], ["Clicking / Speed", 1, 1]]);
  assert.deepEqual(review.previousRange, { start: "2026-05-18", end: "2026-05-24" });
  assert.deepEqual(weeklyReviewMarkdown(review, 2).split("\n"), [
    "## Weekly Review: 2026-05-25 - 2026-05-31",
    "",
    "### 最弱分类",
    "1. Tracking / Smooth — 当前 41.67%, 上周 58.33%, Δ -16.67%",
    "   - Smooth Easy: 100, Bronze/33.33%",
    "   - Smooth Hard: 150, Bronze/50%",
    "2. Clicking / Speed — 当前 86.67%, 上周 66.67%, Δ +20%",
    "   - Speed Click: 130, Silver/86.67%",
  ], "the zero-score run is left out of Smooth Easy");
});
