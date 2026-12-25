import { useMemo, useRef, type MouseEvent } from "react";
import { DataScreen } from "../screens/data/DataScreen.tsx";
import { JournalScreen } from "../screens/journal/JournalScreen.tsx";
import { MapScreen } from "../screens/map/MapScreen.tsx";
import { SettingsScreen } from "../screens/settings/SettingsScreen.tsx";
import { TodayScreen } from "../screens/today/TodayScreen.tsx";
import { ANNOUNCER_ID } from "./announce.ts";
import { AppNav } from "./AppNav.tsx";
import { RestoreReportNotice } from "./BackupImport.tsx";
import { DataNotice, SampleDataNotice, StorageWarning } from "./DataNotice.tsx";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { useSnapshot, useTrackerData } from "./data.tsx";
import { useRunNotifications } from "./useRunNotifications.ts";
import { useTheme } from "./useTheme.ts";
import { useRoute } from "./router.ts";
import { usePageFocus } from "./usePageFocus.ts";

/** aria-disabled is for buttons that turn off under the player's hand: they ignore presses like disabled ones, but keep the focus. */
function ignoreTurnedOff(event: MouseEvent) {
  if (!(event.target as Element).closest('[aria-disabled="true"]')) return;
  event.preventDefault();
  event.stopPropagation();
}

export function App() {
  const route = useRoute();
  const main = useRef<HTMLElement>(null);
  usePageFocus(main, route.name);
  useRunNotifications(useTrackerData());
  const snapshot = useSnapshot();
  useTheme(snapshot);

  const screen = useMemo(() => {
    switch (route.name) {
      case "map":
        return <MapScreen selectedName={route.param} />;
      case "journal":
        return <JournalScreen dayParam={route.param} />;
      case "data":
        return <DataScreen />;
      case "settings":
        return <SettingsScreen />;
      default:
        return <TodayScreen initialScenario={route.param} />;
    }
  }, [route]);

  return (
    <div className={snapshot.preferences.showInRank ? "app" : "app hide-in-rank"} onClickCapture={ignoreTurnedOff}>
      <button type="button" className="btn-primary skip-link" onClick={() => main.current?.focus()}>
        跳到正文
      </button>
      <AppNav active={route.name} snapshot={snapshot} />
      <main ref={main} className="app__main" tabIndex={-1}>
        <SampleDataNotice snapshot={snapshot} />
        <StorageWarning snapshot={snapshot} />
        <RestoreReportNotice snapshot={snapshot} />
        <DataNotice snapshot={snapshot} />
        <ErrorBoundary resetKey={`${route.name}/${route.param ?? ""}`}>{screen}</ErrorBoundary>
      </main>
      <div id={ANNOUNCER_ID} className="visually-hidden" role="status" />
    </div>
  );
}
