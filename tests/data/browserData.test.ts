import { test } from "node:test";
import assert from "node:assert/strict";
import { createBrowserData, hasBrowserData } from "../../src/data/browserData.ts";
import { APP_STORAGE_KEY, LEGACY_STORAGE_KEY, parseAppStore } from "../../src/data/legacyState.ts";
import { sampleThresholds, rankColors } from "../../src/data/fixtures/designSample.ts";
import { todayScreen } from "../../src/domain/screens/today.ts";
import { recordKey } from "../../src/domain/exclusions.ts";

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    raw: items,
  };
}

/** What the classic app saves after a stats import and a benchmark sync. */
function classicState() {
  const at = (day: number, hour: number) => new Date(2026, 10, day, hour, 0, 0).toISOString(); // UTC "…Z" like the CSV importer
  const csvRecords = [
    ...[2580, 2620, 2550, 2700].map((score, i) => ({ id: `csv:a${i}`, scenario: "Smoothbot Arm", rawScenario: "Smoothbot Arm", score, date: at(i + 1, 20), source: "csv" as const })),
    { id: "csv:today", scenario: "Smoothbot Arm", rawScenario: "Smoothbot Arm", score: 2740, date: at(5, 20), source: "csv" as const, metadata: { sourceFile: "x.csv", sourceType: "csv" as const, sensitivity: 0.32, dpi: 1600, fov: 103 } },
    { id: "csv:late", scenario: "Smoothbot Arm", rawScenario: "Smoothbot Arm", score: 2600, date: at(6, 2), source: "csv" as const },
    { id: "csv:vt", scenario: "VT Smoothbot Arm Easy", rawScenario: "VT Smoothbot Arm Easy", score: 2400, date: at(4, 20), source: "csv" as const },
  ];
  return {
    benchmarks: [
      {
        benchmarkName: "Viscose Benchmarks S2",
        difficulties: [
          { difficultyName: "Easier", rankColors, scenarios: [{ name: "Smoothbot Arm", category: "Control Tracking", subcategory: "Arm", rankMaxes: sampleThresholds(2000) }, { name: "Not Synced", rankMaxes: [] }] },
          { difficultyName: "Medium", rankColors, scenarios: [{ name: "Smoothbot Arm", category: "Control Tracking", subcategory: "Arm", rankMaxes: sampleThresholds(2400) }] },
        ],
      },
    ],
    csvRecords,
    manualRecords: [{ id: "manual-1", scenario: "Smoothbot Arm", score: 2500, date: at(3, 21), source: "manual" }],
    selectedBenchmark: "Viscose Benchmarks S2",
    selectedDifficulty: "Easier",
    recordExclusions: {},
    dailyReviews: { "2026-11-05": { dateKey: "2026-11-05", note: "手腕有点紧", state: { caffeine: "一杯", fatigue: "", sleep: "", warmup: "" }, setupOverride: { dpi: "800" } } },
    defaultSetupProfile: { mouse: "M", mousepad: "P", sensitivity: "0.32", dpi: "1600", fov: "103", notes: "" },
    lastBenchmarkSyncDate: "2026-11-05T01:12:00.000Z",
    statsFolderName: "stats",
    someFutureField: "kept as is",
  };
}

const now = () => new Date(2026, 10, 6, 3, 0); // 03:00, still the 11-05 training day

test("reads the classic app's saved state into a snapshot", () => {
  const storage = memoryStorage({ [LEGACY_STORAGE_KEY]: JSON.stringify(classicState()) });
  assert.equal(hasBrowserData(storage), true);
  assert.equal(hasBrowserData(memoryStorage()), false);
  const data = createBrowserData({ storage, clock: now, watch: false });
  const snapshot = data.getSnapshot();
  assert.equal(snapshot.source, "browser");
  assert.equal(snapshot.benchmark.difficulty, "Easier");
  assert.deepEqual(snapshot.benchmark.difficulties, ["Easier", "Medium"]);
  assert.deepEqual(snapshot.benchmark.scenarios.map((s) => s.name), ["Smoothbot Arm"], "scenarios without thresholds are left out");
  assert.equal(snapshot.records.length, 8);
  assert.equal(snapshot.days["2026-11-05"].note, "手腕有点紧");
  assert.equal(snapshot.setup.mouse, "M");
  assert.equal(snapshot.watching, false);
  assert.equal(snapshot.plan.length, 0);
});

