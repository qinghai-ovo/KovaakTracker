import { localIso } from "../domain/day.ts";
import { excludeRecordManually } from "../domain/exclusions.ts";
import { emptySetupProfile } from "../domain/reviewInputs.ts";
import { defaultScreenSettings } from "../domain/screens/shared.ts";
import { average } from "../domain/stats.ts";
import { sameScenario } from "../domain/scenario.ts";
import type { BenchmarkScenario, ScoreRecord } from "../domain/types.ts";
import {
  IGNORED_RECORD,
  MANUAL_RECORD,
  NOW,
  backgroundSessions,
  demoDataset,
  difficultyScale,
  failedImports,
  rankColors,
  unmatchedRecords,
} from "./fixtures/designSample.ts";
import { defaultPreferences, type TrackerData } from "./trackerData.ts";
import { trackerCore, type LiveStatus, type TrackerState } from "./trackerState.ts";

const DEMO_BENCHMARK = "Viscose S2";

const DEMO_LIVE: LiveStatus = {
  watching: true,
  folderAccess: "unsupported",
  loading: false,
  storageWarning: null,
  importProgress: null,
  folderError: null,
  restoreReport: null,
};

function scaleScenarios(scenarios: BenchmarkScenario[], factor: number): BenchmarkScenario[] {
  return scenarios.map((scenario) => ({
    ...scenario,
    rankMaxes: (scenario.rankMaxes || []).map((threshold) => Math.round((threshold * factor) / 10) * 10),
  }));
}

/** In-memory data source with the design canvas sample data; works in any browser. Nothing is saved. */
export function createFixtureData(theme = defaultPreferences.theme): TrackerData {
  const dataset = demoDataset();
  let clock = new Date(NOW);
  const difficulties = Object.keys(difficultyScale);
  const initial: TrackerState = {
    benchmarks: [
      {
        benchmarkName: DEMO_BENCHMARK,
        difficulties: difficulties.map((difficultyName) => ({ difficultyName, rankColors, scenarios: scaleScenarios(dataset.scenarios, difficultyScale[difficultyName]) })),
      },
    ],
    selected: { benchmark: DEMO_BENCHMARK, difficulty: "Easier" },
    tracked: difficulties.map((difficulty) => ({ benchmark: DEMO_BENCHMARK, difficulty })),
    runs: [...backgroundSessions(), ...unmatchedRecords(), ...dataset.records, IGNORED_RECORD],
    manualRuns: [MANUAL_RECORD],
    exclusions: excludeRecordManually(IGNORED_RECORD, {}, "", "2026-11-02T21:00:00.000Z"),
    aliases: {},
    hiddenScenarios: [],
    plan: dataset.plan,
    settings: { ...defaultScreenSettings },
    preferences: { ...defaultPreferences, theme },
    setup: { ...emptySetupProfile, sensitivity: "0.32", dpi: "1600", fov: "103" },
    days: { "2026-11-03": { mood: { sleep: "一般", energy: "充沛", warmup: "简单" }, note: "", setup: {} } },
    statsDir: "D:\\SteamLibrary\\steamapps\\common\\FPSAimTrainer\\FPSAimTrainer\\stats",
    importedAt: "2026-11-03T19:49:00",
    syncedAt: "2026-11-03T09:12:00",
    failedImports,
  };
  const core = trackerCore({ initial, source: "fixture", clock: () => clock, live: () => DEMO_LIVE, save: () => undefined });

  return {
    ...core.data,
    simulateRun(scenarioName) {
      const recent = core.data
        .getSnapshot()
        .records.filter((record) => sameScenario(record.scenario, scenarioName))
        .slice(-10);
      const base = average(recent.map((record) => record.score)) ?? 1000;
      clock = new Date(clock.getTime() + 2 * 60 * 1000);
      const date = localIso(clock);
      const record: ScoreRecord = {
        id: `demo|${scenarioName}|${date}`,
        scenario: scenarioName,
        score: Math.round(base * (0.94 + Math.random() * 0.18)),
        date,
        source: "csv",
      };
      core.receive({ type: "runsAdded", runs: [record], manualRuns: [], at: date });
      core.announce([record]);
    },
  };
}
