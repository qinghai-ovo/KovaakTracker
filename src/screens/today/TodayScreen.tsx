import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { bandSide, scenarioKey, suggestNextScenario, todayAcross, type BandSide, type TodayRunView, type TodayScenarioView, type TodayView } from "../../domain/screens/today.ts";
import type { StableWindow } from "../../domain/metrics.ts";
import { trainingMinutes } from "../../domain/screens/journal.ts";
import { sameScenario } from "../../domain/scenario.ts";
import { BenchmarkFilter } from "../../app/BenchmarkFilter.tsx";
import { filterSources, useBenchmarkSources, useSnapshot, useTrackerData } from "../../app/data.tsx";
import { fmtClock, fmtCnDate, fmtDayHeader, fmtDelta, fmtPercent, fmtScore, shortBenchmarkName } from "../../ui/format.ts";
import { rankStyleAt, type RankStyle } from "../../ui/rankStyle.ts";
import { laneLayout } from "./goalLane.ts";
import "./today.css";

const USUAL_LABEL: Record<StableWindow, string> = { last10: "今天之前的近 10 局", last20: "今天之前的近 20 局", week: "今天之前的本周" };

function sessionMinutes(view: TodayView): number {
  return trainingMinutes(view.feed.map((run) => run.date));
}

/** Points still to go, rounded up so "还差 0" never shows while something is left. */
const togo = (value: number) => fmtScore(Math.max(0, Math.ceil(value - 1e-9)));

export function TodayScreen({ initialScenario }: { initialScenario: string | null }) {
  const data = useTrackerData();
  const snapshot = useSnapshot();
  const sources = useBenchmarkSources(snapshot);
  // Every followed benchmark by default; the buttons narrow it to one.
  const [filter, setFilter] = useState("all");
  const allView = useMemo(() => todayAcross(sources.map(({ id, input }) => ({ id, input }))), [sources]);
  const view = useMemo(() => {
    const shown = filterSources(sources, filter);
    return shown.length === sources.length ? allView : todayAcross(shown.map(({ id, input }) => ({ id, input })));
  }, [allView, sources, filter]);
  const runCounts = useMemo(() => new Map(sources.map((source) => [source.id, allView.benchmarkRuns?.[source.id] ?? 0])), [allView, sources]);
  const stylesFor = (benchmarkId: string | undefined) => (sources.find((source) => source.id === benchmarkId) ?? sources[0]).styles;
  const benchLabel = (benchmarkId: string | undefined) => {
    const source = sources.find((item) => item.id === benchmarkId);
    return sources.length > 1 && source ? `${shortBenchmarkName(source.benchmark)} · ${source.difficulty}` : null;
  };

  const [selected, setSelected] = useState<string | null>(initialScenario);
  const [toast, setToast] = useState<{ scenario: string; score: number; id: number } | null>(null);

  // `selected` is a scenario key (benchmark|name), or a bare name from a link or an import event.
  const current =
    view.scenarios.find((scenario) => selected && scenarioKey(scenario) === selected) ??
    view.scenarios.find((scenario) => selected && sameScenario(scenario.name, selected)) ??
    view.played[0] ??
    suggestNextScenario(view);
  const suggestion = current ? suggestNextScenario(view, current.name) : null;

  useEffect(() => {
    if (initialScenario) setSelected(initialScenario);
  }, [initialScenario]);

  useEffect(
    () =>
      data.onEvent((event) => {
        const record = event.records[0];
        if (!record) return;
        // Follow the game: show the scenario that was just played, under whichever followed benchmark has it.
        setSelected(record.scenario);
        setToast({ scenario: record.scenario, score: record.score, id: Date.now() });
      }),
    [data],
  );

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  return (
    <>
      <header className="page-header">
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="page-header__date">{fmtDayHeader(view.dayKey)}</span>
          <h1 className="page-title">今天</h1>
        </div>
        <div className="today-headstats">
          <HeadStat value={view.totals.countedRuns} label="局" />
          <HeadStat value={sessionMinutes(view)} label="分钟" />
          <HeadStat value={view.totals.newPersonalBests} label="个新纪录" />
        </div>
      </header>

      <BenchmarkFilter sources={sources} value={filter} onChange={setFilter} counts={runCounts} total={allView.totals.countedRuns} />

      {current ? (
        <div className="today-grid">
          <div className="today-grid__main">
            <div className="ks-scen-wrap">
              <ScenarioTabs view={view} current={current} onPick={setSelected} benchLabel={benchLabel} />
              <ScoreHero scenario={current} styles={stylesFor(current.benchmarkId)} bench={benchLabel(current.benchmarkId)} />
            </div>
            <RunsCard scenario={current} styles={stylesFor(current.benchmarkId)} onToggle={(run) => data.toggleRunCounted(findRecord(snapshot.records, run), run.counts)} />
          </div>
          <div className="today-grid__side">
            {suggestion ? (
              <SuggestionCard scenario={suggestion} styles={stylesFor(suggestion.benchmarkId)} bench={benchLabel(suggestion.benchmarkId)} onPick={() => setSelected(scenarioKey(suggestion))} />
            ) : null}
            <FeedCard view={view} stylesFor={stylesFor} onSimulate={data.simulateRun ? () => data.simulateRun?.(current.name) : undefined} />
          </div>
        </div>
      ) : (
        <section className="card">
          <span style={{ fontSize: 15, fontWeight: 500 }}>还没有 benchmark 场景</span>
          <span className="muted" style={{ fontSize: 13 }}>
            在设置里选择 benchmark 并同步段位线后，这里会显示今天打过的场景。
          </span>
        </section>
      )}

      {toast ? <RunToast key={toast.id} toast={toast} view={allView} /> : null}
    </>
  );
}

