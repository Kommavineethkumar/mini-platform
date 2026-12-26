// The view's copy of the habits: read through the actions, patched the moment something is pressed, and read again when the data
// changed elsewhere, when the day turns, and when the view comes back on screen.
import { mini } from "@mini/sdk";
import { homeWeek } from "@mini/types/region";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { HabitView } from "./core";
import { dateText, localDay } from "./days";
import type { DaysOffView } from "./daysOff";
import { LET_GO, letGoIn, WEEK, weekIn } from "./store";
import type { Actions, Mend } from "./worker";

const actions = mini.typed<Actions>();
export const explain = (e: unknown): string => (e as { message?: string } | null)?.message || "Mini did not answer. Try again.";

export interface Lists { date: string; habits: HabitView[]; stopped: HabitView[]; /** How many can still be brought back. */ deleted: number; /** Runs that ended lately and can be put right, the longest first. */ mends: Mend[]; /** Days off that are on or to come. */ daysOff: DaysOffView[] }
type Input<K extends keyof Actions> = Actions[K]["input"];
/** The actions that change one habit and answer it as it is now. */
type Change = "habits.tick.v1" | "habits.skip.v1" | "habits.update.v1";

/** How long after a change elsewhere the lists are read again, so several at once are one read. */
const SETTLE_MS = 120;
const DAY_CHECK_MS = 20_000;

/** Keeps the day this person's weeks begin on where the worker finds it, so a week starts there as it does in Schedule. */
async function keepWeek(): Promise<void> {
  const { first } = homeWeek(), { value } = await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: WEEK });
  if (weekIn({ first }) !== weekIn(value)) await mini.cap("storage.kv", "set", { key: WEEK, value: { v: 1, first } });
}

/** Remembers that the person let this run go, or, for the way back, that they did not. It is not asked about again. */
export async function letGo({ id, date }: Pick<Mend, "id" | "date">, gone: boolean): Promise<void> {
  const { [id]: _was, ...days } = letGoIn((await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: LET_GO })).value);
  await mini.cap("storage.kv", "set", { key: LET_GO, value: { v: 1, days: gone ? { ...days, [id]: date } : days } });
}

export function useHabits() {
  const [lists, setLists] = useState<Lists | null>(null);
  const [unread, setUnread] = useState(""), [refused, setRefused] = useState("");
  /** Counts what was read and answered, for a reader of something the lists do not hold: one habit's older days. */
  const [version, setVersion] = useState(0);
  const running = useRef(0), started = useRef(0), again = useRef(false), date = useRef("");
  const latest = useRef(new Map<string, number>());

  const load = useCallback(async (): Promise<void> => {
    const at = started.current;
    try {
      // The list matters more than the day its weeks begin on.
      await keepWeek().catch(() => {});
      const out = await actions.call("habits.list.v1", {});
      // Something was pressed while this was read: what is on screen is newer, so read once more after it.
      if (running.current) { again.current = true; return; }
      if (started.current !== at) return load();
      date.current = out.date;
      setLists(out);
      setVersion((n) => n + 1);
      setUnread("");
    } catch (e) { setUnread(explain(e)); }
  }, []);

  /** Runs an action, or throws the sentence it was refused with. */
  const send = useCallback(async <K extends keyof Actions & string>(action: K, input: Input<K>): Promise<Actions[K]["output"]> => {
    started.current++;
    running.current++;
    try {
      const out = await actions.call(action, input);
      setRefused("");
      return out;
    } catch (e) {
      again.current = true;
      throw e;
    } finally {
      running.current--;
      if (!running.current && again.current) { again.current = false; void load(); }
    }
  }, [load]);

  /** The same, with a refusal shown on the page and answered as `null`. */
  const run = useCallback(async <K extends keyof Actions & string>(action: K, input: Input<K>): Promise<Actions[K]["output"] | null> => {
    try { return await send(action, input); } catch (e) { setRefused(explain(e)); return null; }
  }, [send]);

  const put = (h: HabitView) => setLists((l) => l && { ...l, habits: l.habits.map((x) => (x.id === h.id ? h : x)), stopped: l.stopped.map((x) => (x.id === h.id ? h : x)) });

  /** Changes one habit. `guess` is how it will look, shown at once; only the answer to the newest press replaces it. */
  const change = useCallback(async <K extends Change>(action: K, input: Input<K> & { id: string }, guess?: HabitView): Promise<HabitView | null> => {
    const mine = (latest.current.get(input.id) ?? 0) + 1;
    latest.current.set(input.id, mine);
    if (guess) put(guess);
    const out = await run(action, input);
    if (out && latest.current.get(input.id) === mine) { put(out.habit); setVersion((n) => n + 1); }
    // The answer is for a newer day than the list: midnight has passed since it was read.
    if (out && out.habit.recent.at(-1)?.date !== date.current) void load();
    return out ? out.habit : null;
  }, [run, load]);

  useEffect(() => {
    void load();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void load(), SETTLE_MS); };
    let workspace = mini.context?.workspace;
    const offs = [
      mini.on("storage.changed", (e) => { if (!e.appId || e.appId === mini.app.id) soon(); }),
      mini.onResync(soon),
      mini.on("context", () => {
        if (workspace === mini.context?.workspace) return;
        workspace = mini.context?.workspace;
        setLists(null);
        void load();
      }),
      mini.onActive((active) => { if (active && date.current) soon(); }),
      mini.activeInterval(() => { if (date.current && date.current !== dateText(localDay())) void load(); }, DAY_CHECK_MS),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, [load]);

  return { lists, version, error: refused || unread, clearError: () => setRefused(""), load, send, run, change };
}
