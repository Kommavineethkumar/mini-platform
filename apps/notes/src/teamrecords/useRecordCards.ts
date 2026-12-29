// How the records in the open note's Preview are now (model.ts), as Mini reads them for the person here (@mini/sdk/recordWatch). Held in
// memory while the note is open.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type MiniShared } from "@mini/sdk";
import { recordWatch, type RecordWatch } from "@mini/sdk/recordWatch";
import type { RecordRef } from "@mini/types/recordCard";
import { recordsIn, refKey } from "./model";

/** Mini's side of it, or null where this Mini has none: a link then stays a link. */
export function sharedHere(): MiniShared | null {
  try { const s = (mini as Partial<typeof mini>).shared; return typeof s?.look === "function" ? s : null; } catch { return null; }
}

/** A new one each time something about a record in the note changed, so its cards are drawn again and the rest of the note is not. */
export type RecordCards = Pick<RecordWatch, "of" | "said" | "change">;

export function useRecordCards(text: string, on: boolean, workspace: string | undefined): RecordCards {
  const watch = useMemo(() => recordWatch(sharedHere), []), last = useRef<{ key: string; refs: RecordRef[] }>({ key: "", refs: [] }), [news, setNews] = useState(0);
  // Most typing in a note is no change to which records are in it.
  const refs = useMemo(() => {
    const now = on ? recordsIn(text, workspace) : [], key = now.map(refKey).sort().join("\n");
    if (key !== last.current.key) last.current = { key, refs: now };
    return last.current.refs;
  }, [text, on, workspace]);
  const any = refs.length > 0;
  useEffect(() => watch.subscribe(() => setNews((n) => n + 1)), [watch]);
  useEffect(() => { watch.want(refs); }, [watch, refs]);
  useEffect(() => (any ? watch.start() : undefined), [watch, any]);
  // `news` is new when something changed.
  return useMemo(() => ({ of: watch.of, said: watch.said, change: watch.change }), [watch, news]);
}
