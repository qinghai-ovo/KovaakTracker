import { useMemo, useState } from "react";
import { shiftDayKey } from "../../domain/day.ts";
import { currentTrainingWeek, weeklyReviewScreen } from "../../domain/screens/journal.ts";
import { weeklyReviewMarkdown, type WeekRange, type WeeklyCategorySummary } from "../../domain/weeklyReview.ts";
import { announce } from "../../app/announce.ts";
import type { BenchmarkSource } from "../../app/data.tsx";
import { fmtScore, fmtShortDay, shortBenchmarkName } from "../../ui/format.ts";

const CATEGORIES_SHOWN = 5;

const label = (source: BenchmarkSource) => `${shortBenchmarkName(source.benchmark)} · ${source.difficulty}`;
const pct = (value: number) => `${Math.round(value)}%`;
const signedPct = (rounded: number) => (rounded === 0 ? "±0%" : `${rounded > 0 ? "+" : "−"}${Math.abs(rounded)}%`);

export function WeeklyReview({ sources }: { sources: BenchmarkSource[] }) {
  const [range, setRange] = useState<WeekRange>(() => currentTrainingWeek(sources[0].input));
  const [copy, setCopy] = useState<"idle" | "copied" | "fallback">("idle");
  const reviews = useMemo(() => sources.map((source) => ({ source, review: weeklyReviewScreen(source.input, range) })), [sources, range]);
  const multi = sources.length > 1;
  const markdown = reviews.map(({ source, review }) => weeklyReviewMarkdown(review, CATEGORIES_SHOWN, multi ? label(source) : undefined)).join("\n\n");
  const previous = reviews[0].review.previousRange;
  const thisWeek = currentTrainingWeek(sources[0].input);
  const shift = (days: number) => setRange((current) => ({ start: shiftDayKey(current.start, days), end: shiftDayKey(current.end, days) }));

  async function copyMarkdown() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
      await navigator.clipboard.writeText(markdown);
      setCopy("copied");
      announce("已复制");
      window.setTimeout(() => setCopy("idle"), 1800);
    } catch {
      setCopy("fallback");
    }
  }

  return (
    <section className="card weekly-review">
      <div className="weekly-review__head">
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <h2 className="card__title">周复盘</h2>
          <span className="small muted" role="status">
            {fmtShortDay(range.start)} – {fmtShortDay(range.end)}，对比 {fmtShortDay(previous.start)} – {fmtShortDay(previous.end)}。按本周平均段位进度排出最弱的分类。
          </span>
        </div>
        <div className="weekly-review__controls">
          <button type="button" className="journal-daynav__btn" aria-label="上一周" onClick={() => shift(-7)}>
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </button>
          <label className="weekly-review__date">
            <span className="field__label">开始</span>
            <input className="input" type="date" value={range.start} max={range.end} onChange={(event) => event.target.value && setRange((current) => ({ ...current, start: event.target.value }))} />
          </label>
          <label className="weekly-review__date">
            <span className="field__label">结束</span>
            <input className="input" type="date" value={range.end} min={range.start} onChange={(event) => event.target.value && setRange((current) => ({ ...current, end: event.target.value }))} />
          </label>
          <button type="button" className="journal-daynav__btn" aria-label="下一周" onClick={() => shift(7)}>
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>
          <button type="button" className="btn-secondary" aria-disabled={range.start === thisWeek.start && range.end === thisWeek.end} onClick={() => setRange(thisWeek)}>
            回到本周
          </button>
          <button type="button" className="btn-primary" onClick={() => void copyMarkdown()}>
            {copy === "copied" ? "已复制" : "复制 Notion Markdown"}
          </button>
        </div>
      </div>

      {reviews.map(({ source, review }) => (
        <div key={source.id} className="weekly-review__section">
          {multi ? <h3 className="weekly-review__bench">{label(source)}</h3> : null}
          {review.weakCategories.length ? (
            <ol className="weekly-review__list">
              {review.weakCategories.slice(0, CATEGORIES_SHOWN).map((category, index) => (
                <CategoryRow key={category.key} category={category} index={index} />
              ))}
            </ol>
          ) : (
            <div className="empty-box" style={{ minHeight: 96 }}>
              <span style={{ fontSize: 14, fontWeight: 500 }}>这段时间没有这个 benchmark 的有效成绩</span>
              <span className="muted" style={{ fontSize: 13 }}>
                换一周看看，或者打几局之后再回来。
              </span>
            </div>
          )}
          {review.weakCategories.length > CATEGORIES_SHOWN ? (
            <span className="small muted">另有 {review.weakCategories.length - CATEGORIES_SHOWN} 个分类本周有成绩，表现比上面这些好。</span>
          ) : null}
        </div>
      ))}

      {copy === "fallback" ? (
        <label className="field">
          <span className="field__label">没法直接复制，请手动复制下面的 Markdown</span>
          <textarea className="textarea" autoFocus readOnly rows={8} value={markdown} onFocus={(event) => event.currentTarget.select()} />
        </label>
      ) : null}
    </section>
  );
}

function CategoryRow({ category, index }: { category: WeeklyCategorySummary; index: number }) {
  const deltaClass = category.delta === null ? "" : category.delta >= 0.5 ? "is-up" : category.delta <= -0.5 ? "is-down" : "";
  return (
    <li className="weekly-review__row">
      <span className="weekly-review__index mono">{index + 1}</span>
      <div className="weekly-review__main">
        <div className="weekly-review__title">
          <strong>{category.label}</strong>
          <span className="small muted">
            {category.trainedScenarioCount} / {category.scenarioCount} 个场景本周有成绩
          </span>
        </div>
        <div className="weekly-review__chips">
          {category.weakScenarios.map((scenario) => (
            <span key={scenario.scenarioName} className="weekly-review__chip" title={`${scenario.scenarioName}：均分 ${fmtScore(scenario.avgScore)}`}>
              {scenario.scenarioName} · <span className="mono">{fmtScore(scenario.avgScore)}</span> · {scenario.rankName} {pct(scenario.progress)}
            </span>
          ))}
        </div>
      </div>
      <div className="weekly-review__metrics">
        <Metric label="本周" value={pct(category.currentProgressAvg)} />
        <Metric label="上周" value={category.previousProgressAvg === null ? "—" : pct(category.previousProgressAvg)} />
        <Metric
          label="变化"
          value={category.delta === null ? "—" : signedPct(Math.round(category.delta))}
          className={deltaClass}
        />
      </div>
    </li>
  );
}

function Metric({ label: text, value, className = "" }: { label: string; value: string; className?: string }) {
  return (
    <span className={`weekly-review__metric ${className}`}>
      <span className="small muted">{text}</span>
      <b className="mono">{value}</b>
    </span>
  );
}
