// Asks for the launcher's answer about the days ahead while the whole of what is typed is such a question (state/dayGlance.ts),
// a moment after typing stops, as the search does. Nothing is asked with nothing typed, while Mini is locked, or for a search.
import { useEffect, useMemo, useState } from "preact/hooks";
import type { ActionInfo, Context } from "@mini/types";
import { api } from "../../api/client";
import { readGlance, type Glance } from "../../state/dayGlance";
import { askGlance, glanceSources, type GlanceAnswer } from "../../state/dayGlanceAsk";
import { dateOrder } from "../../state/quickAdd";
import type { PaletteItem } from "../../state/rank";
import { failureNotice } from "../../state/crossSearch";
import { glanceItems } from "./glance";

const AFTER_MS = 180;
let kept: ReturnType<typeof dateOrder> | null = null;
/** Worked out once: how this person writes dates. */
const order = () => { kept ??= dateOrder(); return kept; };

export interface GlanceNow { glance: Glance | null; items: PaletteItem[]; failed: readonly string[] }
export interface GlanceOptions {
  on: boolean; q: string; actions: readonly ActionInfo[]; workspace: string; context?: Context;
  /** Which opening of the launcher this is: a floating one shown again asks again. */
  opening: number;
  /** Somebody else may see the screen: what is private is counted, not named (othersLook.ts). */
  hide: boolean;
  /** Rows are about to come in, so the selected one can be followed. */
  before: () => void;
}
const NONE: readonly string[] = [];

export function useGlance({ on, q, actions, workspace, context, opening, hide, before }: GlanceOptions): GlanceNow {
  const now = useMemo(() => Date.now(), [q, on, opening]);
  const read = useMemo(() => (on ? readGlance(q, { now, order: order() }) : null), [on, q, now]);
  const key = read && glanceSources(read, actions).size ? JSON.stringify([workspace, opening, read]) : "";
  const [got, setGot] = useState<{ key: string; answer: GlanceAnswer } | null>(null);
  useEffect(() => {
    if (!key || !read) { setGot(null); return; }
    let live = true;
    const t = setTimeout(() => {
      void askGlance(read, actions, api.invoke, context, Date.now()).then((answer) => {
        // An answer from a workspace the person has since left is dropped.
        if (!live || answer.workspace !== (context?.workspace ?? "")) return;
        before();
        setGot({ key, answer });
      });
    }, AFTER_MS);
    return () => { live = false; clearTimeout(t); };
  }, [key, actions]);
  const answer = key && got?.key === key ? got.answer : null;
  const items = useMemo(() => (key && read ? glanceItems(read, answer, actions, now, hide) : []), [key, answer, actions, hide]);
  const failed = answer?.failed ?? NONE;
  return useMemo(() => ({ glance: key ? read : null, items, failed }), [key, items, failed]);
}

/** The search's notice about apps that did not answer, with those of the answer above it. */
export const bothFailed = (search: readonly string[], glance: GlanceNow): string | null => failureNotice([...new Set([...search, ...glance.failed])]);
