import { shortBenchmarkName } from "../ui/format.ts";
import type { BenchmarkSource } from "./data.tsx";

interface BenchmarkFilterProps {
  sources: BenchmarkSource[];
  value: string;
  onChange: (value: string) => void;
  counts?: Map<string, number>;
  total?: number;
  countLabel?: string;
}

export function BenchmarkFilter({ sources, value, onChange, counts, total, countLabel = "局" }: BenchmarkFilterProps) {
  if (sources.length < 2) return null;
  const shown = sources.some((source) => source.id === value) ? value : "all";
  return (
    <div className="bench-filter" role="group" aria-label="按 benchmark 筛选">
      <button type="button" className="chip" aria-pressed={shown === "all"} onClick={() => onChange("all")}>
        全部
        {total !== undefined ? <span className="bench-filter__count">{total}</span> : null}
      </button>
      {sources.map((source) => {
        const count = counts?.get(source.id) ?? null;
        return (
          <button
            key={source.id}
            type="button"
            className="chip"
            aria-pressed={shown === source.id}
            title={`${source.benchmark} · ${source.difficulty}${count !== null ? ` · ${count} ${countLabel}` : ""}`}
            onClick={() => onChange(source.id)}
          >
            {shortBenchmarkName(source.benchmark)} · {source.difficulty}
            {count !== null ? <span className="bench-filter__count">{count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
