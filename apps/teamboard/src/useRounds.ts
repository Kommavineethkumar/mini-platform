// Tasks that come round (Labs): the rules as they are kept on this device, read when the board opens, when another window
// changes them and when the board comes back into sight. A change counts only once it is stored: a rule that could not be
// kept must not look as if it were.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Task } from "./core";
import type { KvStore } from "./personal";
import { dueRound, parseRules, refreshed, rulesOver } from "./comesRound";
import type { Rule, Rules } from "./comesRound";

const APP = "dev.mini.teamboard";

/** One change over what is stored now, made again when another window wrote in between. `made` is null when `edit` had nothing to change; `now` is what is stored either way. */
async function write(store: KvStore, key: string, edit: (k: Rules) => Rules | null): Promise<{ made: Rules | null; now: Rules }> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const raw = await store.get(key), was = parseRules(raw), next = edit(was);
    if (!next) return { made: null, now: was };
    const all = rulesOver(raw, next);
    if (store.compareExchange) {
      try { if (await store.compareExchange(key, raw ?? undefined, all)) return { made: next, now: next }; continue; }
      catch (e) { if ((e as { code?: unknown })?.code !== "unsupported") throw e; }
    }
    await store.set(key, all);
    return { made: next, now: next };
  }
  throw new Error("The rules kept changing in another window.");
}

export interface DueRule { rule: Rule; on: string; missed: number }
export interface Rounds {
  on: boolean;
  /** What is kept, or null until it was read. */
  kept: Rules | null;
  due: DueRule[];
  /** The line at the top waits to be answered. */
  asking: boolean;
  dismiss: () => void;
  /** The task whose rule is being set, by id. */
  setting: string | null;
  set: (taskId: string | null) => void;
  change: (edit: (k: Rules) => Rules | null) => Promise<Rules | null>;
  /** This time is dealt with, also when that could not be stored: it is not offered again while the board is open. */
  settled: (rule: Rule) => void;
}

const NONE: DueRule[] = [];

export function useRounds({ on, store, storeKey, workspace, today, tasks }: { on: boolean; store: KvStore; storeKey: string; workspace: string; today: string; /** The tasks on the board, or null while they are not known. */ tasks: readonly Task[] | null }): Rounds {
  const [kept, setKept] = useState<Rules | null>(null);
  const [setting, set] = useState<string | null>(null);
  const [quiet, setQuiet] = useState("");
  const [over, setOver] = useState<ReadonlySet<string>>(new Set());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const here = useRef(0);
  const live = useRef(on);
  live.current = on;

  useEffect(() => {
    const visit = ++here.current;
    if (!on) { setKept(null); set(null); setQuiet(""); setOver(new Set()); return; }
    // Read in turn with what is being written, so an older answer never lands on a newer one. Unreadable: nothing is offered.
    const read = () => { queue.current = queue.current.then(() => store.get(storeKey)).then((raw) => { if (here.current === visit) setKept(parseRules(raw)); }).catch(() => { /* asked again when the board is shown */ }); };
    read();
    const offStored = mini.on("storage.changed", (e) => { if (e.appId === APP && e.workspace === workspace && e.key === storeKey) read(); });
    const offShown = mini.on("visibility", (visible) => { if (visible) read(); });
    return () => { here.current++; offStored(); offShown(); };
  }, [on, store, storeKey, workspace]);

  const change = (edit: (k: Rules) => Rules | null): Promise<Rules | null> => {
    const visit = here.current;
    const run = queue.current.then(() => write(store, storeKey, edit)).then(({ made, now }) => { if (here.current === visit && live.current) setKept(now); return made; });
    queue.current = run.catch(() => {});
    return run;
  };

  // What the tasks look like is kept up to date while they are here to be looked at.
  useEffect(() => {
    if (!on || !kept || !tasks || refreshed(kept, tasks) === kept) return;
    void change((k) => { const next = refreshed(k, tasks); return next === k ? null : next; }).catch(() => { /* the older picture is still there */ });
  }, [on, kept, tasks]);

  // The task went away under the box: the box does not come back with it.
  useEffect(() => { if (setting && tasks && !tasks.some((t) => t.id === setting)) set(null); }, [setting, tasks]);

  const due = useMemo(() => {
    const list = (on ? kept?.rules ?? [] : []).flatMap((rule) => { const d = dueRound(rule, today); return d && !over.has(`${rule.id} ${rule.next}`) ? [{ rule, ...d }] : []; });
    return list.length ? list : NONE;
  }, [on, kept, today, over]);
  return {
    on, kept: on ? kept : null, due, asking: due.length > 0 && quiet !== today, dismiss: () => setQuiet(today), setting: on ? setting : null, set, change,
    settled: (rule) => setOver((s) => new Set([...s, `${rule.id} ${rule.next}`])),
  };
}
