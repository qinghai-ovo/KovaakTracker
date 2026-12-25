// Shows the last chosen theme before the first paint; the app applies the saved one once it has loaded (src/app/useTheme.ts).
// A file of its own because the desktop app's CSP allows no inline script.
document.documentElement.dataset.theme = localStorage.getItem("kovaak-tracker-theme") ?? "light";
