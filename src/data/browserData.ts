import { normalizeDailyReviews } from "../domain/reviewInputs.ts";
import { resolveScenarioName } from "../domain/screens/data.ts";
import type { AppState, CsvImportStatus, ScoreRecord } from "../domain/types.ts";
import { browserFetch, LocalDevProxyUnavailableError } from "../services/browserFetch.ts";
import { parseKovaakCsvWithStatus } from "../services/csv.ts";
import type { CsvReadableFile } from "../services/fileImport.ts";
import { loadState, normalizeState, type StorageLike } from "../services/storage.ts";
import { benchmarkFallback } from "./benchmarkFallback.ts";
import { importedFileNames, importMessage, mergeImport } from "./importLogic.ts";
import { APP_STORAGE_KEY, appStoreOf, dayReview, LEGACY_STORAGE_KEY, parseAppStore, stateFromLegacy } from "./legacyState.ts";
import { syncThresholds } from "./thresholdSync.ts";
import { compactRecord, indexedDbRecordStore, memoryRecordStore, type RecordStore } from "./recordStore.ts";
import { folderPermission, folderPickerSupported, listStatsFiles, pickStatsFolder, rememberedStatsFolder } from "./statsFolder.ts";
import type { DayEntry, FolderAccess, TrackerData } from "./trackerData.ts";
import { followedRefs, trackerCore, type LiveStatus, type TrackerState } from "./trackerState.ts";

/** How often the remembered stats folder is checked for new files (also while the page is in the background). */
const POLL_MS = 15_000;

/** A chosen stats folder: a browser directory handle, or the desktop app's folder path. */
export interface StatsFolderRef {
  readonly name: string;
}

/** Where stats files come from: the browser's folder access, the desktop app, or a fake in tests. */
export interface StatsFolderApi {
  supported(): boolean;
  pick(): Promise<StatsFolderRef | null>;
  remembered(): Promise<StatsFolderRef | null>;
  permission(handle: StatsFolderRef, request?: boolean): Promise<PermissionState>;
  files(handle: StatsFolderRef): Promise<CsvReadableFile[]>;
}

const browserFolderApi: StatsFolderApi = {
  supported: folderPickerSupported,
  pick: pickStatsFolder,
  remembered: rememberedStatsFolder,
  permission: folderPermission,
  files: listStatsFiles,
};

const STORAGE_FULL = "浏览器存储空间不足，刚才的修改没有保存。请先导出备份。";

/**
 * The picker reports a refused read permission the same way as a cancel (AbortError), and some
 * embedded browsers (e.g. the Claude app's browser pane) always refuse it — so don't claim the user cancelled.
 */
export const FOLDER_NOT_PICKED =
  "没有拿到文件夹。如果你选了文件夹仍看到这条，说明这个浏览器不允许网页读取文件夹，请用 Chrome 或 Edge 打开 http://127.0.0.1:5173/app.html";

type RawState = Partial<AppState> & Record<string, unknown>;

interface BrowserDataOptions {
  storage?: StorageLike;
  clock?: () => Date;
  /** Listen for changes made in other tabs. Off in tests. */
  watch?: boolean;
  folderApi?: StatsFolderApi;
  fetchImpl?: typeof fetch;
  /** Where imported runs are kept; IndexedDB by default. */
  recordStore?: RecordStore;
}

/** Days whose daily review differs between two states. */
function changedReviews(previous: Record<string, DayEntry>, next: Record<string, DayEntry>): string[] {
  if (previous === next) return [];
  return [...new Set([...Object.keys(previous), ...Object.keys(next)])].filter((dayKey) => JSON.stringify(dayReview(previous[dayKey])) !== JSON.stringify(dayReview(next[dayKey])));
}

/**
 * Real data in this browser. Imported runs live in IndexedDB (a long history does not fit in
 * localStorage); everything else (exclusions, manual runs, notes, benchmarks) stays in
 * localStorage in the old app's format (legacyState.ts), which backups use too. Pages opened
 * from 127.0.0.1 and from localhost keep separate storage.
 */