test("real UTC timestamps land on the right training day", () => {
  const storage = memoryStorage({ [LEGACY_STORAGE_KEY]: JSON.stringify(classicState()) });
  const snapshot = createBrowserData({ storage, clock: now, watch: false }).getSnapshot();
  const view = todayScreen({
    scenarios: snapshot.benchmark.scenarios,
    rankColors: snapshot.benchmark.rankColors,
    recordsForScenario: (name) => snapshot.records.filter((record) => record.scenario === name),
    exclusions: snapshot.exclusions,
    now: snapshot.now,
  });
  assert.equal(view.dayKey, "2026-11-05");
  const arm = view.scenarios[0];
  assert.deepEqual(arm.runs.map((run) => run.score), [2740, 2600], "the 02:00 run on 11-06 still belongs to 11-05");
  assert.equal(arm.personalBest, 2740);
  assert.equal(arm.rank.name, "Puffin");
});

test("edits are written back without touching other saved fields", () => {
  const storage = memoryStorage({ [LEGACY_STORAGE_KEY]: JSON.stringify(classicState()) });
  const data = createBrowserData({ storage, clock: now, watch: false });
  const target = data.getSnapshot().records.find((record) => record.id === "csv:today")!;

  data.toggleRunCounted(target, true);
  data.addManualRun({ scenario: "Smoothbot Arm", score: 2650, date: "2026-11-05T22:00:00" });
  data.updateDay("2026-11-05", { note: "改过的笔记", mood: { sleep: "好" } });
  data.updateSetup({ dpi: "800" });
  data.setDifficulty("Medium");
  data.confirmAlias("VT Smoothbot Arm Easy", "Smoothbot Arm");
  data.addToPlan("Smoothbot Arm");
  data.updateSettings({ stableWindow: "week" });

  const saved = JSON.parse(storage.getItem(LEGACY_STORAGE_KEY)!);
  assert.equal(saved.someFutureField, "kept as is");
  assert.equal(saved.recordExclusions[recordKey(target)].status, "excluded");
  assert.equal(saved.manualRecords.length, 2);
  assert.ok(saved.manualRecords[1].date.endsWith("Z"), "manual runs are stored like the classic app does");
  assert.equal(saved.dailyReviews["2026-11-05"].note, "改过的笔记");
  assert.equal(saved.dailyReviews["2026-11-05"].state.caffeine, "一杯", "classic review fields are preserved");
  assert.deepEqual(saved.dailyReviews["2026-11-05"].setupOverride, { dpi: "800" });
  assert.equal(saved.defaultSetupProfile.dpi, "800");
  assert.equal(saved.selectedDifficulty, "Medium");

  const store = parseAppStore(storage.getItem(APP_STORAGE_KEY));
  assert.deepEqual(store.aliases, { "VT Smoothbot Arm Easy": "Smoothbot Arm" });
  assert.deepEqual(store.plan, [{ scenarioName: "Smoothbot Arm", targetRuns: 3 }]);
  assert.equal(store.settings.stableWindow, "week");
  assert.deepEqual(store.moods["2026-11-05"], { sleep: "好" });

  const snapshot = data.getSnapshot();
  assert.equal(snapshot.benchmark.difficulty, "Medium");
  assert.equal(snapshot.days["2026-11-05"].mood.sleep, "好");
  assert.equal(snapshot.days["2026-11-05"].note, "改过的笔记");

  const editedId = saved.manualRecords[1].id;
  data.deleteManualRun(editedId);
  assert.equal(JSON.parse(storage.getItem(LEGACY_STORAGE_KEY)!).manualRecords.length, 1);
});

