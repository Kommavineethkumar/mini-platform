// Reminders in the launcher, as the palette uses them: asks Platform tools for the list a moment after typing starts, once an
// opening, and hands what is pressed to reminderRun.ts, through the main window from the floating launcher.
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import type { ActionInfo, Context } from "@mini/types";
import { api } from "../../api/client";
import type { CrossHit } from "../../state/crossSearch";
import type { QuickReminder } from "../../state/quickAdd";
import type { PaletteItem } from "../../state/rank";
import { REMINDERS_APP, REMINDER_LIST } from "../../state/reminderTimersModel";
import { dateValue, timeValue } from "../../state/snoozePick";
import { failToast, openCore } from "../../state/store";
import { readReminders, setInput, type Reminder } from "../../pages/reminders/logic";
import type { RowAction } from "../picker/Actions";
import type { Place } from "../picker/Place";
import { holdFloating } from "./floating";
import type { PaletteGroup } from "./bar";
import { quickForm, quickFromForm } from "./quickAdd";
import { canJoinNow, findReminders, nextEventOf, placeReminders, readRemindersAsk, reminderOf, reminderRow, reminderVerbs, wentOf, wentVerbs, type ReminderJob, type ReminderVerb } from "./reminders";

const AFTER_MS = 180;

export interface RemindersOptions {
  /** Off while Mini is locked, or when only one place or one kind of thing is looked in. */
  on: boolean; q: string; actions: readonly ActionInfo[]; workspace: string; context?: Context;
  /** Which opening of the launcher this is: a floating one shown again asks again. */
  opening: number;
  /** Rows are about to come in, so the selected one can be followed. */
  before: () => void;
}
export interface ReminderDeps {
  standalone: boolean;
  close: () => void;
  push: (p: Place) => void;
  /** Hand a message to the main window; false when it is too big to be sent, which the launcher then says. */
  send: (payload: Record<string, unknown>) => boolean;
  said: (text: string) => void;
  notice: (text: string) => void;
  join: (h: CrossHit) => void;
  /** Return on the same row, were it found by typing. */
  run: (it: PaletteItem) => void;
  /** The found thing's own actions. */
  rows: (it: PaletteItem) => RowAction[];
}

const verbsOf = (it: PaletteItem | undefined): ReminderVerb[] => { const r = reminderOf(it), w = wentOf(it), now = Date.now(); return r ? reminderVerbs(r, now) : w ? wentVerbs(w, now) : []; };
const canJoin = (it: PaletteItem, d: ReminderDeps): RowAction | undefined => { const h = nextEventOf(it); return h && canJoinNow(h, Date.now()) ? d.rows(it).find((a) => a.id === "join") : undefined; };
const asFound = (it: PaletteItem): PaletteItem => { const h = nextEventOf(it); return h ? { ...it, id: h.id, title: h.title } : it; };

const asQuick = (r: Reminder): QuickReminder => ({ kind: "reminder", title: r.text, at: r.at ?? Date.now(), needsTime: false, repeat: r.every ? { every: r.every } : r.daily ? { daily: r.daily, ...(r.days ? { days: r.days } : {}) } : r.repeats ? { repeats: r.repeats, day: r.day ?? new Date(r.at ?? Date.now()).getDate() } : null, notes: [] });
/** The fields hold whole minutes, so a day and time left as they were keep the moment to the second. */
const sameTime = (a: number, b: number | null): boolean => b !== null && dateValue(a) === dateValue(b) && timeValue(a) === timeValue(b);
const changed = (r: Reminder, q: QuickReminder): Reminder => ({ ...r, text: q.title, ...(q.repeat && "every" in q.repeat ? { every: q.repeat.every } : q.repeat && "daily" in q.repeat ? { daily: q.repeat.daily } : { at: sameTime(q.at, r.at) ? r.at : q.at, ...(q.repeat ? { day: q.repeat.day } : {}) }) });

