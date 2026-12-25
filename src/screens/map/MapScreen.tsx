import { useCallback, useEffect, useId, useState, type ReactNode } from "react";
import type { StableWindow } from "../../domain/metrics.ts";
import { trainingWeekRange } from "../../domain/day.ts";
import { sameScenario } from "../../domain/scenario.ts";
import type { MapCategoryView, MapScenarioView } from "../../domain/screens/map.ts";
import { useMapView, useRankStyles, useScreenInput, useSnapshot, useTrackerData } from "../../app/data.tsx";
import { navigate, routeHref } from "../../app/router.ts";
import { TrackedBenchmarks } from "../../app/TrackedBenchmarks.tsx";
import { TrendChart } from "./TrendChart.tsx";
import { RankSheet } from "./RankSheet.tsx";
import { Segmented } from "../../ui/Controls.tsx";
import type { DailyReviewTableSettings } from "../../domain/types.ts";
import { LegendDot, RankLadder, RankPalette } from "../../ui/RankBars.tsx";
import { deltaColor, fmtPercent, fmtScore, fmtShortDay, fmtSignedPercent, shortBenchmarkName } from "../../ui/format.ts";
import { rankStyleAt, withAlpha, type RankStyle } from "../../ui/rankStyle.ts";
import "./map.css";

const VIEWS: Array<{ value: "cards" | "sheet"; label: string }> = [
  { value: "cards", label: "分类" },
  { value: "sheet", label: "段位表" },
];

const STABLE_LABEL: Record<StableWindow, string> = { last10: "近 10 局均分", last20: "近 20 局均分", week: "本周均分" };

export function MapScreen({ selectedName }: { selectedName: string | null }) {
  const snapshot = useSnapshot();
  const input = useScreenInput(snapshot);
  const styles = useRankStyles(snapshot);
  const view = useMapView(input);
  const rows = view.categories.flatMap((category) => category.subcategories.flatMap((sub) => sub.scenarios));
  const linked = rows.find((row) => selectedName && sameScenario(row.name, selectedName));
  const selected = linked ?? view.insights.closestRankUp ?? rows[0];
  const week = trainingWeekRange(snapshot.now, snapshot.settings.dayStartHour);
  const stableLabel = STABLE_LABEL[snapshot.settings.stableWindow];
  const data = useTrackerData();
  const [mode, setMode] = useState<"cards" | "sheet">("cards");
  const [folded, setFolded] = useState<string[]>([]);
  const saveLook = useCallback((rankSheet: DailyReviewTableSettings) => data.updatePreferences({ rankSheet }), [data]);
  const toggleFolded = (name: string) => setFolded((names) => (names.includes(name) ? names.filter((item) => item !== name) : [...names, name]));

  // Arriving at a scenario by link opens its category; the player can fold it again and keep the scenario selected.
  useEffect(() => {
    if (linked) setFolded((names) => names.filter((name) => name !== linked.category));
  }, [selectedName]);

  return (
    <>
      <header className="page-header">
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="page-header__date">
            本周 · {fmtShortDay(week.start)} – {fmtShortDay(week.end)}
          </span>
          <h1 className="page-title page-title--cjk">总览</h1>
        </div>
        <div className="legend">
          <span className="legend__item">
            <LegendDot color="var(--legend-rank)" />
            段位 = 个人最佳
          </span>
          <span className="legend__item">
            <LegendDot color="var(--text)" hollow />
            稳定水平 = {stableLabel}
          </span>
          <span>
            <span style={{ color: "var(--positive)" }}>+</span> / <span style={{ color: "var(--negative)" }}>−</span> 本周均分比上周
          </span>
        </div>
      </header>

      <TrackedBenchmarks snapshot={snapshot} activeOverall={view.overall} />

      <div className="map-viewbar">
        <Segmented label="总览视图" options={VIEWS} value={mode} onChange={setMode} />
      </div>

      {mode === "sheet" ? (
        <RankSheet input={input} styles={styles} benchmarkLabel={`${shortBenchmarkName(snapshot.benchmark.name)} · ${snapshot.benchmark.difficulty}`} look={snapshot.preferences.rankSheet} onLookChange={saveLook} />
      ) : (
        <>
      <Insights view={view} styles={styles} />

      <div className="map-layout">
        <div className="map-grid">
          {view.categories.map((category) => (
            <CategoryColumn
              key={category.name}
              category={category}
              styles={styles}
              selected={selected?.name ?? null}
              folded={folded.includes(category.name)}
              onToggle={() => toggleFolded(category.name)}
            />
          ))}
        </div>
        {selected ? (
          <ScenarioDetail
            scenario={selected}
            styles={styles}
            stableLabel={stableLabel}
            now={snapshot.now}
          />
        ) : null}
      </div>
        </>
      )}
    </>
  );
}

