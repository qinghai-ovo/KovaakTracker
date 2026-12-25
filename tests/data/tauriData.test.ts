import { test } from "node:test";
import assert from "node:assert/strict";
import { createTauriData, DESKTOP_STATS_DIR_KEY, importSummaryMessage, type TauriBackend } from "../../src/data/tauriData.ts";
import { benchmarksFromRows, recordFromRun, restoreFromBackup, restoreReport, rowsFromBenchmarks, runFromRecord, SETTING, settingRows, stateFromData, type AppData, type Restore, type StoredDay, type StoredRun } from "../../src/data/tauriRows.ts";
import { defaultScreenSettings } from "../../src/domain/screens/shared.ts";
import { defaultPreferences } from "../../src/data/trackerData.ts";
import { APP_STORAGE_KEY, LEGACY_STORAGE_KEY } from "../../src/data/legacyState.ts";
import { newManualId } from "../../src/data/trackerState.ts";
import { sampleThresholds, rankColors } from "../../src/data/fixtures/designSample.ts";
import { compactRecord } from "../../src/data/recordStore.ts";
import { parseKovaakCsvWithStatus } from "../../src/services/csv.ts";
import type { Benchmark, ScoreRecord } from "../../src/domain/types.ts";

const BENCHMARK = "Viscose Benchmarks S2";
const at = (day: number, hour: number) => new Date(2026, 10, day, hour, 0, 0).getTime();
const now = () => new Date(2026, 10, 6, 3, 0);

function fileRun(id: number, score: number, day: number, scenario = "Smoothbot Arm"): StoredRun {
  const playedAt = at(day, 20);
  const file = `${scenario} - Challenge - 2026.11.0${day}-20.00.00 Stats.csv`;
  return {
    id,
    identity: `csv:${file}:${new Date(playedAt).toISOString()}:${score}`,
    source: "file",
    scenario,
    score,
    playedAt,
    playedLocal: `2026-11-0${day}T20:00:00`,
    sourceFile: file,
    restarted: false,
    sensitivity: null,
    fov: 103,
    dpi: 1600,
    note: null,
  };
}

const benchmarks: Benchmark[] = [
  {
    benchmarkName: BENCHMARK,
    difficulties: [
      { difficultyName: "Easier", kovaaksBenchmarkId: "617", rankColors, scenarios: [{ name: "Smoothbot Arm", category: "Control Tracking", subcategory: "Arm", rankMaxes: sampleThresholds(2000) }] },
      { difficultyName: "Medium", rankColors, scenarios: [{ name: "Smoothbot Arm", category: "Control Tracking", subcategory: "Arm", rankMaxes: sampleThresholds(2400) }] },
    ],
  },
];

function savedData(): AppData {
  return {
    runs: [
      fileRun(1, 2580, 1),
      fileRun(2, 2620, 2),
      { ...fileRun(3, 2500, 3), identity: "manual-1", source: "manual", sourceFile: null, fov: null, dpi: null, note: "warm-up" },
      fileRun(4, 2700, 4),
    ],
    overrides: [{ identity: fileRun(2, 2620, 2).identity, status: "excluded", reason: "manual", note: null, updatedAt: at(5, 1) }],
    aliases: [{ rawName: "Smoothbot Arm Old", scenarioName: "Smoothbot Arm" }],
    benchmarks: rowsFromBenchmarks(benchmarks),
    tracked: [
      { benchmark: BENCHMARK, difficulty: "Medium", active: false },
      { benchmark: BENCHMARK, difficulty: "Easier", active: true },
    ],
    days: [{ dayKey: "2026-11-05", mood: { sleep: "一般" }, note: "手腕有点紧", setup: {} }],
    plan: [{ scenarioName: "Smoothbot Arm", targetRuns: 4 }],
    setup: { mouse: "M", mousepad: "P", sensitivity: "0.32", dpi: "1600", fov: "103", notes: "" },
    settings: { "source.statsDir": "D:\\stats", "rules.dayStartHour": 5, "appearance.shortNames": true, "benchmark.syncedAt": "2026-11-05T01:12:00.000Z", "migration.webviewStorage": true },
    lastImportAt: at(5, 21),
  };
}

