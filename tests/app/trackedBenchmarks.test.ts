import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { createFixtureData } from "../../src/data/fixtureData.ts";
import type { TrackerData, TrackerSnapshot } from "../../src/data/trackerData.ts";

// Node can't import .tsx files; Vite compiles them.
const vite = await createServer({ configFile: false, appType: "custom", logLevel: "error", server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true } });
after(() => vite.close());
const { TrackedBenchmarks } = (await vite.ssrLoadModule("/src/app/TrackedBenchmarks.tsx")) as typeof import("../../src/app/TrackedBenchmarks.tsx");
const { TrackerDataProvider } = (await vite.ssrLoadModule("/src/app/data.tsx")) as typeof import("../../src/app/data.tsx");

/** The three sample cards, with the thresholds of Medium missing. */
function cards(source: Partial<TrackerData>): string[] {
  const data: TrackerData = { ...createFixtureData(), ...source };
  const sample = data.getSnapshot();
  const snapshot: TrackerSnapshot = { ...sample, tracked: sample.tracked.map((entry) => (entry.difficulty === "Medium" ? { ...entry, scenarios: [] } : entry)) };
  const activeOverall = { index: 0, name: "Lemming", inRank: 0, progress: 0, next: null };
  const html = renderToStaticMarkup(createElement(TrackerDataProvider, { data, children: createElement(TrackedBenchmarks, { snapshot, activeOverall }) }));
  return html.match(/<li.*?<\/li>/g) ?? [];
}

/** The text of each button; a button inside another one would leave a <button> tag in it. */
const buttons = (card: string) => [...card.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((match) => match[1].replace(/<(?!button)[^>]*>/g, ""));

test("only the card without thresholds offers a sync, as a button of its own", () => {
  const [easier, medium, hard] = cards({ syncBenchmark: async () => "" }).map(buttons);
  assert.equal(easier.length, 1);
  assert.equal(hard.length, 1);
  assert.equal(medium.length, 2);
  assert.match(medium[0], /^Viscose S2Medium综合段位$/);
  assert.equal(medium[1], "段位线未同步 · 点击同步");
});

test("a source that can't sync only says the thresholds are missing", () => {
  const medium = cards({})[1];
  assert.equal(buttons(medium).length, 1);
  assert.match(medium, /段位线未同步/);
  assert.doesNotMatch(medium, /点击同步/);
});
