import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { csvSetup, daySetupValue, filterTimeline, journalScreen, type HeatCell, type JournalBlock, type SetupSource } from "../../domain/screens/journal.ts";
import type { SetupProfile } from "../../domain/types.ts";
import type { MoodKey, TrackerSnapshot } from "../../data/trackerData.ts";
import { BenchmarkFilter } from "../../app/BenchmarkFilter.tsx";
import { Segmented, TextField } from "../../ui/Controls.tsx";
import { WeeklyReview } from "./WeeklyReview.tsx";
import { combinedInput, filterSources, stylesByScenario, useBenchmarkSources, useSnapshot, useTrackerData } from "../../app/data.tsx";
import { navigate } from "../../app/router.ts";
import { fmtClock, fmtDayHeader, fmtScore } from "../../ui/format.ts";
import { rankStyleAt, type RankStyle } from "../../ui/rankStyle.ts";
import "./journal.css";

const MOODS: Array<[MoodKey, string, string[]]> = [
  ["sleep", "睡眠", ["好", "一般", "差"]],
  ["energy", "精力", ["充沛", "一般", "疲劳"]],
  ["warmup", "热身", ["充分", "简单", "没有"]],
];

const SETUP_FIELDS: Array<[keyof SetupProfile, string]> = [
  ["mouse", "鼠标"],
  ["mousepad", "鼠标垫"],
  ["sensitivity", "灵敏度"],
  ["dpi", "DPI"],
  ["fov", "FOV"],
  ["notes", "备注"],
];

const SETUP_SOURCES: Record<SetupSource, string> = { day: "单日覆盖", csv: "读自 CSV", default: "默认配置" };

const MODES: Array<{ value: "day" | "week"; label: string }> = [
  { value: "day", label: "按天" },
  { value: "week", label: "按周" },
];

/** With more scenarios than this, a list to pick from replaces the buttons: they would push the timeline off a phone's screen. */
const MAX_SCENARIO_BUTTONS = 6;

const HEAT = ["var(--heat-0)", "var(--heat-1)", "var(--heat-2)", "var(--heat-3)", "var(--heat-4)"];

function heatColor(minutes: number): string {
  if (!minutes) return HEAT[0];
  if (minutes < 30) return HEAT[1];
  if (minutes < 50) return HEAT[2];
  if (minutes < 70) return HEAT[3];
  return HEAT[4];
}

