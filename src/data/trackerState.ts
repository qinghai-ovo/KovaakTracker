// The tracker's saved state and every change to it. The browser, the desktop app and the demo
// all keep this one state and change it only through `reduce`; each of them just reads, saves
// and imports it its own way (browserData.ts, tauriData.ts, fixtureData.ts).
import { toggleRecordCounted, type SuspiciousPolicy } from "../domain/exclusions.ts";
import type { StableWindow } from "../domain/metrics.ts";
import { normalizeSetupOverride } from "../domain/reviewInputs.ts";
import { sameScenario } from "../domain/scenario.ts";
import type { ScenarioAliases } from "../domain/screens/data.ts";
import { defaultScreenSettings, type ScreenSettings } from "../domain/screens/shared.ts";
import type { Benchmark, DailyReviewTableSettings, RecordExclusion, ScoreRecord, SetupProfile } from "../domain/types.ts";
import { normalizeBenchmarkCategories } from "../services/benchmark.ts";
import { normalizeDailyReviewTableSettings } from "../services/storage.ts";
import {
  defaultPreferences,
  trackedId,
  type AppPreferences,
  type DayEntry,
  type FailedImport,
  type FolderAccess,
  type ManualRunInput,
  type RestoreReport,
  type TodayPlanItem,
  type TrackedBenchmark,
  type TrackerData,
  type TrackerEvent,
  type TrackerSnapshot,
} from "./trackerData.ts";

export interface TrackedRef {
  benchmark: string;
  difficulty: string;
}

/** Everything the tracker keeps; the snapshot is this plus the clock and what is happening right now. */
export interface TrackerState {
  benchmarks: Benchmark[];
  /** The benchmark difficulty the screens show, as chosen; `activeRef` falls back when it is gone. */
  selected: TrackedRef;
  /** Followed benchmark difficulties in sidebar order, as saved; `followedRefs` cleans them up. */
  tracked: TrackedRef[];
  /** Runs imported from the stats folder. */
  runs: ScoreRecord[];
  manualRuns: ScoreRecord[];
  /** The player's choices per run (ignored, kept), by record key. */
  exclusions: Record<string, RecordExclusion>;
  aliases: ScenarioAliases;
  /** Raw scenario names left out of the unmatched list. */
  hiddenScenarios: string[];
  plan: TodayPlanItem[];
  settings: ScreenSettings;
  preferences: AppPreferences;
  setup: SetupProfile;
  /** Training days with a note, a mood or their own setup. */
  days: Record<string, DayEntry>;
  statsDir: string | null;
  /** When runs were last imported (ISO time), if ever. */
  importedAt: string | null;
  /** When the rank thresholds were last synced (ISO time), if ever. */
  syncedAt: string | null;
  failedImports: FailedImport[];
}

/** Benchmark difficulty shown before the player picks one. */
export const DEFAULT_SELECTED: TrackedRef = { benchmark: "Viscose Benchmarks S2", difficulty: "Easier" };