test("a day's own setup is kept through a reload and a backup until it is cleared", async () => {
  const storage = memoryStorage({ [LEGACY_STORAGE_KEY]: JSON.stringify(classicState()) });
  const open = (from = storage) => createBrowserData({ storage: from, clock: now, watch: false });
  const data = open();
  assert.deepEqual(data.getSnapshot().days, { "2026-11-05": { mood: {}, note: "手腕有点紧", setup: { dpi: "800" } } }, "entered in the classic app");

  data.updateDay("2026-11-04", { setup: { dpi: "800", mouse: "朋友的 G Pro", fov: "" } });
  data.updateDay("2026-11-05", { mood: { sleep: "好" } });
  const days = {
    "2026-11-04": { mood: {}, note: "", setup: { dpi: "800", mouse: "朋友的 G Pro" } },
    "2026-11-05": { mood: { sleep: "好" }, note: "手腕有点紧", setup: { dpi: "800" } },
  };
  assert.deepEqual(data.getSnapshot().days, days, "a day with only a setup is kept, and only the filled fields");
  assert.deepEqual(open().getSnapshot().days, days, "after a reload");

  const restored = open(memoryStorage());
  const backup = JSON.stringify(data.backup!());
  await restored.importBackup!({ text: async () => backup } as File);
  assert.deepEqual(restored.getSnapshot().days, days, "from a backup");

  data.updateDay("2026-11-04", { mood: { sleep: "差" } });
  data.updateDay("2026-11-04", { mood: { sleep: undefined } });
  data.updateDay("2026-11-04", { setup: {} });
  data.updateDay("2026-11-05", { setup: {} });
  const cleared = { "2026-11-05": { mood: { sleep: "好" }, note: "手腕有点紧", setup: {} } };
  assert.deepEqual(data.getSnapshot().days, cleared, "a day with nothing left is dropped");
  assert.deepEqual(open().getSnapshot().days, cleared, "after a reload");
  assert.equal(JSON.parse(storage.getItem(LEGACY_STORAGE_KEY)!).dailyReviews["2026-11-05"].state.caffeine, "一杯", "classic review fields are preserved");
});

test("a backup from before days had their own setup still loads", async () => {
  const data = createBrowserData({ storage: memoryStorage(), clock: now, watch: false });
  const backup = { csvRecords: [], dailyReviews: { "2026-11-03": { dateKey: "2026-11-03", note: "ok" } }, newUi: { moods: { "2026-11-03": { sleep: "好" }, "2026-11-04": { energy: "疲劳" } } } };
  await data.importBackup!({ text: async () => JSON.stringify(backup) } as File);
  assert.deepEqual(data.getSnapshot().days, {
    "2026-11-03": { mood: { sleep: "好" }, note: "ok", setup: {} },
    "2026-11-04": { mood: { energy: "疲劳" }, note: "", setup: {} },
  });
});

test("hidden scenario names survive a reload and a backup, and can be brought back", async () => {
  const storage = memoryStorage({ [LEGACY_STORAGE_KEY]: JSON.stringify(classicState()), [APP_STORAGE_KEY]: JSON.stringify({ aliases: { a: "Smoothbot Arm" } }) });
  const open = (from = storage) => createBrowserData({ storage: from, clock: now, watch: false });
  const data = open();
  assert.deepEqual(data.getSnapshot().hiddenScenarios, [], "saved before names could be hidden");

  data.setScenarioHidden("VT Smoothbot Arm Easy", true);
  data.setScenarioHidden("Whisphere", true);
  data.setScenarioHidden("Whisphere", true);
  assert.deepEqual(open().getSnapshot().hiddenScenarios, ["VT Smoothbot Arm Easy", "Whisphere"]);
  assert.equal(open().getSnapshot().records.length, 8, "the runs stay");

  const file = (backup: unknown) => ({ name: "backup.json", text: async () => JSON.stringify(backup) }) as File;
  const backup = data.backup!();
  const other = memoryStorage();
  await open(other).importBackup!(file(backup));
  assert.deepEqual(open(other).getSnapshot().hiddenScenarios, ["VT Smoothbot Arm Easy", "Whisphere"]);

  data.setScenarioHidden("VT Smoothbot Arm Easy", false);
  assert.deepEqual(open().getSnapshot().hiddenScenarios, ["Whisphere"]);

  await open(other).importBackup!(file({ ...classicState(), newUi: { aliases: { a: "Smoothbot Arm" } } }));
  assert.deepEqual(open(other).getSnapshot().hiddenScenarios, [], "a backup from before names could be hidden");
});