function Insights({ view, styles }: { view: ReturnType<typeof useMapView>; styles: RankStyle[] }) {
  const { weakestCategory, closestRankUp, coverage } = view.insights;
  const items: Array<{ label: string; value: string; sub: ReactNode; color: string }> = [];
  if (weakestCategory) {
    items.push({
      label: "最弱分类",
      value: weakestCategory.name,
      sub: (
        <>
          {weakestCategory.rank.name}
          <span className="in-rank"> 段内 {fmtPercent(weakestCategory.rank.inRank)}</span>
        </>
      ),
      color: "var(--text)",
    });
  }
  if (closestRankUp?.rank.next) {
    items.push({
      label: "离升段最近",
      value: closestRankUp.name,
      sub: `PB 再高 ${fmtScore(closestRankUp.rank.next.points)} 分升到 ${closestRankUp.rank.next.name}`,
      color: rankStyleAt(styles, closestRankUp.rank.next.index).ink,
    });
  }
  items.push({
    label: "本周覆盖",
    value: `${coverage.trained} / ${coverage.total} 个场景`,
    sub: `${coverage.total - coverage.trained} 个场景本周还没练`,
    color: "var(--text)",
  });
  return (
    <div className="map-insights">
      {items.map((item) => (
        <div key={item.label} className="map-insight">
          <span className="mono muted" style={{ fontSize: 11, letterSpacing: "0.14em" }}>
            {item.label}
          </span>
          <span style={{ fontSize: 18, fontWeight: 700, color: item.color }}>{item.value}</span>
          <span className="muted" style={{ fontSize: 13 }}>
            {item.sub}
          </span>
        </div>
      ))}
    </div>
  );
}

interface CategoryColumnProps {
  category: MapCategoryView;
  styles: RankStyle[];
  selected: string | null;
  folded: boolean;
  onToggle: () => void;
}

