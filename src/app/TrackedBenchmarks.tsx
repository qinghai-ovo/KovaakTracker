import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import type { RankView } from "../domain/screens/shared.ts";
import type { TrackedBenchmark, TrackerSnapshot } from "../data/trackerData.ts";
import { shortBenchmarkName } from "../ui/format.ts";
import { RankPalette } from "../ui/RankBars.tsx";
import { rankStyleAt } from "../ui/rankStyle.ts";
import { announce } from "./announce.ts";
import { useTrackedSummaries, useTrackerData, type TrackedSummary } from "./data.tsx";
import { routeHref } from "./router.ts";
import { useAction } from "./useAction.ts";

function moveItem<T>(items: T[], from: number, to: number): T[] {
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** Pointer travel before a press turns into a drag, so a plain click still selects. */
const DRAG_THRESHOLD = 5;
const AUTO_SCROLL_EDGE_PX = 48;
/** Fastest auto-scroll, in pixels per 16 ms step. */
const MAX_SPEED = 14;

interface Drag {
  id: string;
  pointerId: number;
  startX: number;
  startScroll: number;
  x: number;
  active: boolean;
  minOffset: number;
  maxOffset: number;
}

function dropIndexAt(list: HTMLElement, clientX: number): number {
  const items = [...list.querySelectorAll<HTMLElement>(":scope > .bench-card")];
  const index = items.findIndex((item) => {
    if (item.classList.contains("is-dragging")) return false;
    const rect = item.getBoundingClientRect();
    return clientX < rect.left + rect.width / 2;
  });
  return index < 0 ? items.length : index;
}

/** Dragging uses pointer events rather than HTML5 drag and drop, which the desktop webview reserves for dropping files. */
export function TrackedBenchmarks({ snapshot, activeOverall }: { snapshot: TrackerSnapshot; activeOverall: RankView }) {
  const data = useTrackerData();
  const summaries = useTrackedSummaries(snapshot, activeOverall);
  const listRef = useRef<HTMLUListElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const swallowClick = useRef(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [runSync, syncing, syncMessage] = useAction();
  const syncBenchmark = data.syncBenchmark;
  const tracked = snapshot.tracked;
  const ids = tracked.map((entry) => entry.id);

  const commit = (from: number, to: number) => {
    if (from < 0 || to < 0 || to > tracked.length || from === to || from + 1 === to) return;
    data.reorderTracked(moveItem(ids, from, to > from ? to - 1 : to));
  };

  const update = (next: Drag | null) => {
    dragRef.current = next;
    setDrag(next);
  };

  useEffect(() => {
    if (!drag?.active) return;
    const tick = () => {
      const list = listRef.current;
      const current = dragRef.current;
      if (list && current?.active) {
        const rect = list.getBoundingClientRect();
        const over = current.x < rect.left + AUTO_SCROLL_EDGE_PX ? current.x - (rect.left + AUTO_SCROLL_EDGE_PX) : current.x > rect.right - AUTO_SCROLL_EDGE_PX ? current.x - (rect.right - AUTO_SCROLL_EDGE_PX) : 0;
        if (over !== 0) {
          const before = list.scrollLeft;
          list.scrollLeft += Math.max(-MAX_SPEED, Math.min(MAX_SPEED, over / 2));
          if (list.scrollLeft !== before) {
            setDrag({ ...current });
            setDropIndex(dropIndexAt(list, current.x));
          }
        }
      }
    };
    const timer = window.setInterval(tick, 16);
    return () => window.clearInterval(timer);
  }, [drag?.active]);

  const onPointerDown = (event: PointerEvent<HTMLLIElement>, id: string) => {
    if (tracked.length < 2 || event.button !== 0 || !listRef.current) return;
    const list = listRef.current;
    const item = event.currentTarget.getBoundingClientRect();
    const left = item.left - list.getBoundingClientRect().left + list.scrollLeft;
    update({
      id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startScroll: list.scrollLeft,
      x: event.clientX,
      active: false,
      minOffset: -left,
      maxOffset: list.scrollWidth - (left + item.width),
    });
  };

  const onPointerMove = (event: PointerEvent<HTMLLIElement>) => {
    const current = dragRef.current;
    const list = listRef.current;
    if (!current || !list || event.pointerId !== current.pointerId) return;
    const active = current.active || Math.abs(event.clientX - current.startX) > DRAG_THRESHOLD;
    if (!active) return;
    if (!current.active) event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
    update({ ...current, x: event.clientX, active: true });
    setDropIndex(dropIndexAt(list, event.clientX));
  };

  const finish = (event: PointerEvent<HTMLLIElement>, cancelled: boolean) => {
    const current = dragRef.current;
    if (!current || event.pointerId !== current.pointerId) return;
    if (current.active) {
      swallowClick.current = true;
      window.setTimeout(() => (swallowClick.current = false), 0);
      if (!cancelled && dropIndex !== null) commit(ids.indexOf(current.id), dropIndex);
    }
    update(null);
    setDropIndex(null);
  };

  useEffect(() => {
    if (!drag?.active) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      update(null);
      setDropIndex(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drag?.active]);

  const onKeyDown = (event: KeyboardEvent, index: number) => {
    if (!event.altKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    const target = event.key === "ArrowLeft" ? index - 1 : index + 2;
    if (target < 0 || target > tracked.length) return;
    commit(index, target);
    const { id, benchmark, difficulty } = tracked[index];
    announce(`${shortBenchmarkName(benchmark)} ${difficulty}，第 ${event.key === "ArrowLeft" ? index : index + 2} 个，共 ${tracked.length} 个`);
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-tracked-id="${CSS.escape(id)}"]`)?.focus());
  };

  const sorting = drag?.active ? drag : null;
  const offset = sorting && listRef.current ? Math.max(sorting.minOffset, Math.min(sorting.maxOffset, sorting.x - sorting.startX + (listRef.current.scrollLeft - sorting.startScroll))) : 0;

  return (
    <section className="bench-overview" aria-label="追踪的 benchmark">
      <div className="bench-overview__head">
        <span className="eyebrow">Benchmark · 综合段位</span>
        <span className="small muted">点击切换下方内容{tracked.length > 1 ? " · 拖动或按 Alt+左右方向键排序" : ""}</span>
        <a href={routeHref("settings")} className="small" style={{ fontWeight: 500, marginLeft: "auto" }}>
          管理
        </a>
      </div>
      <ul ref={listRef} className={sorting ? "bench-strip is-sorting" : "bench-strip"} aria-label="追踪的 benchmark，按住拖动排序，或按 Alt+左右方向键">
        {tracked.map((entry, index) => (
          <TrackedItem
            key={entry.id}
            entry={entry}
            summary={summaries.get(entry.id)}
            dragging={sorting?.id === entry.id}
            offset={sorting?.id === entry.id ? offset : 0}
            dropBefore={sorting !== null && dropIndex === index}
            dropAfter={sorting !== null && dropIndex === tracked.length && index === tracked.length - 1}
            canReorder={tracked.length > 1}
            syncing={syncing}
            onSync={syncBenchmark ? () => void runSync(() => syncBenchmark()) : undefined}
            onSelect={() => {
              if (!swallowClick.current) data.selectTracked(entry.id);
            }}
            onKeyDown={(event) => onKeyDown(event, index)}
            onPointerDown={(event) => onPointerDown(event, entry.id)}
            onPointerMove={onPointerMove}
            onPointerUp={(event) => finish(event, false)}
            onPointerCancel={(event) => finish(event, true)}
          />
        ))}
      </ul>
      {syncMessage ? (
        <span className="small" style={{ color: syncMessage.startsWith("出错") ? "var(--negative)" : "var(--accent)" }}>
          {syncMessage}
        </span>
      ) : null}
    </section>
  );
}

interface TrackedItemProps {
  entry: TrackedBenchmark;
  summary: TrackedSummary | undefined;
  dragging: boolean;
  offset: number;
  dropBefore: boolean;
  dropAfter: boolean;
  canReorder: boolean;
  syncing: boolean;
  /** Fetches the thresholds of every followed difficulty; missing when the source can't sync. */
  onSync?: () => void;
  onSelect: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
  onPointerDown: (event: PointerEvent<HTMLLIElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLLIElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLLIElement>) => void;
  onPointerCancel: (event: PointerEvent<HTMLLIElement>) => void;
}

function TrackedItem({ entry, summary, dragging, offset, dropBefore, dropAfter, canReorder, syncing, onSync, onSelect, onKeyDown, ...pointer }: TrackedItemProps) {
  const styles = summary?.styles ?? [];
  const overall = summary?.overall ?? null;
  const ink = overall ? rankStyleAt(styles, overall.index).ink : "var(--faint)";
  const className = ["bench-card", entry.active ? "is-active" : "", dragging ? "is-dragging" : "", dropBefore ? "drop-before" : "", dropAfter ? "drop-after" : ""]
    .filter(Boolean)
    .join(" ");
  const style: CSSProperties | undefined = dragging ? { transform: `translateX(${offset}px)` } : undefined;
  return (
    <li className={className} style={style} {...(canReorder ? pointer : {})}>
      <button
        type="button"
        className="bench-card__body"
        data-tracked-id={entry.id}
        aria-current={entry.active ? "true" : undefined}
        title={`${entry.benchmark} · ${entry.difficulty}`}
        onClick={onSelect}
        onKeyDown={onKeyDown}
      >
        <span className="bench-card__row">
          <span className="bench-card__name">{shortBenchmarkName(entry.benchmark)}</span>
          <span className="small muted">{entry.difficulty}</span>
          {canReorder ? (
            <span className="bench-card__grip" aria-hidden="true" title="拖动调整顺序">
              <svg width="14" height="8" viewBox="0 0 14 8" fill="currentColor">
                <circle cx="2" cy="2" r="1.2" />
                <circle cx="7" cy="2" r="1.2" />
                <circle cx="12" cy="2" r="1.2" />
                <circle cx="2" cy="6" r="1.2" />
                <circle cx="7" cy="6" r="1.2" />
                <circle cx="12" cy="6" r="1.2" />
              </svg>
            </span>
          ) : null}
        </span>
        {styles.length ? <RankPalette styles={styles} currentIndex={overall?.index ?? -1} ringGap={entry.active ? "var(--surface-active)" : "var(--surface)"} /> : null}
        <span className="bench-card__row">
          <span className="small muted">综合段位</span>
          {overall ? (
            <span style={{ display: "flex", alignItems: "baseline", gap: 6, marginLeft: "auto" }}>
              <span style={{ fontSize: 15, fontWeight: 600, color: ink }}>{overall.name}</span>
              <span className="mono muted" style={{ fontSize: 11 }}>
                {overall.index + 1} / {styles.length}
              </span>
            </span>
          ) : onSync ? null : (
            <span className="small faint" style={{ marginLeft: "auto" }}>
              段位线未同步
            </span>
          )}
        </span>
      </button>
      {!overall && onSync ? (
        <button type="button" className="bench-card__sync" aria-disabled={syncing} title="从 EVXL 和 KovaaK 读取场景与段位线" onPointerDown={(event) => event.stopPropagation()} onClick={onSync}>
          {syncing ? (
            "同步中…"
          ) : (
            <>
              段位线未同步 · <span className="bench-card__sync-action">点击同步</span>
            </>
          )}
        </button>
      ) : null}
    </li>
  );
}
