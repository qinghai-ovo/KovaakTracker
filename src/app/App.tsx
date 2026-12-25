import { useMemo, useRef } from "react";
import { DataScreen } from "../screens/data/DataScreen.tsx";
import { JournalScreen } from "../screens/journal/JournalScreen.tsx";
import { MapScreen } from "../screens/map/MapScreen.tsx";
import { SettingsScreen } from "../screens/settings/SettingsScreen.tsx";
import { TodayScreen } from "../screens/today/TodayScreen.tsx";
import { AppNav } from "./AppNav.tsx";
import { RestoreReportNotice } from "./BackupImport.tsx";
import { DataNotice, SampleDataNotice, StorageWarning } from "./DataNotice.tsx";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { useSnapshot, useTrackerData } from "./data.tsx";
import { useRunNotifications } from "./useRunNotifications.ts";
import { useRoute } from "./router.ts";
import { usePageFocus } from "./usePageFocus.ts";

export function App() {
  const route = useRoute();
  const main = useRef<HTMLElement>(null);
  usePageFocus(main, route.name);
  useRunNotifications(useTrackerData());
  const snapshot = useSnapshot();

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
    <div className={snapshot.preferences.showInRank ? "app" : "app hide-in-rank"}>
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
    </div>
  );
}