/** Stands in for the Rust commands: keeps a copy of the data and records every call. */
function fakeBackend(data: AppData = savedData()) {
  const calls: Array<{ command: string; args?: Record<string, unknown> }> = [];
  const handlers = new Map<string, (payload: unknown) => void>();
  /** What Windows has registered; the player can change it outside the app. */
  const windows = { autostart: false };
  let nextId = Math.max(0, ...data.runs.map((run) => run.id)) + 1;
  const backend: TauriBackend = {
    async invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
      calls.push({ command, args });
      const result = (() => {
        switch (command) {
          case "plugin:autostart|is_enabled":
            return windows.autostart;
          case "plugin:autostart|enable":
          case "plugin:autostart|disable":
            windows.autostart = command === "plugin:autostart|enable";
            return null;
          case "data_load":
            return structuredClone(data);
          case "import_status":
            return { dir: data.settings["source.statsDir"] ?? null, watching: true, error: null, runs: data.runs.length, failed: [{ fileName: "bad.csv", reason: "missing-score" }] };
          case "runs_after":
            return data.runs.filter((run) => run.id > (args!.after as number));
          case "manual_run_save":
            data.runs.push({ ...(args!.run as StoredRun), id: nextId++ });
            return null;
          case "setting_set":
            data.settings[args!.key as string] = args!.value;
            return null;
          case "day_save": {
            // As Db::save_day: a day with nothing in it is removed.
            const day = args!.day as StoredDay;
            data.days = data.days.filter((item) => item.dayKey !== day.dayKey);
            if (day.note || Object.keys(day.mood as object).length || Object.keys(day.setup).length) data.days.push(structuredClone(day));
            return null;
          }
          case "stats_dir_set":
          case "import_rescan":
            return { files: 10, read: 2, added: 1, updated: 0, failed: [] };
          case "data_restore": {
            // As Db::restore: manual runs and choices are replaced, imported runs stay.
            const restore = args!.backup as Restore;
            data.runs = data.runs.filter((run) => run.source !== "manual");
            const stored = new Set(data.runs.map((run) => run.identity));
            let added = 0;
            restore.runs.forEach((run) => {
              if (stored.has(run.identity)) return;
              stored.add(run.identity);
              data.runs.push({ ...run, id: nextId++ });
              added += 1;
            });
            Object.assign(data, { overrides: restore.overrides, aliases: restore.aliases, tracked: restore.tracked, days: restore.days, plan: restore.plan });
            if (restore.benchmarks) data.benchmarks = restore.benchmarks;
            Object.assign(data.settings, restore.settings);
            return { added, copy: "C:\\data\\backups\\tracker-before-restore-20261106-030000.db" };
          }
          default:
            return null;
        }
      })();
      return result as T;
    },
    async listen<T>(event: string, handler: (payload: T) => void) {
      handlers.set(event, handler as (payload: unknown) => void);
      return () => handlers.delete(event);
    },
    pickDirectory: async () => "E:\\KovaaK\\stats",
    fetch: (async () => {
      throw new Error("offline");
    }) as typeof fetch,
  };
  return {
    backend,
    calls,
    data,
    windows,
    emit: (event: string, payload: unknown) => handlers.get(event)?.(payload),
    called: (command: string) => calls.filter((call) => call.command === command),
    addRun: (run: StoredRun) => data.runs.push({ ...run, id: nextId++ }),
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function loaded(fake: ReturnType<typeof fakeBackend>, webviewStorage: Storage | null = null) {
  const data = createTauriData({ backend: fake.backend, clock: now, webviewStorage, tick: false });
  for (let i = 0; i < 20 && data.getSnapshot().loading; i += 1) await settle();
  assert.equal(data.getSnapshot().loading, false);
  return data;
}

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const items = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    clear: () => items.clear(),
    key: () => null,
    get length() {
      return items.size;
    },
  };
}

