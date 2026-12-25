// "What this can lead to", the live half (the steps and their words: state/nextStepsModel.ts). An app says that the person finished
// their first real thing there (`first.done`, @mini/types/firstDone); here Mini looks whether the one step that follows would be new
// to them, and hands it to the tips (state/moments.ts), which decide alone whether and when it shows. A press does it with what the
// apps already have, says where it is, and offers Undo. What was finished is kept in memory only.
import * as MINI from "@mini/types/appIds";
import { FIRST_THINGS, type FirstDoneMessage } from "@mini/types/firstDone";
import { api } from "../api/client";
import { bundledApps, loadBundledApps } from "../state/bundledApps";
import { lookNow, momentGate, momentKnown, momentMemory, nextNow, opensOf, setNext, tickWidget } from "../state/moments";
import { NEXT, timeSaid, knowsBoth, nextFor, type NextId, type NextReady } from "../state/nextStepsModel";
import { addAppReady } from "../state/startGoals";
import { activeContext, appById, dismissToast, failToast, openView, toast } from "../state/store";
import { loadUsage, usageInfo } from "../state/usage";
import { DASHBOARD_APP, addAllToSidebar, addToDashboard, dashboardTakesSets, onDashboard, removeAllFromSidebar, takeOffDashboard } from "../state/widgets";
import { sameContext } from "../state/contextSwitch";
import { tapFrameMessages } from "./bridge";

const SCHEDULE = MINI.schedule;
/** Schedule's own switch for "Dates from your apps", and whether one app is among the picked ones. */
const DATES_SETTING = "labsAppDates";
const DATES_FROM = "schedule.dates.from.v1";
const BILLS_WIDGET = "upcoming";
const HOUR = 60;

/** The step works on the very thing that was finished, so it cannot be done later from Settings. */
export const nextNeedsThing = (id: NextId): boolean => id === "nextProject" || id === "nextTodos";

async function call<T>(action: string, input: Record<string, unknown>): Promise<T> {
  const r = await api.invoke({ action, input });
  if (r.status === "ok") return r.output as T;
  throw new Error(r.status === "pending" ? "Mini asks you first. Check Requests." : r.error.message);
}

// ---------------------------------------------------------------- would it be new to them?

const datesShown = async (app: string): Promise<boolean> => (await call<{ on?: boolean }>(DATES_FROM, { app })).on === true;

/** Null: not worth a word (they have it, they know both apps, or it cannot be done here). Else ready to offer. */
export async function worthOffering(id: NextId, done: NextReady["done"]): Promise<NextReady | null> {
  const { from, to } = NEXT[id];
  if (!usageInfo.peek()) await loadUsage();
  if (to && knowsBoth(opensOf(from), opensOf(to))) return null;
  if (to === null) return tickWidget(from) ? { id, done } : null;
  const there = appById.peek().get(to);
  if (!there) {
    await loadBundledApps();
    const adds = bundledApps.peek().get(to)?.name;
    return adds ? { id, done, adds } : null;
  }
  // An app the person turned off stays off.
  if (!there.enabled) return null;
  if (id === "nextBills") return dashboardTakesSets() && !(await onDashboard(from, BILLS_WIDGET)) ? { id, done } : null;
  if (id === "nextTrip" || id === "nextDinners") {
    const can = there.manifest.actions?.some((a) => a.id === DATES_FROM);
    return can && !(await datesShown(from)) ? { id, done } : null;
  }
  return { id, done };
}

let asked = 0;
/** An app said what the person finished, or that it is not so any more. Exported for tests. */
export async function heardFirstDone(app: string, { gone, ...done }: FirstDoneMessage): Promise<void> {
  const id = nextFor(done.what);
  if (!id || FIRST_THINGS[done.what] !== app) return;
  const turn = ++asked, was = nextNow(), known = momentMemory.peek();
  if (gone) { if (was?.id === id) setNext(null); return; }
  if (known.shown.includes(id) || known.done.includes(id)) return;
  const gate = momentGate();
  // Not today, or not at all: nothing is looked up for it.
  if (gate === "off" || gate === "today") return;
  const next = was?.id === id ? { ...was, done } : await worthOffering(id, done).catch(() => null);
  if (!next || turn !== asked) return;
  setNext(next);
  lookNow();
}

let wired = false;
/** Idempotent. */
export function wireNextSteps(): void {
  if (wired) return;
  wired = true;
  tapFrameMessages((ctx, msg) => {
    if (msg.type !== "first.done") return;
    // A frame of another workspace kept warm says nothing about this one.
    if (ctx.context && activeContext.peek() && !sameContext(ctx.context, activeContext.peek())) return;
    const { type: _type, ...done } = msg;
    void heardFirstDone(ctx.appId, done);
  });
}

