// A line for a day: what the person wants of it, in a few words of their own ("Finish the draft", "Mom's birthday, call before noon").
// It is no event: it takes no time, nobody is asked and nobody reminds. It is kept on this device under the day, never in a schedule
// that others see. Pure but for the hook; DayLine.tsx draws one.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { dayFromKey } from "./model";
import { cut } from "./talk";

export const LINES_KEY = "schedule.day.lines.v1";
export const LINE_MAX = 80;
/** As many days as are kept: beyond it, the earliest days go first. */
export const LINES_KEPT = 1500;
/** By the day, "2026-12-26". */
export type DayLines = ReadonlyMap<string, string>;
export const NO_LINES: DayLines = new Map();

const isDay = (k: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(k) && dayFromKey(k) !== null;
/** What storage holds, made safe: only real days, each with words. */
export function readLines(v: unknown): DayLines {
  const days = typeof v === "object" && v !== null && !Array.isArray(v) ? (v as { days?: unknown }).days : null;
  if (typeof days !== "object" || days === null) return NO_LINES;
  return new Map(Object.entries(days).flatMap(([k, s]): [string, string][] => { const said = typeof s === "string" ? cut(s, LINE_MAX) : ""; return said && isDay(k) ? [[k, said]] : []; }));
}
export const storedLines = (lines: DayLines): unknown => ({ v: 1, days: Object.fromEntries([...lines].sort(([a], [b]) => (a < b ? -1 : 1)).slice(-LINES_KEPT)) });
/** The lines with this one for the day; without words, the day has none. */
export function withLine(lines: DayLines, day: string, words: string): DayLines {
  const said = cut(words, LINE_MAX);
  if ((lines.get(day) ?? "") === said) return lines;
  const next = new Map(lines);
  if (said) next.set(day, said); else next.delete(day);
  return next;
}

const read = async (): Promise<DayLines> => readLines((await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: LINES_KEY }))?.value);
export interface DayLineStore {
  lines: DayLines;
  /** Shown at once. Throws, in plain words, when this device cannot keep it; then it is as it was. */
  keep: (day: string, words: string) => Promise<void>;
}
/** Several windows can hold them, so a change is made on what is stored at that moment, one after the other. */
export function useDayLines(on: boolean): DayLineStore {
  const [lines, setLines] = useState<DayLines>(NO_LINES);
  const queue = useRef<Promise<unknown>>(Promise.resolve()), writing = useRef(0);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    const again = (): void => { void queue.current.then(read).then((kept) => { if (alive && writing.current === 0) setLines(kept); }, () => { /* none are shown */ }); };
    again();
    const back = (): void => { if (document.visibilityState === "visible") again(); };
    document.addEventListener("visibilitychange", back);
    return () => { alive = false; document.removeEventListener("visibilitychange", back); };
  }, [on]);
  const keep = useCallback((day: string, words: string): Promise<void> => {
    let was = "";
    setLines((l) => { was = l.get(day) ?? ""; return withLine(l, day, words); });
    writing.current++;
    const work = queue.current.then(async () => {
      const kept = await read(), next = withLine(kept, day, words);
      if (next !== kept) await mini.cap("storage.kv", "set", { key: LINES_KEY, value: storedLines(next) });
    }).catch(() => {
      setLines((l) => withLine(l, day, was));
      throw new Error("This device could not keep that line. Try again.");
    }).finally(() => { writing.current--; });
    queue.current = work.catch(() => {});
    return work;
  }, []);
  return { lines, keep };
}
