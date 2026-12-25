import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { createFixtureData } from "../../src/data/fixtureData.ts";

// Node can't import .tsx files; Vite compiles them.
const vite = await createServer({ configFile: false, appType: "custom", logLevel: "error", server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true } });
after(() => vite.close());
const { MapScreen } = (await vite.ssrLoadModule("/src/screens/map/MapScreen.tsx")) as typeof import("../../src/screens/map/MapScreen.tsx");
const { TrackerDataProvider } = (await vite.ssrLoadModule("/src/app/data.tsx")) as typeof import("../../src/app/data.tsx");

test("each category's fold button covers its scenarios, not its rank and summary", () => {
  const html = renderToStaticMarkup(createElement(TrackerDataProvider, { data: createFixtureData(), children: createElement(MapScreen, { selectedName: null }) }));
  const categories = html.match(/<section class="map-category">.*?<\/section>/g) ?? [];
  const names = categories.map((category) => {
    const [, controls, name] = category.match(/<h2[^>]*><button[^>]* aria-expanded="true" aria-controls="([^"]+)"[^>]*>([^<]+)/) ?? [];
    const [stays, folds] = category.split(`<div id="${controls}"`);
    assert.match(stays, /段内.*个场景 · 本周练了/, `${name}: the rank and the summary stay`);
    assert.doesNotMatch(stays, /个人最佳/);
    assert.match(folds, /个人最佳/, `${name}: the scenarios fold`);
    return name;
  });
  assert.deepEqual(names, ["Control Tracking", "Reactive Tracking", "Flick Tech", "Click Timing"]);
});