export function createBrowserData({
  storage = localStorage,
  clock = () => new Date(),
  watch = true,
  folderApi = browserFolderApi,
  fetchImpl = browserFetch,
  recordStore = typeof indexedDB === "undefined" ? memoryRecordStore() : indexedDbRecordStore(),
}: BrowserDataOptions = {}): TrackerData {
  function readRaw(): RawState {
    try {
      const parsed = JSON.parse(storage.getItem(LEGACY_STORAGE_KEY) || "{}");
      return parsed && typeof parsed === "object" ? (parsed as RawState) : {};
    } catch {
      return {};
    }
  }

  /**
   * What this browser has saved. Imported runs belong in the record store; `legacyRuns` are runs
   * an older version kept in localStorage, still to be moved there.
   */
  function readStorage(): { state: TrackerState; legacyRuns: ScoreRecord[] } {
    const raw = readRaw();
    // Without runs, so the low-score rule only flags the manual ones here (the screens flag the rest).
    const classic = normalizeState({ ...raw, csvRecords: [] }, benchmarkFallback);
    const state = stateFromLegacy(classic, parseAppStore(storage.getItem(APP_STORAGE_KEY), classic.dailyReviewTableSettings));
    return { state, legacyRuns: Array.isArray(raw.csvRecords) ? raw.csvRecords.map(compactRecord) : [] };
  }

  const saved = readStorage();
  let loading = true;
  let storageWarning: string | null = null;
  let importProgress: LiveStatus["importProgress"] = null;
  let folder: StatsFolderRef | null = null;
  let folderAccess: FolderAccess = folderApi.supported() ? "none" : "unsupported";
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let importing: Promise<string> | null = null;
  const core = trackerCore({
    initial: { ...saved.state, runs: saved.legacyRuns },
    source: "browser",
    clock,
    live: () => ({ watching: pollTimer !== null, folderAccess, loading, storageWarning, importProgress, folderError: null, restoreReport: null }),
    save,
  });

  /** Changes only the given fields of the saved old-format state, keeping everything else. */
  function writeRaw(patch: (raw: RawState) => void) {
    const raw = readRaw();
    patch(raw);
    try {
      storage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(raw));
    } catch {
      // Keep the edit for this session and say so, instead of silently reloading old data.
      storageWarning = STORAGE_FULL;
    }
  }

  /** Stores what a change made different. Imported runs are not in here: the import stores them itself. */
  function save(previous: TrackerState, next: TrackerState) {
    const changed = (key: keyof TrackerState) => next[key] !== previous[key];
    const reviews = changedReviews(previous.days, next.days);
    if (reviews.length || (["benchmarks", "selected", "manualRuns", "exclusions", "setup", "syncedAt", "statsDir", "importedAt"] as const).some(changed)) {
      writeRaw((raw) => {
        if (changed("benchmarks")) raw.benchmarks = next.benchmarks;
        if (changed("selected")) {
          raw.selectedBenchmark = next.selected.benchmark;
          raw.selectedDifficulty = next.selected.difficulty;
        }
        if (changed("manualRuns")) raw.manualRecords = next.manualRuns;
        if (changed("exclusions")) raw.recordExclusions = next.exclusions;
        if (changed("setup")) raw.defaultSetupProfile = next.setup;
        if (changed("syncedAt")) raw.lastBenchmarkSyncDate = next.syncedAt ?? "";
        if (changed("statsDir")) raw.statsFolderName = next.statsDir ?? "";
        if (changed("importedAt")) raw.statsFolderUpdatedAt = next.importedAt ?? "";
        if (reviews.length) {
          const saved = normalizeDailyReviews(raw.dailyReviews);
          reviews.forEach((dayKey) => {
            saved[dayKey] = { ...saved[dayKey], dateKey: dayKey, ...dayReview(next.days[dayKey]) };
          });
          raw.dailyReviews = saved;
        }
      });
    }
    const store = JSON.stringify(appStoreOf(next));
    if (store === JSON.stringify(appStoreOf(previous))) return;
    try {
      storage.setItem(APP_STORAGE_KEY, store);
    } catch {
      storageWarning = STORAGE_FULL;
    }
  }

  /** Reads saved runs; moves runs an older version kept in localStorage into the record store. */
  const ready: Promise<void> = (async () => {
    try {
      const stored = await recordStore.loadAll();
      const known = new Set(stored.map((record) => record.id));
      const fromLegacy = saved.legacyRuns.filter((record) => !known.has(record.id));
      if (fromLegacy.length) await recordStore.put(fromLegacy);
      if (saved.legacyRuns.length) {
        // They are safe in the record store now; free localStorage for everything else.
        writeRaw((raw) => {
          raw.csvRecords = [];
        });
      }
      core.replace({ ...core.state, runs: [...stored, ...fromLegacy] });
    } catch {
      storageWarning = "无法打开浏览器数据库，导入的成绩只保留到关闭页面为止。";
    } finally {
      loading = false;
      core.rebuild();
    }
  })();

  function reloadFromStorage() {
    const { state, legacyRuns } = readStorage();
    // Runs an older version added to localStorage move into the record store.
    const known = new Set(core.state.runs.map((record) => record.id));
    const added = legacyRuns.filter((record) => !known.has(record.id));
    if (added.length) {
      void recordStore.put(added).catch(() => {
        storageWarning = STORAGE_FULL;
      });
    }
    core.replace({ ...state, runs: added.length ? [...core.state.runs, ...added] : core.state.runs });
    core.rebuild();
    core.announce(added);
  }

  if (watch && typeof window !== "undefined") {
    // Another tab changed the saved data.
    window.addEventListener("storage", (event) => {
      if (event.key === LEGACY_STORAGE_KEY || event.key === APP_STORAGE_KEY) reloadFromStorage();
    });
    // Keep "today" correct when the page stays open past midnight / the day start hour.
    window.setInterval(() => {
      if (clock().getMinutes() !== core.data.getSnapshot().now.getMinutes()) core.rebuild();
    }, 30_000);
  }

  // ---- Stats import ---------------------------------------------------------------

  const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  /** Parses the given files and merges them into the saved runs. */
  async function importFiles(files: CsvReadableFile[], folderName: string, { full = false, silent = false } = {}): Promise<string> {
    await ready;
    const known = full ? new Set<string>() : importedFileNames(core.state.runs);
    const toRead = files.filter((file) => !known.has(file.name));
    const scenarios = core.data.getSnapshot().benchmark.scenarios;
    const matchScenarioName = (name: string) => resolveScenarioName(name, scenarios, core.state.aliases);
    const imported: ScoreRecord[] = [];
    const statuses: CsvImportStatus[] = [];
    const showProgress = toRead.length > 100;
    for (let index = 0; index < toRead.length; index += 1) {
      const file = toRead[index];
      try {
        const result = parseKovaakCsvWithStatus(await file.text(), file.name, file.lastModified, { matchScenarioName });
        statuses.push(result.status);
        if (result.record) imported.push(compactRecord(result.record));
      } catch {
        statuses.push({ fileName: file.name, success: false, failureReason: "read-error", dateSource: "", matchedCurrentBenchmark: false });
      }
      if (showProgress && index % 200 === 0) {
        importProgress = { done: index, total: toRead.length };
        core.rebuild();
        await yieldToBrowser();
      }
    }
    importProgress = null;

    const current = core.state.runs;
    const outcome = mergeImport(current, imported, statuses, core.state.failedImports);
    const nextIds = new Set(outcome.csvRecords.map((record) => record.id));
    const removed = current.filter((record) => !nextIds.has(record.id)).map((record) => record.id ?? "");
    try {
      if (removed.length) await recordStore.remove(removed);
      if (imported.length) await recordStore.put(imported);
    } catch {
      storageWarning = "成绩没能写入浏览器数据库，刷新页面后可能会丢失。请先导出备份。";
    }
    if (outcome.scanned || !silent) {
      core.change({ type: "runsImported", runs: outcome.csvRecords, failedImports: outcome.failedImports, statsDir: folderName, at: clock().toISOString() });
    } else {
      core.replace({ ...core.state, runs: outcome.csvRecords });
      core.rebuild();
    }
    core.announce(outcome.added);
    return importMessage(outcome, folderName);
  }
  /** Runs one import at a time; a second request waits for the first. */
  function exclusive(run: () => Promise<string>): Promise<string> {
    const next = (importing ?? Promise.resolve("")).catch(() => "").then(run);
    importing = next.finally(() => {
      if (importing === next) importing = null;
    });
    return next;
  }

  function setAccess(next: FolderAccess) {
    folderAccess = next;
    core.rebuild();
  }

  function stopPolling() {
    if (pollTimer !== null) clearInterval(pollTimer);
    pollTimer = null;
  }

  /**
   * Browsers cannot watch a folder, so check the remembered one for new files every few seconds.
   * This keeps running while the page is in the background, i.e. while the player is in KovaaK
   * (browsers slow background timers down to about once a minute).
   */
  function startPolling() {
    stopPolling();
    if (!watch || !folder || folderAccess !== "ready" || !core.state.preferences.autoImport) {
      core.rebuild();
      return;
    }
    pollTimer = setInterval(() => {
      const handle = folder;
      if (!handle || importing) return;
      void exclusive(async () => importFiles(await folderApi.files(handle), handle.name, { silent: true })).catch(() => {
        // Permission was revoked or the folder disappeared.
        stopPolling();
        setAccess("needs-permission");
      });
    }, POLL_MS);
    core.rebuild();
  }

  async function readFolder(handle: StatsFolderRef, full: boolean): Promise<string> {
    const message = await exclusive(async () => importFiles(await folderApi.files(handle), handle.name, { full }));
    startPolling();
    return message;
  }

  if (watch && folderApi.supported()) {
    // Reconnect to the folder chosen last time; Chrome may still hold the permission.
    void folderApi.remembered().then(async (handle) => {
      if (!handle) return;
      folder = handle;
      const permission = await folderApi.permission(handle);
      setAccess(permission === "granted" ? "ready" : "needs-permission");
      if (permission === "granted") await readFolder(handle, false).catch(() => setAccess("needs-permission"));
    });
  }

  // ---- Benchmark sync ---------------------------------------------------------------

  async function syncBenchmark(): Promise<string> {
    let result;
    try {
      result = await syncThresholds({
        benchmarks: core.state.benchmarks.length ? core.state.benchmarks : benchmarkFallback,
        followed: (benchmarks) => followedRefs({ ...core.state, benchmarks }),
        fetchImpl,
        now: clock,
      });
    } catch (error) {
      if (error instanceof LocalDevProxyUnavailableError) return "在线同步需要用 start-dev.bat 打开 http://127.0.0.1:5173/app.html";
      throw error;
    }
    core.change({ type: "benchmarksSynced", benchmarks: result.benchmarks, at: clock().toISOString() });
    return result.messages.join(" · ");
  }

  // ---- Backup ------------------------------------------------------------------------

  /** Replaces everything with a backup (this app's or the old app's format). */
  async function importBackup(file: File): Promise<string> {
    const parsed = JSON.parse(await file.text()) as Partial<AppState> & { newUi?: unknown };
    if (!parsed || typeof parsed !== "object" || (!Array.isArray(parsed.csvRecords) && !Array.isArray(parsed.manualRecords))) {
      throw new Error("不是可识别的备份文件");
    }
    await ready;
    const restored = normalizeState(parsed, benchmarkFallback);
    const { newUi, ...classic } = parsed;
    const runs = restored.csvRecords.map(compactRecord);
    await recordStore.replaceAll(runs);
    // Runs live in the record store; keep localStorage small.
    try {
      storage.setItem(LEGACY_STORAGE_KEY, JSON.stringify({ ...classic, ...restored, csvRecords: [] }));
      if (newUi) storage.setItem(APP_STORAGE_KEY, JSON.stringify(newUi));
    } catch {
      storageWarning = STORAGE_FULL;
    }
    core.replace({ ...readStorage().state, runs });
    core.rebuild();
    return `已恢复 ${runs.length + restored.manualRecords.length} 局成绩`;
  }

  return {
    ...core.data,
    updatePreferences(patch) {
      core.data.updatePreferences(patch);
      if (patch.autoImport !== undefined) startPolling();
    },
    async chooseStatsFolder() {
      if (!folderApi.supported()) return "这个浏览器不能选择文件夹，请用 Chrome 或 Edge，或改为选择 CSV 文件";
      const handle = await folderApi.pick();
      if (!handle) return FOLDER_NOT_PICKED;
      folder = handle;
      setAccess("ready");
      return readFolder(handle, false);
    },
    async rescanStatsFolder({ full = false } = {}) {
      const handle = folder ?? (await folderApi.remembered());
      if (!handle) return "还没有选择 stats 文件夹";
      folder = handle;
      const permission = await folderApi.permission(handle, true);
      if (permission !== "granted") {
        setAccess("needs-permission");
        return "浏览器没有授权读取这个文件夹";
      }
      setAccess("ready");
      return readFolder(handle, full);
    },
    importCsvFiles(files, folderName) {
      const name = folderName || core.state.statsDir || "CSV 文件";
      return exclusive(() => importFiles(files, name, { full: true }));
    },
    syncBenchmark,
    selectBenchmark: (name) => core.change({ type: "selectBenchmark", name }),
    importBackup,
    backup: () => ({ ...(backupOf(storage) as Record<string, unknown>), csvRecords: core.state.runs }),
  };
}

/** Backup in the old app's format plus the new UI's own values (legacyState.ts), as saved in this browser. */
export function backupOf(storage: StorageLike = localStorage): unknown {
  let classic: Record<string, unknown> = {};
  try {
    classic = JSON.parse(storage.getItem(LEGACY_STORAGE_KEY) || "{}") as Record<string, unknown>;
  } catch {
    classic = {};
  }
  return { ...classic, newUi: parseAppStore(storage.getItem(APP_STORAGE_KEY)) };
}

/** True when runs are saved in this browser's localStorage. */
export function hasBrowserData(storage: StorageLike = localStorage): boolean {
  const state = loadState(LEGACY_STORAGE_KEY, benchmarkFallback, storage);
  return state.csvRecords.length + state.manualRecords.length > 0;
}
