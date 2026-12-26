// Asks the apps for what a phrase about when is after ("notes from last week") while the whole of what is typed is one, a moment
// after typing stops, as the search does. Nothing is asked for any other text, or while Mini is locked.
import { useEffect, useMemo, useState } from "preact/hooks";
import type { ActionInfo, Context } from "@mini/types";
import { api } from "../../api/client";
import { readByTime, readingAt, type ByTime } from "../../state/byTime";
import { askByTime, byTimeRows, byTimeSources, type ByTimeAnswer } from "../../state/byTimeAsk";
import type { CrossHit } from "../../state/crossSearch";
import type { PaletteItem } from "../../state/rank";
import type { SbEntry } from "../../state/sidebarModel";
import type { PaletteGroup } from "./bar";
import { byTimeItems, byTimeOf, placeByTime } from "./byTime";

const AFTER_MS = 180;
const NONE: readonly string[] = [];

export interface ByTimeNow {
  items: PaletteItem[]; failed: readonly string[];
  place: (groups: PaletteGroup[], keep?: number) => PaletteGroup[];
  /** The words to mark in the preview of a row it found: what was looked for, not the "today" and "did" around it. Null for any other row. */
  marks: (it: PaletteItem) => string | null;
  /** Return on a row of its own; false for any other row. */
  run: (it: PaletteItem) => boolean;
}
export interface ByTimeOptions {
  on: boolean; q: string; actions: readonly ActionInfo[]; workspace: string; context?: Context;
  /** Which opening of the launcher this is: a floating one shown again asks again. */
  opening: number;
  /** Somebody else may see the screen: what is private is counted, not named (othersLook.ts). */
  hide: boolean;
  /** Rows are about to come in, so the selected one can be followed. */
  before: () => void;
  make: (hits: readonly CrossHit[]) => PaletteItem[];
  /** The sidebar's rows, while an app with live sessions is on; `read` changes when they were read anew. */
  sessions: { rows: () => readonly SbEntry[]; read: number } | null;
  /** Puts these words in the field. */
  type: (words: string) => void;
}

export function useByTime({ on, q, actions, workspace, context, opening, hide, before, make, sessions, type }: ByTimeOptions): ByTimeNow {
  const r = useMemo(() => readingAt(Date.now(), !!sessions), [q, on, opening, !!sessions]);
  const read = useMemo((): ByTime | null => (on ? readByTime(q, r) : null), [on, q, r]);
  const key = read && (byTimeSources(read, actions).size || (sessions && byTimeRows(read))) ? JSON.stringify([workspace, opening, read]) : "";
  const [got, setGot] = useState<{ key: string; answer: ByTimeAnswer } | null>(null);
  const [all, setAll] = useState("");
  useEffect(() => {
    if (!key || !read) { setGot(null); return; }
    let live = true;
    const t = setTimeout(() => {
      void askByTime(read, actions, api.invoke, context, r.now, sessions?.rows()).then((answer) => {
        // An answer from a workspace the person has since left is dropped.
        if (!live || answer.workspace !== (context?.workspace ?? "")) return;
        before();
        setGot({ key, answer });
      });
    }, AFTER_MS);
    return () => { live = false; clearTimeout(t); };
  }, [key, actions, !!sessions, sessions?.read]);
  const answer = key && got?.key === key ? got.answer : null;
  const items = useMemo(() => (key && read ? byTimeItems(read, answer, r, all === key, make, hide) : []), [key, answer, all, hide]);
  const failed = answer?.failed ?? NONE;
  return useMemo(() => ({
    items, failed,
    marks: (it) => (read && items.some((i) => i.id === it.id) ? read.words : null),
    place: (groups, keep) => placeByTime(groups, key ? read : null, items, r.now, keep),
    run: (it) => {
      const d = byTimeOf(it);
      if (!d) return false;
      if (d.byTime === "more") setAll(key);
      else if (d.byTime === "none" && d.typed) type(d.typed);
      return true;
    },
  }), [key, items, failed]);
}
