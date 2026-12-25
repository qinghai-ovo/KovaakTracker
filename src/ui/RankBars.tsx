import type { CSSProperties } from "react";
import { rankSegmentFill } from "../domain/rank.ts";
import { UNRANKED_FILL, withAlpha, type RankStyle } from "./rankStyle.ts";

interface RankLadderProps {
  thresholds: number[];
  styles: RankStyle[];
  /** Score the segments are filled to (the personal best). */
  score: number | null;
  /** Ladder position (0..100) of the hollow stable marker. */
  stableProgress?: number | null;
  /** Highest rank reached (the PB rank); its segment is drawn taller with a ring. -1 or omitted: none. */
  currentIndex?: number;
}

/** The rank bar, filled to the PB, with an optional hollow stable marker. */
export function RankLadder({ thresholds, styles, score, stableProgress, currentIndex = -1 }: RankLadderProps) {
  return (
    <span className="rank-ladder">
      {thresholds.map((threshold, index) => {
        const style = styles[index];
        const fill = score === null ? 0 : rankSegmentFill(score, thresholds, index);
        return (
          <span
            key={`${index}-${threshold}`}
            className={index === currentIndex ? "rank-ladder__seg is-current" : "rank-ladder__seg"}
            title={index === currentIndex ? `最高段位：${style?.name ?? ""}` : undefined}
            style={{ background: withAlpha(style?.fill ?? UNRANKED_FILL, 0.25), "--ring": style?.ink ?? "var(--muted)" } as CSSProperties}
          >
            <span className="rank-ladder__fill" style={{ width: `${fill}%`, background: style?.fill }} />
          </span>
        );
      })}
      {stableProgress !== null && stableProgress !== undefined ? (
        <span className="rank-ladder__stable" title="稳定水平" style={{ left: `${stableProgress}%` }} />
      ) : null}
    </span>
  );
}

interface RankPaletteProps {
  styles: RankStyle[];
  /** Current rank: drawn taller with a ring; lower ranks solid, higher ranks faded. */
  currentIndex: number;
  /** Background color the highlight ring separates from. */
  ringGap?: string;
}

export function RankPalette({ styles, currentIndex, ringGap = "var(--surface)" }: RankPaletteProps) {
  return (
    <span className="rank-palette" aria-hidden="true">
      {styles.map((style, index) => (
        <span
          key={style.name}
          className={index === currentIndex ? "rank-palette__item is-current" : "rank-palette__item"}
          style={{
            background: index <= currentIndex ? style.fill : withAlpha(style.fill, 0.35),
            boxShadow: index === currentIndex ? `0 0 0 2px ${ringGap}, 0 0 0 3.5px ${style.ink}` : "none",
          }}
        />
      ))}
    </span>
  );
}

export function LegendDot({ color, hollow = false }: { color: string; hollow?: boolean }) {
  return <span className={hollow ? "legend-dot legend-dot--hollow" : "legend-dot"} style={hollow ? { borderColor: color } : { background: color }} />;
}
