// Plan today (Labs): the picks as they are kept on this device, and the one line above the board that says how today goes.
// Every change is shown at once and written one after another over what is stored by then, so two open boards add up.
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { KvStore } from "./personal";
import { boardLine, parseKept } from "./todayPicks";
import type { Kept, TodayTask } from "./todayPicks";
import "./planToday.css";

export interface TodayState {
  on: boolean;
  /** The local day the picks are for. */
  day: string;
  /** What is kept, or null until it was read. */
  kept: Kept | null;
  change: (edit: (kept: Kept) => Kept) => void;
}

const APP = "dev.mini.teamboard";

/** One change over what is stored now. A write of another window in between is kept: the change is made again on top of it. */
async function write(store: KvStore, key: string, today: string, edit: (k: Kept) => Kept): Promise<Kept> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const raw = await store.get(key), next = edit(parseKept(raw, today));
    if (JSON.stringify(raw ?? null) === JSON.stringify(next)) return next;
    if (store.compareExchange) {
      try { if (await store.compareExchange(key, raw ?? undefined, next)) return next; continue; }
      catch (e) { if ((e as { code?: unknown })?.code !== "unsupported") throw e; }
    }
    await store.set(key, next);
    return next;
  }
  throw new Error("The picks kept changing in another window.");
}

export function useToday({ on, store, storeKey, workspace, today, onUnsaved }: { on: boolean; store: KvStore; storeKey: string; workspace: string; today: string; onUnsaved: () => void }): TodayState {
  const [kept, setKept] = useState<{ store: KvStore; key: string; value: Kept } | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const waiting = useRef(0);
  const told = useRef(false);
  const now = useRef({ on, store, storeKey, today, onUnsaved });
  now.current = { on, store, storeKey, today, onUnsaved };
  const here = (s: KvStore, k: string) => now.current.on && now.current.store === s && now.current.storeKey === k;

  useEffect(() => {
    if (!on) { setKept(null); return; }
    let live = true;
    const show = (value: Kept) => { if (live && !waiting.current) setKept({ store, key: storeKey, value }); };
    // Nothing is written by looking, but for days that have grown old.
    const read = () => store.get(storeKey).then((raw) => {
      const value = parseKept(raw, now.current.today);
      show(value);
      const days = (raw as { days?: object } | null | undefined)?.days;
      if (days && Object.keys(days).length > Object.keys(value.days).length) void write(store, storeKey, now.current.today, (k) => k).catch(() => { /* tried again next time */ });
    }, () => show({ v: 1, days: {} }));
    void read();
    const offStored = mini.on("storage.changed", (e) => { if (e.appId === APP && e.workspace === workspace && e.key === storeKey) void read(); });
    const offShown = mini.on("visibility", (visible) => { if (visible) void read(); });
    return () => { live = false; offStored(); offShown(); };
  }, [on, store, storeKey, workspace, today]);

  const change = (edit: (k: Kept) => Kept) => {
    if (!now.current.on) return;
    const { store: s, storeKey: k, today: day } = now.current;
    setKept((cur) => ({ store: s, key: k, value: edit(cur?.store === s && cur.key === k ? cur.value : { v: 1, days: {} }) }));
    waiting.current++;
    queue.current = queue.current.then(() => write(s, k, day, edit)).then((value) => {
      told.current = false;
      if (--waiting.current === 0 && here(s, k)) setKept({ store: s, key: k, value });
    }, () => {
      waiting.current--;
      if (!told.current && here(s, k)) { told.current = true; now.current.onUnsaved(); }
    });
  };
  return { on, day: today, kept: on && kept?.store === store && kept.key === storeKey ? kept.value : null, change };
}

/** One quiet line above the board while today has picks. A press opens Plan today. */
export function TodayLine({ list, onOpen }: { list: readonly TodayTask[]; onOpen: () => void }) {
  const line = boardLine(list);
  if (!line) return null;
  return (
    <button type="button" class="pt-line" title="Open Plan today" onClick={onOpen}>
      <span class="pt-line-done num">{line.text}</span>
      {line.next !== null && <><span aria-hidden="true">·</span><span class="pt-line-next">Next: {line.next}</span></>}
      <Icon name="right" size={12} />
    </button>
  );
}
