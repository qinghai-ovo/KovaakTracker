import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { rankSheet, type RankSheetRow, type SheetMetric } from "../../domain/screens/rankSheet.ts";
import { announce } from "../../app/announce.ts";
import type { ScreenInput } from "../../domain/screens/shared.ts";
import type { DailyReviewTableSettings } from "../../domain/types.ts";
import { defaultDailyReviewTableSettings } from "../../services/storage.ts";
import { Segmented, Switch } from "../../ui/Controls.tsx";
import { exportElementAsPng } from "../../ui/exportPng.ts";
import { fmtDelta, fmtPercent, fmtScore, fmtShortDay, shortScenarioName } from "../../ui/format.ts";
import { rankStyleAt, withAlpha, type RankStyle } from "../../ui/rankStyle.ts";

type Look = DailyReviewTableSettings;

const METRIC_GROUPS: Array<{ label: string; options: Array<[SheetMetric, string]> }> = [
  { label: "历史", options: [["pb", "个人最佳"]] },
  { label: "当天", options: [["dayAvg", "当天平均"], ["dayBest", "当天最佳"], ["dayWorst", "当天最差"], ["dayMedian", "当天中位"]] },
  { label: "最近几局", options: [["runs10", "近 10 局平均"], ["runs20", "近 20 局平均"], ["runs30", "近 30 局平均"]] },
  { label: "最近几次训练", options: [["days1", "近 1 次训练"], ["days3", "近 3 次训练"], ["days5", "近 5 次训练"]] },
];
const METRIC_LABEL = Object.fromEntries(METRIC_GROUPS.flatMap((group) => group.options)) as Record<SheetMetric, string>;
const DAY_METRICS: SheetMetric[] = ["dayAvg", "dayBest", "dayWorst", "dayMedian"];

const SAVE_DELAY_MS = 250;

interface RankSheetProps {
  input: ScreenInput;
  styles: RankStyle[];
  benchmarkLabel: string;
  look: Look;
  onLookChange: (look: Look) => void;
}

