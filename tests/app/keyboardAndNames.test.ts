import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { createFixtureData } from "../../src/data/fixtureData.ts";

// Node can't import .tsx files; Vite compiles them.
const vite = await createServer({ configFile: false, appType: "custom", logLevel: "error", server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true } });
after(() => vite.close());
const { App } = (await vite.ssrLoadModule("/src/app/App.tsx")) as typeof import("../../src/app/App.tsx");
const { TrackerDataProvider } = (await vite.ssrLoadModule("/src/app/data.tsx")) as typeof import("../../src/app/data.tsx");

const PAGES = { today: "今天", map: "总览", journal: "训练日志", data: "数据", settings: "设置" };

/** The whole window at an address, with the sample data. */
function open(hash: string): string {
  Object.assign(globalThis, { window: { location: { hash } } });
  return renderToStaticMarkup(createElement(TrackerDataProvider, { data: createFixtureData(), children: createElement(App) }));
}

const attribute = (tag: string, name: string) => tag.match(new RegExp(` ${name}="([^"]*)"`))?.[1];

/** The opening tag and the name of each button: its label, or else its text. */
const buttons = (html: string) =>
  [...html.matchAll(/(<button[^>]*>)(.*?)<\/button>/g)].map(([, tag, content]) => ({ tag, name: attribute(tag, "aria-label") ?? content.replace(/<[^>]*>/g, "").trim() }));

for (const [page, title] of Object.entries(PAGES)) {
  test(`${title} starts with a way past the sidebar and has one heading and one place for messages`, () => {
    const html = open(`#/${page}`);
    assert.equal(buttons(html)[0].name, "跳到正文");
    assert.ok(html.indexOf("跳到正文") < html.indexOf("<a "), "it comes before the sidebar's links");
    assert.deepEqual([...html.matchAll(/<h1[^>]*>(.*?)<\/h1>/g)].map((match) => match[1]), [title]);
    assert.match(html.split("</main>")[1], /^<div id="[^"]+" class="visually-hidden" role="status"><\/div>/, "the messages are outside the page, which changes");
    assert.deepEqual(buttons(html).filter((button) => !button.name), []);
  });
}

test("each run on 数据 has buttons that name it", () => {
  const [table] = open("#/data").match(/<tbody>.*?<\/tbody>/) ?? [];
  const names = buttons(table!).map((button) => button.name);
  assert.ok(names.length > 40);
  assert.equal(new Set(names).size, names.length);
  names.forEach((name) => assert.match(name, /^(忽略|恢复|编辑) .+ \d+ 分，\d\d-\d\d \d\d:\d\d$/));
});

test("the scenario tabs are only tabs, and say which part of 今天 they change", () => {
  const html = open("#/today");
  const [list] = html.match(/<div[^>]* role="tablist".*?<\/div>/) ?? [];
  assert.doesNotMatch(list!, /<select/);
  const tabs = buttons(list!);
  assert.ok(tabs.length > 1);
  const panel = attribute(html.match(/<section[^>]* role="tabpanel"[^>]*>/)![0], "id");
  tabs.forEach(({ tag }) => {
    assert.equal(attribute(tag, "role"), "tab");
    assert.equal(attribute(tag, "aria-controls"), panel);
  });
});

test("Tab stops at one day of the training calendar: the chosen one, or the last when that is not in it", () => {
  const stops = (hash: string) => {
    const [calendar] = open(hash).match(/<section[^>]*训练日历.*?<\/section>/) ?? [];
    const days = buttons(calendar!).filter(({ tag }) => !/ disabled=""/.test(tag));
    return { days, stops: days.filter(({ tag }) => attribute(tag, "tabindex") === "0") };
  };
  const chosen = stops("#/journal/2026-10-29");
  assert.equal(chosen.stops.length, 1);
  assert.match(chosen.stops[0].name, /^10月29日/);
  assert.equal(attribute(chosen.stops[0].tag, "aria-pressed"), "true");

  const outside = stops("#/journal/2020-01-01");
  assert.deepEqual(outside.stops, [outside.days.at(-1)]);
});
