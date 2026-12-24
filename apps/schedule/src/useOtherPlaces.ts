// Asks the shell for the person's events in their other workspaces (otherPlaces.ts), for the days on screen: when the days change, when the
// view is seen again, and every five minutes while it is. Nothing is posted while the switch is off. What is heard lives in memory, and goes
// at once when the shell says `{}` (someone else may be looking, the switch went off) or another schedule opens.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { createLabSwitch, type LabCommandSource } from "@mini/kit";
import { mini } from "@mini/sdk";
import { postGravityToShell as postToShell } from "@mini/sdk/gravity";
import type { Span } from "./model";
import { HIDDEN_KEY, NO_OTHERS, askDays, readHidden, readOthers, type AwayItem, type Others, type Place } from "./otherPlaces";

/** The shell's words (ui/shell/src/frame/otherScheduleFrames.ts), and what Schedule posts (ui/shell/src/state/otherSchedulesMsg.ts). */
export const OTHERS_LAB = "labs.otherSchedules", OTHERS_TOLD = "labs.otherSchedules.places", OTHERS_ASKED = "schedule.others", OTHERS_OPEN = "schedule.others.open";
const AGAIN_MS = 5 * 60_000;

export const othersLab = createLabSwitch(OTHERS_LAB);
const heard = new Set<(o: Others) => void>();
/** Follow the shell. Call before the handshake, so that a word sent right after it is not missed. */
export function watchOthers(m: LabCommandSource = mini): () => void {
  const offs = [othersLab.watch(m), m.on("command", (cmd) => { if (cmd?.name === OTHERS_TOLD) for (const fn of [...heard]) fn(readOthers(cmd.args)); })];
  return () => { for (const off of offs) off(); };
}

export interface OtherPlacesNow extends Others {
  on: boolean;
  /** The days changed and the shell has not answered yet. */
  waiting: boolean;
  /** Places the person hid, and `items` without what is in them. */
  hidden: ReadonlySet<string>;
  shown: readonly AwayItem[];
  toggle(place: Place): void;
  open(item: AwayItem): void;
}

/** `schedule`: which one is open, null while none is. `ahead`: days a dialog looks at beyond the ones shown. */
export function useOtherPlaces(o: { schedule: string | null; first: number; last: number; ahead: Span | null }): OtherPlacesNow {
  const on = othersLab.use() && o.schedule !== null;
  const { from, to } = askDays(o.first, o.last, o.ahead);
  const [told, setTold] = useState<{ schedule: string | null; days: string; what: Others }>({ schedule: null, days: "", what: NO_OTHERS });
  const asking = useRef({ schedule: o.schedule, days: "" });
  asking.current = { schedule: o.schedule, days: `${from} ${to}` };
  useEffect(() => {
    if (!on) { setTold({ schedule: null, days: "", what: NO_OTHERS }); return; }
    const hear = (what: Others) => setTold({ ...asking.current, what });
    heard.add(hear);
    return () => { heard.delete(hear); };
  }, [on, o.schedule]);
  useEffect(() => (on ? mini.activeInterval(() => postToShell({ type: OTHERS_ASKED, from, to }), AGAIN_MS, { immediate: true, resume: "always" }) : undefined), [on, o.schedule, from, to]);

  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const chosen = useRef(false);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    chosen.current = false;
    mini.cap<{ value?: unknown }>("storage.kv", "get", { key: HIDDEN_KEY })
      .then((r) => { if (alive && !chosen.current) setHidden(readHidden(r?.value)); }, () => { /* nothing remembered: all are shown */ });
    return () => { alive = false; };
  }, [on, o.schedule]);
  const toggle = (p: Place) => {
    chosen.current = true;
    const next = new Set(hidden);
    if (!next.delete(p.key)) next.add(p.key);
    setHidden(next);
    mini.cap("storage.kv", "set", { key: HIDDEN_KEY, value: [...next] }).catch(() => { /* kept for this session only */ });
  };

  const what = on && told.schedule === o.schedule ? told.what : NO_OTHERS;
  const shown = useMemo(() => (hidden.size ? what.items.filter((i) => !hidden.has(i.place.key)) : what.items), [what, hidden]);
  return { on, waiting: on && told.days !== asking.current.days, ...what, hidden, shown, toggle, open: (i) => postToShell({ type: OTHERS_OPEN, place: i.place.key, id: i.id, day: i.day }) };
}