test("starting with Windows follows what Windows has registered", async () => {
  const fake = fakeBackend();
  const { autostart } = await loaded(fake);
  assert.equal(await autostart!.isOn(), false);
  assert.equal(await autostart!.set(true), true);
  assert.equal(await autostart!.isOn(), true);
  // Turned off in Task Manager.
  fake.windows.autostart = false;
  assert.equal(await autostart!.isOn(), false);
  assert.equal(await autostart!.set(true), true);
  assert.equal(await autostart!.set(false), false);
});

test("builds the snapshot from the database", async () => {
  const fake = fakeBackend();
  const data = await loaded(fake);
  const snapshot = data.getSnapshot();
  assert.equal(snapshot.source, "tauri");
  assert.equal(snapshot.records.length, 4);
  assert.equal(snapshot.records.filter((record) => record.source === "manual").length, 1);
  assert.equal(snapshot.benchmark.difficulty, "Easier");
  assert.equal(snapshot.benchmark.scenarios.length, 1);
  assert.deepEqual(
    snapshot.tracked.map((item) => [item.difficulty, item.active]),
    [
      ["Medium", false],
      ["Easier", true],
    ],
  );
  assert.equal(snapshot.exclusions[fileRun(2, 2620, 2).identity]?.status, "excluded");
  assert.deepEqual(snapshot.aliases, { "Smoothbot Arm Old": "Smoothbot Arm" });
  assert.deepEqual(snapshot.plan, [{ scenarioName: "Smoothbot Arm", targetRuns: 4 }]);
  assert.deepEqual(snapshot.days["2026-11-05"], { mood: { sleep: "一般" }, note: "手腕有点紧", setup: {} });
  assert.equal(snapshot.settings.dayStartHour, 5);
  assert.equal(snapshot.preferences.shortNames, true);
  assert.equal(snapshot.preferences.autoImport, true, "missing settings use the defaults");
  assert.equal(snapshot.setup.mouse, "M");
  assert.equal(snapshot.statsDir, "D:\\stats");
  assert.equal(snapshot.watching, true);
  assert.deepEqual(snapshot.failedImports, [{ fileName: "bad.csv", reason: "找不到分数" }]);
  assert.equal(snapshot.lastImportAt, "21:00");
  assert.equal(fake.called("data_restore").length, 0, "nothing to migrate");
});

test("a stored file run looks like the same run imported in the browser", () => {
  const file = "VT Pasu Intermediate S5 - Challenge - 2026.11.03-19.31.02 Stats.csv";
  const csv = "Kill #,Timestamp\n1,19:31:02\n\nScore:,712.5\nScenario:,VT Pasu Intermediate S5\nChallenge Start:,19:31:02.551\nFOV:,103.0\nDPI:,1600\n";
  const browser = compactRecord(parseKovaakCsvWithStatus(csv, file, 0).record!);
  const playedAt = new Date(browser.date).getTime();
  const stored = recordFromRun({
    id: 1,
    identity: browser.id!,
    source: "file",
    scenario: "VT Pasu Intermediate S5",
    score: 712.5,
    playedAt,
    playedLocal: "2026-11-03T19:31:02",
    sourceFile: file,
    restarted: true,
    sensitivity: null,
    fov: 103,
    dpi: 1600,
    note: null,
  });
  // The one intended difference: no sensitivity in the file is "unknown" in Rust, 0 in TypeScript.
  assert.equal(browser.metadata?.sensitivity, 0);
  const { sensitivity: _zero, ...browserMetadata } = browser.metadata!;
  assert.deepEqual(stored, { ...browser, metadata: browserMetadata });
});