function findRecord(records: ReturnType<typeof useSnapshot>["records"], run: TodayRunView) {
  return records.find((record) => record.date === run.date && record.scenario === run.scenarioName && record.score === run.score) ?? {
    scenario: run.scenarioName,
    score: run.score,
    date: run.date,
  };
}

function HeadStat({ value, label }: { value: number; label: string }) {
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
      <span className="display" style={{ fontSize: 20 }}>
        {value}
      </span>
      <span className="muted" style={{ fontSize: 13 }}>
        {label}
      </span>
    </div>
  );
}

// ---- Small parts ------------------------------------------------------------

type GlyphKey = "usual" | "best" | "pb";

function Glyph({ kind }: { kind: GlyphKey }) {
  return <span className={`ks-glyph ks-glyph--${kind}`} aria-hidden="true" />;
}

/** "比平时 +15 ↑". Coloured only outside the normal range; inside it reads as normal variation. */
function Delta({ value, side, ctx, neutral = false }: { value: number | null; side?: BandSide | null; ctx?: string; neutral?: boolean }) {
  if (value === null) return null;
  const tone = neutral || !side || side === "in" ? "is-even" : side === "above" ? "is-up" : "is-down";
  const arrow = tone === "is-up" ? "↑" : tone === "is-down" ? "↓" : null;
  return (
    <span className={`ks-delta ${tone}`}>
      {ctx ? <span className="ks-delta__ctx">{ctx}</span> : null}
      {fmtDelta(value)}
      {arrow ? <span className="ks-delta__arrow">{arrow}</span> : null}
    </span>
  );
}

const SIDE_TEXT: Record<BandSide, string> = { above: "高于正常区间", in: "正常波动", below: "低于正常区间" };

// ---- Scenario tabs ------------------------------------------------------------

/** Tabs on top of the hero: today's scenarios, most recent first; the selected tab joins the card it controls. */
interface ScenarioTabsProps {
  view: TodayView;
  current: TodayScenarioView;
  /** Called with the scenario key (benchmark|name). */
  onPick: (key: string) => void;
  /** "Viscose S2 · Easier" when several benchmarks are shown, else null. */
  benchLabel: (benchmarkId: string | undefined) => string | null;
}

