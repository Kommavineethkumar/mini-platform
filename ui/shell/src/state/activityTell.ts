// "Tell me about new ones" on a saved view of Activity (pages/activity/views.ts): the host sends each new line of the log as it is
// written, so a line that a view matches can be said at once, wherever the person is in Mini. A message names the view and the
// thing, or how many when several came together, and opens the page on that view. One view speaks at most once a minute; what comes
// in between is counted and said together. What the person did themself is never said. Do Not Disturb and the rest of Mini's own
// rules for messages hold, since it goes through `toast`.
//
// Nothing listens until a view asks for it, and the page's logic is loaded only then.
import type { ActivityEvent, MiniEvent } from "@mini/types";
import { appById, contexts, eventTaps, openCore, toast } from "./store";

/** Things that come together are said together. */
export const GATHER_MS = 2500;
/** One view speaks no more often than this. */
export const EVERY_MS = 60_000;

const SAVED_KEY = "mini.activity.saved", SAVED_EVENT = "mini:activity-saved";
const asked = (): boolean => { try { return /"tell":true/.test(localStorage.getItem(SAVED_KEY) ?? ""); } catch { return false; } };

interface Waiting { events: ActivityEvent[]; timer?: ReturnType<typeof setTimeout>; last: number }

/** The words of one message. */
export function tellWords(name: string, events: readonly ActivityEvent[], line: (e: ActivityEvent) => string): string {
  const one = events.length === 1 ? events[0] : undefined;
  return one ? `${name}: ${line(one)}` : `${name}: ${events.length.toLocaleString()} new`;
}

type Logic = Pick<typeof import("../pages/activity/logic"), "applyFilter" | "eventLine" | "isLookUp"> & Pick<typeof import("../pages/activity/views"), "loadSaved"> & { workspaceName: typeof import("../pages/common/scopes")["workspaceName"] };

let stop: (() => void) | undefined;
let logic: Logic | undefined;
const waiting = new Map<string, Waiting>();

function say(id: string) {
  const w = waiting.get(id), l = logic;
  if (!w || !l) return;
  w.timer = undefined;
  // Read again: it can have been renamed, removed or asked to be quiet since.
  const view = l.loadSaved().find((v) => v.id === id && v.tell), events = w.events;
  w.events = [];
  if (!view || !events.length) return;
  w.last = Date.now();
  const names = Object.fromEntries([...appById.peek()].map(([app, a]) => [app, a.manifest.name]));
  const line = (e: ActivityEvent) => l.eventLine(e, names, (ws) => l.workspaceName(contexts.peek() ?? undefined, ws));
  toast(tellWords(view.name, events, line), { icon: "bell", private: true, action: "Show", onAction: () => { openCore("activity", "", { saved: id, at: Date.now() }); } });
}

function hear(ev: MiniEvent) {
  if (ev.type !== "activity.appended" || !logic) return;
  const e = ev.activity as ActivityEvent | undefined;
  if (!e || typeof e.at !== "number" || !e.actor || e.actor.kind === "user" || logic.isLookUp(e)) return;
  for (const v of logic.loadSaved()) {
    if (!v.tell || !logic.applyFilter([e], v).length) continue;
    const w = waiting.get(v.id) ?? { events: [], last: 0 };
    waiting.set(v.id, w);
    w.events.push(e);
    w.timer ??= setTimeout(() => say(v.id), Math.max(GATHER_MS, w.last + EVERY_MS - Date.now()));
  }
}

async function follow() {
  if (!asked()) { eventTaps.delete(hear); for (const w of waiting.values()) clearTimeout(w.timer); waiting.clear(); return; }
  if (!logic) {
    const [a, v, s] = await Promise.all([import("../pages/activity/logic"), import("../pages/activity/views"), import("../pages/common/scopes")]);
    logic = { applyFilter: a.applyFilter, eventLine: a.eventLine, isLookUp: a.isLookUp, loadSaved: v.loadSaved, workspaceName: s.workspaceName };
  }
  if (stop && asked()) eventTaps.add(hear);
}

/** Starts listening for the views that ask; gives what undoes it. Another window's change of the views counts too. */
export function startActivityTell(): () => void {
  if (stop) return stop;
  const change = () => { void follow().catch(() => { /* tried again with the next change, or the next start */ }); };
  const other = (e: StorageEvent) => { if (e.key === SAVED_KEY) change(); };
  window.addEventListener(SAVED_EVENT, change);
  window.addEventListener("storage", other);
  stop = () => {
    window.removeEventListener(SAVED_EVENT, change);
    window.removeEventListener("storage", other);
    eventTaps.delete(hear);
    for (const w of waiting.values()) clearTimeout(w.timer);
    waiting.clear();
    stop = undefined;
  };
  change();
  return stop;
}