test("changes are written through the matching commands", async () => {
  const fake = fakeBackend();
  const data = await loaded(fake);
  const run = data.getSnapshot().records.find((record) => record.score === 2700)!;

  data.toggleRunCounted(run, true);
  assert.equal(data.getSnapshot().exclusions[run.id!]?.status, "excluded");
  const [set] = fake.called("override_set");
  assert.deepEqual({ ...(set.args!.item as object), updatedAt: 0 }, { identity: run.id, status: "excluded", reason: "manual", note: null, updatedAt: 0 });

  data.addManualRun({ scenario: "Smoothbot Arm", score: 2650, date: "2026-11-06T02:30:00", note: "late" });
  const saved = fake.called("manual_run_save")[0].args!.run as StoredRun;
  assert.equal(saved.source, "manual");
  assert.equal(saved.playedLocal, "2026-11-06T02:30:00");
  assert.equal(saved.playedAt, new Date(2026, 10, 6, 2, 30).getTime());
  assert.equal(saved.note, "late");
  data.deleteManualRun(saved.identity);
  assert.deepEqual(fake.called("manual_run_delete")[0].args, { identity: saved.identity });
  assert.equal(data.getSnapshot().records.some((record) => record.id === saved.identity), false);

  data.confirmAlias("Smoothbot", "Smoothbot Arm");
  assert.deepEqual(fake.called("alias_set")[0].args, { alias: { rawName: "Smoothbot", scenarioName: "Smoothbot Arm" } });

  data.updateSettings({ dayStartHour: 4 });
  assert.deepEqual(fake.called("setting_set").map((call) => call.args), [{ key: "rules.dayStartHour", value: 4 }], "only the changed setting");

  data.updatePreferences({ autoImport: false });
  assert.deepEqual(fake.called("import_set_auto")[0].args, { enabled: false });

  data.updateDay("2026-11-05", { mood: { energy: "充沛" } });
  assert.deepEqual(fake.called("day_save")[0].args, { day: { dayKey: "2026-11-05", mood: { sleep: "一般", energy: "充沛" }, note: "手腕有点紧", setup: {} } });

  data.selectTracked(`${BENCHMARK}::Medium`);
  assert.equal(data.getSnapshot().benchmark.difficulty, "Medium");
  assert.deepEqual(fake.called("tracked_save").at(-1)!.args, {
    items: [
      { benchmark: BENCHMARK, difficulty: "Medium", active: true },
      { benchmark: BENCHMARK, difficulty: "Easier", active: false },
    ],
  });

  data.setTracked(BENCHMARK, "Medium", false);
  assert.equal(data.getSnapshot().benchmark.difficulty, "Easier", "stopping the active one switches to the next");
  assert.deepEqual(fake.called("tracked_save").at(-1)!.args, { items: [{ benchmark: BENCHMARK, difficulty: "Easier", active: true }] });

  data.addToPlan("Smoothbot Arm");
  assert.equal(fake.called("plan_save").length, 0, "already planned");
});

test("a day's own setup is kept through a restart and a backup until it is cleared", async () => {
  const fake = fakeBackend();
  const data = await loaded(fake);
  data.updateDay("2026-11-04", { setup: { dpi: "800", mouse: "朋友的 G Pro", fov: "" } });
  assert.deepEqual(fake.called("day_save")[0].args, { day: { dayKey: "2026-11-04", mood: {}, note: "", setup: { dpi: "800", mouse: "朋友的 G Pro" } } }, "only the filled fields");
  const days = {
    "2026-11-04": { mood: {}, note: "", setup: { dpi: "800", mouse: "朋友的 G Pro" } },
    "2026-11-05": { mood: { sleep: "一般" }, note: "手腕有点紧", setup: {} },
  };
  assert.deepEqual(data.getSnapshot().days, days);
  assert.deepEqual((await loaded(fake)).getSnapshot().days, days, "after a restart");

  const other = await loaded(fakeBackend());
  const backup = JSON.stringify(data.backup!());
  await other.importBackup!({ name: "b.json", text: async () => backup } as File);
  assert.deepEqual(other.getSnapshot().days, days, "from a backup");
  assert.deepEqual(other.getSnapshot().restoreReport!.rows.at(-1), { label: "训练日志（天）", backup: 2, now: 2 });

  data.updateDay("2026-11-04", { setup: {} });
  assert.deepEqual(Object.keys(data.getSnapshot().days), ["2026-11-05"], "a day with nothing left is dropped");
  assert.deepEqual(Object.keys((await loaded(fake)).getSnapshot().days), ["2026-11-05"], "after a restart");
});

