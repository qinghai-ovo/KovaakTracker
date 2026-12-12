import { useState } from "react";
import { rankIndexForScore } from "../../domain/rank.ts";
import { scoreTrend, type MapScenarioView, type TrendRange } from "../../domain/screens/map.ts";
import { Segmented } from "../../ui/Controls.tsx";
import { fmtMonthDay, fmtScore } from "../../ui/format.ts";
import { rankStyleAt, type RankStyle } from "../../ui/rankStyle.ts";

const RANGES: Array<{ value: TrendRange; label: string }> = [
  { value: "runs10", label: "10 局" },
  { value: "days7", label: "7 天" },
  { value: "days30", label: "1 月" },
  { value: "weeks6", label: "6 周均分" },
];

const W = 300;
const H = 140;
const PAD_RIGHT = 54;

export function TrendChart({ scenario, styles, now }: { scenario: MapScenarioView; styles: RankStyle[]; now: Date }) {
  const [range, setRange] = useState<TrendRange>("days30");
  const trend = scoreTrend(scenario.runs, range, scenario.weeklyAverages, now);
  const known = trend.points.flatMap((point, index) => (point.score === null ? [] : [{ ...point, score: point.score, index }]));
  const weekly = range === "weeks6";

  const header = (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
      <span className="small muted">分数趋势</span>
      <Segmented label="趋势范围" options={RANGES} value={range} onChange={setRange} />
    </div>
  );
  if (known.length < 2) {
    return (
      <div className="trend-chart">
        {header}
        <span className="small faint">{weekly ? "至少需要两周有成绩。" : "这个范围里不到两局成绩，换一个范围看看。"}</span>
      </div>
    );
  }

  const average = trend.movingAverage.filter((value): value is number => value !== null);
  const values = [...known.map((point) => point.score), ...average];
  const top = Math.max(...values);
  const bottom = Math.min(...values);
  const spread = Math.max(top - bottom, 10);
  const lo = bottom - spread * 0.15;
  const hi = top + spread * 0.15;
  const plotW = W - PAD_RIGHT;
  const x = (index: number) => (trend.points.length === 1 ? plotW / 2 : (index / (trend.points.length - 1)) * plotW);
  const y = (value: number) => 8 + (1 - (value - lo) / (hi - lo)) * (H - 16);
  const rankLinesInView = scenario.thresholds.map((value, index) => ({ value, index })).filter((line) => line.value >= lo && line.value <= hi);
  const path = (points: Array<{ index: number; value: number }>) => points.map((point) => `${x(point.index).toFixed(1)},${y(point.value).toFixed(1)}`).join(" ");
  const last = known[known.length - 1];
  const first = known[0];

  return (
    <div className="trend-chart">
      {header}
      <div className="trend-chart__plot">
        <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" role="img" aria-label={`${scenario.name} 分数趋势：${known.map((point) => fmtScore(point.score)).join("、")}`}>
          {rankLinesInView.map((line) => (
            <line key={line.index} x1="0" x2={plotW} y1={y(line.value)} y2={y(line.value)} stroke={rankStyleAt(styles, line.index).ink} strokeDasharray="4 4" strokeWidth="1" opacity="0.7" vectorEffect="non-scaling-stroke" />
          ))}
          <polyline points={path(known.map((point) => ({ index: point.index, value: point.score })))} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          {trend.movingAverage.length ? (
            <polyline
              points={path(trend.movingAverage.flatMap((value, index) => (value === null ? [] : [{ index, value }])))}
              fill="none"
              stroke="var(--role-avg)"
              strokeWidth="1.5"
              strokeDasharray="2 3"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}
        </svg>
        {known.map((point) => (
          <span
            key={point.index}
            className={point === last ? "trend-chart__dot is-last" : "trend-chart__dot"}
            title={`${point.date ? fmtMonthDay(point.date) + " " : ""}${fmtScore(point.score)}`}
            style={{ left: `${(x(point.index) / W) * 100}%`, top: y(point.score), background: rankStyleAt(styles, rankIndexForScore(point.score, scenario.thresholds)).ink }}
          />
        ))}
        {rankLinesInView.map((line) => (
          <span key={line.index} className="trend-chart__line-label" style={{ top: y(line.value), color: rankStyleAt(styles, line.index).ink }}>
            {rankStyleAt(styles, line.index).name} {line.value}
          </span>
        ))}
      </div>
      <div className="mono faint trend-chart__axis" style={{ paddingRight: PAD_RIGHT * (100 / W) + "%" }}>
        <span>{weekly ? `${trend.points.length - 1} 周前` : first.date ? fmtMonthDay(first.date) : ""}</span>
        <span>
          {weekly ? "本周" : last.date ? fmtMonthDay(last.date) : ""} {fmtScore(last.score)}
        </span>
      </div>
      <div className="trend-chart__legend small muted">
        <span>
          <i className="trend-chart__key trend-chart__key--score" />
          {weekly ? "每周均分" : "每局成绩"}
        </span>
        {trend.movingAverage.length ? (
          <span>
            <i className="trend-chart__key trend-chart__key--avg" />近 5 局均线
          </span>
        ) : null}
        {rankLinesInView.length ? (
          <span>
            <i className="trend-chart__key trend-chart__key--rank" />段位线
          </span>
        ) : null}
      </div>
    </div>
  );
}
