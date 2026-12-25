/** Readable light-theme text colors for the official Viscose rank fills (fills are too light for text). */
const KNOWN_INKS: Record<string, string> = {
  "#c5c3f2": "#5B55C2",
  "#b2cbea": "#3D6A9E",
  "#baf6fc": "#0F7F8C",
  "#7bcaf0": "#1F74A6",
  "#6b94df": "#3A63BF",
  "#5558aa": "#5558AA",
  "#6e3f98": "#6E3F98",
  "#c080e4": "#9446BF",
  "#f5bde8": "#B0408F",
};

export const UNRANKED_FILL = "light-dark(#E3E8F0, #2C374B)";
export const UNRANKED_INK = "light-dark(#5B6577, #9AA6BA)";

/** The dark theme's text, card, and lightest surface (tokens.css), which the dark rank colors are worked out against. */
const DARK_TEXT = "#E9EEF7";
const DARK_SURFACE = "#151C2A";
const DARK_RAISED = "#273246";

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

function mix(from: string, to: string, amount: number): string {
  const target = channels(to);
  return `#${channels(from).map((value, i) => Math.round(value + (target[i] - value) * amount).toString(16).padStart(2, "0")).join("")}`;
}

/** WCAG contrast ratio. */
function contrast(a: string, b: string): number {
  const [low, high] = [a, b]
    .map((hex) => {
      const [r, g, blue] = channels(hex).map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * blue + 0.05;
    })
    .sort((x, y) => x - y);
  return high / low;
}

/** The color, moved toward `to` only as far as it takes to stand out from `against`. */
function readable(hex: string, to: string, against: string, ratio: number): string {
  let amount = 0;
  while (amount < 1 && contrast(mix(hex, to, amount), against) < ratio) amount += 0.05;
  return mix(hex, to, amount);
}

/** Colors for both themes: each is a light-dark() pair of hex colors. */
export interface RankStyle {
  name: string;
  /** The benchmark's own color; the dark theme lightens the ones that would vanish into it. */
  fill: string;
  /** The fill where a score is printed on it: darker in the dark theme, whose text is light. */
  cell: string;
  /** Text and small marks. */
  ink: string;
}

export function rankStyles(rankColors: Record<string, string>): RankStyle[] {
  return Object.entries(rankColors).map(([name, fill]) => ({
    name,
    fill: `light-dark(${fill}, ${readable(fill, "#FFFFFF", DARK_SURFACE, 3)})`,
    cell: `light-dark(${fill}, ${readable(fill, DARK_SURFACE, DARK_TEXT, 4.5)})`,
    ink: `light-dark(${KNOWN_INKS[fill.toLowerCase()] ?? mix(fill, "#121A2B", 0.45)}, ${readable(fill, "#FFFFFF", DARK_RAISED, 5)})`,
  }));
}

export function rankStyleAt(styles: RankStyle[], index: number): RankStyle {
  return index >= 0 && styles[index] ? styles[index] : { name: "未定级", fill: UNRANKED_FILL, cell: UNRANKED_FILL, ink: UNRANKED_INK };
}

/** Every hex color in `color` with an alpha suffix, e.g. track backgrounds. */
export function withAlpha(color: string, alpha: number): string {
  return color.replace(/#[0-9a-f]{6}/gi, (hex) => hex + Math.round(alpha * 255).toString(16).padStart(2, "0"));
}