export type TrackerAction =
  | { type: "toggleRunCounted"; record: ScoreRecord; currentlyCounts: boolean; at: string }
  | { type: "addManualRun"; input: ManualRunInput; at: number }
  | { type: "updateManualRun"; id: string; input: ManualRunInput }
  | { type: "deleteManualRun"; id: string }
  | { type: "confirmAlias"; rawName: string; scenarioName: string }
  | { type: "setScenarioHidden"; rawName: string; hidden: boolean }
  | { type: "addToPlan"; scenarioName: string; targetRuns: number }
  | { type: "updateSettings"; patch: Partial<ScreenSettings> }
  | { type: "updatePreferences"; patch: Partial<AppPreferences> }
  | { type: "updateSetup"; patch: Partial<SetupProfile> }
  | { type: "updateDay"; dayKey: string; patch: Partial<DayEntry> }
  | { type: "setDifficulty"; difficulty: string }
  | { type: "selectTracked"; id: string }
  | { type: "selectBenchmark"; name: string }
  | { type: "reorderTracked"; ids: string[] }
  | { type: "setTracked"; benchmark: string; difficulty: string; tracked: boolean }
  /** New benchmark list and thresholds from a sync. */
  | { type: "benchmarksSynced"; benchmarks: Benchmark[]; at: string }
  /** A browser import: the merged list of imported runs and the files that failed. */
  | { type: "runsImported"; runs: ScoreRecord[]; failedImports: FailedImport[]; statsDir: string; at: string }
  /** Runs stored elsewhere (the desktop importer, the demo) to show as well. */
  | { type: "runsAdded"; runs: ScoreRecord[]; manualRuns: ScoreRecord[]; at: string }
  /** What the desktop importer reports about the stats folder. */
  | { type: "folderStatus"; statsDir?: string; autoImport?: boolean; failedImports?: FailedImport[] };

export function reduce(state: TrackerState, action: TrackerAction): TrackerState {
  switch (action.type) {
    case "toggleRunCounted":
      return { ...state, exclusions: toggleRecordCounted(action.record, state.exclusions, action.currentlyCounts, action.at) };
    case "addManualRun":
      return { ...state, manualRuns: [...state.manualRuns, manualRecord(newManualId(state.manualRuns, action.at), action.input)] };
    case "updateManualRun":
      if (!state.manualRuns.some((record) => record.id === action.id)) return state;
      return { ...state, manualRuns: state.manualRuns.map((record) => (record.id === action.id ? manualRecord(action.id, action.input) : record)) };
    case "deleteManualRun":
      if (!state.manualRuns.some((record) => record.id === action.id)) return state;
      return { ...state, manualRuns: state.manualRuns.filter((record) => record.id !== action.id) };
    case "confirmAlias":
      return { ...state, aliases: { ...state.aliases, [action.rawName]: action.scenarioName } };
    case "setScenarioHidden": {
      const others = state.hiddenScenarios.filter((name) => name !== action.rawName);
      return { ...state, hiddenScenarios: action.hidden ? [...others, action.rawName] : others };
    }
    case "addToPlan":
      if (state.plan.some((item) => sameScenario(item.scenarioName, action.scenarioName))) return state;
      return { ...state, plan: [...state.plan, { scenarioName: action.scenarioName, targetRuns: action.targetRuns }] };
    case "updateSettings":
      return { ...state, settings: { ...state.settings, ...action.patch } };
    case "updatePreferences":
      return { ...state, preferences: { ...state.preferences, ...action.patch } };
    case "updateSetup":
      return { ...state, setup: { ...state.setup, ...action.patch } };
    case "updateDay":
      return { ...state, days: withDay(state.days, action.dayKey, action.patch) };
    case "setDifficulty": {
      const active = activeRef(state);
      return active ? select(state, { benchmark: active.benchmark, difficulty: action.difficulty }) : state;
    }
    case "selectTracked": {
      const ref = followedRefs(state).find((item) => refId(item) === action.id);
      return ref ? select(state, ref) : state;
    }
    case "selectBenchmark": {
      const difficulty = state.benchmarks.find((item) => item.benchmarkName === action.name)?.difficulties?.[0]?.difficultyName;
      return difficulty ? select(state, { benchmark: action.name, difficulty }) : state;
    }
    case "reorderTracked": {
      const refs = followedRefs(state);
      const byId = new Map(refs.map((ref) => [refId(ref), ref]));
      const ordered = action.ids.map((id) => byId.get(id)).filter((ref): ref is TrackedRef => Boolean(ref));
      return { ...state, tracked: [...ordered, ...refs.filter((ref) => !action.ids.includes(refId(ref)))] };
    }
    case "setTracked": {
      const ref = { benchmark: action.benchmark, difficulty: action.difficulty };
      if (action.tracked) return { ...state, tracked: followedWith(state, ref) };
      // At least one benchmark always stays followed; stopping the active one switches to the first left.
      const tracked = followedRefs(state).filter((item) => refId(item) !== refId(ref));
      if (!tracked.length) return state;
      const active = activeRef(state);
      return { ...state, tracked, ...(active && refId(active) === refId(ref) ? { selected: tracked[0] } : {}) };
    }
    case "benchmarksSynced": {
      const synced = { ...state, benchmarks: normalizeBenchmarkCategories(action.benchmarks), syncedAt: action.at };
      const active = activeRef(synced);
      return active ? { ...synced, selected: active } : synced;
    }
    case "runsImported":
      return { ...state, runs: action.runs, failedImports: action.failedImports, statsDir: action.statsDir, importedAt: action.at };
    case "runsAdded":
      return {
        ...state,
        runs: action.runs.length ? [...state.runs, ...action.runs] : state.runs,
        manualRuns: action.manualRuns.length ? [...state.manualRuns, ...action.manualRuns] : state.manualRuns,
        importedAt: action.at,
      };
    case "folderStatus": {
      const autoImport = action.autoImport ?? state.preferences.autoImport;
      return {
        ...state,
        ...(action.statsDir ? { statsDir: action.statsDir } : {}),
        ...(action.failedImports ? { failedImports: action.failedImports } : {}),
        ...(autoImport !== state.preferences.autoImport ? { preferences: { ...state.preferences, autoImport } } : {}),
      };
    }
  }
}

