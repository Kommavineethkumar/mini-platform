// Quick look and details (Labs): the facts of the one thing looked at, and the count of a folder or of several things. An answer that
// comes after the person went on is dropped.
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { api, explain } from "../api";
import { countUp, type Counted } from "./count";
import { firstFacts, freshItem, moreFacts } from "./facts";
import type { LookItem } from "./item";
import type { FactGroup } from "./words";

/** Going through a list with a held key reads nothing until the key rests. */
const REST_MS = 140;

export const idOf = (item: LookItem): string => `${item.path}\n${item.size}\n${item.mtime ?? 0}${item.stamp ? `\n${item.stamp}` : ""}`;

export interface FileFacts { item: LookItem; groups: FactGroup[]; reading: boolean; failed?: string }
export function useFileFacts(item: LookItem | undefined): FileFacts | undefined {
  const id = item ? idOf(item) : "", [got, setGot] = useState<FileFacts & { id: string }>();
  useEffect(() => {
    if (!item || item.kind === "dir") return;
    let live = true;
    const workspace = mini.context?.workspace;
    const timer = setTimeout(async () => {
      const now = await freshItem(item), first = firstFacts(now);
      try {
        const more = await moreFacts(now, workspace, () => live);
        if (live) setGot({ id, item: now, groups: [first, ...more], reading: false });
      } catch (e) { if (live) setGot({ id, item: now, groups: [first], reading: false, failed: explain(e) }); }
    }, REST_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [id]);
  if (!item || item.kind === "dir") return undefined;
  return got?.id === id ? got : { item, groups: [firstFacts(item)], reading: item.kind === "file" && !item.blocked && item.size > 0 };
}

export interface Counting { now?: Counted; done: boolean; failed?: string; stop: () => void; again: () => void }
/** `items` nothing: nothing is counted. */
export function useCount(items: readonly LookItem[] | undefined): Counting {
  const id = items?.map(idOf).join("\n\n"), [got, setGot] = useState<{ id: string; now?: Counted; done: boolean; failed?: string }>(), [turn, setTurn] = useState(0), stopped = useRef(false);
  useEffect(() => {
    if (id === undefined || !items) return;
    let live = true;
    stopped.current = false;
    setGot(undefined);
    const timer = setTimeout(() => {
      countUp(items, { list: (folder) => api.list(folder, true), stopped: () => !live || stopped.current, progress: (now) => { if (live) setGot({ id, now, done: false }); } }).then(
        (now) => { if (live) setGot({ id, now, done: true }); }, (e) => { if (live) setGot({ id, done: true, failed: explain(e) }); });
    }, REST_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [id, turn]);
  const mine = got?.id === id ? got : undefined;
  return { now: mine?.now, done: mine?.done ?? false, ...(mine?.failed ? { failed: mine.failed } : {}), stop: () => { stopped.current = true; }, again: () => setTurn((n) => n + 1) };
}
