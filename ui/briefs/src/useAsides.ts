// The conversations this person put aside, kept in the app's own storage on this device: one record each, so two windows never
// overwrite each other's. Nothing about it is sent to anyone.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { readAside, type Aside } from "./aside";

const NEVER: ReadonlyMap<string, Aside> = new Map();
/** The longest a timer can run in a browser; a later day is looked at again then. */
const LONGEST = 2 ** 31 - 1;

export interface Asides {
  all: ReadonlyMap<string, Aside>;
  now: number;
  /** Puts one aside, or back with null. Shows at once; `onLost` runs when this device could not keep it. */
  put: (id: string, aside: Aside | null) => void;
}

export function useAsides(on: boolean, scope: string, workspace: string, onLost: () => void): Asides {
  const [all, setAll] = useState<ReadonlyMap<string, Aside>>(NEVER);
  const [now, setNow] = useState(() => Date.now());
  const prefix = `inbox-aside:${scope}/`;
  const lost = useRef(onLost);
  lost.current = onLost;
  // What was changed here while the stored records were being read wins over them.
  const touched = useRef(new Set<string>());

  useEffect(() => {
    if (!on) { setAll(NEVER); return; }
    let live = true;
    const read = async () => {
      touched.current.clear();
      try {
        const keys = await mini.kv.list(prefix, workspace);
        const rows = await Promise.all(keys.map(async (k) => [k.slice(prefix.length), readAside(await mini.kv.get(k, workspace))] as const));
        if (!live) return;
        setNow(Date.now());
        setAll((was) => {
          const next = new Map(rows.filter((r): r is readonly [string, Aside] => !!r[1]));
          for (const id of touched.current) { const mine = was.get(id); if (mine) next.set(id, mine); else next.delete(id); }
          return next;
        });
      } catch { /* storage cannot be read: everything stays in the Inbox, where nothing is missed */ }
    };
    void read();
    const off = mini.on("visibility", (v) => { if (v) void read(); });
    return () => { live = false; off(); };
  }, [on, prefix, workspace]);

  // Brings a conversation back at its moment while the Inbox stays open.
  const next = useMemo(() => Math.min(...[...all.values()].map((a) => a.until ?? Infinity).filter((t) => t > now)), [all, now]);
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(LONGEST, Math.max(0, next - Date.now()) + 50));
    return () => clearTimeout(timer);
  }, [next, now]);

  const put = useCallback((id: string, aside: Aside | null) => {
    touched.current.add(id);
    setNow(Date.now());
    setAll((was) => { const m = new Map(was); if (aside) m.set(id, aside); else m.delete(id); return m; });
    const key = `${prefix}${id}`;
    (aside ? mini.kv.set(key, aside, workspace) : mini.kv.delete(key, workspace)).catch(() => lost.current());
  }, [prefix, workspace]);

  return { all, now, put };
}
