/**
 * Layout of the goal lane: where the usual level (○), today's best (●) and the personal best (★) sit between the current
 * rank line and the next. Positions only — the numbers live next to the lane, so nothing on it can collide.
 */

export type LaneMarkKey = "usual" | "best" | "pb";

export interface LaneRankLine {
  name: string;
  score: number;
}

export interface LaneInput {
  usual: number | null;
  band: [number, number] | null;
  best: number | null;
  pb: number | null;
  base: LaneRankLine | null;
  next: LaneRankLine | null;
  sub: number | null;
}

export interface LaneMark {
  key: LaneMarkKey;
  name: string;
  value: number;
}

export interface LaneLayout {
  /** Track fill toward the next rank: solid to the usual level, faint to the personal best (px from the left). */
  usualFill: number | null;
  pbFill: number | null;
  band: { left: number; width: number } | null;
  ticks: Array<{ line: LaneRankLine; x: number; isNext: boolean; atEnd: boolean }>;
  /** x of the axis break when the next rank is too far to draw to scale. */
  breakX: number | null;
  subX: number | null;
  /** Marks closer than MERGE_PX share one cluster, lowest score first. */
  clusters: Array<{ x: number; marks: LaneMark[] }>;
}

/** Marks closer than this (px) merge into one cluster. */
export const MERGE_PX = 14;
const EDGE_PX = 12;
const MARK_NAMES: Record<LaneMarkKey, string> = { usual: "平时", best: "今日最佳", pb: "PB" };

export function laneLayout(input: LaneInput, width: number): LaneLayout | null {
  const marks: LaneMark[] = (["usual", "best", "pb"] as const)
    .map((key) => ({ key, name: MARK_NAMES[key], value: input[key] }))
    .filter((mark): mark is LaneMark => mark.value !== null && Number.isFinite(mark.value));
  if (!marks.length || width <= 0) return null;

  const values = [...marks.map((mark) => mark.value), ...(input.band ?? [])];
  let min = Math.min(...values);
  const max = Math.max(...values);
  const spread = Math.max(max - min, 20);
  const { base, next } = input;
  // Show the current rank line when it is close below the scores.
  if (base && base.score < min && min - base.score <= spread * 0.6) min = base.score;
  const lo = min - spread * 0.12;
  const far = next !== null && next.score - max > spread * 2.5;

  let x: (value: number) => number;
  let breakX: number | null = null;
  if (!next) {
    const hi = max + spread * 0.12;
    x = (value) => ((value - lo) / (hi - lo)) * width;
  } else if (!far) {
    const hi = next.score + spread * 0.08;
    x = (value) => ((value - lo) / (hi - lo)) * width;
  } else {
    // The goal is too far to draw to scale: the scores take the left 80%, the axis breaks, the goal sits at the end.
    const hiView = max + spread * 0.35;
    breakX = width * 0.88;
    x = (value) => (value <= hiView ? ((value - lo) / (hiView - lo)) * width * 0.8 : width - 6);
  }

  const ticks: LaneLayout["ticks"] = [];
  if (base && x(base.score) >= 0) ticks.push({ line: base, x: x(base.score), isNext: false, atEnd: false });
  if (next) ticks.push({ line: next, x: x(next.score), isNext: true, atEnd: far || x(next.score) > width - 40 });

  const sorted = marks.map((mark) => ({ mark, px: x(mark.value) })).sort((a, b) => a.px - b.px || a.mark.value - b.mark.value);
  const groups: Array<Array<{ mark: LaneMark; px: number }>> = [];
  sorted.forEach((item) => {
    const group = groups.at(-1);
    if (group && item.px - group[group.length - 1].px < MERGE_PX) group.push(item);
    else groups.push([item]);
  });
  const clusters = groups.map((group) => {
    const center = group.reduce((sum, item) => sum + item.px, 0) / group.length;
    return { x: Math.min(Math.max(center, EDGE_PX), width - EDGE_PX), marks: group.map((item) => item.mark) };
  });

  const clampFill = (value: number | null) => (value === null ? null : Math.max(0, Math.min(width, x(value))));
  return {
    usualFill: next ? clampFill(input.usual) : null,
    pbFill: next ? clampFill(input.pb) : null,
    band: input.band ? { left: x(input.band[0]), width: Math.max(2, x(input.band[1]) - x(input.band[0])) } : null,
    ticks,
    breakX,
    subX: input.sub !== null && !(base && input.sub === base.score) ? x(input.sub) : null,
    clusters,
  };
}
