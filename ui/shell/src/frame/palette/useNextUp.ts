// The one row before anything is typed (state/nextUp.ts). Schedule is asked for today and tomorrow after the launcher has been
// drawn, and its answer is kept in memory for the next openings, so the row is mostly there from the first paint and leads. One that
// comes later stands under the group the selected row is in, so that row stays where it is. Nothing is asked or shown while
// Mini is locked, while presenting or sharing the screen, or with the switch off.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ActionInfo, Context } from "@mini/types";
import { api } from "../../api/client";
import { lockedNow } from "../../state/audience";
import { EVENTS_LIST } from "../../state/crossSources";
import { dayKey, readEvents, type Thing } from "../../state/dayGlance";
import { isPast, nextUpOn, pickNextUp, reloadNextUp, type NextUp } from "../../state/nextUp";
import { addDays, startOfDay } from "../../state/quickAdd";
import type { PaletteItem } from "../../state/rank";
import { wentOff } from "../../state/reminderWent";
import { KIN_FOCUS_GROUP_KEY } from "../sidebar/kinFoundFocus";
import { ASKED_GROUP_KEY } from "../picker/rows";
import type { PaletteGroup } from "./bar";
import { SELECTION_GROUP_KEY } from "./barRows";
import { UNDO_GROUP_KEY } from "./barUndo";
import { nextRow, placeNext } from "./reminders";

/** What the launcher was opened for stays in front of it. */
const LEADS: ReadonlySet<string> = new Set([ASKED_GROUP_KEY, UNDO_GROUP_KEY, KIN_FOCUS_GROUP_KEY, SELECTION_GROUP_KEY]);

/** After the first paint, and after what the launcher itself needs. */
const ASK_AFTER_MS = 60;
/** An answer this new is not asked for again; one older than the second is not shown before Schedule has answered. */
const FRESH_MS = 20_000, KEPT_MS = 10 * 60_000;
const TICK_MS = 5_000;

/** Schedule answers for a project apart from its workspace. */
const placeOf = (workspace: string, context?: Context): string => `${workspace} ${context?.project ?? ""}`;
let kept: { ws: string; at: number; things: Thing[] } | null = null;
const keptFor = (ws: string, now: number) => (kept && kept.ws === ws && now - kept.at < KEPT_MS && now >= kept.at ? kept : null);
/** Tests only. */
export const forgetNextUp = (): void => { kept = null; };

/** The row that was selected as a part came in late; null when it was there from the start. */
export interface LateAfter { next: string | null; later: string | null }

export interface NextUpOptions {
  /** Nothing typed, everything looked in, unlocked. */
  on: boolean; /** Somebody else may see the screen (othersLook.ts). */ hide: boolean; actions: readonly ActionInfo[]; workspace: string; context?: Context; opening: number;
  /** The row selected now. */
  selected: () => string | null;
  /** "Later today" is shown (useOpening.ts), so Schedule is asked for it also while "Next" is off. */
  later?: boolean;
}
const NO_THINGS: Thing[] = [];

export function useNextUp({ on, hide, actions, workspace, context, opening, selected, later = false }: NextUpOptions): { place: (groups: PaletteGroup[]) => PaletteGroup[]; today: readonly Thing[]; shown: string | undefined; late: LateAfter } {
  // The floating launcher hears no change of the switch, so it reads it as it is shown.
  useMemo(reloadNextUp, [opening]);
  const show = nextUpOn.value && !lockedNow.value && !hide, went = wentOff.value;
  const appId = actions.find((a) => a.id === EVENTS_LIST && a.sideEffect === "none")?.appId;

  const [now, setNow] = useState(Date.now);
  const [answer, setAnswer] = useState(0);
  const place = placeOf(workspace, context), key = `${place} ${opening}`;
  useEffect(() => { if (lockedNow.value) kept = null; }, [lockedNow.value]);
  useEffect(() => {
    if (!on || !(show || (later && !hide && !lockedNow.value)) || !appId || Date.now() - (keptFor(place, Date.now())?.at ?? 0) < FRESH_MS) return;
    let live = true;
    const t = setTimeout(() => {
      const at = Date.now(), today = startOfDay(at);
      api.invoke({ action: EVENTS_LIST, input: { from: dayKey(today), to: dayKey(addDays(today, 1)), limit: 100 }, ...(context ? { context } : {}) }).then((r) => {
        if (!live || r.status !== "ok") return;
        const things = readEvents(r.output, appId, today, at).things.map((x) => (x.hit && context ? { ...x, hit: { ...x.hit, workspace } } : x));
        kept = { ws: place, at, things };
        setAnswer((n) => n + 1);
      }).catch(() => { /* no row, as on most days */ });
    }, ASK_AFTER_MS);
    return () => { live = false; clearTimeout(t); };
  }, [on, show, later, hide, appId, key]);

  // What was picked stays for this opening, and where: only its words move with the clock.
  const pick = useMemo((): NextUp | null => { const t = Date.now(); return on && show ? pickNextUp(keptFor(place, t)?.things ?? [], went, t) : null; }, [on, show, went, key, answer]);
  const stood = useRef<{ key: string; after: string | null; had: boolean }>({ key: "", after: null, had: false });
  if (stood.current.key !== key) stood.current = { key, after: null, had: !!pick };
  // Late: under the group of the row that is selected as it comes.
  if (pick && !stood.current.had) stood.current = { key, after: selected(), had: true };
  useEffect(() => {
    if (!pick) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(t);
  }, [!pick, key]);
  const at = Math.max(now, Date.now() - TICK_MS), shown = pick && !isPast(pick, at) ? pick : null;
  const row = shown && nextRow(shown, Date.now());
  const item = useMemo((): PaletteItem | null => row, [shown, row?.title, row?.sub]);
  const today = later && !hide && on ? keptFor(place, Date.now())?.things ?? NO_THINGS : NO_THINGS, came = useRef<{ key: string; after: string | null; had: boolean }>({ key: "", after: null, had: false });
  if (came.current.key !== key) came.current = { key, after: null, had: today.length > 0 };
  if (today.length && !came.current.had) came.current = { key, after: selected(), had: true };
  const nextAfter = stood.current.after, laterAfter = came.current.after, late = useMemo(() => ({ next: nextAfter, later: laterAfter }), [nextAfter, laterAfter]), event = shown?.is === "event" ? shown.hit.id : undefined;
  return useMemo(() => ({ place: (groups) => placeNext(groups, item, stood.current.after, LEADS), today, shown: event, late }), [item, today, event, late]);
}
