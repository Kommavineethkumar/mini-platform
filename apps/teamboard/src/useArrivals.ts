// What other apps have sent to this view and that waits for the person (arrive.ts reads it, AddArrived.tsx shows it), and
// where the tasks made from it came from. What waits outlives the board on screen, so switching to a board they may write on
// keeps it. View params come back with a restored layout: a hand-off that was finished here is not offered a second time.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { originOf, readArrival } from "./arrive";
import type { Arrival, Origin } from "./arrive";
import { dayString } from "./core";
import { ORIGINS } from "./origins";
import type { KvStore } from "./personal";

const FINISHED = "teamboard.arrived";
const FINISHED_MAX = 20;
const ORIGINS_MAX = 200;

export interface Waiting { id: number; arrival: Arrival; /** What came, to say what was made of it (`mini.intents.made`). */ got: unknown }
let waiting: readonly Waiting[] = [];
let count = 0;
/** The first one holds something the person changed: the next waits behind it instead of going before it. */
let touched = false;
/** When the last one came. Several sent one right after another stand in the order they were sent. */
let cameAt = 0;
const BURST_MS = 5000;
const drawn = new Set<() => void>();
const show = (next: readonly Waiting[]) => { waiting = next; for (const paint of drawn) paint(); };

const pairs = (raw: unknown): [string, unknown][] => (Array.isArray(raw) ? raw.filter((x): x is [string, unknown] => Array.isArray(x) && typeof x[0] === "string") : []);
const instance = (): string => mini.view?.instance ?? "";
async function finishedHere(key: string): Promise<boolean> {
  try { return pairs(await mini.kv.get(FINISHED)).some(([view, was]) => view === instance() && was === key); } catch { return false; }
}
async function markFinished(key: string): Promise<void> {
  try { await mini.kv.set(FINISHED, [[instance(), key], ...pairs(await mini.kv.get(FINISHED)).filter(([view]) => view !== instance())].slice(0, FINISHED_MAX)); }
  catch { /* the form may be offered once more after a restart */ }
}

function take(arrival: Arrival, got: unknown): void {
  const next = { id: ++count, arrival, got }, now = Date.now(), burst = now - cameAt < BURST_MS;
  cameAt = now;
  // The same thing sent again is not asked about twice. Nothing else makes way: what was sent before waits its turn.
  const others = waiting.filter((w, i) => w.arrival.key !== arrival.key || (i === 0 && touched));
  show((touched || burst) && others.length ? [...others, next] : [next, ...others]);
}

export interface Arrivals { now: Waiting | undefined; more: number; touch: () => void; finish: (w: Waiting) => void }
export function useArrivals(): Arrivals {
  const [, paint] = useState(0);
  useEffect(() => {
    const draw = () => paint((n) => n + 1);
    drawn.add(draw);
    // Only what this view was opened with can be a restored one; everything after it is a new press in another app.
    const opened = (mini.view?.params as { data?: unknown } | null | undefined)?.data;
    let looking: Promise<void> | null = null;
    const off = mini.on("intent", (d) => {
      const arrival = readArrival(d, dayString(new Date()));
      if (!arrival) {
        if (d.intent === "share.url") mini.ui.toast("That is not a web page, so there is nothing to add as a task.");
        else if (d.intent === "share.text") mini.ui.toast("There were no words in it, so there is nothing to add as a task.");
        return;
      }
      // What came right behind the first waits until that one was looked up, so they keep their order.
      if (d.data === opened) looking = finishedHere(arrival.key).then((was) => { looking = null; if (!was) take(arrival, d); });
      else if (looking) void looking.then(() => take(arrival, d));
      else take(arrival, d);
    });
    return () => { drawn.delete(draw); off(); };
  }, []);
  return {
    now: waiting[0], more: Math.max(0, waiting.length - 1),
    touch: () => { touched = true; },
    finish: (w) => { touched = false; show(waiting.filter((x) => x !== w)); void markFinished(w.arrival.key); },
  };
}

/** Mini says what was made of it, with Open and the way back to where it came from. `made`: all of them so far, the first one to show. */
export function tellMade(w: Waiting, made: readonly string[], title?: string): void {
  if (!made[0]) return;
  mini.intents?.made?.(w.got, { kind: "task", ...(made.length > 1 ? { count: made.length } : title ? { title } : {}), open: { view: "main", params: { task: made[0] } } });
}

/** A personal board remembers, on this device and never on the task, where a task came from, so its sheet can lead back. */
export interface TaskOrigins { /** Changes when what is known does. */ known: unknown; of: (taskId: string) => Origin | undefined; keep: (taskId: string, from: Origin) => void; forget: (taskId: string) => void }
/** `store`: the board's own on this device, or null on a team's board, which keeps nothing of the kind. */
export function useTaskOrigins(store: KvStore | null): TaskOrigins {
  const [known, setKnown] = useState<ReadonlyMap<string, Origin>>(new Map());
  useEffect(() => {
    let live = true;
    setKnown(new Map());
    store?.get(ORIGINS).then((raw) => { if (live) setKnown((now) => new Map([...readOrigins(raw), ...now])); }, () => {});
    return () => { live = false; };
  }, [store]);
  // One after another: several tasks from one list are kept in quick succession.
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const change = (edit: (list: [string, Origin][]) => [string, Origin][]) => {
    if (!store) return;
    setKnown((now) => new Map(edit([...now])));
    line.current = line.current.then(() => store.get(ORIGINS)).then((raw) => store.set(ORIGINS, edit([...readOrigins(raw)]).slice(-ORIGINS_MAX))).catch(() => { /* the task is made; only the way back is not kept */ });
  };
  return {
    known,
    of: (id) => (store ? known.get(id) : undefined),
    keep: (id, from) => { if (from.app) change((list) => [...list.filter(([x]) => x !== id), [id, from]]); },
    forget: (id) => { if (known.has(id)) change((list) => list.filter(([x]) => x !== id)); },
  };
}
const readOrigins = (raw: unknown): Map<string, Origin> => new Map(pairs(raw).map(([id, o]) => {
  const { app, title, back } = (o ?? {}) as Partial<Origin>;
  return [id, originOf(app, title, back)];
}));
