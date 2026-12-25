import type { BenchmarkScenario, ScoreRecord } from "./types.ts";

export function normalizeScenarioName(value: unknown): string {
  return String(value).replace(/\s+/g, " ").trim();
}

export function normalizeImportedScenarioLabel(value: unknown): string {
  const datePattern = "\\d{4}[.-]\\d{1,2}[.-]\\d{1,2}-\\d{1,2}[.-]\\d{1,2}[.-]\\d{1,2}";
  return normalizeScenarioName(value)
    .replace(/\.csv$/i, "")
    .replace(new RegExp(`\\s+-\\s+Challenge\\s+-\\s+${datePattern}\\s+Stats$`, "i"), "")
    .replace(new RegExp(`\\s+-\\s+${datePattern}\\s+Stats$`, "i"), "")
    .replace(/\s+-\s+Challenge$/i, "")
    .trim();
}

export function scenarioFromFileName(fileName: string): string {
  return normalizeImportedScenarioLabel(fileName.replace(/_/g, " "));
}

export function canonicalScenario(value: unknown): string {
  return normalizeScenarioName(value)
    .toLowerCase()
    .replace(/\bchallenge\b/g, "")
    .replace(/\bscenario\b/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

export function sameScenario(a: unknown, b: unknown): boolean {
  return canonicalScenario(a) === canonicalScenario(b);
}

export function scenarioMatchesRecord(scenarioName: string, record: ScoreRecord): boolean {
  return sameScenario(scenarioName, record.scenario) || sameScenario(scenarioName, record.rawScenario || "");
}

export function findBenchmarkScenarioKey(value: unknown, scenarios: BenchmarkScenario[]): string | null {
  const target = canonicalScenario(value);
  if (!target) return null;
  return scenarios.some((item) => canonicalScenario(item.name) === target) ? target : null;
}

export function findBenchmarkScenarioName(value: unknown, scenarios: BenchmarkScenario[]): string | null {
  const key = findBenchmarkScenarioKey(value, scenarios);
  if (!key) return null;
  return scenarios.find((item) => canonicalScenario(item.name) === key)?.name || null;
}

/** Difficulties scenario names end in: Viscose's Easier to Expert (benchmarkFallback.ts), and Voltaic's Easy. */
const DIFFICULTY_SUFFIX = /\s+(Easier|Easy|Medium|Hard|Expert)$/i;

function splitDifficulty(value: string): { base: string; difficulty: string | null } {
  const name = normalizeScenarioName(value).replace(/^VT\s+/i, "");
  return { base: canonicalScenario(name.replace(DIFFICULTY_SUFFIX, "")), difficulty: name.match(DIFFICULTY_SUFFIX)?.[1].toLowerCase() ?? null };
}

/**
 * The benchmark scenario a raw name very likely means: the only one with the same name apart from
 * a leading "VT" and a trailing difficulty. Two different difficulties are two different scenarios.
 */
export function suggestScenarioName(rawName: string, scenarios: BenchmarkScenario[]): string | null {
  const raw = splitDifficulty(rawName);
  if (!raw.base) return null;
  const matches = scenarios.filter((item) => splitDifficulty(item.name).base === raw.base);
  if (matches.length !== 1) return null;
  const { difficulty } = splitDifficulty(matches[0].name);
  return raw.difficulty && difficulty && raw.difficulty !== difficulty ? null : matches[0].name;
}

export function findRecordBenchmarkScenarioKey(record: ScoreRecord, scenarios: BenchmarkScenario[]): string | null {
  const rawKey = findBenchmarkScenarioKey(record.rawScenario || "", scenarios);
  if (rawKey) return rawKey;
  if (record.source === "csv") return null;
  return findBenchmarkScenarioKey(record.scenario, scenarios);
}
