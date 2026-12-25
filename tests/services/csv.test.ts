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

/** A stats file as KovaaK writes it: the kill table first, then `Name:,value` rows. */
const kovaakCsv = (start: string) => `Kill #,Timestamp,Bot\n1,19:30:02.861,target\n\nScore:,42.0\nScenario:,VT Smoothbot\n${start}DPI:,1600\n`;
const restarted = (start: string, stamp: string) => parseKovaakCsvWithStatus(kovaakCsv(start), `VT Smoothbot - Challenge${stamp}.csv`, new Date(2026, 10, 3, 19, 30, 2).getTime()).record!.restarted;

test("a file whose Challenge Start is the time it was saved is a run restarted before the end", () => {
  assert.equal(restarted("Challenge Start:,19:30:02.551\n", " - 2026.11.03-19.30.02 Stats"), true);
  assert.equal(restarted("Challenge Start:,19:30:02.551\n", " - 2026.11.03-19.30.04 Stats"), true, "up to 2 s apart");
  assert.equal(restarted("Challenge Start:,00:00:00.551\n", " - 2026.11.03-23.59.59 Stats"), true, "midnight in between");
});

test("a full run is not marked as restarted, nor is a file that cannot say", () => {
  assert.equal(restarted("Challenge Start:,19:29:02.551\n", " - 2026.11.03-19.30.02 Stats"), undefined);
  assert.equal(restarted("Challenge Start:,19:30:02.551\n", " - 2026.11.03-19.30.05 Stats"), undefined, "over 2 s apart");
  assert.equal(restarted("Challenge Start:,23:59:30.551\n", " - 2026.11.04-00.00.30 Stats"), undefined, "a run over midnight");
  assert.equal(restarted("", " - 2026.11.03-19.30.02 Stats"), undefined, "no Challenge Start");
  assert.equal(restarted("Challenge Start:,soon\n", " - 2026.11.03-19.30.02 Stats"), undefined);
  assert.equal(restarted("Challenge Start:,2026-11-03T19:30:02\n", " - 2026.11.03-19.30.02 Stats"), undefined, "a date is not a time of day");
  assert.equal(restarted("Challenge Start:,19:30:02.551\n", ""), undefined, "the time is not from the file name");
});