export const isEmptyDay = (day: DayEntry) => !day.note && !Object.keys(day.mood).length && !Object.keys(day.setup).length;

/** A day after a change: `mood` changes the given chips, `note` and `setup` replace the old ones. An empty day is left out. */
function withDay(days: Record<string, DayEntry>, dayKey: string, patch: Partial<DayEntry>): Record<string, DayEntry> {
  const current = days[dayKey];
  const mood = Object.fromEntries(Object.entries({ ...current?.mood, ...patch.mood }).filter(([, chip]) => chip));
  const day: DayEntry = { mood, note: patch.note ?? current?.note ?? "", setup: normalizeSetupOverride(patch.setup ?? current?.setup ?? {}) };
  if (!isEmptyDay(day)) return { ...days, [dayKey]: day };
  if (!current) return days;
  const { [dayKey]: _cleared, ...rest } = days;
  return rest;
}

/** An id for a new manual run, `manual-<ms>`, made unique when two are added in the same millisecond. */
export function newManualId(existing: Array<{ id?: string }>, ms: number): string {
  const taken = new Set(existing.map((record) => record.id));
  let id = `manual-${ms}`;
  for (let n = 2; taken.has(id); n += 1) id = `manual-${ms}-${n}`;
  return id;
}

/** A manual run from the data page, dated in UTC like every other run. */
export function manualRecord(id: string, input: ManualRunInput): ScoreRecord {
  return { id, scenario: input.scenario, score: input.score, date: new Date(input.date).toISOString(), note: input.note, source: "manual" };
}

// ---- Followed benchmarks --------------------------------------------------------------------

const refId = (ref: TrackedRef) => trackedId(ref.benchmark, ref.difficulty);

type Selection = Pick<TrackerState, "benchmarks" | "selected">;

function selection(state: Selection) {
  const benchmark = state.benchmarks.find((item) => item.benchmarkName === state.selected.benchmark) ?? state.benchmarks[0];
  const difficulties = benchmark?.difficulties ?? [];
  const difficulty = difficulties.find((item) => item.difficultyName === state.selected.difficulty) ?? difficulties[0];
  return { benchmark, difficulty };
}

/** The benchmark difficulty the screens show, or null when there is nothing to show. */
export function activeRef(state: Selection): TrackedRef | null {
  const { benchmark, difficulty } = selection(state);
  return benchmark && difficulty ? { benchmark: benchmark.benchmarkName, difficulty: difficulty.difficultyName } : null;
}