// ---------------------------------------------------------------- doing it

const undo = (run: () => Promise<unknown>) => ({ action: "Undo", undo: true, onAction: () => { void run().catch(failToast); } });
const show = (app: string, params?: Record<string, unknown>) => openView({ appId: app, viewId: "main", ...(params ? { params } : {}) });

/** The days one app knows, beside the person's events: Schedule's own "Dates from your apps", with this app picked. */
async function showDates(from: string, words: string, day?: string): Promise<void> {
  const was = (await api.settings(SCHEDULE))[DATES_SETTING] === true;
  await call(DATES_FROM, { app: from, show: true });
  if (!was) await api.saveSettings(SCHEDULE, { [DATES_SETTING]: true });
  show(SCHEDULE, day ? { day } : undefined);
  toast(words, { icon: "check", ...undo(async () => {
    await call(DATES_FROM, { app: from, show: false });
    if (!was) await api.saveSettings(SCHEDULE, { [DATES_SETTING]: false });
  }) });
}

interface Made { created?: boolean; start?: string; end?: string; message?: string; undo?: { action: string; input: Record<string, unknown> } }
/** The next free hour of the week, for the project that was just set up. */
async function hourFor(name: string | undefined): Promise<void> {
  const { times } = await call<{ times: { start: string; end: string }[] }>("schedule.time.open.v1", { minutes: HOUR, limit: 1 });
  const t = times[0];
  if (!t) { show(SCHEDULE); toast("No free hour in the next four weeks. Pick a time yourself.", { icon: "cal" }); return; }
  const made = await call<Made>("schedule.event.create.v1", { title: name ?? "Work on my project", date: t.start.slice(0, 10), time: t.start.slice(11, 16), minutes: HOUR });
  if (!made.created) throw new Error(made.message ?? "Schedule could not add the hour.");
  const back = made.undo;
  toast(`An hour in Schedule: ${timeSaid(t.start)}`, { icon: "cal", private: true, ...(back ? undo(() => call(back.action, back.input)) : {}), second: { label: "Show it", run: () => show(SCHEDULE, { day: t.start.slice(0, 10) }) } });
}

async function billsOnDashboard(from: string): Promise<void> {
  if (await onDashboard(from, BILLS_WIDGET)) { show(DASHBOARD_APP); toast("Your bills are on the Dashboard already.", { icon: "check" }); return; }
  const id = await addToDashboard({ widget: { appId: from, widget: BILLS_WIDGET }, size: "m" });
  toast("The Dashboard shows what comes out next.", { icon: "check", ...(id ? undo(() => takeOffDashboard([id])) : {}), second: { label: "Show it", run: () => show(DASHBOARD_APP) } });
}

function habitInSidebar(from: string): void {
  const w = tickWidget(from), ids = w ? addAllToSidebar([{ app: from, widget: w.id, size: "m" }]) : [];
  // It is what the tip about widgets that tick things off teaches.
  momentKnown("widget");
  toast(ids.length ? "Your habits are in the sidebar. Open them there to tick one." : "Your habits are in the sidebar already, or it is full.", ids.length ? { icon: "check", action: "Undo", undo: true, onAction: () => removeAllFromSidebar(ids) } : { icon: "info" });
}

/** Do what the button said, adding the app it named first. */
export async function runNext(n: NextReady): Promise<void> {
  const { from, to } = NEXT[n.id];
  try {
    if (to && !appById.peek().get(to)?.enabled) {
      const said = n.adds ? toast(`Adding ${n.adds}…`, { icon: "download" }) : null;
      const problem = await addAppReady(to);
      if (said !== null) dismissToast(said);
      if (problem) { toast(problem, { icon: "warn", action: "Open the Library", onAction: () => openView({ appId: "core", viewId: "library" }) }); return; }
    }
    switch (n.id) {
      case "nextTrip": await showDates(from, "Schedule shows the days of your trips.", n.done.day); return;
      case "nextDinners": await showDates(from, "Schedule shows your planned dinners.", n.done.day); return;
      case "nextProject": await hourFor(n.done.name); return;
      case "nextBills": await billsOnDashboard(from); return;
      // Notes' own sheet: the to-dos are ticked there, one press adds them, and what is on the Board already is not added again.
      case "nextTodos": show(from, { noteId: n.done.id, board: true, at: Date.now() }); return;
      case "nextHabit": habitInSidebar(from);
    }
  } catch (e) { failToast(e); }
}
