// How the shared records on the open task stand now (recordsNow.ts). Asked when the task opens, when the person comes back to it, and
// after the task was moved, by anyone: Mini sets the record a moment later. Never on a timer and never kept.
import { useEffect, useRef, useState } from "preact/hooks";
import { actionsHere } from "@mini/kit";
import { mini } from "@mini/sdk";
import { onBack } from "./onBack";
import { ask, place } from "./PlanTime";
import type { AnyLink } from "./privateWork";
import { NO_RECORDS, type RecordsNow, madeProviders, readRecords, recordAsks } from "./recordsNow";

/** Mini lets a drag come to rest before it sets the record (ui/shell/src/state/recordLinks.ts), and the Portal is asked twice. */
export const FOLLOWS_MS = 1500;

/** Asks nothing at all for a task without a record. `column`: where the task is now. */
export function useRecords(task: { id: string; column: string } | undefined, links: readonly AnyLink[]): RecordsNow {
  const asks = task ? recordAsks(links) : [], id = task?.id;
  const at = asks.length ? JSON.stringify([id, place(), asks]) : "";
  const [read, setRead] = useState<{ at: string; now: RecordsNow }>({ at: "", now: NO_RECORDS });
  const now = useRef({ links, asks });
  now.current = { links, asks };
  const again = useRef<() => void>(() => {});
  useEffect(() => {
    if (!at) return;
    let turn = 0;
    const was = place();
    /** A late answer, or one from a workspace that was left, is dropped. */
    const look = async () => {
      const mine = ++turn, current = () => mine === turn && was === place();
      const here = await actionsHere(mini).then(madeProviders, () => []), answers = new Map<string, unknown>();
      await Promise.all(now.current.asks.map(async ({ app, keys }) => {
        const p = here.find((x) => x.appId === app), out = p && current() ? await ask(p.action, { keys }) : null;
        if (out) answers.set(app, out);
      }));
      if (current()) setRead({ at, now: readRecords(answers, now.current.links) });
    };
    again.current = () => { void look(); };
    again.current();
    const off = onBack(again.current);
    return () => { turn++; again.current = () => {}; off(); };
  }, [at]);
  const seen = useRef<{ id: string | undefined; column: string | undefined }>({ id: undefined, column: undefined });
  useEffect(() => {
    const moved = seen.current.id === id && seen.current.column !== task?.column;
    seen.current = { id, column: task?.column };
    if (!at || !moved) return;
    const timer = setTimeout(() => again.current(), FOLLOWS_MS);
    return () => clearTimeout(timer);
  }, [at, id, task?.column]);
  return at && read.at === at ? read.now : NO_RECORDS;
}