export function RankSheet({ input, styles, benchmarkLabel, look, onLookChange }: RankSheetProps) {
  const [metric, setMetric] = useState<SheetMetric>("pb");
  const [showLook, setShowLook] = useState(false);
  const [exporting, setExporting] = useState<"idle" | "busy" | "failed">("idle");
  const [draft, setDraft] = useState(look);
  const sheetRef = useRef<HTMLElement>(null);
  const sheet = useMemo(() => rankSheet(input, metric), [input, metric]);

  useEffect(() => setDraft(look), [look]);
  useEffect(() => {
    if (draft === look) return;
    const timer = window.setTimeout(() => onLookChange(draft), SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [draft, look, onLookChange]);

  const edit = (patch: Partial<Look>) => setDraft((current) => ({ ...current, ...patch }));
  const dayMetric = DAY_METRICS.includes(metric);

  async function exportImage() {
    if (!sheetRef.current) return;
    setExporting("busy");
    try {
      await exportElementAsPng(sheetRef.current, `kovaak-rank-sheet-${sheet.day ?? "all"}.png`);
      setExporting("idle");
      announce("图片已导出");
    } catch {
      setExporting("failed");
      announce("导出失败");
      window.setTimeout(() => setExporting("idle"), 2500);
    }
  }

  const className = [
    "card",
    "rank-sheet",
    `is-${draft.density}`,
    `is-progress-${draft.progressStyle}`,
    draft.boldText ? "is-bold" : "",
    draft.textShadow ? "has-shadow" : "",
    draft.shadeCategoryCells ? "shade-category" : "",
    draft.shadeRankCells ? "shade-rank" : "",
    draft.highContrast ? "is-high-contrast" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const style = {
    "--sheet-scale": draft.textSize / 100,
    "--sheet-contrast": `${Math.round(((draft.textContrast - 20) / 80) * 100)}%`,
    "--sheet-skew": `${-Math.min(55, draft.skew) / 2}deg`,
    "--sheet-outer": `${draft.outerRadius}px`,
    "--sheet-inner": `${draft.innerRadius}px`,
  } as CSSProperties;

  return (
    <section ref={sheetRef} className={className} style={style} aria-label="段位表">
      <div className="rank-sheet__head">
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <h2 className="card__title">段位表 · {benchmarkLabel}</h2>
          <span className="small muted">
            按{METRIC_LABEL[metric]}排段位{dayMetric ? `，当天 = ${sheet.day ? fmtShortDay(sheet.day) : "还没有训练日"}（最近一个训练日）` : ""}。
          </span>
        </div>
        <div className="rank-sheet__controls" data-export-ignore="true">
          <label className="rank-sheet__metric">
            <span className="field__label">按什么排</span>
            <select className="select" value={metric} onChange={(event) => setMetric(event.target.value as SheetMetric)}>
              {METRIC_GROUPS.map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.options.map(([value, text]) => (
                    <option key={value} value={value}>
                      {text}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <button type="button" className="btn-secondary" aria-expanded={showLook} onClick={() => setShowLook((open) => !open)}>
            {showLook ? "收起外观" : "外观"}
          </button>
          <button type="button" className="btn-secondary" aria-disabled={exporting === "busy"} onClick={() => void exportImage()}>
            {exporting === "busy" ? "导出中…" : exporting === "failed" ? "导出失败" : "导出图片"}
          </button>
        </div>
      </div>

      {showLook ? <LookPanel look={draft} onEdit={edit} onReset={() => setDraft(defaultDailyReviewTableSettings)} /> : null}

      <div className="rank-sheet__table" role="table" aria-label={`段位表，按${METRIC_LABEL[metric]}`}>
        <div className="rank-sheet__row rank-sheet__row--head" role="row">
          <span role="columnheader">分类</span>
          <span role="columnheader">子分类</span>
          <span role="columnheader">场景</span>
          <span role="columnheader" className="is-num">
            分数
          </span>
          <span role="columnheader">段位</span>
          <span role="columnheader" className="rank-sheet__ranks rank-sheet__ranks--head">
            {sheet.rankNames.map((name, index) => (
              <span key={name} style={{ color: rankStyleAt(styles, index).ink }}>
                {name}
              </span>
            ))}
          </span>
          <span role="columnheader" className="is-num">
            趋势
          </span>
        </div>
        {sheet.rows.map((row, index) => (
          <SheetRow key={row.name} row={row} styles={styles} look={draft} firstOfCategory={index === 0 || sheet.rows[index - 1].category !== row.category} firstOfSub={index === 0 || sheet.rows[index - 1].subcategory !== row.subcategory || sheet.rows[index - 1].category !== row.category} />
        ))}
      </div>
    </section>
  );
}

function SheetRow({ row, styles, look, firstOfCategory, firstOfSub }: { row: RankSheetRow; styles: RankStyle[]; look: Look; firstOfCategory: boolean; firstOfSub: boolean }) {
  const ink = rankStyleAt(styles, row.rank.index).ink;
  const tinted = look.useRankColumnColors ? { color: ink } : undefined;
  const trendClass = row.trend === null || Math.abs(row.trend) < 1 ? "" : row.trend > 0 ? "is-up" : "is-down";
  return (
    <div className={row.score === null ? "rank-sheet__row is-empty" : "rank-sheet__row"} role="row">
      <span role="cell" className="rank-sheet__category">
        {firstOfCategory ? row.category : ""}
      </span>
      <span role="cell" className="rank-sheet__category">
        {firstOfSub ? row.subcategory : ""}
      </span>
      <span role="cell" className="rank-sheet__scenario" title={row.name}>
        <b>{look.simplifyScenarioNames ? shortScenarioName(row.name) : row.name}</b>
        <small>{row.dayRuns ? `当天 ${row.dayRuns} 局` : "当天没打"}</small>
      </span>
      <span role="cell" className="is-num rank-sheet__score" style={tinted}>
        {fmtScore(row.score)}
      </span>
      <span role="cell" className="rank-sheet__rank">
        <b style={{ color: ink }}>{row.rank.name}</b>
        <small>
          {row.score === null ? "—" : row.rank.next?.points != null ? `再 ${fmtScore(row.rank.next.points)} 升 ${row.rank.next.name}` : "已到最高"}
          {look.showProgressPercent && row.rank.index >= 0 && row.rank.next ? ` · ${fmtPercent(row.rank.inRank)}` : ""}
        </small>
      </span>
      <span role="cell" className="rank-sheet__ranks">
        {look.progressStyle === "simple" ? (
          <span className="rank-sheet__bar">
            <span style={{ width: `${row.rank.progress}%`, background: rankStyleAt(styles, row.rank.index).fill }} />
          </span>
        ) : (
          row.thresholds.map((threshold, index) => {
            const rank = rankStyleAt(styles, index);
            return (
              <span key={index} className="rank-sheet__cell" style={look.shadeRankCells ? { background: withAlpha(rank.fill, 0.22) } : undefined} title={`${rank.name} ${threshold}`}>
                <span className="rank-sheet__fill" style={{ width: `${row.fills[index]}%`, background: rank.fill }} />
                <span className="rank-sheet__value">{threshold}</span>
              </span>
            );
          })
        )}
      </span>
      <span role="cell" className={`is-num rank-sheet__trend ${trendClass}`} style={tinted}>
        {row.trend === null ? "—" : Math.abs(row.trend) < 1 ? "稳定" : fmtDelta(row.trend)}
      </span>
    </div>
  );
}

const DENSITIES: Array<{ value: Look["density"]; label: string }> = [
  { value: "ultra", label: "超紧凑" },
  { value: "compact", label: "紧凑" },
  { value: "normal", label: "标准" },
  { value: "wide", label: "宽松" },
];
const PROGRESS: Array<{ value: Look["progressStyle"]; label: string }> = [
  { value: "normal", label: "分段" },
  { value: "simple", label: "连续" },
];
const SLIDERS: Array<{ key: "skew" | "outerRadius" | "innerRadius" | "textSize" | "textContrast"; label: string; min: number; max: number; unit: string }> = [
  { key: "skew", label: "段位格倾斜", min: 0, max: 55, unit: "" },
  { key: "outerRadius", label: "外圆角", min: 0, max: 18, unit: "px" },
  { key: "innerRadius", label: "内圆角", min: 0, max: 12, unit: "px" },
  { key: "textSize", label: "字号", min: 80, max: 125, unit: "%" },
  { key: "textContrast", label: "次要文字对比度", min: 20, max: 100, unit: "%" },
];
const SWITCHES: Array<{ key: "boldText" | "textShadow" | "showProgressPercent" | "shadeCategoryCells" | "shadeRankCells" | "highContrast" | "useRankColumnColors" | "simplifyScenarioNames"; label: string }> = [
  { key: "boldText", label: "粗体" },
  { key: "textShadow", label: "文字阴影" },
  { key: "showProgressPercent", label: "显示段内百分比" },
  { key: "shadeCategoryCells", label: "分类格底色" },
  { key: "shadeRankCells", label: "段位格底色" },
  { key: "highContrast", label: "高对比分隔线" },
  { key: "useRankColumnColors", label: "分数和趋势用段位色" },
  { key: "simplifyScenarioNames", label: "简化场景名" },
];

function LookPanel({ look, onEdit, onReset }: { look: Look; onEdit: (patch: Partial<Look>) => void; onReset: () => void }) {
  return (
    <div className="rank-sheet__look" data-export-ignore="true">
      <LookRow label="密度">
        <Segmented label="密度" options={DENSITIES} value={look.density} onChange={(density) => onEdit({ density })} />
      </LookRow>
      <LookRow label="进度样式">
        <Segmented label="进度样式" options={PROGRESS} value={look.progressStyle} onChange={(progressStyle) => onEdit({ progressStyle })} />
      </LookRow>
      {SLIDERS.map((slider) => (
        <LookRow key={slider.key} label={slider.label}>
          <input type="range" min={slider.min} max={slider.max} value={look[slider.key]} aria-label={slider.label} onChange={(event) => onEdit({ [slider.key]: Number(event.target.value) })} />
          <span className="mono small" style={{ width: 46, textAlign: "right" }}>
            {look[slider.key]}
            {slider.unit}
          </span>
        </LookRow>
      ))}
      <div className="rank-sheet__switches">
        {SWITCHES.map((item) => (
          <label key={item.key} className="rank-sheet__switch">
            <Switch label={item.label} checked={look[item.key]} onChange={(checked) => onEdit({ [item.key]: checked })} />
            <span className="small">{item.label}</span>
          </label>
        ))}
      </div>
      <button type="button" className="btn-link" onClick={onReset} style={{ justifySelf: "start" }}>
        恢复默认
      </button>
    </div>
  );
}

function LookRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rank-sheet__look-row">
      <span className="small muted">{label}</span>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>{children}</div>
    </div>
  );
}
