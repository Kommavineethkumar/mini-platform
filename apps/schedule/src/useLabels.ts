// The person's labels (labels.ts) while Schedule is open. Every change is made on what is stored at that moment, one after the other,
// and shown at once; what another window or the Agent changes comes in as it is written.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { LABELS_KEY, NO_LABELS, follow, labelOf, readLabels, setLabel, writeLabels, type Kept, type Label } from "./labels";

const readStored = async (): Promise<unknown> => (await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: LABELS_KEY }))?.value ?? undefined;
const NOT_KEPT = "This device could not keep that just now. Try again.";

export interface Labels {
  kept: Kept;
  /** `loading`: nothing is known yet. `failed`: they could not be read, and `retry` asks again. */
  state: "loading" | "ready" | "failed";
  retry: () => void;
  of: (event: string) => Label | undefined;
  /** Changes what is kept and answers how it was before. Throws, in plain words, when it cannot be kept; then nothing is changed. */
  change: (fn: (k: Kept) => Kept) => Promise<Kept>;
  put: (events: readonly string[], label: string | null) => Promise<Kept>;
  /** Labels go along to events that came of others. It never fails: the event is there either way. */
  follow: (pairs: readonly (readonly [from: string, to: string])[]) => Promise<void>;
}

export function useLabels(): Labels {
  const [kept, setKept] = useState<Kept>(NO_LABELS);
  const [state, setState] = useState<Labels["state"]>("loading");
  const line = useRef<Promise<unknown>>(Promise.resolve()), alive = useRef(true);
  const load = useCallback(() => {
    // After what is being written, so an old answer never takes its place.
    line.current = line.current.then(async () => {
      const stored = await readStored();
      if (!alive.current) return;
      setKept(readLabels(stored)); setState("ready");
    }).catch(() => { if (alive.current) setState((s) => (s === "ready" ? s : "failed")); });
  }, []);
  useEffect(() => {
    alive.current = true;
    load();
    let off: (() => void) | undefined;
    try { off = mini.on("storage.changed", (e) => { if ((e as { key?: unknown }).key === LABELS_KEY) load(); }) as (() => void) | undefined; } catch { /* read again when it comes back on screen */ }
    const back = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", back);
    return () => { alive.current = false; off?.(); document.removeEventListener("visibilitychange", back); };
  }, [load]);

  const change = useCallback((fn: (k: Kept) => Kept): Promise<Kept> => {
    const work = line.current.then(async () => {
      const stored = await readStored().catch(() => { throw new Error(NOT_KEPT); });
      const was = readLabels(stored), next = fn(was);
      if (next === was) return was;
      const value = writeLabels(next, stored);
      try { await mini.cap("storage.kv", "set", { key: LABELS_KEY, value }); } catch { throw new Error(NOT_KEPT); }
      if (alive.current) { setKept(readLabels(value)); setState("ready"); }
      return was;
    });
    line.current = work.catch(() => {});
    return work;
  }, []);
  const put = useCallback<Labels["put"]>((events, label) => change((k) => setLabel(k, events, label)), [change]);
  const along = useCallback<Labels["follow"]>(async (pairs) => {
    await change((k) => (pairs.some(([from]) => k.on.has(from)) ? follow(k, pairs) : k)).catch(() => {});
  }, [change]);
  const of = useCallback((event: string) => labelOf(kept, event), [kept]);
  return useMemo(() => ({ kept, state, retry: load, of, change, put, follow: along }), [kept, state, load, of, change, put, along]);
}