export function JournalScreen({ dayParam }: { dayParam: string | null }) {
  const data = useTrackerData();
  const snapshot = useSnapshot();
  const sources = useBenchmarkSources(snapshot);
  const [filter, setFilter] = useState("all");
  const [mode, setMode] = useState<"day" | "week">("day");
  const [scenario, setScenario] = useState<string | null>(null);
  const shownSources = useMemo(() => filterSources(sources, filter), [sources, filter]);
  const input = useMemo(() => combinedInput(snapshot, shownSources), [snapshot, shownSources]);
  const stylesByName = useMemo(() => stylesByScenario(shownSources), [shownSources]);
  const view = useMemo(() => journalScreen({ ...input, dayKey: dayParam }), [input, dayParam]);
  const entry = snapshot.days[view.selectedDay] ?? { mood: {}, note: "", setup: {} };
  const previousDay = [...view.trainingDays].reverse().find((day) => day < view.selectedDay) ?? null;
  const nextDay = view.trainingDays.find((day) => day > view.selectedDay) ?? (view.selectedDay < view.today ? view.today : null);
  const timeline = filterTimeline(view.blocks, scenario);

  return (
    <>
      <header className="page-header">
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <span className="page-header__date">
            连续训练 {view.streak} 天 · 最近 30 天练了 {view.trainedLast30} 天
          </span>
          <h1 className="page-title page-title--cjk">训练日志</h1>
        </div>
        <div className="journal-headtools">
          <Segmented label="日志粒度" options={MODES} value={mode} onChange={setMode} />
          {mode === "day" ? (
        <div className="journal-daynav">
          <button type="button" className="journal-daynav__btn" aria-label="上一个训练日" aria-disabled={!previousDay} onClick={() => previousDay && navigate("journal", previousDay)}>
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </button>
          <span role="status" style={{ fontSize: 15, fontWeight: 600, minWidth: 120, textAlign: "center" }}>{fmtDayHeader(view.selectedDay)}</span>
          <button type="button" className="journal-daynav__btn" aria-label="下一个训练日" aria-disabled={!nextDay} onClick={() => nextDay && navigate("journal", nextDay)}>
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>
        </div>
          ) : null}
        </div>
      </header>

      <BenchmarkFilter sources={sources} value={filter} onChange={setFilter} />

      {mode === "week" ? (
        <WeeklyReview sources={shownSources} />
      ) : (
        <>
      <Heatmap weeks={view.weeks} selected={view.selectedDay} />

      <div className="journal-layout">
        <section className="card journal-timeline">
          <div className="card__head">
            <h2 className="card__title">当天经过</h2>
            <ScenarioFilter scenarios={timeline.scenarios} value={timeline.shown} onChange={setScenario} />
          </div>
          {view.blocks.length ? (
            <ol className="timeline">
              {timeline.shown === null ? <TimelineMarker time={view.firstRunAt} title="开始训练" meta="检测到第一个成绩文件" /> : null}
              {timeline.blocks.map((block, index) => (
                <TimelineBlock key={`${index}-${block.scenarioName}-${block.start}`} block={block} styles={stylesByName.get(block.scenarioName) ?? sources[0].styles} />
              ))}
              {timeline.shown === null ? <TimelineMarker time={view.lastRunAt} title="结束" meta={`共 ${view.totals.minutes} 分钟`} /> : null}
            </ol>
          ) : (
            <div className="empty-box">
              <span style={{ fontSize: 15, fontWeight: 500 }}>这一天没有训练记录</span>
              <span className="muted" style={{ fontSize: 13 }}>
                在上方日历里点一个有颜色的日子查看。
              </span>
            </div>
          )}
        </section>

        <aside className="journal-aside">
          {timeline.shown !== null ? <span className="small muted">以下是全天合计，不随场景筛选变化</span> : null}
          <div className="journal-totals">
            <JournalTotal
              label="训练时长"
              value={`${view.totals.minutes} 分`}
              sub={view.totals.minutesDelta === null ? "这是第一个训练日" : `比上个训练日 ${view.totals.minutesDelta >= 0 ? "+" : "−"}${Math.abs(view.totals.minutesDelta)} 分钟`}
            />
            <JournalTotal label="有效局数" value={String(view.totals.countedRuns)} sub={view.totals.ignoredRuns ? `另有 ${view.totals.ignoredRuns} 局被忽略` : "没有被忽略的局"} />
            <JournalTotal label="练过的场景" value={String(view.totals.scenarios)} sub=" " />
            <JournalTotal label="新纪录" value={String(view.totals.newPersonalBests.length)} sub={view.totals.newPersonalBests.join(" · ") || "没有"} accent={view.totals.newPersonalBests.length > 0} />
          </div>

          <section className="card" style={{ gap: 14, padding: "20px 22px" }}>
            <h2 className="card__title">状态</h2>
            {MOODS.map(([key, label, options]) => (
              <div key={key} className="journal-mood" role="group" aria-label={label}>
                <span className="small muted" style={{ width: 36 }}>
                  {label}
                </span>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  {options.map((option) => {
                    const on = entry.mood[key] === option;
                    return (
                      <button key={option} type="button" className="chip" aria-pressed={on} onClick={() => data.updateDay(view.selectedDay, { mood: { [key]: on ? undefined : option } })}>
                        {option}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <label className="field" style={{ marginTop: 4 }}>
              <span className="field__label">笔记</span>
              <textarea className="textarea" rows={4} placeholder="今天感觉如何？哪里卡住了？" value={entry.note} onChange={(event) => data.updateDay(view.selectedDay, { note: event.target.value })} />
            </label>
          </section>

          <SetupCard key={view.selectedDay} snapshot={snapshot} dayKey={view.selectedDay} entered={entry.setup} onChange={(setup) => data.updateDay(view.selectedDay, { setup })} />
        </aside>
      </div>
        </>
      )}
    </>
  );
}

/** Days an arrow key moves by: a column is a week. */
const ARROW_DAYS: Record<string, number> = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 };

function Heatmap({ weeks, selected }: { weeks: HeatCell[][]; selected: string }) {
  const scroller = useRef<HTMLDivElement>(null);
  // Tab stops at one day only, the arrow keys go to the others.
  const [cursor, setCursor] = useState(selected);
  useEffect(() => setCursor(selected), [selected]);
  const days = weeks.flat().filter((cell) => cell.minutes !== null).map((cell) => cell.dayKey);
  const tabStop = days.includes(cursor) ? cursor : days.at(-1);
  const onKeyDown = (event: KeyboardEvent) => {
    const step = ARROW_DAYS[event.key];
    if (!step || event.altKey) return;
    event.preventDefault();
    const buttons = [...scroller.current!.querySelectorAll<HTMLElement>("button:enabled")];
    buttons[buttons.indexOf(event.target as HTMLElement) + step]?.focus();
  };
  // On narrow screens the calendar scrolls; start at the most recent weeks.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, []);
  let previousMonth = "";
  return (
    <section className="card journal-heatmap" aria-label={`最近 ${weeks.length} 周训练日历，按方向键选日子`}>
      <div className="heatmap" ref={scroller} onKeyDown={onKeyDown}>
        <div className="heatmap__days" aria-hidden="true">
          {["一", "", "三", "", "五", "", "日"].map((label, index) => (
            <span key={index}>{label}</span>
          ))}
        </div>
        {weeks.map((week) => {
          const month = String(Number(week[0].dayKey.slice(5, 7)));
          const showMonth = month !== previousMonth;
          previousMonth = month;
          return (
            <div key={week[0].dayKey} className="heatmap__week">
              <span className="heatmap__month">{showMonth ? `${month}月` : " "}</span>
              {week.map((cell) => (
                <button
                  key={cell.dayKey}
                  type="button"
                  className={cell.dayKey === selected ? "heatmap__cell is-selected" : "heatmap__cell"}
                  disabled={cell.minutes === null}
                  tabIndex={cell.dayKey === tabStop ? 0 : -1}
                  aria-pressed={cell.dayKey === selected}
                  style={{ background: cell.minutes === null ? "transparent" : heatColor(cell.minutes) }}
                  aria-label={`${fmtDayHeader(cell.dayKey)}，${cell.minutes === null ? "未到" : cell.minutes ? `训练 ${cell.minutes} 分钟` : "没有训练"}`}
                  onClick={() => navigate("journal", cell.dayKey)}
                  onFocus={() => setCursor(cell.dayKey)}
                />
              ))}
            </div>
          );
        })}
      </div>
      <div className="heatmap__legend small muted">
        <span>少</span>
        {HEAT.map((color) => (
          <span key={color} className="heatmap__swatch" style={{ background: color }} />
        ))}
        <span>多 · 训练分钟</span>
      </div>
    </section>
  );
}

function ScenarioFilter({ scenarios, value, onChange }: { scenarios: string[]; value: string | null; onChange: (value: string | null) => void }) {
  if (scenarios.length < 2) return null;
  if (scenarios.length > MAX_SCENARIO_BUTTONS) {
    return (
      <select className="select journal-scenario-select" aria-label="按场景筛选" value={value ?? ""} onChange={(event) => onChange(event.target.value || null)}>
        <option value="">全部（{scenarios.length} 个场景）</option>
        {scenarios.map((name) => (
          <option key={name}>{name}</option>
        ))}
      </select>
    );
  }
  return (
    <div className="bench-filter" role="group" aria-label="按场景筛选">
      {[null, ...scenarios].map((name) => (
        <button key={name} type="button" className="chip" aria-pressed={name === value} onClick={() => onChange(name)}>
          {name ?? "全部"}
        </button>
      ))}
    </div>
  );
}

function TimelineMarker({ time, title, meta }: { time: string | null; title: string; meta: string }) {
  return (
    <li className="timeline__item">
      <span className="timeline__time mono">{time ? fmtClock(time) : ""}</span>
      <span className="timeline__dot timeline__dot--marker" />
      <div className="timeline__body">
        <span style={{ fontSize: 14, fontWeight: 500 }}>{title}</span>
        <span className="small muted">{meta}</span>
      </div>
    </li>
  );
}

function TimelineBlock({ block, styles }: { block: JournalBlock; styles: RankStyle[] }) {
  const { ink: color, name: rankName } = rankStyleAt(styles, block.rankIndex);
  return (
    <li className="timeline__item">
      <span className="timeline__time mono">{fmtClock(block.start)}</span>
      <span className="timeline__dot" role="img" aria-label={rankName} title={rankName} style={{ background: color, borderColor: color }} />
      <div className="timeline__body">
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", gap: "4px 10px" }}>
          <span style={{ fontSize: 14, fontWeight: 600 }}>{block.scenarioName}</span>
          <span className="small muted">
            {block.category} · {block.countedRuns} 局 · 均分 {fmtScore(block.average)}
          </span>
          {block.personalBestGain !== null ? <span className="tag tag--pb">PB +{fmtScore(block.personalBestGain)}</span> : null}
          {block.suspiciousIgnored ? <span className="tag">{block.suspiciousIgnored} 局可疑 · 已忽略</span> : null}
          {block.restartedRuns ? <span className="tag">{block.restartedRuns} 局中途重开 · 已忽略</span> : null}
        </div>
        <div className="timeline__scores mono">
          {block.runs.map((run, index) => (
            <span
              key={`${run.date}-${index}`}
              style={{
                color: !run.counts ? "var(--faint)" : run.isBlockBest ? color : "var(--text-2)",
                fontWeight: run.isBlockBest ? 600 : 400,
                textDecoration: run.counts ? "none" : "line-through",
              }}
            >
              {run.score}
              {run.counts ? null : <span className="visually-hidden">（不计入）</span>}
            </span>
          ))}
        </div>
      </div>
    </li>
  );
}

function JournalTotal({ label, value, sub, accent = false }: { label: string; value: string; sub: string; accent?: boolean }) {
  return (
    <div className="journal-total">
      <span className="small muted">{label}</span>
      <span className="display" style={{ fontSize: 22 }}>
        {value}
      </span>
      <span className="small" style={{ color: accent ? "var(--accent)" : "var(--muted)" }}>
        {sub}
      </span>
    </div>
  );
}

interface SetupCardProps {
  snapshot: TrackerSnapshot;
  dayKey: string;
  /** What the player filled in for this day. */
  entered: Partial<SetupProfile>;
  onChange: (entered: Partial<SetupProfile>) => void;
}

function SetupCard({ snapshot, dayKey, entered, onChange }: SetupCardProps) {
  const [editing, setEditing] = useState(false);
  const { records, setup: defaults } = snapshot;
  const { dayStartHour } = snapshot.settings;
  const csv = useMemo(() => csvSetup(records, dayKey, dayStartHour), [records, dayKey, dayStartHour]);
  const shown = SETUP_FIELDS.map(([key, label]) => ({ key, label, ...daySetupValue(key, entered, csv, defaults) })).filter((field) => field.value);
  const different = shown.filter((field) => field.differs).map((field) => field.label);
  const set = (key: keyof SetupProfile, value: string) => onChange({ ...entered, [key]: value });
  return (
    <section className="card" style={{ gap: 12, padding: "20px 22px" }}>
      <div className="card__head">
        <h2 className="card__title">设备设置</h2>
        <button type="button" className="btn-link" aria-expanded={editing} onClick={() => setEditing(!editing)}>
          {editing ? "完成" : "修改这一天"}
        </button>
      </div>
      {editing ? (
        <>
          <span className="small muted">只填这一天和平时不同的。留空的项用成绩文件里的值，文件里没有就用默认配置。</span>
          <div className="journal-setup__fields">
            {SETUP_FIELDS.map(([key, label]) => {
              const placeholder = daySetupValue(key, {}, csv, defaults).value;
              return key === "notes" ? (
                <label key={key} className="field" style={{ gridColumn: "1 / -1" }}>
                  <span className="field__label">{label}</span>
                  <textarea className="textarea" rows={2} value={entered.notes ?? ""} placeholder={placeholder} onChange={(event) => set(key, event.target.value)} />
                </label>
              ) : (
                <TextField key={key} label={label} value={entered[key] ?? ""} placeholder={placeholder} onChange={(value) => set(key, value)} />
              );
            })}
          </div>
          <button type="button" className="btn-secondary" aria-disabled={!Object.keys(entered).length} onClick={() => onChange({})}>
            清除单日覆盖
          </button>
        </>
      ) : (
        <ul className="journal-setup">
          {shown.map((field) => (
            <li key={field.key} className="journal-setup__row">
              <span className="small muted">{field.label}</span>
              <span className="journal-setup__value">{field.value}</span>
              <span className="small" style={{ color: field.source === "day" ? "var(--accent)" : "var(--muted)" }}>
                {SETUP_SOURCES[field.source]}
              </span>
            </li>
          ))}
        </ul>
      )}
      <span className="small" style={{ color: different.length ? "var(--negative)" : "var(--muted)" }}>
        {different.length
          ? `和默认设置不同：${different.join("、")}`
          : shown.some((field) => field.source !== "default")
            ? "与默认设置一致"
            : shown.length
              ? "这一天的成绩文件里没有设备信息，显示的是默认配置"
              : "这一天的成绩文件里没有设备信息，默认配置也还没填"}
      </span>
    </section>
  );
}