test("new runs from the importer are added once and announced", async () => {
  const fake = fakeBackend();
  const data = await loaded(fake);
  const announced: ScoreRecord[][] = [];
  data.onEvent((event) => announced.push(event.records));

  fake.addRun(fileRun(0, 2760, 5));
  fake.emit("runs:added", { count: 1 });
  fake.emit("runs:added", { count: 1 });
  for (let i = 0; i < 10; i += 1) await settle();

  assert.equal(data.getSnapshot().records.length, 5);
  assert.equal(announced.length, 1);
  assert.equal(announced[0][0].score, 2760);
  assert.deepEqual(
    fake.called("runs_after").map((call) => call.args),
    [{ after: 4 }, { after: 5 }],
  );

  fake.emit("import:progress", { done: 1000, total: 15000 });
  assert.deepEqual(data.getSnapshot().importProgress, { done: 1000, total: 15000 });
  fake.emit("watcher:status", { dir: "D:\\stats", watching: false, error: "无法监听 stats 文件夹：gone" });
  assert.equal(data.getSnapshot().watching, false);
  assert.equal(data.getSnapshot().folderError, "无法监听 stats 文件夹：gone");
  assert.equal(data.getSnapshot().preferences.autoImport, true);
  // Paused from the tray menu: the settings switch follows.
  fake.emit("watcher:status", { dir: "D:\\stats", watching: false, error: null, auto: false });
  assert.equal(data.getSnapshot().preferences.autoImport, false);
  assert.equal(fake.called("import_set_auto").length, 0, "the importer already knows");
});

test("restart marks the importer adds to stored runs show without a restart and survive a backup", async () => {
  const fake = fakeBackend();
  const data = await loaded(fake);
  const announced: ScoreRecord[][] = [];
  data.onEvent((event) => announced.push(event.records));
  const marked = (source: typeof data) => source.getSnapshot().records.filter((record) => record.restarted).map((record) => record.score);
  const before = data.getSnapshot();
  assert.deepEqual(marked(data), []);

  fake.data.runs[0].restarted = true;
  fake.addRun(fileRun(0, 2760, 5));
  fake.emit("import:finished", { files: 5, read: 5, added: 1, updated: 1, failed: [] });
  fake.emit("runs:added", { count: 1 });
  for (let i = 0; i < 10; i += 1) await settle();
  assert.deepEqual(marked(data), [2580]);
  const after = data.getSnapshot();
  assert.deepEqual(after.records.map((record) => record.score).sort(), [2500, 2580, 2620, 2700, 2760]);
  assert.deepEqual([after.exclusions, after.days, after.plan], [before.exclusions, before.days, before.plan]);
  assert.deepEqual(announced.map((records) => records.map((record) => record.score)), [[2760]], "only the new run is announced");
  assert.deepEqual(marked(await loaded(fake)), [2580], "after a restart");

  const backup = data.backup!() as { recordExclusions: Record<string, unknown> };
  // The browser version can save what follows from the mark; the database would refuse that reason.
  const key = fake.data.runs[0].identity;
  backup.recordExclusions = { ...backup.recordExclusions, [key]: { recordKey: key, status: "excluded", reason: "restarted", updatedAt: "2026-11-05T00:00:00.000Z" } };
  const empty = fakeBackend({ ...savedData(), runs: [], overrides: [] });
  const other = await loaded(empty);
  await other.importBackup!({ name: "b.json", text: async () => JSON.stringify(backup) } as File);
  assert.deepEqual(marked(other), [2580], "from a backup");
  const restore = empty.called("data_restore")[0].args!.backup as Restore;
  assert.deepEqual(restore.overrides.map((item) => item.reason), ["manual"]);
});

test("choosing the folder and rescanning wait for the import and report it", async () => {
  const fake = fakeBackend();
  const data = await loaded(fake);
  assert.equal(await data.chooseStatsFolder!(), "E:\\KovaaK\\stats · 读取 2 个文件 · 新增 1 局");
  assert.deepEqual(fake.called("stats_dir_set")[0].args, { path: "E:\\KovaaK\\stats" });
  assert.equal(data.getSnapshot().statsDir, "E:\\KovaaK\\stats");
  await data.rescanStatsFolder!({ full: true });
  assert.deepEqual(fake.called("import_rescan")[0].args, { full: true });
  assert.equal(importSummaryMessage({ files: 3, read: 0, added: 0, updated: 0, failed: [] }, "stats"), "stats · 没有新的成绩文件");
});