function act(v: ReminderVerb, r: Reminder | null, d: ReminderDeps): void {
  const x = v.does;
  const go = (job: ReminderJob): void => {
    if (d.standalone && !d.send({ kind: "reminder", job })) return;
    d.close();
    if (!d.standalone) void import("./reminderRun").then((m) => m.runReminder(job), failToast);
  };
  switch (x.do) {
    case "open": if (!r) return; d.close(); if (d.standalone) d.send({ kind: "route", route: `reminders/${r.id}` }); else openCore("reminders", r.id, { at: Date.now() }); return;
    case "copy": void holdFloating(navigator.clipboard.writeText(x.text).then(() => d.said("Copied the reminder's text."), () => d.notice("Mini could not copy that."))); d.close(); return;
    case "change": {
      if (!r) return;
      const quick = asQuick(r), form = quickForm(quick);
      d.push({ kind: "form", title: "Change reminder", icon: "bell", appId: REMINDERS_APP, fields: form.fields, values: form.values, submit: "Save", done: (given) => {
        const next = quickFromForm(quick, given, Date.now());
        if (typeof next === "string") return next;
        const input = next.kind === "reminder" ? setInput(changed(r, next)) : null;
        if (!input) return "Mini could not do that. Try again.";
        go({ do: "set", reminder: r, input });
      } });
      return;
    }
    default: go(x);
  }
}

export function useReminders({ on, q, actions, workspace, context, opening, before }: RemindersOptions) {
  const ask = useMemo(() => (on ? readRemindersAsk(q) : null), [on, q]);
  const list = actions.find((a) => a.id === REMINDER_LIST && a.sideEffect === "none")?.appId;
  const key = `${workspace} ${opening}`, wanted = !!ask && !!list;
  const [got, setGot] = useState<{ key: string; all: Reminder[] } | null>(null);
  useEffect(() => { if (!on) setGot(null); }, [on]);
  useEffect(() => {
    if (!wanted || got?.key === key) return;
    let live = true;
    const t = setTimeout(() => {
      api.invoke({ action: REMINDER_LIST, input: {}, ...(context ? { context } : {}) }).then((r) => {
        if (!live || r.status !== "ok") return;
        before();
        setGot({ key, all: readReminders({ reminders: ((r.output as { reminders?: { private?: unknown }[] } | null)?.reminders ?? []).filter((x) => x?.private !== true) }) });
      }).catch(() => { /* the search says what did not answer; reminders still come at their time */ });
    }, AFTER_MS);
    return () => { live = false; clearTimeout(t); };
  }, [wanted, key, got]);
  const items = useMemo(() => { const now = Date.now(); return ask && got?.key === key ? findReminders(got.all, ask, now).map((r) => reminderRow(r, now)) : []; }, [ask, got, key]);
  /** `other`: the answer about a day leads, and lists its reminders itself. */
  const place = useCallback((groups: PaletteGroup[], other: boolean, keep = 0) => (other && !ask?.list ? groups : placeReminders(groups, ask, items, keep)), [ask, items]);
  return {
    items, place,
    /** Return on one of these rows. False when it is another kind of row. */
    run(it: PaletteItem, d: ReminderDeps): boolean {
      const h = nextEventOf(it);
      if (h) { if (canJoin(it, d)) d.join(h); else d.run(asFound(it)); return true; }
      const v = verbsOf(it)[0];
      if (v) act(v, reminderOf(it), d);
      return !!v;
    },
    verb: (it: PaletteItem | undefined, d: ReminderDeps): string | null => (!it ? null : nextEventOf(it) ? (canJoin(it, d) ? "join" : "open") : verbsOf(it)[0]?.short ?? null),
    /** The Actions menu of one of these rows; null for any other. */
    menu(it: PaletteItem, d: ReminderDeps): RowAction[] | null {
      if (nextEventOf(it)) {
        const join = canJoin(it, d);
        return [...(join ? [join] : []), { id: "open", title: "Open it", icon: "cal", run: () => d.run(asFound(it)) }, ...d.rows(it).filter((a) => a.id !== "join")];
      }
      const verbs = verbsOf(it);
      return verbs.length ? verbs.map((v) => ({ id: v.id, title: v.title, icon: v.icon, ...(v.keywords ? { keywords: v.keywords } : {}), ...(v.id === "off" ? { section: "away" } : {}), run: () => act(v, reminderOf(it), d) })) : null;
    },
  };
}
