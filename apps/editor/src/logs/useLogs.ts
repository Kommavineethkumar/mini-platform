// "Read a log file" (Labs, `labsLogView`) in the Editor: which tabs show as a log, and the logs that are open. With the switch off
// nothing here reads anything, and a log is a file like any other. The view itself loads with the first log shown.
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import { useLabSwitch } from "../labSwitch";
import { isLogName, mayBeLog } from "./names";

/** A place for an open log (`LogSession`), filled by the view, which loads with the first one shown. */
export interface LogKeep { current: { close(): void } | null }

/** Logs kept read while their tabs are open. Each holds up to 48 MB of text and 13 bytes a line. */
const KEPT = 3;
interface LogTab { path: string; name: string; kind: string; draft?: boolean; unavailable?: boolean }

export function useLogs() {
  const lab = useLabSwitch("labsLogView");
  const sessions = useMemo(() => new Map<string, LogKeep>(), []);
  /** Tabs whose lines say they are a log though their name does not. */
  const [found, setFound] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  /** The view chosen for a tab, where it was: true for the log, false for the text. */
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const end = useCallback((path: string) => { sessions.get(path)?.current?.close(); sessions.delete(path); }, [sessions]);
  const clear = useCallback(() => { for (const p of [...sessions.keys()]) end(p); setFound(new Map()); setChosen(new Map()); }, [sessions, end]);
  useEffect(() => { if (!lab) clear(); }, [lab, clear]);
  useEffect(() => clear, [clear]);

  const offers = (tab: LogTab | undefined): boolean => lab && !!tab && !tab.draft && !tab.unavailable && (isLogName(tab.name) || (mayBeLog(tab.name) && found.get(tab.path) === true));
  const choose = useCallback((path: string, log: boolean) => setChosen((m) => (m.get(path) === log ? m : new Map(m).set(path, log))), []);
  return {
    lab, offers,
    shows: (tab: LogTab | undefined): boolean => {
      if (!tab || !offers(tab)) return false;
      // Too large, or not plain text through and through: the log is the only way to read it. A file with another name opens as it always did.
      return tab.kind !== "text" || (chosen.get(tab.path) ?? isLogName(tab.name));
    },
    choose,
    /** Show the text of this file, because something led to a line of it. */
    leave: useCallback((path: string) => choose(path, false), [choose]),
    /** Look whether a file with an open name (.txt, .jsonl) is a log. `text`: what the tab holds, or null when it is too large for one. */
    look: useCallback((tab: LogTab, text: () => string | null) => {
      if (!mayBeLog(tab.name)) return;
      const say = (is: boolean) => setFound((m) => (m.get(tab.path) === is ? m : new Map(m).set(tab.path, is)));
      const held = text();
      void import("./session").then(async (m) => say(m.looksLikeLog(held ?? new TextDecoder().decode(await m.hostSource(tab.path).read(0, 40_000)), tab.name))).catch(() => {});
    }, []),
    keep: (path: string): LogKeep => {
      let s = sessions.get(path);
      if (s) { sessions.delete(path); sessions.set(path, s); return s; }
      s = { current: null };
      sessions.set(path, s);
      for (const p of sessions.keys()) if (sessions.size > KEPT && p !== path) end(p);
      return s;
    },
    forget: useCallback((path: string) => { end(path); setChosen((m) => { if (!m.has(path)) return m; const n = new Map(m); n.delete(path); return n; }); }, [end]),
    clear,
  };
}