test("a sync also fills a followed difficulty that is not on screen, and does not switch to it", async () => {
  const [{ benchmarkName, difficulties }] = benchmarks;
  const unsynced = { difficultyName: "Medium", kovaaksBenchmarkId: "618", rankColors, scenarios: [] };
  const fake = fakeBackend({ ...savedData(), benchmarks: rowsFromBenchmarks([{ benchmarkName, difficulties: [difficulties![0], unsynced] }]) });
  fake.backend.fetch = (async (input: RequestInfo | URL) =>
    String(input).startsWith("https://kovaaks.com/") ? new Response(JSON.stringify({ categories: { Speed: { scenarios: { "VT Aether": { rank_maxes: [1550, 2150] } } } } })) : new Response("nope", { status: 500 })) as typeof fetch;
  const data = await loaded(fake);
  const followed = () => data.getSnapshot().tracked.map((entry) => [entry.difficulty, entry.active, entry.scenarios.length]);
  assert.deepEqual(followed(), [["Medium", false, 0], ["Easier", true, 1]]);
  await data.syncBenchmark!();
  assert.deepEqual(followed(), [["Medium", false, 1], ["Easier", true, 1]]);
});

test("a browser backup is restored into the database", async () => {
  const fake = fakeBackend();
  const data = await loaded(fake);
  const backup = {
    benchmarks,
    csvRecords: [{ id: "csv:x.csv:2026-11-01T11:00:00.000Z:2580", scenario: "Smoothbot Arm", rawScenario: "Smoothbot Arm", score: 2580, date: "2026-11-01T11:00:00.000Z", source: "csv", metadata: { sourceFile: "x.csv", sourceType: "csv" } }],
    manualRecords: [{ id: "manual-9", scenario: "Smoothbot Arm", score: 2500, date: "2026-11-03T12:00:00.000Z", source: "manual", note: "n" }],
    selectedBenchmark: BENCHMARK,
    selectedDifficulty: "Medium",
    recordExclusions: { "manual-9": { recordKey: "manual-9", status: "excluded", reason: "manual", updatedAt: "2026-11-04T00:00:00.000Z" } },
    dailyReviews: { "2026-11-03": { dateKey: "2026-11-03", note: "ok" } },
    newUi: { plan: [{ scenarioName: "Smoothbot Arm", targetRuns: 2 }], aliases: { a: "Smoothbot Arm" }, moods: { "2026-11-03": { sleep: "好" } }, tracked: [{ benchmark: BENCHMARK, difficulty: "Easier" }] },
  };
  const file = { name: "backup.json", text: async () => JSON.stringify(backup) } as File;
  assert.equal(await data.importBackup!(file), "已导入 backup.json，数量和备份一致");
  const report = data.getSnapshot().restoreReport!;
  assert.deepEqual(
    report.rows.map((row) => [row.label, row.backup, row.now]),
    [
      ["成绩", 2, 2],
      ["其中手动录入", 1, 1],
      ["忽略 / 确认的成绩", 1, 1],
      ["追踪的 benchmark", 2, 2],
      ["场景匹配", 1, 1],
      ["计划", 1, 1],
      ["训练日志（天）", 1, 1],
    ],
  );
  assert.equal(report.otherRuns, 3, "runs already imported from the folder stay");
  assert.equal(report.copy, "C:\\data\\backups\\tracker-before-restore-20261106-030000.db");
  assert.equal(data.getSnapshot().records.length, 5);
  data.dismissRestoreReport!();
  assert.equal(data.getSnapshot().restoreReport, null);
  const restore = fake.called("data_restore")[0].args!.backup as ReturnType<typeof restoreFromBackup>;
  assert.deepEqual(
    restore.runs.map((run) => [run.identity, run.source, run.sourceFile, run.restarted]),
    [
      ["csv:x.csv:2026-11-01T11:00:00.000Z:2580", "legacy", "x.csv", false],
      ["manual-9", "manual", null, false],
    ],
  );
  assert.deepEqual(restore.overrides.map((item) => [item.identity, item.status, item.updatedAt]), [["manual-9", "excluded", Date.parse("2026-11-04T00:00:00.000Z")]]);
  assert.deepEqual(restore.tracked, [
    { benchmark: BENCHMARK, difficulty: "Easier", active: false },
    { benchmark: BENCHMARK, difficulty: "Medium", active: true },
  ]);
  assert.deepEqual(restore.days, [{ dayKey: "2026-11-03", mood: { sleep: "好" }, note: "ok", setup: {} }], "a backup from before days had their own setup");
  assert.deepEqual(benchmarksFromRows(restore.benchmarks!), benchmarks, "benchmarks survive the trip through database rows");
  assert.equal(fake.called("data_load").length, 2, "reloaded after the restore");
  await assert.rejects(data.importBackup!({ text: async () => "{}" } as File), /不是可识别的备份文件/);
});