/** The saved order, limited to benchmarks that still exist, with the active one appended if missing. */
export function followedRefs(state: Selection & Pick<TrackerState, "tracked">): TrackedRef[] {
  const exists = (ref: TrackedRef) =>
    state.benchmarks.some((benchmark) => benchmark.benchmarkName === ref.benchmark && (benchmark.difficulties ?? []).some((item) => item.difficultyName === ref.difficulty));
  const seen = new Set<string>();
  const refs = state.tracked.filter((ref) => {
    const id = refId(ref);
    if (seen.has(id) || !exists(ref)) return false;
    seen.add(id);
    return true;
  });
  const active = activeRef(state);
  if (active && !seen.has(refId(active))) refs.push(active);
  return refs;
}

/** The followed list with `ref` added at the end, each benchmark once. */
function followedWith(state: TrackerState, ref: TrackedRef): TrackedRef[] {
  const refs = followedRefs(state);
  return refs.some((item) => refId(item) === refId(ref)) ? refs : [...refs, ref];
}

/** Switching keeps the previous benchmark in the followed list. */
function select(state: TrackerState, ref: TrackedRef): TrackerState {
  return { ...state, tracked: followedWith(state, ref), selected: ref };
}

// ---- Reading saved values ---------------------------------------------------------------------

const STABLE_WINDOWS: StableWindow[] = ["last10", "last20", "week"];
const POLICIES: SuspiciousPolicy[] = ["ignore", "warn"];
const THEMES: AppPreferences["theme"][] = ["light", "dark", "system"];

/** Saved plan items; broken entries are dropped and a missing target is 3 runs. */
export function parsePlan(value: unknown): TodayPlanItem[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => item && typeof item.scenarioName === "string")
    .map((item) => ({ scenarioName: item.scenarioName, targetRuns: Math.max(1, Number(item.targetRuns) || 3) }));
}

/** Saved hidden scenario names; anything that isn't a name is dropped. */
export function parseHiddenScenarios(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((name) => typeof name === "string") : [];
}

/** Saved rule settings; anything unknown falls back to the default. */
export function parseSettings(value: Partial<Record<keyof ScreenSettings, unknown>> = {}): ScreenSettings {
  const { dayStartHour, stableWindow, suspiciousPolicy } = value;
  return {
    dayStartHour: Number.isInteger(dayStartHour) && (dayStartHour as number) >= 0 && (dayStartHour as number) < 12 ? (dayStartHour as number) : defaultScreenSettings.dayStartHour,
    stableWindow: STABLE_WINDOWS.includes(stableWindow as StableWindow) ? (stableWindow as StableWindow) : defaultScreenSettings.stableWindow,
    suspiciousPolicy: POLICIES.includes(suspiciousPolicy as SuspiciousPolicy) ? (suspiciousPolicy as SuspiciousPolicy) : defaultScreenSettings.suspiciousPolicy,
  };
}

/** Saved preferences; `classicTable` is the old app's table look, used until the new UI saves its own. */
export function parsePreferences(value: Partial<Record<keyof AppPreferences, unknown>> = {}, classicTable?: Partial<DailyReviewTableSettings>): AppPreferences {
  const flag = (key: "autoImport" | "notifyAfterRun" | "shortNames" | "showInRank") => (typeof value[key] === "boolean" ? (value[key] as boolean) : defaultPreferences[key]);
  return {
    autoImport: flag("autoImport"),
    notifyAfterRun: flag("notifyAfterRun"),
    shortNames: flag("shortNames"),
    showInRank: flag("showInRank"),
    theme: THEMES.includes(value.theme as AppPreferences["theme"]) ? (value.theme as AppPreferences["theme"]) : defaultPreferences.theme,
    rankSheet: normalizeDailyReviewTableSettings((value.rankSheet as Partial<DailyReviewTableSettings> | undefined) ?? classicTable),
  };
}

