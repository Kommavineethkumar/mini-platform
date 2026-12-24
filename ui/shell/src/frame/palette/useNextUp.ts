// The one row before anything is typed (state/nextUp.ts). Schedule is asked for today and tomorrow after the launcher has been
// drawn, and its answer is kept in memory for the next openings, so the row is mostly there from the first paint and leads. One that
// comes later stands under the group the selected row is in, so that row stays where it is. Nothing is asked or shown while
// Mini is locked, while presenting or sharing the screen, or with the switch off.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ActionInfo, Context } from "@mini/types";
import { api } from "../../api/client";
import { lockedNow, presenting, shieldFromGlance } from "../../state/audience";
import { audienceSettings } from "../../state/audienceModel";
import { EVENTS_LIST } from "../../state/crossSources";
import { dayKey, readEvents, type Thing } from "../../state/dayGlance";
import { screenShared } from "../../state/glanceSafeStore";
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

let kept: { ws: string; at: number; things: Thing[] } | null = null;
const keptFor = (ws: string, now: number) => (kept && kept.ws === ws && now - kept.at < KEPT_MS && now >= kept.at ? kept : null);
/** Tests only. */
export const forgetNextUp = (): void => { kept = null; };

export interface NextUpOptions {
  /** Nothing typed, everything looked in, unlocked. */
  on: boolean; standalone: boolean; actions: readonly ActionInfo[]; workspace: string; context?: Context; opening: number;
  /** The row selected now. */
  selected: () => string | null;
}

export function useNextUp({ on, standalone, actions, workspace, context, opening, selected }: NextUpOptions): { place: (groups: PaletteGroup[]) => PaletteGroup[] } {
  // The floating launcher hears no change of the switch or of Presenting, so it reads both as it is shown, and waits for the answer.
  const [seen, setSeen] = useState<{ opening: number; hide: boolean } | null>(null);
  useMemo(reloadNextUp, [opening]);
  useEffect(() => {
    if (!standalone) return;
    let live = true;
    api.coreSettings().then((s) => { if (live) setSeen({ opening, hide: audienceSettings(s).presenting }); }).catch(() => {});
    return () => { live = false; };
  }, [standalone, opening]);
  const hidden = lockedNow.value || presenting.value || shieldFromGlance.value || screenShared.value || (standalone && (seen?.opening !== opening || seen.hide));
  const show = nextUpOn.value && !hidden, went = wentOff.value;
  const appId = actions.find((a) => a.id === EVENTS_LIST && a.sideEffect === "none")?.appId;

  const [now, setNow] = useState(Date.now);
  const [answer, setAnswer] = useState(0);
  const key = `${workspace} ${opening}`;
  useEffect(() => { if (lockedNow.value) kept = null; }, [lockedNow.value]);
  useEffect(() => {
    if (!on || !show || !appId || Date.now() - (keptFor(workspace, Date.now())?.at ?? 0) < FRESH_MS) return;
    let live = true;
    const t = setTimeout(() => {
      const at = Date.now(), today = startOfDay(at);
      api.invoke({ action: EVENTS_LIST, input: { from: dayKey(today), to: dayKey(addDays(today, 1)), limit: 100 }, ...(context ? { context } : {}) }).then((r) => {
        if (!live || r.status !== "ok") return;
        const things = readEvents(r.output, appId, today, at).things.map((x) => (x.hit && context ? { ...x, hit: { ...x.hit, workspace } } : x));
        kept = { ws: workspace, at, things };
        setAnswer((n) => n + 1);
      }).catch(() => { /* no row, as on most days */ });
    }, ASK_AFTER_MS);
    return () => { live = false; clearTimeout(t); };
  }, [on, show, appId, key]);

  // What was picked stays for this opening, and where: only its words move with the clock.
  const pick = useMemo((): NextUp | null => { const t = Date.now(); return on && show ? pickNextUp(keptFor(workspace, t)?.things ?? [], went, t) : null; }, [on, show, went, key, answer]);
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
  return useMemo(() => ({ place: (groups) => placeNext(groups, item, stood.current.after, LEADS) }), [item]);
}