test("hidden scenario names survive a restart and a backup, and can be brought back", async () => {
  const fake = fakeBackend();
  const data = await loaded(fake);
  assert.deepEqual(data.getSnapshot().hiddenScenarios, [], "saved before names could be hidden");

  data.setScenarioHidden("Whisphere", true);
  data.setScenarioHidden("Pasu Angelic", true);
  assert.deepEqual((await loaded(fake)).getSnapshot().hiddenScenarios, ["Whisphere", "Pasu Angelic"]);
  assert.equal(data.getSnapshot().records.length, 4, "the runs stay");

  const file = (backup: unknown) => ({ name: "backup.json", text: async () => JSON.stringify(backup) }) as File;
  const backup = data.backup!();
  const other = fakeBackend();
  await (await loaded(other)).importBackup!(file(backup));
  assert.deepEqual((await loaded(other)).getSnapshot().hiddenScenarios, ["Whisphere", "Pasu Angelic"]);

  data.setScenarioHidden("Whisphere", false);
  assert.deepEqual((await loaded(fake)).getSnapshot().hiddenScenarios, ["Pasu Angelic"]);

  await (await loaded(other)).importBackup!(file({ benchmarks, manualRecords: [], newUi: {} }));
  assert.deepEqual((await loaded(other)).getSnapshot().hiddenScenarios, [], "a backup from before names could be hidden");
});

test("the chosen theme survives a restart, and a backup", async () => {
  const fake = fakeBackend();
  (await loaded(fake)).updatePreferences({ theme: "dark" });
  const reopened = await loaded(fake);
  assert.equal(reopened.getSnapshot().preferences.theme, "dark");

  const other = await loaded(fakeBackend());
  assert.equal(other.getSnapshot().preferences.theme, "light");
  await other.importBackup!({ name: "backup.json", text: async () => JSON.stringify(reopened.backup!()) } as File);
  assert.equal(other.getSnapshot().preferences.theme, "dark");
});

