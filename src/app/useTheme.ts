import { useLayoutEffect } from "react";
import type { TrackerSnapshot } from "../data/trackerData.ts";

/** Shows the chosen theme; tokens.css turns the attribute into colors, and public/theme.js sets it again on the next start. */
export function useTheme({ loading, source, preferences: { theme } }: TrackerSnapshot) {
  useLayoutEffect(() => {
    // The desktop app does not know the saved theme until it has read its database.
    if (loading) return;
    document.documentElement.dataset.theme = theme;
    if (source === "fixture") return;
    try {
      localStorage.setItem("kovaak-tracker-theme", theme);
    } catch {
      // Storage is full: only the first moment of the next start shows the wrong theme.
    }
  }, [loading, source, theme]);
}
