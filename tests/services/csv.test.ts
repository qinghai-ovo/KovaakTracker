import { test } from "node:test";
import assert from "node:assert/strict";
import { parseKovaakCsvWithStatus } from "../../src/services/csv.ts";
import { resolveScenarioName } from "../../src/domain/screens/data.ts";
import { trainingDayKey } from "../../src/domain/day.ts";

const scenarios = [
  { name: "VT Smoothbot", rankMaxes: [100, 200, 300] },
  { name: "1wall 6targets small", rankMaxes: [50, 75, 100] },
];
/** How the browser import matches a file's scenario to the benchmark. */
const matchScenarioName = (name: string) => resolveScenarioName(name, scenarios, {});

test("a stats file gives the run, its local start time from the file name and the setup", () => {
  const file = "VT Smoothbot - Challenge - 2026.05.21-02.47.26 Stats.csv";
  const csv = "Scenario,Score,OverShots,Challenge Start,Sensitivity,FOV,DPI\nVT Smoothbot,1234,999,2026-05-21T02:47:26,0.3,103,1600";
  const { status, record } = parseKovaakCsvWithStatus(csv, file, new Date(2026, 4, 1).getTime(), { matchScenarioName });

  assert.deepEqual([status.success, status.dateSource, status.matchedCurrentBenchmark], [true, "filename", true]);
  assert.equal(record?.scenario, "VT Smoothbot");
  assert.equal(record?.score, 1234);
  assert.equal(record?.date, new Date(2026, 4, 21, 2, 47, 26).toISOString(), "the file name holds the player's local time");
  assert.equal(trainingDayKey(record!.date), "2026-05-20", "02:47 still belongs to the previous training day");
  const { rawMetadata: _unread, ...metadata } = record!.metadata!;
  assert.deepEqual(metadata, { sourceFile: file, sourceType: "csv", sensitivity: 0.3, fov: 103, dpi: 1600 });
});

test("a scenario named '… - Challenge' counts toward the benchmark scenario", () => {
  const lastModified = new Date(2026, 4, 21, 20, 15).getTime();
  const { status, record } = parseKovaakCsvWithStatus("Scenario,Score\nVT Smoothbot - Challenge,900", "export.csv", lastModified, { matchScenarioName });
  assert.equal(record?.scenario, "VT Smoothbot");
  assert.equal(record?.rawScenario, "VT Smoothbot - Challenge");
  assert.equal(status.dateSource, "fallback", "no time in the name or the file: the file's modified time");
  assert.equal(record?.date, new Date(lastModified).toISOString());
});