test("broken or missing app store falls back to defaults", () => {
  assert.deepEqual(parseAppStore("not json").plan, []);
  assert.deepEqual(parseAppStore(JSON.stringify({ hiddenScenarios: ["Whisphere", 3, null] })).hiddenScenarios, ["Whisphere"]);
  assert.deepEqual(parseAppStore(JSON.stringify({ hiddenScenarios: "Whisphere" })).hiddenScenarios, []);
  const store = parseAppStore(JSON.stringify({ settings: { dayStartHour: 99, stableWindow: "bogus" }, plan: [{ scenarioName: "A", targetRuns: 0 }, { scenarioName: "B", targetRuns: 5 }] }));
  assert.equal(store.settings.dayStartHour, 4);
  assert.equal(store.settings.stableWindow, "last10");
  assert.deepEqual(store.plan, [{ scenarioName: "A", targetRuns: 3 }, { scenarioName: "B", targetRuns: 5 }], "invalid targets fall back to 3");
});

test("followed benchmarks: switch, reorder and unfollow keep a stable list", () => {
  const storage = memoryStorage({ [LEGACY_STORAGE_KEY]: JSON.stringify(classicState()) });
  const data = createBrowserData({ storage, clock: now, watch: false });
  const ids = () => data.getSnapshot().tracked.map((entry) => `${entry.difficulty}${entry.active ? "*" : ""}`);

  assert.deepEqual(ids(), ["Easier*"], "the active benchmark is always listed");
  assert.deepEqual(data.getSnapshot().catalog, [{ benchmark: "Viscose Benchmarks S2", difficulties: ["Easier", "Medium"] }]);

  data.setDifficulty("Medium");
  assert.deepEqual(ids(), ["Easier", "Medium*"], "switching keeps the previous one");
  assert.equal(data.getSnapshot().tracked[1].scenarios.length, 1);

  const [easier, medium] = data.getSnapshot().tracked.map((entry) => entry.id);
  data.reorderTracked([medium, easier]);
  assert.deepEqual(ids(), ["Medium*", "Easier"]);

  data.selectTracked(easier);
  assert.deepEqual(ids(), ["Medium", "Easier*"]);
  assert.equal(data.getSnapshot().benchmark.difficulty, "Easier");

  data.setTracked("Viscose Benchmarks S2", "Easier", false);
  assert.deepEqual(ids(), ["Medium*"], "unfollowing the active one switches to the next");
  data.setTracked("Viscose Benchmarks S2", "Medium", false);
  assert.deepEqual(ids(), ["Medium*"], "the last one cannot be unfollowed");

  const reopened = createBrowserData({ storage, clock: now, watch: false });
  assert.deepEqual(reopened.getSnapshot().tracked.map((entry) => entry.difficulty), ["Medium"], "the list survives a reload");
});

