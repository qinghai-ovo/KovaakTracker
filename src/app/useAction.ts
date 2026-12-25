import { useCallback, useState } from "react";
import { announce } from "./announce.ts";

/** Runs an async action with a busy flag and keeps its last status message (or error), which screen readers also hear. */
export function useAction(): [run: (action: () => Promise<string>) => Promise<void>, busy: boolean, message: string | null] {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const run = useCallback(async (action: () => Promise<string>) => {
    const report = (text: string) => {
      setMessage(text);
      announce(text);
    };
    setBusy(true);
    try {
      report(await action());
    } catch (error) {
      report(`出错了：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  }, []);
  return [run, busy, message];
}