function CategoryColumn({ category, styles, selected, folded, onToggle }: CategoryColumnProps) {
  const rankStyle = rankStyleAt(styles, category.rank.index);
  const listId = useId();
  return (
    <section className="map-category">
      <div className="map-category__head">
        <div className="nav__row">
          <h2 style={{ fontSize: 14, fontWeight: 600, color: "var(--text-2)" }}>
            <button type="button" className="map-category__fold" aria-expanded={!folded} aria-controls={listId} title={folded ? "展开场景" : "收起场景"} onClick={onToggle}>
              {category.name}
              <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
          </h2>
          <span className="mono small" style={{ color: deltaColor(category.deltaPercent) }}>
            {category.deltaPercent === null ? "本周未练" : fmtSignedPercent(category.deltaPercent)}
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 10 }}>
          <span className="display" style={{ fontSize: 22, color: rankStyle.ink }}>
            {category.rank.name}
          </span>
          <span className="mono small muted in-rank">段内 {fmtPercent(category.rank.inRank)}</span>
        </div>
        <div style={{ margin: "2px 0" }}>
          <RankPalette styles={styles} currentIndex={category.rank.index} ringGap="var(--bg)" />
        </div>
        <span className="small muted">
          {category.scenarioCount} 个场景 · 本周练了 {category.trainedCount} 个 · {category.weekRuns} 局
        </span>
      </div>
      <div id={listId} className="map-category__scenarios" hidden={folded}>
        {category.subcategories.map((sub) => (
          <div key={sub.name} style={{ display: "flex", flexDirection: "column", gap: 2 }}>
            <span className="mono faint" style={{ fontSize: 10, letterSpacing: "0.16em", textTransform: "uppercase" }}>
              {sub.name}
            </span>
            {sub.scenarios.map((scenario) => (
              <ScenarioRow key={scenario.name} scenario={scenario} styles={styles} selected={scenario.name === selected} />
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

function ScenarioRow({ scenario, styles, selected }: { scenario: MapScenarioView; styles: RankStyle[]; selected: boolean }) {
  const rankStyle = rankStyleAt(styles, scenario.rank.index);
  const delta = scenario.trained ? scenario.week.deltaPercent : null;
  return (
    <button
      className={selected ? "map-row is-selected" : "map-row"}
      aria-pressed={selected}
      onClick={() => navigate("map", scenario.name)}
      aria-label={`${scenario.name}，${scenario.rank.name}，个人最佳 ${fmtScore(scenario.personalBest)}`}
    >
      <span className="map-row__top">
        <span className="map-row__name" style={{ color: scenario.trained ? "var(--text)" : "var(--muted)" }}>
          {scenario.name}
        </span>
        <span style={{ fontSize: 12, fontWeight: 600, color: rankStyle.ink, whiteSpace: "nowrap" }}>{scenario.rank.name}</span>
      </span>
      <RankLadder thresholds={scenario.thresholds} styles={styles} score={scenario.personalBest} stableProgress={scenario.stableProgress} currentIndex={scenario.rank.index} />
      <span className="map-row__bottom mono">
        <span>
          PB {fmtScore(scenario.personalBest)}
          {scenario.personalBest !== null ? <span className="in-rank"> · 段内 {fmtPercent(scenario.rank.inRank)}</span> : null}
        </span>
        <span style={{ display: "flex", gap: 10 }}>
          <span style={{ color: deltaColor(delta) }}>{!scenario.trained ? "本周未练" : delta === null ? "上周未练" : fmtSignedPercent(delta)}</span>
          <span>{scenario.trained ? `${scenario.week.currentRuns} 局` : ""}</span>
        </span>
      </span>
    </button>
  );
}

interface ScenarioDetailProps {
  scenario: MapScenarioView;
  styles: RankStyle[];
  stableLabel: string;
  now: Date;
}

function ScenarioDetail({ scenario, styles, stableLabel, now }: ScenarioDetailProps) {
  const rankStyle = rankStyleAt(styles, scenario.rank.index);
  const stableIndex = scenario.stable === null ? -2 : scenario.thresholds.filter((threshold) => scenario.stable! >= threshold).length - 1;
  const stats: Array<[string, string, string]> = [
    ["个人最佳", fmtScore(scenario.personalBest), rankStyle.ink],
    [`稳定水平（${stableLabel}）`, fmtScore(scenario.stable), "var(--text)"],
    ["本周均分", fmtScore(scenario.week.current), "var(--text)"],
    ["上周均分", fmtScore(scenario.week.previous), "var(--text)"],
    ["本周局数", String(scenario.week.currentRuns), "var(--text)"],
    ["累计局数", String(scenario.totalRuns), "var(--text)"],
  ];

  return (
    <aside className="card map-detail">
      <div className="card__glow" aria-hidden="true" style={{ right: -120, top: -160, width: 380, height: 380, background: `radial-gradient(closest-side, ${withAlpha(rankStyle.ink, 0.12)}, rgba(255, 255, 255, 0))` }} />
      <div style={{ position: "relative", display: "flex", flexDirection: "column", gap: 8 }}>
        <span className="eyebrow">
          {scenario.category} / {scenario.subcategory}
        </span>
        <h2 className="display" style={{ fontSize: 22 }}>
          {scenario.name}
        </h2>
        <span style={{ fontSize: 13, color: "var(--text-2)" }}>
          <span style={{ color: rankStyle.ink, fontWeight: 600 }}>{scenario.rank.name}</span>
          {scenario.rank.next
            ? scenario.rank.index >= 0
              ? (
                  <>
                    <span className="in-rank"> · 段内 {fmtPercent(scenario.rank.inRank)}</span> · 再 {fmtScore(scenario.rank.next.points)} 分升 {scenario.rank.next.name}
                  </>
                )
              : ` · 再 ${fmtScore(scenario.rank.next.points)} 分达到 ${scenario.rank.next.name}`
            : " · 已达最高段位"}
        </span>
      </div>

      <div className="map-detail__stats">
        {stats.map(([label, value, color]) => (
          <div key={label} className="map-detail__stat">
            <span className="muted" style={{ fontSize: 11 }}>
              {label}
            </span>
            <span className="mono" style={{ fontSize: 18, fontWeight: 500, color }}>
              {value}
            </span>
          </div>
        ))}
      </div>

      <TrendChart scenario={scenario} styles={styles} now={now} />

      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span className="small muted" style={{ marginBottom: 6 }}>
          段位阶梯
        </span>
        {scenario.thresholds
          .map((threshold, index) => {
            const style = rankStyleAt(styles, index);
            let status = "";
            let statusColor = "var(--faint)";
            if (index === scenario.rank.index) {
              status = index === stableIndex ? "最佳 · 稳定" : "个人最佳";
              statusColor = style.ink;
            } else if (index === stableIndex) {
              status = "稳定水平";
              statusColor = "var(--text)";
            } else if (index === scenario.rank.index + 1 && scenario.personalBest !== null) {
              status = `差 ${fmtScore(threshold - scenario.personalBest)} 分`;
              statusColor = "var(--accent)";
            } else if (scenario.personalBest !== null && scenario.personalBest >= threshold) {
              status = "已达成";
            }
            return (
              <div key={`${index}-${threshold}`} className="map-ladder-row" style={{ background: index === scenario.rank.index ? withAlpha(style.fill, 0.2) : "transparent" }}>
                <span className="legend-dot" style={{ width: 8, height: 8, background: style.fill }} />
                <span style={{ flex: 1, fontSize: 13, color: index <= scenario.rank.index + 1 ? "var(--text)" : "var(--muted)" }}>{style.name}</span>
                <span className="mono small muted" style={index === scenario.rank.index ? { color: "light-dark(var(--muted), var(--text-2))" } : undefined}>
                  {threshold}
                </span>
                <span style={{ width: 72, textAlign: "right", fontSize: 11, fontWeight: 600, color: statusColor }}>{status}</span>
              </div>
            );
          })
          .reverse()}
      </div>

      <a className="btn-primary" href={routeHref("today", scenario.name)}>
        在今天页查看
      </a>
    </aside>
  );
}
