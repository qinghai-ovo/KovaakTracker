// The desktop app's data source: everything lives in the SQLite database behind Tauri commands
// (src-tauri/src/commands.rs); the Rust importer reads the stats folder and reports new runs
// through events. Screens get the same snapshot as from the browser source.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import type { AppState, ScoreRecord } from "../domain/types.ts";
import type { StorageLike } from "../services/storage.ts";
import { backupOf } from "./browserData.ts";
import { failureText } from "./importLogic.ts";
import { APP_STORAGE_KEY, LEGACY_STORAGE_KEY, legacyBackup } from "./legacyState.ts";
import { syncThresholds } from "./thresholdSync.ts";
import {
  benchmarksFromRows,
  overrideFromExclusion,
  restoreFromBackup,
  rowsFromBenchmarks,
  runFromRecord,
  recordFromRun,
  restoreReport as restoreReportOf,
  SETTING,
  settingRows,
  stateFromData,
  trackedRows,
  type AppData,
  type Restored,
  type StoredRun,
} from "./tauriRows.ts";
import type { FailedImport, RestoreReport, TrackerData, TrackerSnapshot } from "./trackerData.ts";
import { followedRefs, trackerCore, type TrackerState } from "./trackerState.ts";

/** Where the interim desktop app (before the database) remembered the stats folder. */
export const DESKTOP_STATS_DIR_KEY = "kovaak-tracker-desktop-stats-dir";
/** Set once the webview's own storage has been checked for data to move into the database. */
const WEBVIEW_MIGRATED = "migration.webviewStorage";

/** The Tauri APIs this source uses; replaced by a fake in tests. */
export interface TauriBackend {
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
  listen<T>(event: string, handler: (payload: T) => void): Promise<() => void>;
  pickDirectory(defaultPath?: string): Promise<string | null>;
  fetch: typeof fetch;
}

const tauriBackend: TauriBackend = {
  invoke: (command, args) => invoke(command, args),
  listen: (event, handler) => listen(event, (message) => handler(message.payload as never)),
  async pickDirectory(defaultPath) {
    const picked = await open({ directory: true, multiple: false, title: "选择 KovaaK 的 stats 文件夹", defaultPath });
    return typeof picked === "string" ? picked : null;
  },
  fetch: tauriFetch as typeof fetch,
};

/** What the importer reports after a pass (`ImportSummary` in Rust). */
interface ImportSummary {
  files: number;
  read: number;
  added: number;
  /** Runs stored before whose restart mark changed. */
  updated: number;
  failed: Array<{ fileName: string; reason: string }>;
}

interface WatcherStatus {
  dir: string | null;
  watching: boolean;
  error: string | null;
  /** Automatic import; the tray menu can pause and resume it too. */
  auto: boolean;
}

interface ImportStatus extends WatcherStatus {
  runs: number;
  failed: Array<{ fileName: string; reason: string }>;
}

/** Rust gives a parser code, or `read-error: <details>`. */
const failedImport = ({ fileName, reason }: { fileName: string; reason: string }): FailedImport => ({
  fileName,
  reason: reason.startsWith("read-error") ? `${failureText("read-error")}${reason.slice("read-error".length)}` : failureText(reason),
});

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function importSummaryMessage(summary: ImportSummary, dir: string): string {
  if (!summary.read) return `${dir} · 没有新的成绩文件`;
  const failed = summary.failed.length;
  return `${dir} · 读取 ${summary.read} 个文件 · 新增 ${summary.added} 局${failed ? ` · ${failed} 个失败` : ""}`;
}

interface TauriDataOptions {
  backend?: TauriBackend;
  clock?: () => Date;
  /** The webview's own storage, checked once for data saved before the database existed. */
  webviewStorage?: StorageLike | null;
  /** Re-render when the day changes; off in tests. */
  tick?: boolean;
}

