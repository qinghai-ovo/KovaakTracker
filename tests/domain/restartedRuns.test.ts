import { test } from "node:test";
import assert from "node:assert/strict";
import { dataScreen } from "../../src/domain/screens/data.ts";
import { journalScreen } from "../../src/domain/screens/journal.ts";
import { keepRecordManually } from "../../src/domain/exclusions.ts";
import { NOW, rankColors, recordsLookup, todayFixture } from "../../src/data/fixtures/designSample.ts";

test("a restarted run: the data screen says why it does not count, the day's average leaves it out", () => {
  const { scenarios, records } = todayFixture();
  const run = records.find((record) => record.scenario === "Wrist Strafe" && record.date.startsWith("2026-11-03"))!;
  const marked = records.map((record) => (record === run ? { ...run, restarted: true } : record));
  const rowWith = (exclusions = {}) => dataScreen({ scenarios, rankColors, records: marked, exclusions, aliases: {} }).records.find((row) => row.record.id === run.id)!;
  assert.deepEqual([rowWith().status, rowWith().counts], ["restarted", false]);
  const kept = rowWith(keepRecordManually(run, {}));
  assert.deepEqual([kept.status === "restarted", kept.counts], [false, true]);

  const blockOf = (list: typeof records) => journalScreen({ scenarios, rankColors, recordsForScenario: recordsLookup(list), exclusions: {}, now: NOW }).blocks.find((item) => item.scenarioName === "Wrist Strafe")!;
  const [before, after] = [blockOf(records), blockOf(marked)];
  assert.deepEqual([before.restartedRuns, after.restartedRuns], [0, 1]);
  assert.deepEqual([after.countedRuns, after.ignoredRuns], [before.countedRuns - 1, before.ignoredRuns + 1]);
  const left = before.runs.filter((item) => item.counts).map((item) => item.score);
  left.splice(left.indexOf(run.score), 1);
  assert.equal(after.average, left.reduce((sum, score) => sum + score, 0) / left.length);
});