function ScenarioTabs({ view, current, onPick, benchLabel }: ScenarioTabsProps) {
  const currentKey = scenarioKey(current);
  const tabs = view.played.some((scenario) => scenarioKey(scenario) === currentKey) ? view.played : [current, ...view.played];
  const tabKeys = new Set(tabs.map(scenarioKey));
  const others = view.scenarios.filter((scenario) => !tabKeys.has(scenarioKey(scenario)));
  // The "other scenarios" menu, grouped by benchmark when several are shown.
  const groups = new Map<string, TodayScenarioView[]>();
  others.forEach((scenario) => {
    const label = benchLabel(scenario.benchmarkId) ?? "";
    groups.set(label, [...(groups.get(label) ?? []), scenario]);
  });

  const onKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const next = (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    onPick(scenarioKey(tabs[next]));
    (event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
  };

  return (
    <div className="ks-scen" role="tablist" aria-label="今天的场景">
      {tabs.map((scenario, index) => {
        const key = scenarioKey(scenario);
        const selected = key === currentKey;
        const bench = benchLabel(scenario.benchmarkId);
        return (
          <button
            key={key}
            className="ks-scen__tab"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            title={bench ? `${scenario.name} · ${bench}` : scenario.name}
            onClick={() => onPick(key)}
            onKeyDown={(event) => onKey(event, index)}
          >
            <span className="ks-scen__name">
              {scenario.name}
              {bench ? <span className="ks-scen__bench">{bench.split(" · ")[1]}</span> : null}
            </span>
            <span className="ks-scen__row">
              <span className="ks-scen__best">{fmtScore(scenario.todayBest)}</span>
              <TabStatus scenario={scenario} />
            </span>
          </button>
        );
      })}
      {others.length ? (
        <label className="ks-scen__more">
          <select className="select" value="" aria-label="查看其他场景" onChange={(event) => event.target.value && onPick(event.target.value)}>
            <option value="">其他场景</option>
            {[...groups].map(([label, list]) =>
              label ? (
                <optgroup key={label} label={label}>
                  {list.map((scenario) => (
                    <option key={scenarioKey(scenario)} value={scenarioKey(scenario)}>
                      {scenario.name}
                    </option>
                  ))}
                </optgroup>
              ) : (
                list.map((scenario) => (
                  <option key={scenarioKey(scenario)} value={scenarioKey(scenario)}>
                    {scenario.name}
                  </option>
                ))
              ),
            )}
          </select>
        </label>
      ) : null}
    </div>
  );
}

function TabStatus({ scenario }: { scenario: TodayScenarioView }) {
  if (!scenario.runs.length) return <span>今天还没打</span>;
  if (scenario.newPersonalBest) return <span className="ks-scen__pb">★ 新纪录 +{fmtScore(scenario.personalBestGain)}</span>;
  if (scenario.averageSide && scenario.averageSide !== "in") return <Delta value={scenario.averageVsUsual} side={scenario.averageSide} ctx="比平时" />;
  return <span>{scenario.countedRuns} 局{scenario.averageSide === "in" ? " · 正常" : ""}</span>;
}

// ---- Hero ---------------------------------------------------------------------

/** I am here → how far to the next rank → am I improving → how today went. */
function ScoreHero({ scenario, styles, bench }: { scenario: TodayScenarioView; styles: RankStyle[]; bench: string | null }) {
  return (
    <section className="card ks-hero" aria-label={`${scenario.name}：水平与目标`}>
      <div className="ks-hero__top">
        <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
          <span className="eyebrow">
            {bench ? `${bench} · ` : ""}
            {scenario.category} / {scenario.subcategory}
          </span>
          <h2 className="ks-hero__title">{scenario.name}</h2>
        </div>
        <RankStatus scenario={scenario} styles={styles} />
      </div>
      <LevelSummary scenario={scenario} />
      <GoalSection scenario={scenario} styles={styles} />
      <ProgressTrend scenario={scenario} />
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <span className="eyebrow">今天 · 和平时比</span>
        <ScoreRefs scenario={scenario} />
      </div>
    </section>
  );
}

/** The rank (by PB) and whether the usual level has caught up with it. */
function RankStatus({ scenario, styles }: { scenario: TodayScenarioView; styles: RankStyle[] }) {
  const { rankSettled, baseRank, nextRank, usual, personalBest, rank } = scenario;
  const style = rankStyleAt(styles, rank.index);
  const inRank = <span className="in-rank"> · 段内 {fmtPercent(rank.inRank)}</span>;
  let tag: ReactNode;
  let why: ReactNode;
  if (rankSettled === "solid" && baseRank && usual !== null) {
    tag = <span className="ks-rankstat__tag ks-rankstat__tag--solid">已稳定</span>;
    why = (
      <>
        平时 {fmtScore(usual)} 已过 {baseRank.name} 线 {baseRank.score}
        {inRank}
      </>
    );
  } else if (rankSettled === "settling" && baseRank) {
    tag = <span className="ks-rankstat__tag ks-rankstat__tag--settling">巩固中</span>;
    why =
      usual === null ? (
        <>PB {fmtScore(personalBest)} 已达成；还没有平时水平</>
      ) : (
        <>
          PB {fmtScore(personalBest)} 已达成；平时 {fmtScore(usual)}，再 {togo(baseRank.score - usual)} 分就稳住
          {inRank}
        </>
      );
  } else {
    tag = <span className="ks-rankstat__tag ks-rankstat__tag--none">起步</span>;
    why = nextRank ? (
      <>
        {personalBest === null ? "还没有成绩" : `PB ${fmtScore(personalBest)}`}；第一个段位 {nextRank.name} {nextRank.score}
      </>
    ) : (
      "还没有段位线"
    );
  }
  return (
    <div className="ks-rankstat">
      <span className="small muted">当前段位</span>
      <span className="ks-rankstat__name" style={{ color: style.ink }}>
        {rank.name}
        {tag}
      </span>
      <span className="ks-rankstat__why">{why}</span>
    </div>
  );
}

/** "Where am I": the usual level as the big number, with its normal range. */
function LevelSummary({ scenario }: { scenario: TodayScenarioView }) {
  const { usual, usualBand, usualWindow } = scenario;
  return (
    <div className="ks-level">
      <span className="ks-level__label">
        <Glyph kind="usual" />
        你的水平<span className="muted">· 平时，{USUAL_LABEL[usualWindow]}</span>
      </span>
      <div className="ks-level__row">
        <span className={usual === null ? "ks-level__score is-empty" : "ks-level__score"}>{fmtScore(usual)}</span>
        <span className="ks-level__band">
          {usualBand ? (
            <>
              <span>正常区间</span>
              <b className="mono">
                {fmtScore(usualBand[0])} – {fmtScore(usualBand[1])}
              </b>
              <span>一半的局落在这里</span>
            </>
          ) : (
            <span>{usual === null ? "今天之前还没有成绩，打几局就能算出你的水平" : "再打几局，就能算出正常区间"}</span>
          )}
        </span>
      </div>
    </div>
  );
}

// ---- Goal lane and gap panel --------------------------------------------------

function GoalSection({ scenario, styles }: { scenario: TodayScenarioView; styles: RankStyle[] }) {
  const keys: Array<[GlyphKey, string, boolean]> = [
    ["usual", "你的水平", scenario.usual !== null],
    ["best", "今日最佳", scenario.todayBest !== null],
    ["pb", "PB", scenario.personalBest !== null],
  ];
  return (
    <div className="ks-goal">
      <div className="ks-goal__lane">
        <GoalLane scenario={scenario} styles={styles} />
        <div className="ks-lane-key">
          {keys
            .filter(([, , shown]) => shown)
            .map(([kind, label]) => (
              <span key={kind}>
                <Glyph kind={kind} />
                {label}
              </span>
            ))}
          {scenario.usualBand ? (
            <span>
              <i className="is-band" aria-hidden="true" />
              正常区间
            </span>
          ) : null}
          <span>悬停看分数</span>
        </div>
      </div>
      <GapPanel scenario={scenario} styles={styles} />
    </div>
  );
}

/** Positions only; marks closer than a few pixels merge (see goalLane.ts). Hover or focus shows the scores. */
function GoalLane({ scenario, styles }: { scenario: TodayScenarioView; styles: RankStyle[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver((entries) => setWidth(entries[0].contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const { baseRank, nextRank } = scenario;
  const layout = laneLayout(
    {
      usual: scenario.usual,
      band: scenario.usualBand,
      best: scenario.todayBest,
      pb: scenario.personalBest,
      base: baseRank,
      next: nextRank,
      sub: scenario.subGoal?.score ?? null,
    },
    width,
  );
  const baseStyle = baseRank ? rankStyleAt(styles, baseRank.index) : null;
  const nextStyle = nextRank ? rankStyleAt(styles, nextRank.index) : null;

  return (
    <div className="ks-lane" ref={ref}>
      {layout ? (
        <>
          <span className="ks-lane__track" />
          {layout.pbFill !== null ? <span className="ks-lane__fill ks-lane__fill--pb" style={{ width: layout.pbFill, background: nextStyle?.fill }} /> : null}
          {layout.usualFill !== null ? <span className="ks-lane__fill" style={{ width: layout.usualFill, background: nextStyle?.fill }} /> : null}
          {layout.band ? <span className="ks-lane__band" style={{ left: layout.band.left, width: layout.band.width }} /> : null}
          {layout.ticks.map((tick) => {
            const color = (tick.isNext ? nextStyle : baseStyle)?.ink;
            return (
              <Fragment key={tick.line.name}>
                <span className="ks-lane__tick" style={{ left: tick.x, background: color }} />
                <span className={tick.atEnd ? "ks-lane__tick-label is-end" : "ks-lane__tick-label"} style={{ left: tick.x, color }}>
                  {tick.line.name}
                  <span>{tick.line.score}</span>
                </span>
              </Fragment>
            );
          })}
          {layout.breakX !== null ? (
            <span className="ks-lane__break" style={{ left: layout.breakX }} aria-hidden="true">
              //
            </span>
          ) : null}
          {layout.subX !== null ? <span className="ks-lane__sub" style={{ left: layout.subX }} aria-hidden="true" /> : null}
          {layout.clusters.map((cluster) => {
            const tip = cluster.marks.map((mark) => `${mark.name} ${fmtScore(mark.value)}`).join(" · ");
            return (
              <span
                key={cluster.marks.map((mark) => mark.key).join("-")}
                className={cluster.marks.length > 1 ? "ks-lane__mark is-cluster" : "ks-lane__mark"}
                style={{ left: cluster.x }}
                data-tip={tip}
                aria-label={tip}
                role="img"
                tabIndex={0}
              >
                {cluster.marks.map((mark) => (
                  <Glyph key={mark.key} kind={mark.key} />
                ))}
              </span>
            );
          })}
        </>
      ) : null}
    </div>
  );
}

/** How far to the next rank, for the PB (one run over the line) and for the usual level, plus the near goal. */
function GapPanel({ scenario, styles }: { scenario: TodayScenarioView; styles: RankStyle[] }) {
  const { nextRank, baseRank, subGoal, usual, personalBest } = scenario;
  const sub =
    subGoal && usual !== null ? (
      <div className="ks-gap__sub">
        <i aria-hidden="true" />
        <span>
          小目标：平时到 <b>{subGoal.score}</b>
          {subGoal.reason === "settle" && baseRank ? `，稳住 ${baseRank.name}` : subGoal.reason === "next-rank" && nextRank ? `，稳在 ${nextRank.name}` : "，把好状态变成平时"} · 还差{" "}
          {togo(subGoal.score - usual)}
        </span>
      </div>
    ) : null;

  if (!nextRank) {
    return (
      <div className="ks-gap">
        <span className="ks-gap__to">已到最高段位</span>
        {sub}
      </div>
    );
  }
  const nextStyle = rankStyleAt(styles, nextRank.index);
  return (
    <div className="ks-gap">
      <span className="ks-gap__to">
        到 <b style={{ color: nextStyle.ink }}>{nextRank.name}</b>
        <span className="mono">{nextRank.score}</span>
      </span>
      <div className="ks-gap__line">
        <Glyph kind="pb" />
        <span>PB 还差</span>
        <b>{personalBest === null ? "—" : togo(nextRank.pbGap)}</b>
        <small>{personalBest === null ? "还没有成绩" : "一局过线就升段"}</small>
      </div>
      <div className="ks-gap__line">
        <Glyph kind="usual" />
        <span>平时还差</span>
        <b>{nextRank.usualGap === null ? "—" : togo(nextRank.usualGap)}</b>
        <small>{subGoal && subGoal.reason !== "next-rank" && nextRank.usualGap !== null && nextRank.usualGap > 60 ? "先看小目标" : "平时过线，段位才算稳"}</small>
      </div>
      {sub}
    </div>
  );
}

// ---- Progress -----------------------------------------------------------------

/** "Am I improving": the usual level week by week (never single runs). */
function ProgressTrend({ scenario }: { scenario: TodayScenarioView }) {
  const { weeklyUsual, weeklyBest, trend4w, etaWeeks, subGoal } = scenario;
  const known = weeklyUsual.flatMap((value, index) => (value === null ? [] : [{ index, value }]));
  const head = (
    <span className="ks-trend__head">
      <Glyph kind="usual" />
      平时水平 · 近 4 周
    </span>
  );
  if (known.length < 2) {
    return (
      <div className="ks-trend">
        <div className="ks-trend__facts">
          {head}
          <span className="ks-trend__note">记录还不到两周。多练几周，这里会画出你的平时水平怎么变化。</span>
        </div>
      </div>
    );
  }

  const tone = trend4w === null ? null : trend4w >= 3 ? "up" : trend4w <= -3 ? "down" : "flat";
  const then = weeklyUsual[weeklyUsual.length - 5];
  const now = weeklyUsual[weeklyUsual.length - 1];
  const pbThen = weeklyBest[weeklyBest.length - 5];
  const pbNow = weeklyBest[weeklyBest.length - 1];
  let big = "—";
  let note: ReactNode = "数据还不够 4 周，先看走势。";
  if (tone === "up" && trend4w !== null) {
    big = `${fmtDelta(trend4w)} ↑`;
    note = (
      <>
        {fmtScore(then)} → {fmtScore(now)}。{pbThen !== null && pbNow !== null ? `PB 同期 ${fmtDelta(pbNow - pbThen)}。` : ""}
        {etaWeeks !== null && subGoal ? (
          <>
            <br />按这个速度，平时到 {subGoal.score} 约 {etaWeeks} 周（估计）。
          </>
        ) : null}
      </>
    );
  } else if (tone === "flat" && trend4w !== null) {
    big = `${fmtDelta(trend4w)} 持平`;
    note = "平台期很常见。正常区间变窄，也是进步。";
  } else if (tone === "down" && trend4w !== null) {
    big = `${fmtDelta(trend4w)} ↓`;
    note = "状态有起伏很正常。看看最近的睡眠和训练量有没有变化。";
  }

  const goal = subGoal?.score ?? null;
  const values = [...known.map((point) => point.value), ...weeklyBest.filter((value): value is number => value !== null), ...(goal === null ? [] : [goal])];
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const step = 300 / (weeklyUsual.length - 1);
  const y = (value: number) => 4 + (1 - (value - min) / span) * 48;
  const pbPoints = weeklyBest.flatMap((value, index) => (value === null ? [] : [`${index * step},${y(value)}`]));
  const last = known[known.length - 1];

  return (
    <div className="ks-trend">
      <div className="ks-trend__facts">
        {head}
        <span className={`ks-trend__big is-${tone ?? "flat"}`}>{big}</span>
        <span className="ks-trend__note">{note}</span>
      </div>
      <div className="ks-trend__chart">
        <svg width="330" height="70" viewBox="0 0 330 70" role="img" aria-label={`近 ${weeklyUsual.length} 周平时水平：${weeklyUsual.map((value) => fmtScore(value)).join("、")}`}>
          {goal !== null ? (
            <>
              <line className="ks-trend__goal" x1="0" x2="300" y1={y(goal)} y2={y(goal)} />
              <text className="ks-trend__goal-label" x="304" y={y(goal) + 3}>
                {goal}
              </text>
            </>
          ) : null}
          {pbPoints.length > 1 ? <polyline className="ks-trend__pb" points={pbPoints.join(" ")} /> : null}
          <polyline className="ks-trend__level" points={known.map((point) => `${point.index * step},${y(point.value)}`).join(" ")} />
          <circle className="ks-trend__dot" cx={last.index * step} cy={y(last.value)} r="4" />
          <text className="ks-trend__axis" x="0" y="68">
            {weeklyUsual.length} 周前
          </text>
          <text className="ks-trend__axis" x="300" y="68" textAnchor="end">
            本周
          </text>
        </svg>
      </div>
    </div>
  );
}

// ---- Today's three scores -----------------------------------------------------

/** 最近一局 → 今日最佳 → 个人最佳, fixed order, no marks, each against the usual level. */
function ScoreRefs({ scenario }: { scenario: TodayScenarioView }) {
  const { latest, todayBest, personalBest, usual } = scenario;
  const lastRun = scenario.runs.filter((run) => run.counts).at(-1);
  const latestIsBest = latest !== null && latest === todayBest;
  const verdict = !lastRun
    ? null
    : lastRun.isPersonalBest
      ? { text: "新纪录", className: "ks-verdict-text is-pb" }
      : scenario.latestSide
        ? { text: SIDE_TEXT[scenario.latestSide], className: `ks-verdict-text${scenario.latestSide === "above" ? " is-up" : scenario.latestSide === "below" ? " is-down" : ""}` }
        : null;

  return (
    <div className="ks-refs">
      <div className="ks-ref ks-ref--latest">
        <span className="ks-ref__label">
          最近一局{lastRun ? <span className="muted">· {fmtClock(lastRun.date)}</span> : null}
        </span>
        <span className={latest === null ? "ks-ref__value is-empty" : "ks-ref__value"}>{fmtScore(latest)}</span>
        <span className="ks-ref__foot">
          {latest === null ? (
            <span>今天还没打</span>
          ) : (
            <>
              <span className={verdict?.className}>{verdict?.text ?? ""}</span>
              <Delta value={scenario.latestVsUsual} side={scenario.latestSide} ctx="比平时" />
            </>
          )}
        </span>
      </div>

      <div className={latestIsBest && scenario.countedRuns > 1 ? "ks-ref ks-ref--best is-hit" : "ks-ref ks-ref--best"}>
        <span className="ks-ref__label">今日最佳</span>
        <span className={todayBest === null ? "ks-ref__value is-empty" : "ks-ref__value"}>{fmtScore(todayBest)}</span>
        <span className="ks-ref__foot">
          {todayBest === null ? (
            <span>今天还没打</span>
          ) : (
            <>
              <span>
                {scenario.countedRuns} 局 · 均 {fmtScore(scenario.todayAverage)}
              </span>
              {latestIsBest && scenario.countedRuns > 1 ? <span>就是这局</span> : <Delta value={usual === null ? null : todayBest - usual} side={scenario.bestSide} ctx="比平时" />}
            </>
          )}
        </span>
      </div>

      <div className={scenario.newPersonalBest ? "ks-ref ks-ref--pb is-hit" : "ks-ref ks-ref--pb"}>
        <span className="ks-ref__label">{scenario.newPersonalBest ? "个人最佳 · 新" : "个人最佳"}</span>
        <span className={personalBest === null ? "ks-ref__value is-empty" : "ks-ref__value"}>{fmtScore(personalBest)}</span>
        <span className="ks-ref__foot">
          {personalBest === null ? (
            <span>还没有成绩</span>
          ) : scenario.newPersonalBest ? (
            <>
              <span>之前 {fmtScore(scenario.previousBest)}</span>
              <Delta value={scenario.personalBestGain} side="above" />
            </>
          ) : (
            <>
              <span>{scenario.personalBestDate ? fmtCnDate(scenario.personalBestDate) : ""}</span>
              <Delta value={usual === null ? null : personalBest - usual} ctx="比平时" neutral />
            </>
          )}
        </span>
      </div>
    </div>
  );
}

// ---- Runs chart ---------------------------------------------------------------

interface ChartLine {
  value: number;
  kind: "pb" | "avg" | "usual";
  color: string;
  label: ReactNode;
}

/** Spreads line labels apart so close lines stay readable; positions are in % of the chart height. */
function spreadLabels(positions: number[], gap: number): number[] {
  const order = positions.map((position, index) => ({ position, index })).sort((a, b) => a.position - b.position);
  const placed: number[] = [];
  order.forEach((item, rank) => {
    placed[rank] = rank === 0 ? item.position : Math.max(item.position, placed[rank - 1] + gap);
  });
  const result = new Array<number>(positions.length);
  order.forEach((item, rank) => (result[item.index] = placed[rank]));
  return result;
}

function RunsCard({ scenario, styles, onToggle }: { scenario: TodayScenarioView; styles: RankStyle[]; onToggle: (run: TodayRunView) => void }) {
  const { runs, usualBand, nextRank } = scenario;
  const countedRuns = runs.filter((run) => run.counts);
  const counted = countedRuns.map((run) => run.score);
  const best = counted.length ? Math.max(...counted) : null;
  const latestKey = countedRuns.at(-1)?.key;

  const lines: ChartLine[] = [];
  if (scenario.personalBest !== null)
    lines.push({
      value: scenario.personalBest,
      kind: "pb",
      color: "var(--role-pb)",
      label: (
        <>
          <Glyph kind="pb" />
          {fmtScore(scenario.personalBest)}
        </>
      ),
    });
  if (scenario.todayAverage !== null) lines.push({ value: scenario.todayAverage, kind: "avg", color: "var(--role-avg)", label: `均 ${fmtScore(scenario.todayAverage)}` });
  if (scenario.usual !== null)
    lines.push({
      value: scenario.usual,
      kind: "usual",
      color: "var(--role-usual)",
      label: (
        <>
          <Glyph kind="usual" />
          {fmtScore(scenario.usual)}
        </>
      ),
    });

  // Zoom to today's runs and the reference lines; a far rank line would squash everything into the bottom.
  const values = [...counted, ...lines.map((line) => line.value), ...(usualBand ?? [])];
  const top = Math.max(...values, 1);
  const bottom = Math.min(...values, top);
  const span = Math.max(top - bottom, 20);
  const lo = bottom - span * 0.12;
  const hi = top + span * 0.12;
  const pos = (value: number) => Math.max(2, Math.min(100, ((value - lo) / (hi - lo)) * 100));
  const labelAt = spreadLabels(lines.map((line) => pos(line.value)), 10);

  const runLabel = (run: TodayRunView) => {
    if (!run.counts) return run.suspicious ? "可疑" : "已忽略";
    if (run.isPersonalBest) return "新纪录";
    if (run.score === best) return "今日最佳";
    if (run.key === latestKey) return "最近";
    return " ";
  };

  return (
    <section className="card">
      <div className="card__head">
        <h3 className="card__title">今天的每一局</h3>
        <span className="small muted">点击一局可忽略或恢复 · 空心点不计入统计</span>
      </div>
      {runs.length ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="runs-chart">
            {nextRank ? (
              <span className="runs-chart__goal" style={{ color: rankStyleAt(styles, nextRank.index).ink }}>
                {nextRank.name} {nextRank.score} ↑{scenario.personalBest !== null ? ` PB 还差 ${togo(nextRank.pbGap)}` : ""}
              </span>
            ) : null}
            {usualBand ? <div className="runs-chart__band" aria-hidden="true" style={{ bottom: `${pos(usualBand[0])}%`, height: `${pos(usualBand[1]) - pos(usualBand[0])}%` }} /> : null}
            {lines.map((line, index) => (
              <div key={line.kind} aria-hidden="true">
                <div className={`runs-chart__line runs-chart__line--${line.kind}`} style={{ bottom: `${pos(line.value)}%` }} />
                <span className="runs-chart__line-label" style={{ bottom: `${labelAt[index]}%`, color: line.color }}>
                  {line.label}
                </span>
              </div>
            ))}
            {runs.map((run, index) => {
              const isBest = run.counts && run.score === best;
              const color = isBest ? "var(--role-today-best)" : rankStyleAt(styles, run.rankIndex).ink;
              return (
                <button
                  key={run.key}
                  className="runs-chart__bar"
                  onClick={() => onToggle(run)}
                  aria-label={`第 ${index + 1} 局，${run.score} 分，${run.counts ? "点击忽略" : "已忽略，点击恢复"}`}
                >
                  <span className="runs-chart__stem" style={{ height: `${pos(run.score)}%`, background: run.counts ? color : "rgba(91, 101, 119, 0.35)" }} />
                  <span
                    className={run.key === latestKey ? "runs-chart__dot is-latest" : "runs-chart__dot"}
                    style={{
                      bottom: `${pos(run.score)}%`,
                      background: run.counts ? color : "var(--surface-muted)",
                      borderColor: run.counts ? color : "var(--muted)",
                    }}
                  />
                </button>
              );
            })}
          </div>
          <div className="runs-chart__labels">
            {runs.map((run) => {
              const label = runLabel(run);
              const tone = label === "新纪录" ? "var(--role-pb)" : label === "今日最佳" ? "var(--role-today-best)" : label === "最近" ? "var(--text)" : undefined;
              return (
                <div key={run.key} className={run.key === latestKey ? "runs-chart__label is-latest" : "runs-chart__label"}>
                  <b style={{ color: !run.counts ? "var(--faint)" : tone, textDecoration: run.counts ? "none" : "line-through" }}>{run.score}</b>
                  <span style={{ color: tone }}>{label}</span>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="empty-box">
          <span style={{ fontSize: 15, fontWeight: 500 }}>今天还没练这个场景</span>
          <span className="muted" style={{ fontSize: 13 }}>
            打开 KovaaK 打第一局，成绩会自动出现在这里。
          </span>
        </div>
      )}
    </section>
  );
}

// ---- Side column --------------------------------------------------------------

function SuggestionCard({ scenario, styles, bench, onPick }: { scenario: TodayScenarioView; styles: RankStyle[]; bench: string | null; onPick: () => void }) {
  const style = rankStyleAt(styles, scenario.rank.index);
  return (
    <section className="card suggestion-card">
      <span className="mono" style={{ fontSize: 11, letterSpacing: "0.16em", color: "var(--accent)" }}>
        下一步{bench ? ` · ${bench}` : ""}
      </span>
      <span className="display" style={{ fontSize: 18 }}>
        {scenario.name}
      </span>
      <p style={{ margin: 0, fontSize: 13, lineHeight: 1.6, color: "var(--suggestion-ink, #2B4A53)" }}>
        <span style={{ color: style.ink, fontWeight: 600 }}>{scenario.rank.name}</span>
        {scenario.rank.index >= 0 ? <span className="in-rank"> 段内 {fmtPercent(scenario.rank.inRank)}</span> : null}，
        {scenario.runs.length ? "是这个 benchmark 里段位最低的场景。" : "今天还没练，是还没练的场景里段位最低的。"}
        {scenario.subGoal ? ` 小目标：平时到 ${scenario.subGoal.score}。` : ""}
      </p>
      <button className="btn-primary" onClick={onPick}>
        查看这个场景
      </button>
    </section>
  );
}

/** Every run today, newest first; tags use the same normal-range wording as the hero. */
function FeedCard({ view, stylesFor, onSimulate }: { view: TodayView; stylesFor: (benchmarkId: string | undefined) => RankStyle[]; onSimulate?: () => void }) {
  const tag = (run: TodayRunView): { text: string; className: string } => {
    if (!run.counts) return { text: run.suspicious ? "可疑" : "忽略", className: "feed-row__tag is-off" };
    if (run.isPersonalBest) return { text: "★ PB", className: "feed-row__tag is-pb" };
    const scenario = view.scenarios.find((item) => item.name === run.scenarioName && item.benchmarkId === run.benchmarkId);
    const side = scenario ? bandSide(run.score, scenario.usualBand, scenario.usual) : null;
    return { text: side === "above" ? "高于区间" : side === "below" ? "低于区间" : side === "in" ? "正常" : "", className: "feed-row__tag" };
  };
  return (
    <section className="card" style={{ gap: 4, padding: "20px 22px" }}>
      <h3 className="card__title" style={{ marginBottom: 8 }}>
        实时记录
      </h3>
      {view.feed.length ? (
        view.feed.slice(0, 7).map((run) => {
          const info = tag(run);
          return (
            <div key={run.key} className="feed-row">
              <span className="mono faint" style={{ fontSize: 11, width: 38, flex: "none" }}>
                {fmtClock(run.date)}
              </span>
              <span className="feed-row__dot" style={{ background: run.counts ? rankStyleAt(stylesFor(run.benchmarkId), run.rankIndex).ink : "var(--faint)" }} />
              <span className="feed-row__name">{run.scenarioName}</span>
              <span className="mono" style={{ fontSize: 13, color: run.counts ? "var(--text)" : "var(--faint)", textDecoration: run.counts ? "none" : "line-through" }}>
                {run.score}
              </span>
              <span className={info.className}>{info.text}</span>
            </div>
          );
        })
      ) : (
        <span className="small muted">今天还没有导入成绩。</span>
      )}
      {onSimulate ? (
        <button className="plan-simulate" onClick={onSimulate}>
          <span style={{ fontSize: 13, fontWeight: 600, color: "var(--accent)" }}>模拟：在游戏里打完一局</span>
          <span className="muted" style={{ fontSize: 11 }}>
            真实应用里由文件监听自动完成
          </span>
        </button>
      ) : null}
    </section>
  );
}

/** After an automatic import: the score first, then one verdict with the same rules as the hero. */
function RunToast({ toast, view }: { toast: { scenario: string; score: number }; view: TodayView }) {
  const scenario = view.scenarios.find((item) => sameScenario(item.name, toast.scenario));
  const run = scenario?.runs.filter((item) => item.score === toast.score).at(-1);
  let verdict: ReactNode = null;
  if (scenario && run) {
    if (!run.counts) verdict = <span style={{ fontWeight: 500 }}>{run.suspicious ? "可疑，不计入统计" : "不计入统计"}</span>;
    else if (run.isPersonalBest) {
      const before = scenario.runs.filter((item) => item.counts && item.key !== run.key && item.score < run.score);
      const gain = scenario.previousBest !== null ? run.score - Math.max(scenario.previousBest, ...before.map((item) => item.score)) : null;
      verdict = (
        <>
          <Glyph kind="pb" />
          新纪录{gain !== null && gain > 0 ? <span className="is-up"> +{gain}</span> : null}
        </>
      );
    } else {
      const side = bandSide(run.score, scenario.usualBand, scenario.usual);
      const diff = scenario.usual === null ? null : run.score - scenario.usual;
      if (side === "in") verdict = <span style={{ fontWeight: 500 }}>正常波动</span>;
      else if (side && diff !== null)
        verdict = (
          <>
            {SIDE_TEXT[side]} <span className={side === "above" ? "is-up" : "is-down"}>{fmtDelta(diff)} {side === "above" ? "↑" : "↓"}</span>
            {side === "above" && scenario.nextRank ? (
              <span style={{ opacity: 0.7, fontWeight: 500 }}>
                {" "}
                · 离 {scenario.nextRank.name} 的 PB 线还差 {togo(scenario.nextRank.pbGap)}
              </span>
            ) : null}
          </>
        );
    }
  }
  return (
    <div className="ks-toast" role="status">
      <span className="ks-toast__score">{toast.score}</span>
      <span className="ks-toast__text">
        <span className="ks-toast__name">已自动导入 · {scenario?.name ?? toast.scenario}</span>
        {verdict ? <span className="ks-toast__verdict">{verdict}</span> : null}
      </span>
    </div>
  );
}
