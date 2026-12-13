// The saved format of the browser version, which backup files use too: the old app's state in
// localStorage "kovaak-benchmark-tracker-v2" plus the new UI's own values in "kovaak-tracker-app-v1".
// Only the browser's storage (browserData.ts) and backups (export, and restore on the desktop) use it.
import type { ScenarioAliases } from "../domain/screens/data.ts";
import type { ScreenSettings } from "../domain/screens/shared.ts";
import type { AppState, DailyReviewEntry, DailyReviewTableSettings } from "../domain/types.ts";
import { normalizeState } from "../services/storage.ts";
import type { AppPreferences, DayEntry, FailedImport, MoodKey, TodayPlanItem } from "./trackerData.ts";
import { parsePlan, parsePreferences, parseSettings, type TrackedRef, type TrackerState } from "./trackerState.ts";

/** localStorage key of the old app's state. */
export const LEGACY_STORAGE_KEY = "kovaak-benchmark-tracker-v2";
/** localStorage key for what only the new UI knows about. */
export const APP_STORAGE_KEY = "kovaak-tracker-app-v1";

/** New-UI-only values, stored next to the old app's state and in backups as `newUi`. */
export interface AppStore {
  plan: TodayPlanItem[];
  aliases: ScenarioAliases;
  settings: ScreenSettings;
  preferences: AppPreferences;
  /** Mood chips per training day; notes live in the old app's daily reviews. */
  moods: Record<string, Partial<Record<MoodKey, string>>>;
  /** Stats files that could not be imported, with the reason. */
  failedImports: FailedImport[];
  /** Followed benchmark difficulties, in sidebar order. */
  tracked: TrackedRef[];
}

/** Reads the app store defensively; unknown or broken values fall back to defaults. */
/** `classicTable`: the old app's table settings, used for the rank table until the new UI saves its own. */
export function parseAppStore(raw: string | null, classicTable?: Partial<DailyReviewTableSettings>): AppStore {
  let source: Partial<AppStore> = {};
  try {
    source = raw ? (JSON.parse(raw) as Partial<AppStore>) : {};
  } catch {
    source = {};
  }
  return {
    plan: parsePlan(source.plan),
    aliases: source.aliases && typeof source.aliases === "object" ? { ...source.aliases } : {},
    settings: parseSettings(source.settings),
    preferences: parsePreferences(source.preferences, classicTable),
    moods: source.moods && typeof source.moods === "object" ? { ...source.moods } : {},
    tracked: Array.isArray(source.tracked)
      ? source.tracked.filter((item) => item && typeof item.benchmark === "string" && typeof item.difficulty === "string").map((item) => ({ benchmark: item.benchmark, difficulty: item.difficulty }))
      : [],
    failedImports: Array.isArray(source.failedImports)
      ? source.failedImports.filter((item) => item && typeof item.fileName === "string").map((item) => ({ fileName: item.fileName, reason: String(item.reason ?? "") }))
      : [],
  };
}

/** The tracker's state from the saved format; the runs are the ones `classic` holds. */
export function stateFromLegacy(classic: AppState, store: AppStore): TrackerState {
  const days: Record<string, DayEntry> = {};
  Object.entries(classic.dailyReviews).forEach(([dayKey, entry]) => {
    if (entry.note) days[dayKey] = { mood: {}, note: entry.note };
  });
  Object.entries(store.moods).forEach(([dayKey, mood]) => {
    days[dayKey] = { mood: { ...mood }, note: days[dayKey]?.note ?? "" };
  });
  return {
    benchmarks: classic.benchmarks,
    selected: { benchmark: classic.selectedBenchmark, difficulty: classic.selectedDifficulty },
    tracked: store.tracked,
    runs: classic.csvRecords,
    manualRuns: classic.manualRecords,
    exclusions: classic.recordExclusions,
    aliases: store.aliases,
    plan: store.plan,
    settings: store.settings,
    preferences: store.preferences,
    setup: classic.defaultSetupProfile,
    days,
    statsDir: classic.statsFolderName || null,
    importedAt: classic.statsFolderUpdatedAt || null,
    syncedAt: classic.lastBenchmarkSyncDate || null,
    failedImports: store.failedImports,
  };
}

/** The new UI's own values as saved; a day's mood is kept unless the day has only a note. */
export function appStoreOf(state: TrackerState): AppStore {
  const moods = Object.fromEntries(Object.entries(state.days).filter(([, day]) => Object.keys(day.mood).length || !day.note).map(([dayKey, day]) => [dayKey, day.mood]));
  return { plan: state.plan, aliases: state.aliases, settings: state.settings, preferences: state.preferences, moods, tracked: state.tracked, failedImports: state.failedImports };
}

/** Writes a day's note into the old app's daily reviews (keeping its other fields). */
export function withDayNote(dailyReviews: Record<string, DailyReviewEntry>, dayKey: string, note: string): Record<string, DailyReviewEntry> {
  const current = dailyReviews[dayKey];
  if (!current && !note) return dailyReviews;
  return { ...dailyReviews, [dayKey]: { ...(current ?? { dateKey: dayKey }), dateKey: dayKey, note } };
}

/** A backup of the state in the saved format, which either version can restore. */
export function legacyBackup(state: TrackerState): AppState & { newUi: AppStore } {
  return {
    // Fields only the old app used keep its defaults.
    ...normalizeState({}),
    benchmarks: state.benchmarks,
    manualRecords: state.manualRuns,
    csvRecords: state.runs,
    selectedBenchmark: state.selected.benchmark,
    selectedDifficulty: state.selected.difficulty,
    recordExclusions: state.exclusions,
    dailyReviews: Object.fromEntries(Object.entries(state.days).filter(([, day]) => day.note).map(([dayKey, day]) => [dayKey, { dateKey: dayKey, note: day.note }])),
    defaultSetupProfile: state.setup,
    lastBenchmarkSyncDate: state.syncedAt ?? "",
    statsFolderName: state.statsDir ?? "",
    statsFolderUpdatedAt: state.importedAt ?? "",
    newUi: appStoreOf(state),
  };
}