export function createTauriData({
  backend = tauriBackend,
  clock = () => new Date(),
  webviewStorage = typeof localStorage === "undefined" ? null : localStorage,
  tick = true,
}: TauriDataOptions = {}): TrackerData {
  let lastRunId = 0;
  let loading = true;
  let watching = false;
  let folderError: string | null = null;
  let storageWarning: string | null = null;
  let importProgress: TrackerSnapshot["importProgress"] = null;
  let restoreReport: RestoreReport | null = null;
  const core = trackerCore({
    initial: stateFromData(emptyData()).state,
    source: "tauri",
    clock,
    live: (state) => ({ watching, folderAccess: state.statsDir ? "ready" : "none", loading, storageWarning, importProgress, folderError, restoreReport }),
    save,
  });

  /** Writes in the background; a failure keeps the change on screen and says it wasn't saved. */
  function write(command: string, args?: Record<string, unknown>) {
    backend.invoke(command, args).catch((error: unknown) => {
      storageWarning = `刚才的修改没有写入数据库：${errorText(error)}`;
      core.rebuild();
    });
  }

  /** Stores what a change made different, one command per kind of row. */
  function save(previous: TrackerState, next: TrackerState) {
    if (next.exclusions !== previous.exclusions) {
      Object.entries(next.exclusions).forEach(([key, item]) => {
        if (previous.exclusions[key] !== item) write("override_set", { item: overrideFromExclusion(item, clock().getTime()) });
      });
      Object.keys(previous.exclusions).forEach((key) => {
        if (!(key in next.exclusions)) write("override_clear", { identity: key });
      });
    }
    if (next.manualRuns !== previous.manualRuns) {
      const before = new Map(previous.manualRuns.map((record) => [record.id, record]));
      next.manualRuns.forEach((record) => {
        const run = before.get(record.id) === record ? null : runFromRecord(record, "manual");
        if (run) write("manual_run_save", { run });
      });
      const kept = new Set(next.manualRuns.map((record) => record.id));
      previous.manualRuns.forEach((record) => {
        if (!kept.has(record.id)) write("manual_run_delete", { identity: record.id });
      });
    }
    if (next.aliases !== previous.aliases) {
      Object.entries(next.aliases).forEach(([rawName, scenarioName]) => {
        if (previous.aliases[rawName] !== scenarioName) write("alias_set", { alias: { rawName, scenarioName } });
      });
    }
    if (next.hiddenScenarios !== previous.hiddenScenarios) write("setting_set", { key: SETTING.hiddenScenarios, value: next.hiddenScenarios });
    if (next.plan !== previous.plan) write("plan_save", { items: next.plan });
    if (next.settings !== previous.settings || next.preferences !== previous.preferences) {
      const before = settingRows(previous.settings, previous.preferences);
      Object.entries(settingRows(next.settings, next.preferences)).forEach(([key, value]) => {
        if (before[key] !== value) write("setting_set", { key, value });
      });
    }
    // The importer keeps this setting itself (the tray menu changes it too).
    if (next.preferences.autoImport !== previous.preferences.autoImport) write("import_set_auto", { enabled: next.preferences.autoImport });
    if (next.setup !== previous.setup) write("setup_save", { setup: next.setup });
    if (next.benchmarks !== previous.benchmarks) write("benchmarks_save", { items: rowsFromBenchmarks(next.benchmarks) });
    if (next.syncedAt !== previous.syncedAt && next.syncedAt) write("setting_set", { key: SETTING.syncedAt, value: next.syncedAt });
    if (next.tracked !== previous.tracked || next.selected !== previous.selected || next.benchmarks !== previous.benchmarks) write("tracked_save", { items: trackedRows(next) });
    if (next.days !== previous.days) {
      new Set([...Object.keys(previous.days), ...Object.keys(next.days)]).forEach((dayKey) => {
        const day = next.days[dayKey];
        // A day with nothing in it is deleted.
        if (day !== previous.days[dayKey]) write("day_save", { day: { dayKey, mood: day?.mood ?? {}, note: day?.note ?? "", setup: day?.setup ?? {} } });
      });
    }
  }

  /** Shows what was just loaded; the importer's list of failed files stays until it reports again. */
  function load(data: AppData) {
    const loaded = stateFromData(data);
    lastRunId = loaded.lastRunId;
    core.replace({ ...loaded.state, failedImports: core.state.failedImports });
  }

  function applyWatcher(status: WatcherStatus, failed?: FailedImport[]) {
    watching = status.watching;
    folderError = status.error;
    core.receive({
      type: "folderStatus",
      ...(status.dir ? { statsDir: status.dir } : {}),
      ...(typeof status.auto === "boolean" ? { autoImport: status.auto } : {}),
      ...(failed ? { failedImports: failed } : {}),
    });
  }

  async function refreshImportStatus() {
    const status = await backend.invoke<ImportStatus>("import_status");
    applyWatcher(status, status.failed.map(failedImport));
  }

  /** Data the interim desktop app kept in webview storage moves into an empty database, once. */
  async function migrateWebviewStorage(data: AppData): Promise<boolean> {
    if (data.settings[WEBVIEW_MIGRATED] !== undefined || !webviewStorage) return false;
    const empty = !data.overrides.length && !data.runs.some((run) => run.source === "manual") && !data.tracked.length && !data.aliases.length && !data.plan.length && !data.days.length;
    let restored = false;
    if (empty && (webviewStorage.getItem(LEGACY_STORAGE_KEY) || webviewStorage.getItem(APP_STORAGE_KEY))) {
      // Imported runs come back from the stats folder; everything else moves over.
      const backup = { ...(backupOf(webviewStorage) as Partial<AppState> & { newUi?: unknown }), csvRecords: [] };
      const current = data.benchmarks.length ? benchmarksFromRows(data.benchmarks) : core.state.benchmarks;
      await backend.invoke("data_restore", { backup: restoreFromBackup(backup, clock().getTime(), current) });
      restored = true;
    }
    const dir = webviewStorage.getItem(DESKTOP_STATS_DIR_KEY);
    if (dir && typeof data.settings[SETTING.statsDir] !== "string") {
      // Imports in the background; its events update the screens.
      backend.invoke("stats_dir_set", { path: dir }).catch(() => undefined);
    }
    await backend.invoke("setting_set", { key: WEBVIEW_MIGRATED, value: true });
    return restored;
  }

  const ready: Promise<void> = (async () => {
    try {
      // Listen first, so nothing imported while loading is missed.
      await Promise.all([
        backend.listen<unknown>("runs:added", () => void fetchNewRuns()),
        backend.listen<{ done: number; total: number }>("import:progress", (progress) => {
          importProgress = progress.done < progress.total ? progress : null;
          core.rebuild();
        }),
        backend.listen<ImportSummary>("import:finished", ({ updated }) => {
          importProgress = null;
          if (updated) void reloadRuns();
          void refreshImportStatus().catch(() => undefined);
        }),
        backend.listen<WatcherStatus>("watcher:status", (status) => applyWatcher(status)),
      ]);
      let data = await backend.invoke<AppData>("data_load");
      if (await migrateWebviewStorage(data)) data = await backend.invoke<AppData>("data_load");
      load(data);
      await refreshImportStatus();
    } catch (error) {
      storageWarning = `无法读取桌面版数据库：${errorText(error)}`;
    } finally {
      loading = false;
      core.rebuild();
    }
  })();

  /** Adds runs stored since the last one seen; one fetch at a time so none is added twice. */
  let fetching: Promise<void> = Promise.resolve();
  function fetchNewRuns(): Promise<void> {
    fetching = fetching.then(async () => {
      await ready;
      let stored: StoredRun[];
      try {
        stored = await backend.invoke<StoredRun[]>("runs_after", { after: lastRunId });
      } catch {
        return;
      }
      const known = new Set([...core.state.runs, ...core.state.manualRuns].map((record) => record.id));
      const runs: ScoreRecord[] = [];
      const manualRuns: ScoreRecord[] = [];
      stored.forEach((run) => {
        lastRunId = Math.max(lastRunId, run.id);
        if (known.has(run.identity)) return;
        (run.source === "manual" ? manualRuns : runs).push(recordFromRun(run));
      });
      core.receive({ type: "runsAdded", runs, manualRuns, at: clock().toISOString() });
      core.announce(runs);
    });
    return fetching;
  }

  /** Shows the marks an import changed on runs already here; new runs are left to fetchNewRuns, which announces them. */
  function reloadRuns() {
    fetching = fetching.then(async () => {
      await ready;
      let stored: StoredRun[];
      try {
        stored = await backend.invoke<StoredRun[]>("runs_after", { after: 0 });
      } catch {
        return;
      }
      const byId = new Map(stored.map((run) => [run.identity, run]));
      core.replace({
        ...core.state,
        runs: core.state.runs.map((record) => {
          const run = byId.get(record.id ?? "");
          return run ? recordFromRun(run) : record;
        }),
      });
      core.rebuild();
    });
  }

  if (tick && typeof window !== "undefined") {
    // Keep "today" correct when the window stays open past midnight / the day start hour.
    window.setInterval(() => {
      if (clock().getMinutes() !== core.data.getSnapshot().now.getMinutes()) core.rebuild();
    }, 30_000);
  }

  const autostartIsOn = () => backend.invoke<boolean>("plugin:autostart|is_enabled");

  async function runImport(command: "stats_dir_set" | "import_rescan", args: Record<string, unknown>, dir: string): Promise<string> {
    const summary = await backend.invoke<ImportSummary>(command, args);
    await fetchNewRuns();
    return importSummaryMessage(summary, dir);
  }

  return {
    ...core.data,
    selectBenchmark: (name) => core.change({ type: "selectBenchmark", name }),
    autostart: {
      isOn: autostartIsOn,
      async set(on) {
        await backend.invoke(on ? "plugin:autostart|enable" : "plugin:autostart|disable");
        return autostartIsOn();
      },
    },
    async chooseStatsFolder() {
      await ready;
      const path = await backend.pickDirectory(core.state.statsDir || undefined);
      if (!path) return "没有选择文件夹";
      core.receive({ type: "folderStatus", statsDir: path });
      return runImport("stats_dir_set", { path }, path);
    },
    async rescanStatsFolder({ full = false } = {}) {
      await ready;
      const dir = core.state.statsDir;
      if (!dir) return "还没有选择 stats 文件夹";
      return runImport("import_rescan", { full }, dir);
    },
    async syncBenchmark() {
      await ready;
      const { benchmarks, messages } = await syncThresholds({
        benchmarks: core.state.benchmarks,
        followed: (list) => followedRefs({ ...core.state, benchmarks: list }),
        fetchImpl: backend.fetch,
        now: clock,
      });
      core.change({ type: "benchmarksSynced", benchmarks, at: clock().toISOString() });
      return messages.join(" · ");
    },
    async importBackup(file) {
      const parsed = JSON.parse(await file.text()) as Partial<AppState> & { newUi?: unknown };
      if (!parsed || typeof parsed !== "object" || (!Array.isArray(parsed.csvRecords) && !Array.isArray(parsed.manualRecords))) {
        throw new Error("不是可识别的备份文件");
      }
      await ready;
      const restore = restoreFromBackup(parsed, clock().getTime(), core.state.benchmarks);
      const restored = await backend.invoke<Restored>("data_restore", { backup: restore });
      const data = await backend.invoke<AppData>("data_load");
      load(data);
      restoreReport = restoreReportOf(restore, data, file.name, restored.copy);
      core.rebuild();
      const different = restoreReport.rows.filter((row) => row.backup !== row.now).length;
      return different ? `已导入 ${file.name}，但有 ${different} 项数量和备份不一样，见下方核对` : `已导入 ${file.name}，数量和备份一致`;
    },
    dismissRestoreReport() {
      restoreReport = null;
      core.rebuild();
    },
    // The importer keeps its own list of failed files; a backup doesn't carry it.
    backup: () => legacyBackup({ ...core.state, failedImports: [] }),
  };
}

function emptyData(): AppData {
  return { runs: [], overrides: [], aliases: [], benchmarks: [], tracked: [], days: [], plan: [], setup: null, settings: {}, lastImportAt: null };
}