// ---- Snapshot ---------------------------------------------------------------------------------

/** What a source knows beyond the saved state: its clock and what is happening right now. */
export interface LiveStatus {
  watching: boolean;
  folderAccess: FolderAccess;
  loading: boolean;
  storageWarning: string | null;
  importProgress: { done: number; total: number } | null;
  folderError: string | null;
  restoreReport: RestoreReport | null;
}

function trackedOf(state: TrackerState): TrackedBenchmark[] {
  const active = activeRef(state);
  return followedRefs(state).map((ref) => {
    const difficulty = state.benchmarks.find((item) => item.benchmarkName === ref.benchmark)?.difficulties?.find((item) => item.difficultyName === ref.difficulty);
    const id = refId(ref);
    return {
      id,
      benchmark: ref.benchmark,
      difficulty: ref.difficulty,
      scenarios: (difficulty?.scenarios ?? []).filter((scenario) => (scenario.rankMaxes?.length ?? 0) > 0),
      rankColors: difficulty?.rankColors ?? {},
      active: active !== null && id === refId(active),
    };
  });
}

function newestDate(records: ScoreRecord[]): string | null {
  let newest: string | null = null;
  let newestTime = -Infinity;
  records.forEach(({ date }) => {
    const time = new Date(date).getTime();
    if (time > newestTime) {
      newestTime = time;
      newest = date;
    }
  });
  return newest;
}

