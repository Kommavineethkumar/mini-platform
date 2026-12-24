// What Recent shows: the session's rows, then what is kept from before Mini was last started ("Keep my last 5 transcripts"), so that
// quitting does not empty the list. The session publishes only the newest few; the older ones of this run are asked for here. It only reads what Voice keeps already, and only in a personal workspace: in a team's, somebody
// else may be signed in on this computer when Voice opens again, so Recent there starts empty, as it always has.
import { useEffect, useState } from "preact/hooks";
import type { OwnCall } from "../core/ownCalls";
import { mini } from "@mini/sdk";
import { isPersonalWorkspaceId } from "@mini/types/workspace";
import { readRecent, RECENT_KEY, RECENT_MOST, recentRows, type RecentRow, type RecentTranscript } from "../core/recent";

const own = (): boolean => isPersonalWorkspaceId(mini.context?.workspace);

export function useRecent(session: readonly RecentRow[], keeps: boolean, call?: (name: OwnCall) => Promise<unknown>): RecentRow[] {
  const [earlier, setEarlier] = useState<RecentRow[]>([]);
  const ids = session.map((h) => h.id).join(" ");
  useEffect(() => {
    if (!keeps || session.length < 5 || !call) { setEarlier([]); return; }
    let live = true;
    void call("earlier").then((r) => { const rows = (r as { rows?: unknown } | undefined)?.rows; if (live) setEarlier(Array.isArray(rows) ? (rows as RecentRow[]) : []); }, () => { /* the newest ones stand without */ });
    return () => { live = false; };
  }, [ids, keeps]);
  const [kept, setKept] = useState<RecentTranscript[]>([]);
  useEffect(() => {
    setKept([]);
    if (!keeps) return;
    let live = true;
    const read = () => {
      if (!own()) { setKept([]); return; }
      void mini.kv.get(RECENT_KEY).then((raw) => { if (live) setKept(own() ? readRecent(raw, RECENT_MOST) : []); }, () => { /* keep what is shown */ });
    };
    read();
    const offs = [mini.on("storage.changed", (e) => { if (e.key === RECENT_KEY) read(); }), mini.on("context", () => { setKept([]); read(); })];
    return () => { live = false; for (const off of offs) off(); };
  }, [keeps]);
  return recentRows([...session, ...earlier.filter((e) => !session.some((h) => h.id === e.id))], kept, RECENT_MOST);
}
