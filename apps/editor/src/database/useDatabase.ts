// "Look inside a database file" (Labs, `labsDatabase`) in the Editor: which tabs show as a database, and the ones that are open.
// With the switch off nothing here reads anything, and the file is a binary one like any other. The view loads with the first shown.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import { useLabSwitch } from "../labSwitch";
import { toHostPath } from "../paths";
import { isDatabaseName, isDatabaseStart } from "./names";

/** A place for an open database (`DbSession`), filled by the view, which loads with the first one shown. */
export interface DbKeep { current: { close(): void } | null }
interface DbTab { path: string; name: string; kind: string; draft?: boolean; unavailable?: boolean }

export function useDatabase() {
  const lab = useLabSwitch("labsDatabase");
  const sessions = useMemo(() => new Map<string, DbKeep>(), []);
  /** Tabs whose first bytes say what they are though their name does not. */
  const [found, setFound] = useState<ReadonlySet<string>>(() => new Set());
  const end = useCallback((path: string) => { sessions.get(path)?.current?.close(); sessions.delete(path); }, [sessions]);
  const clear = useCallback(() => { for (const p of [...sessions.keys()]) end(p); setFound(new Set()); }, [sessions, end]);
  useEffect(() => { if (!lab) clear(); }, [lab, clear]);
  useEffect(() => clear, [clear]);
  return {
    lab,
    shows: (tab: DbTab | undefined): boolean => lab && !!tab && tab.kind !== "text" && !tab.draft && !tab.unavailable && (isDatabaseName(tab.name) || found.has(tab.path)),
    /** Look at the first bytes of a file that is not text and has another name. */
    look: useCallback((tab: DbTab) => {
      if (tab.kind === "text" || isDatabaseName(tab.name)) return;
      void mini.fs.read(toHostPath(tab.path), { offset: 0, length: 16, encoding: "base64" }).then((r) => { if (isDatabaseStart(atob(r.data))) setFound((s) => (s.has(tab.path) ? s : new Set(s).add(tab.path))); }).catch(() => {});
    }, []),
    keep: (path: string): DbKeep => { let s = sessions.get(path); if (!s) { s = { current: null }; sessions.set(path, s); } return s; },
    forget: useCallback((path: string) => { end(path); setFound((s) => { if (!s.has(path)) return s; const n = new Set(s); n.delete(path); return n; }); }, [end]),
    clear,
  };
}
