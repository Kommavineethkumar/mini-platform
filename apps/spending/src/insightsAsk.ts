// What the insights screens share: asking the worker again when the entries changed, what can be opened from a figure, and the
// first and last day of what it was made of.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { daysInMonth } from "./days";
import type { Find } from "./insightsWorker";
import { messageOf } from "./shared";

/** What a press on a figure opens: its entries (of one part, or of a few to choose from), or a category. */
export type Look = { kind: "entries"; title: string; parts: { label: string; find: Find }[] } | { kind: "category"; name: string };
export type Open = (look: Look) => void;
export const entriesOf = (title: string, find: Find): Look => ({ kind: "entries", title, parts: [{ label: title, find }] });
export const monthRange = (from: string, to = from): { from: string; to: string } => ({ from: `${from}-01`, to: `${to}-${daysInMonth(to)}` });

/** The answer to `ask`, asked again when one of `on` changes. The last answer stays until the next one is there. */
export function useAnswer<T>(ask: () => Promise<T>, on: readonly unknown[]): { data: T | null; error: string | null; again: () => void } {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState<string | null>(null), turn = useRef(0), latest = useRef(ask);
  latest.current = ask;
  const again = useCallback(() => {
    const mine = ++turn.current;
    latest.current().then((r) => { if (mine === turn.current) { setData(r); setError(null); } }, (e) => { if (mine === turn.current) setError(messageOf(e)); });
  }, []);
  useEffect(() => { again(); return () => { turn.current++; }; }, on);
  return { data, error, again };
}
