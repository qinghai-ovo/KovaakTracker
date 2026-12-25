import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

const CONTROLS = "a[href], button, input, select, textarea, [tabindex]";

/**
 * Where the keyboard is in `main`. A new page starts at its heading and gives the window its title. When the focused control
 * goes away (a hidden row, a closed notice), the one after it takes over; the browser would leave the focus on nothing.
 */
export function usePageFocus(main: RefObject<HTMLElement | null>, page: string) {
  const shown = useRef(page);

  useLayoutEffect(() => {
    const heading = main.current?.querySelector("h1");
    if (!heading) return;
    document.title = `${heading.textContent} · Kovaak Tracker`;
    if (shown.current === page) return;
    shown.current = page;
    heading.tabIndex = -1;
    heading.focus();
  }, [main, page]);

  useEffect(() => {
    const root = main.current;
    if (!root) return;
    let neighbours: HTMLElement[] = [];
    const onFocusIn = (event: FocusEvent) => {
      const focused = event.target as HTMLElement;
      const controls = [...root.querySelectorAll<HTMLElement>(CONTROLS)];
      const at = controls.indexOf(focused);
      neighbours = [...controls.slice(at + 1), ...controls.slice(0, Math.max(at, 0)).reverse()];
      // The browser does not scroll to a control that is partly cut off by a strip that scrolls sideways.
      if (focused !== root && focused.matches(":focus-visible")) focused.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    const onFocusOut = (event: FocusEvent) => {
      const left = event.target as HTMLElement;
      // Chromium reports a control that is being removed while it is still in the page, so look again afterwards.
      queueMicrotask(() => {
        if (left.isConnected || document.activeElement !== document.body) return;
        neighbours.find((control) => control.isConnected && control.tabIndex >= 0 && !control.matches(":disabled") && control.checkVisibility())?.focus();
      });
    };
    root.addEventListener("focusin", onFocusIn);
    root.addEventListener("focusout", onFocusOut);
    return () => {
      root.removeEventListener("focusin", onFocusIn);
      root.removeEventListener("focusout", onFocusOut);
    };
  }, [main]);
}