test("rank table look: saved with the new UI, inherited from the classic app until then", () => {
  const now = () => new Date(2026, 10, 3, 21, 0);
  const classicTable = { density: "wide", skew: 20, boldText: false, textSize: 115, showProgressPercent: false, useRankColumnColors: true };
  const classic = { ...classicState(), dailyReviewTableSettings: classicTable };
  const storage = memoryStorage({ [LEGACY_STORAGE_KEY]: JSON.stringify(classic) });
  const data = createBrowserData({ storage, clock: now, watch: false });
  const inherited = data.getSnapshot().preferences.rankSheet;
  assert.deepEqual(
    [inherited.density, inherited.skew, inherited.boldText, inherited.textSize, inherited.showProgressPercent, inherited.useRankColumnColors, inherited.outerRadius],
    ["wide", 20, false, 115, false, true, 8],
    "a field the classic app did not save keeps its default",
  );

  data.updatePreferences({ rankSheet: { ...data.getSnapshot().preferences.rankSheet, density: "ultra" } });
  const reloaded = createBrowserData({ storage, clock: now, watch: false }).getSnapshot().preferences.rankSheet;
  assert.equal(reloaded.density, "ultra", "the new UI's own setting wins after a reload");
  assert.equal(reloaded.skew, 20);

  const invalid = parseAppStore(JSON.stringify({ preferences: { rankSheet: { density: "huge", skew: 999, textSize: 10 } } }));
  assert.deepEqual([invalid.preferences.rankSheet.density, invalid.preferences.rankSheet.skew, invalid.preferences.rankSheet.textSize], ["compact", 55, 80], "bad values fall back or clamp");
});

test("the chosen theme survives a reload; one the app does not know is light", () => {
  const storage = memoryStorage();
  const theme = () => createBrowserData({ storage, clock: now, watch: false }).getSnapshot().preferences.theme;
  assert.equal(theme(), "light");
  for (const chosen of ["dark", "system", "light"] as const) {
    createBrowserData({ storage, clock: now, watch: false }).updatePreferences({ theme: chosen });
    assert.equal(theme(), chosen);
  }
  assert.equal(parseAppStore(JSON.stringify({ preferences: { theme: "sepia" } })).preferences.theme, "light");
});

test("a browser with nothing saved starts from the bundled benchmark list and default settings", () => {
  const snapshot = createBrowserData({ storage: memoryStorage(), clock: now, watch: false }).getSnapshot();
  assert.equal(snapshot.benchmark.name, "Viscose Benchmarks S2");
  assert.deepEqual(snapshot.catalog, [{ benchmark: "Viscose Benchmarks S2", difficulties: ["Easier", "Medium", "Hard", "Expert"] }]);
  assert.deepEqual([snapshot.records, snapshot.days, snapshot.exclusions, snapshot.setup.mouse], [[], {}, {}, ""]);
  const table = snapshot.preferences.rankSheet;
  assert.deepEqual([table.density, table.progressStyle, table.skew, table.boldText, table.showProgressPercent], ["compact", "normal", 45, true, true]);
});

test("benchmarks saved before KovaaK split its categories are filed the way its benchmark page does", () => {
  const cached = {
    benchmarkName: "Cached",
    difficulties: [
      {
        difficultyName: "Easier",
        rankColors,
        scenarios: [
          { name: "ww4t Voltaic", category: "Speed", subcategory: "Speed", rankMaxes: [90, 102] },
          { name: "VT Aether Novice S5 Hard Bot 1 90%", category: "Speed", subcategory: "Speed", rankMaxes: [1550, 2150] },
        ],
      },
    ],
  };
  const storage = memoryStorage({ [LEGACY_STORAGE_KEY]: JSON.stringify({ benchmarks: [cached], selectedBenchmark: "Cached" }) });
  const scenarios = createBrowserData({ storage, clock: now, watch: false }).getSnapshot().benchmark.scenarios;
  assert.deepEqual(scenarios.map((s) => [s.name, s.category, s.subcategory]), [
    ["ww4t Voltaic", "Flick Tech", "Speed"],
    ["VT Aether Novice S5 Hard Bot 1 90%", "Reactive Tracking", "Speed"],
  ]);
});
