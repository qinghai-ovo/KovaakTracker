export const ANNOUNCER_ID = "announcer";

/**
 * Has a screen reader say a message, without moving the focus. App renders the region it listens to once and keeps it: a region
 * that appears together with its text, or leaves with the notice that held it, is often not read.
 */
export function announce(message: string) {
  const region = document.getElementById(ANNOUNCER_ID);
  if (!region || !message) return;
  // Empty it first, so that saying the same thing twice is a change too.
  region.textContent = "";
  window.setTimeout(() => (region.textContent = message), 50);
}