function clockTime(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

/** One list of imported and manual runs, rebuilt only when either changes (15k runs are not copied per snapshot). */
const allRecords = new WeakMap<ScoreRecord[], { manualRuns: ScoreRecord[]; records: ScoreRecord[] }>();
function recordsOf(state: TrackerState): ScoreRecord[] {
  const cached = allRecords.get(state.runs);
  if (cached?.manualRuns === state.manualRuns) return cached.records;
  const records = [...state.runs, ...state.manualRuns];
  allRecords.set(state.runs, { manualRuns: state.manualRuns, records });
  return records;
}

export function snapshotOf(state: TrackerState, source: TrackerSnapshot["source"], now: Date, live: LiveStatus): TrackerSnapshot {
  const { benchmark, difficulty } = selection(state);
  return {
    source,
    benchmark: {
      name: benchmark?.benchmarkName ?? "（未选择 benchmark）",
      available: state.benchmarks.map((item) => item.benchmarkName),
      difficulty: difficulty?.difficultyName ?? "",
      difficulties: (benchmark?.difficulties ?? []).map((item) => item.difficultyName),
      // Only scenarios with rank thresholds can be ranked; a sync fills these.
      scenarios: (difficulty?.scenarios ?? []).filter((scenario) => (scenario.rankMaxes?.length ?? 0) > 0),
      rankColors: difficulty?.rankColors ?? {},
      syncedAt: state.syncedAt || difficulty?.apiUpdatedAt || null,
    },
    tracked: trackedOf(state),
    catalog: state.benchmarks.map((item) => ({ benchmark: item.benchmarkName, difficulties: (item.difficulties ?? []).map((entry) => entry.difficultyName) })),
    records: recordsOf(state),
    exclusions: state.exclusions,
    aliases: state.aliases,
    hiddenScenarios: state.hiddenScenarios,
    plan: state.plan,
    settings: state.settings,
    preferences: state.preferences,
    setup: state.setup,
    days: state.days,
    statsDir: state.statsDir,
    failedImports: state.failedImports,
    now,
    lastImportAt: clockTime(state.importedAt || newestDate(state.runs)),
    ...live,
  };
}

// ---- What every source shares -----------------------------------------------------------------

type ChangeMethods = Pick<
  TrackerData,
  | "toggleRunCounted"
  | "addManualRun"
  | "updateManualRun"
  | "deleteManualRun"
  | "confirmAlias"
  | "setScenarioHidden"
  | "addToPlan"
  | "updateSettings"
  | "updatePreferences"
  | "updateSetup"
  | "setDifficulty"
  | "selectTracked"
  | "reorderTracked"
  | "setTracked"
  | "updateDay"
>;

export interface TrackerCore {
  readonly state: TrackerState;
  /** The TrackerData methods every source has: reading the snapshot, listening, and each change as an action. */
  data: Pick<TrackerData, "getSnapshot" | "subscribe" | "onEvent"> & ChangeMethods;
  /** Applies a change and saves it. */
  change(action: TrackerAction): void;
  /** Applies a change that is already saved (e.g. reported by the desktop importer). */
  receive(action: TrackerAction): void;
  /** Replaces the whole state with what was just loaded; `rebuild` shows it. */
  replace(state: TrackerState): void;
  /** Builds a new snapshot, e.g. after the live status changed. */
  rebuild(): void;
  announce(records: ScoreRecord[]): void;
}

export function trackerCore({
  initial,
  source,
  clock,
  live,
  save,
}: {
  initial: TrackerState;
  source: TrackerSnapshot["source"];
  clock: () => Date;
  live: (state: TrackerState) => LiveStatus;
  /** Writes what changed between two states; runs after the new state is current, before it is shown. */
  save: (previous: TrackerState, next: TrackerState) => void;
}): TrackerCore {
  let state = initial;
  let snapshot = snapshotOf(state, source, clock(), live(state));
  const listeners = new Set<() => void>();
  const eventListeners = new Set<(event: TrackerEvent) => void>();

  function rebuild() {
    snapshot = snapshotOf(state, source, clock(), live(state));
    listeners.forEach((listener) => listener());
  }

  function change(action: TrackerAction) {
    const previous = state;
    const next = reduce(previous, action);
    if (next === previous) return;
    state = next;
    save(previous, next);
    rebuild();
  }

  return {
    get state() {
      return state;
    },
    change,
    receive(action) {
      state = reduce(state, action);
      rebuild();
    },
    replace(next) {
      state = next;
    },
    rebuild,
    announce(records) {
      if (records.length) eventListeners.forEach((listener) => listener({ type: "runs:added", records }));
    },
    data: {
      getSnapshot: () => snapshot,
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      onEvent(listener) {
        eventListeners.add(listener);
        return () => eventListeners.delete(listener);
      },
      toggleRunCounted: (record, currentlyCounts) => change({ type: "toggleRunCounted", record, currentlyCounts, at: clock().toISOString() }),
      addManualRun: (input) => change({ type: "addManualRun", input, at: clock().getTime() }),
      updateManualRun: (id, input) => change({ type: "updateManualRun", id, input }),
      deleteManualRun: (id) => change({ type: "deleteManualRun", id }),
      confirmAlias: (rawName, scenarioName) => change({ type: "confirmAlias", rawName, scenarioName }),
      setScenarioHidden: (rawName, hidden) => change({ type: "setScenarioHidden", rawName, hidden }),
      addToPlan: (scenarioName, targetRuns = 3) => change({ type: "addToPlan", scenarioName, targetRuns }),
      updateSettings: (patch) => change({ type: "updateSettings", patch }),
      updatePreferences: (patch) => change({ type: "updatePreferences", patch }),
      updateSetup: (patch) => change({ type: "updateSetup", patch }),
      setDifficulty: (difficulty) => change({ type: "setDifficulty", difficulty }),
      selectTracked: (id) => change({ type: "selectTracked", id }),
      reorderTracked: (ids) => change({ type: "reorderTracked", ids }),
      setTracked: (benchmark, difficulty, tracked) => change({ type: "setTracked", benchmark, difficulty, tracked }),
      updateDay: (dayKey, patch) => change({ type: "updateDay", dayKey, patch }),
    },
  };
}
