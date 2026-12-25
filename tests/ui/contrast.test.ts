import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { benchmarkFallback } from "../../src/data/benchmarkFallback.ts";
import { rankStyleAt, rankStyles, withAlpha } from "../../src/ui/rankStyle.ts";

type Theme = "light" | "dark";

/** Token → what is drawn with it on top of what, in both themes. A see-through background lies on a card. */
const TEXT: Record<string, string[]> = {
  "--text": ["--bg", "--surface", "--surface-muted", "--surface-active", "--accent-tint", "--sample-tint", "--warn-tint", "--accent-soft", "--accent-7", "--control", "--control-hover", "--control-on"],
  "--text-2": ["--bg", "--surface", "--surface-muted", "--control", "--level-band"],
  "--muted": ["--bg", "--surface", "--surface-muted", "--surface-active", "--accent-tint", "--sample-tint", "--warn-tint", "--accent-7", "--control"],
  "--faint": ["--bg", "--surface", "--surface-muted", "--surface-active"],
  "--accent": ["--bg", "--surface", "--surface-muted", "--accent-tint", "--accent-soft", "--accent-10"],
  "--accent-hover": ["--bg", "--surface"],
  "--positive": ["--bg", "--surface", "--surface-muted"],
  "--negative": ["--bg", "--surface", "--surface-muted"],
  "--on-accent": ["--accent", "--accent-hover", "--role-pb"],
  "--role-pb": ["--bg", "--surface", "--surface-muted", "--role-pb-tint"],
  "--warn-ink": ["--warn-soft"],
  "--suggestion-ink": ["--accent-tint"],
  "--bg": ["--text"],
  "--on-ink-best": ["--text"],
  "--on-ink-up": ["--text"],
  "--on-ink-down": ["--text"],
};
const MARKS: Record<string, string[]> = {
  "--accent": ["--bg", "--surface"],
  "--role-pb-mark": ["--surface", "--surface-muted"],
  "--role-usual": ["--surface", "--surface-muted"],
  "--legend-rank": ["--bg"],
  "--on-ink-pb": ["--text"],
  "--switch-off": ["--surface", "--surface-muted"],
  "--heat-4": ["--surface"],
};

/** What the light theme already had below the limits when the dark theme was added, kept as it was. */
const LIGHT_BELOW_LIMIT = {
  "--negative on --bg": 4.19,
  "--negative on --surface-muted": 4.08,
  "--role-pb-mark on --surface-muted": 2.96,
  "--switch-off on --surface": 1.5,
  "--switch-off on --surface-muted": 1.36,
  "Saffron on --surface": 4.35,
  "Celadon on --surface": 3.41,
  "Lavender on --surface": 4.34,
  "Wool on --surface": 3.26,
  "Rayon on --surface": 3.26,
  "Linen on --surface": 3.8,
  "Interloper on --surface": 3.84,
};

const tokens = new Map([...readFileSync(new URL("../../src/ui/tokens.css", import.meta.url), "utf8").matchAll(/^ *(--[\w-]+): (.+);/gm)].map(([, name, value]) => [name, value]));

/** Red, green, blue (0..255) and alpha of a token or CSS color in one theme. */
function color(value: string, theme: Theme): number[] {
  const token = value.match(/^(?:var\()?(--[\w-]+)\)?$/);
  if (token) {
    const found = tokens.get(token[1]);
    assert.ok(found, `${token[1]} is not in tokens.css`);
    return color(found, theme);
  }
  const pair = value.match(/^light-dark\((#\w+|rgba\([^)]+\)), (#\w+|rgba\([^)]+\))\)$/);
  if (pair) return color(pair[theme === "light" ? 1 : 2], theme);
  if (value.startsWith("rgba(")) return value.slice(5, -1).split(",").map(Number);
  assert.match(value, /^#([0-9a-f]{6}|[0-9a-f]{8})$/i);
  const [r, g, b, a = 255] = value.slice(1).match(/../g)!.map((part) => parseInt(part, 16));
  return [r, g, b, a / 255];
}

function over([r, g, b, alpha]: number[], back: number[]): number[] {
  return [r, g, b].map((channel, i) => channel * alpha + back[i] * (1 - alpha));
}

function luminance(rgb: number[]): number {
  const [r, g, b] = rgb.map((channel) => channel / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of `front` on `back`, rounded down to two decimals. */
function contrast(front: string, back: string, theme: Theme): number {
  const behind = over(color(back, theme), color("--surface", theme));
  const [low, high] = [luminance(behind), luminance(over(color(front, theme), behind))].sort((a, b) => a - b);
  return Math.floor(((high + 0.05) / (low + 0.05)) * 100) / 100;
}

const palettes = benchmarkFallback.flatMap((benchmark) => (benchmark.difficulties ?? []).map((difficulty) => rankStyles(difficulty.rankColors ?? {})));
const unranked = rankStyleAt([], -1);
const ranks = [...palettes.flat(), unranked];

test("tokens and rank names are readable in both themes", () => {
  assert.equal(ranks.length, 33);
  const below = (theme: Theme) => {
    const found: Record<string, number> = {};
    const check = (name: string, front: string, back: string, limit: number) => {
      const ratio = contrast(front, back, theme);
      if (ratio < limit) found[`${name} on ${back}`] = ratio;
    };
    Object.entries(TEXT).forEach(([front, backs]) => backs.forEach((back) => check(front, front, back, 4.5)));
    Object.entries(MARKS).forEach(([front, backs]) => backs.forEach((back) => check(front, front, back, 3)));
    ranks.forEach((rank) => check(rank.name, rank.ink, "--surface", 4.5));
    return found;
  };
  assert.deepEqual(below("dark"), {});
  assert.deepEqual(below("light"), LIGHT_BELOW_LIMIT, "changed on purpose? then change this list too");
});

test("in the dark theme rank colors also hold off the plain card", () => {
  ranks.forEach((rank) => {
    const atLeast = (limit: number, front: string, back: string) => {
      const ratio = contrast(front, back, "dark");
      assert.ok(ratio >= limit, `${rank.name}: ${front} on ${back} is ${ratio}, below ${limit}`);
    };
    ["--bg", "--surface-muted", "--surface-active", "--accent-tint", "--accent-7", withAlpha(rank.fill, 0.2)].forEach((back) => atLeast(4.5, rank.ink, back));
    // The empty track of 未定级 is meant to recede; every other fill says which rank it is.
    if (rank !== unranked) atLeast(3, rank.fill, "--surface");
    // The score on the current rung of the ladder.
    atLeast(4.5, "--text-2", withAlpha(rank.fill, 0.2));
    // The scores printed on the rank table's cells, filled and not yet filled.
    atLeast(4.5, "--text", rank.cell);
    atLeast(4.5, "--text", withAlpha(rank.fill, 0.22));
  });
});