test("manual runs added in the same millisecond keep apart", async () => {
  assert.equal(newManualId([], 5), "manual-5");
  assert.equal(newManualId([{ id: "manual-5" }, { id: "manual-5-2" }], 5), "manual-5-3");

  const twin = { id: "manual-7", scenario: "Smoothbot Arm", score: 1, date: "2026-11-03T12:00:00.000Z", source: "manual" };
  const restore = restoreFromBackup({ manualRecords: [twin, { ...twin, score: 2 }] as ScoreRecord[] }, 0, benchmarks);
  assert.deepEqual(
    restore.runs.map((run) => [run.identity, run.score]),
    [
      ["manual-7", 1],
      ["manual-7-2", 2],
    ],
  );

  const data = await loaded(fakeBackend());
  data.addManualRun({ scenario: "Smoothbot Arm", score: 1, date: "2026-11-06T02:00:00" });
  data.addManualRun({ scenario: "Smoothbot Arm", score: 2, date: "2026-11-06T02:00:00" });
  const ids = data.getSnapshot().records.filter((record) => record.source === "manual").map((record) => record.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("the restore check shows what didn't arrive", () => {
  const restore: Restore = {
    runs: [fileRun(1, 2580, 1), fileRun(2, 2620, 2), fileRun(2, 2620, 2)].map(({ id: _id, ...run }) => ({ ...run, source: "legacy" as const })),
    overrides: [],
    aliases: [],
    benchmarks: null,
    tracked: [],
    days: [
      { dayKey: "2026-11-01", mood: {}, note: "", setup: {} },
      { dayKey: "2026-11-02", mood: {}, note: "ok", setup: {} },
    ],
    plan: [],
    setup: null,
    settings: {},
  };
  const data: AppData = { ...savedData(), runs: [fileRun(1, 2580, 1), fileRun(9, 2000, 4)], overrides: [], aliases: [], tracked: [], days: [{ dayKey: "2026-11-02", mood: {}, note: "ok", setup: {} }], plan: [] };
  const report = restoreReport(restore, data, "b.json", null);
  assert.deepEqual(report.rows[0], { label: "成绩", backup: 2, now: 1 }, "a backup run is missing; duplicates count once");
  assert.deepEqual(report.rows[6], { label: "训练日志（天）", backup: 1, now: 1 }, "empty days are not stored, so not expected");
  assert.equal(report.otherRuns, 1);
  assert.equal(report.copy, null);
});

test("data from the interim desktop app's webview storage moves into an empty database once", async () => {
  const fresh: AppData = { ...savedData(), runs: [], overrides: [], aliases: [], tracked: [], days: [], plan: [], settings: {} };
  const fake = fakeBackend(fresh);
  const storage = memoryStorage({
    [LEGACY_STORAGE_KEY]: JSON.stringify({ benchmarks, manualRecords: [{ id: "manual-1", scenario: "Smoothbot Arm", score: 2500, date: "2026-11-03T12:00:00.000Z", source: "manual" }], csvRecords: [] }),
    [APP_STORAGE_KEY]: JSON.stringify({ plan: [{ scenarioName: "Smoothbot Arm", targetRuns: 3 }] }),
    [DESKTOP_STATS_DIR_KEY]: "D:\\old\\stats",
  });
  await loaded(fake, storage);
  const restore = fake.called("data_restore")[0].args!.backup as ReturnType<typeof restoreFromBackup>;
  assert.deepEqual(restore.runs.map((run) => run.identity), ["manual-1"]);
  assert.deepEqual(restore.plan, [{ scenarioName: "Smoothbot Arm", targetRuns: 3 }]);
  assert.deepEqual(fake.called("stats_dir_set")[0].args, { path: "D:\\old\\stats" });
  assert.equal(fake.data.settings["migration.webviewStorage"], true);

  await loaded(fake, storage);
  assert.equal(fake.called("data_restore").length, 1, "only once");
});

test("a manual run keeps its local time when stored", () => {
  const run = runFromRecord({ id: "manual-2", scenario: "Smoothbot Arm", score: 1, date: new Date(2026, 10, 3, 23, 5, 9).toISOString(), source: "manual" }, "manual")!;
  assert.equal(run.playedLocal, "2026-11-03T23:05:09");
  assert.equal(runFromRecord({ id: "x", scenario: "", score: 1, date: "bad" }, "legacy"), null);
});

test("rank table look: one setting row on the desktop, read back unchanged", () => {
  const look = { ...defaultPreferences.rankSheet, density: "wide" as const, skew: 12, highContrast: false };
  const rows = settingRows(defaultScreenSettings, { ...defaultPreferences, rankSheet: look });
  assert.deepEqual(rows[SETTING.rankSheet], look);
  const data: AppData = { runs: [], overrides: [], aliases: [], benchmarks: [], tracked: [], days: [], plan: [], setup: null, settings: { [SETTING.rankSheet]: look }, lastImportAt: null };
  assert.deepEqual(stateFromData(data).state.preferences.rankSheet, look);
});
