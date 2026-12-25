# Kovaak Tracker

A Windows app that tracks your scores, ranks, and training in the Viscose Benchmarks for KovaaK's. It reads the stats files that KovaaK's saves on your PC and keeps your data there. It goes online only to fetch the benchmark's scenarios and rank thresholds.

The app is in Chinese. This page gives the Chinese labels next to their meaning.

## What it does

- **今天 (today)** compares today's runs with your usual average and your personal bests.
- **总览 (overview)** shows your rank in every scenario, your overall rank, the scenarios closest to a rank-up, and score trends. You can save the rank table as an image.
- **训练日志 (training log)** shows each day's scenarios, training time, and setup. You can add notes there. A weekly review compares the week with the one before.
- **数据 (data)** lists every run. You can ignore or restore a run, add one by hand, and export or import a backup.
- You can follow several difficulties (Easier, Medium, Hard, Expert) at the same time.
- After a run in KovaaK's, a Windows notification shows the score, a new personal best, and the rank you reached.

## Install

You need 64-bit Windows. The installer doesn't ask for administrator rights. It downloads Microsoft's WebView2 if your PC doesn't have it. Windows 11 includes WebView2.

1. Download `Kovaak Tracker_<version>_x64-setup.exe` from the [Releases page](https://github.com/qinghai-ovo/KovaakTracker/releases).
2. Run it. The installer is not signed, so Windows SmartScreen may warn you. If you downloaded it from the Releases page above, select **More info**, then **Run anyway**.

There is no release yet. Until the first one appears on that page, [build the installer yourself](#build-the-installer).

## Start

1. Open Kovaak Tracker and select **同步段位线** (sync rank thresholds).
2. Select **选择 stats 文件夹** (choose the stats folder) and pick the folder where KovaaK's saves its stats. In a default Steam installation it is `C:\Program Files (x86)\Steam\steamapps\common\FPSAimTrainer\FPSAimTrainer\stats`. The app reads these files and never changes them.
3. Play. Each run appears in the app about half a second after KovaaK's saves it.

To look around first, select **先看示例数据** (look at sample data).

If you close the window, the app stays in the system tray and keeps importing runs. Click the tray icon to open the window again. The icon's menu can also pause the import (**暂停监听**) and quit the app (**退出**).

### Move over from the browser version

1. In the browser version, open **数据** and select **导出备份** (export a backup).
2. In the desktop app, select **导入浏览器版备份** (import a browser backup) in the notice on the first start, or **导入备份** on the **数据** page.

Runs, ignored runs, manual runs, notes, settings, and followed difficulties come along. The app then shows the backup's counts next to what it now holds.

## Your data

The app keeps everything in one SQLite database, `%APPDATA%\io.github.qinghaiovo.kovaaktracker\tracker.db`. Before a backup import replaces anything, the app copies the database to the `backups` folder next to it and keeps the newest five copies.

## Development

The page is TypeScript and React 19, built with Vite. The desktop shell is Tauri 2 (Rust). The charts are plain SVG, without a chart library.

You need Node.js 24. The desktop app also needs Rust 1.90 or later (stable, MSVC) and the Visual Studio C++ build tools. Run `npm ci` once before the other commands.

### Build the installer

```powershell
git clone https://github.com/qinghai-ovo/KovaakTracker.git
cd KovaakTracker
npm ci
npm run tauri build
```

The installer is then in `src-tauri\target\release\bundle\nsis\`.

### Run the desktop app

```powershell
npm run tauri dev
```

To try a build without touching your own data, set `KOVAAK_TRACKER_DATA_DIR` to another folder first. Notifications from a build that you run from the project appear to come from Windows PowerShell. The installed app shows its own name.

### Run in a browser

```powershell
npm run dev
```

Open [http://127.0.0.1:5173/](http://127.0.0.1:5173/) in Chrome or Edge. Other browsers can't read the stats folder, only CSV files that you pick. For sample data, open [http://127.0.0.1:5173/?demo](http://127.0.0.1:5173/?demo). The browser version checks the folder every 15 seconds while the page is open.

`start-desktop.bat` and `start-dev.bat` do the same with a portable Node in `.tools\node`, which is not in the repository.

### Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the Vite development server. |
| `npm run typecheck` | Check TypeScript types in the app and the tests. |
| `npm test` | Run the unit tests in `tests/`. |
| `npm run check:fallback` | Check the bundled benchmark metadata. |
| `npm run check:csv-parity -- "<stats folder>"` | Check that the desktop importer (Rust) reads a stats folder exactly like the browser version. Needs Rust. |
| `npm run build` | Build the page into `dist/`. |
| `npm run tauri dev` | Run the desktop app in development mode. |
| `npm run tauri build` | Build the desktop app and its Windows installer. |

In `src-tauri/`, CI also runs `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, and `cargo test`.

### Layout

- `app.html`: page entry, for both the browser and the desktop app. `index.html` redirects to it.
- `src/app/`: app shell, navigation, first-run notice, notifications, and backup import.
- `src/screens/`: the today, overview, training log, data, and settings pages, with the trend chart in `map/`.
- `src/ui/`: shared controls, rank bars, styles, and PNG export.
- `src/domain/`: scenario matching, metrics, ranks, reviews, and what each page shows (`screens/`).
- `src/data/`: the tracker's state and every change to it (`trackerState.ts`), and the sources that load and save it: browser (`browserData.ts`), desktop (`tauriData.ts`), and sample data (`fixtureData.ts`). Also the threshold sync and the bundled benchmark metadata.
- `src/services/`: CSV parsing, benchmark requests, and the saved format of the browser version.
- `src-tauri/`: desktop shell (Rust): SQLite database, stats folder watcher and importer, and tray icon.
- `tests/`: unit tests.
- `scripts/`: the checks behind `check:fallback` and `check:csv-parity`.

### Storage

The desktop app keeps everything in SQLite. The browser version keeps imported runs and the handle of the stats folder in IndexedDB, and everything else in localStorage.

## Data sources

- [EVXL](https://evxl.app/): list of benchmarks and rank colors.
- [KovaaK's](https://kovaaks.com/): scenarios, their categories, and rank thresholds.
- Local KovaaK's stats CSV files: scores, times, and setup.
