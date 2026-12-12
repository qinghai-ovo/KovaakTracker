import { test } from "node:test";
import assert from "node:assert/strict";
import { laneLayout, MERGE_PX } from "../../src/screens/today/goalLane.ts";

const ermine = { name: "Ermine", score: 870 };
const puffin = { name: "Puffin", score: 950 };

test("goal lane: three marks, the next rank in range, sub-goal on the rank line is not drawn twice", () => {
  const layout = laneLayout({ usual: 851, band: [842, 860], best: 874, pb: 880, base: ermine, next: puffin, sub: 870 }, 400)!;
  assert.deepEqual(layout.clusters.map((c) => c.marks.map((m) => m.key)), [["usual"], ["best"], ["pb"]]);
  assert.equal(layout.breakX, null);
  assert.deepEqual(layout.ticks.map((t) => [t.line.name, t.isNext]), [["Ermine", false], ["Puffin", true]]);
  assert.equal(layout.subX, null, "the sub-goal is the Ermine line itself");
  assert.ok(layout.usualFill! < layout.pbFill!, "solid fill to the usual level, faint fill to the PB");
  assert.ok(layout.band!.left < layout.clusters[0].x && layout.clusters[0].x < layout.band!.left + layout.band!.width);
});

test("goal lane: close scores stay apart because the lane zooms in", () => {
  const layout = laneLayout({ usual: 868, band: [863, 873], best: 872, pb: 875, base: ermine, next: puffin, sub: 870 }, 400)!;
  assert.equal(layout.clusters.length, 3);
  assert.ok(layout.breakX !== null, "Puffin is far from scores this close together, so the axis breaks");
  layout.clusters.slice(1).forEach((cluster, i) => assert.ok(cluster.x - layout.clusters[i].x >= MERGE_PX));
});

test("goal lane: marks closer than MERGE_PX merge into one cluster, lowest first", () => {
  const layout = laneLayout({ usual: 866, band: [862, 872], best: 871, pb: 871, base: ermine, next: puffin, sub: null }, 300)!;
  const merged = layout.clusters.find((c) => c.marks.length > 1)!;
  assert.deepEqual(merged.marks.map((m) => `${m.name} ${m.value}`), ["今日最佳 871", "PB 871"]);
});

test("goal lane: nothing to draw without scores; no fill at the top rank", () => {
  assert.equal(laneLayout({ usual: null, band: null, best: null, pb: null, base: null, next: puffin, sub: null }, 300), null);
  const top = laneLayout({ usual: 1400, band: null, best: null, pb: 1420, base: { name: "Seal", score: 1370 }, next: null, sub: null }, 300)!;
  assert.equal(top.usualFill, null);
  assert.ok(top.ticks.every((t) => !t.isNext), "no next rank line at the top rank");
});
