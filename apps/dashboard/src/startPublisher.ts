// Keeps the note the Browser's new tab page reads (`dashboard.widgets.read.v1`).
//
// A worker cannot read an app's widget: the host's widget runtime answers over HTTP only, and only this open window has it. So while the
// Dashboard is open it writes down what it just drew, the first few widgets as drawable data, and the worker hands that back. It only
// writes a small note; it never changes the layout, and what it writes is what is already on screen. The worker hands each card back
// only while it is at most `START_MAX_AGE_MS` (three hours) old, and builds Recent activity itself, so that card is never from here.
import { effect } from "@preact/signals";
import { activityData } from "./core/activityWidget";
import type { Recent } from "./core/recent";
import { noteOf, START_KEY, type DrawnWidget, type StartNote } from "./core/startWidgets";
import type { Instance, WidgetData } from "./core/types";
import type { Kv, Store, WState } from "./store";

export interface StartOptions {
  workspace: () => string;
  now?: () => number;
  /** Wait this long for the Dashboard to settle before writing (it redraws as each widget arrives). Default 2 s. */
  delayMs?: number;
  /** An unchanged note is not written again within this long; after it, the next redraw writes even if nothing differs. Default 5 min. It does not make a card younger: a card's age is its data's own fetch time, so a widget refreshed less often than `START_MAX_AGE_MS` leaves the new tab page between refreshes. */
  renewMs?: number;
}

/** The part of the Store the note is made from. */
export type StartSource = Pick<Store, "doc" | "docWorkspace" | "state" | "decl" | "titleOf" | "takenText"> & Partial<Pick<Store, "dayParts" | "projectTiles">>;

/** The widgets that can be handed to another app's page as `WidgetData`: an app's, a custom one, and the built-in Recent activity. */
const handable = (inst: Instance): boolean => inst.ref.t === "app" || inst.ref.t === "custom" || (inst.ref.t === "builtin" && inst.ref.id === "activity");

/**
 * What a widget on this Dashboard is drawing right now, or null if it is not one to hand to another app's page. The other built-ins
 * (greeting, Needs you, links, clock, today, summary) and pinned actions are views of the Dashboard's own, not `WidgetData`, so they
 * are left out; Recent activity is the one built-in whose data is the same list the worker serves as `dashboard.widget.activity.v1`.
 */
export function drawnOf(store: StartSource, inst: Instance, st: WState, now: number): DrawnWidget | null {
  if (!handable(inst)) return null;
  if (st.status !== "ok" || st.data === undefined) return null; // loading, or its source failed: nothing honest to show
  if (st.host?.status === "paused") return null;
  if (store.takenText(inst, st)) return null; // an area it needs was taken back
  const decl = inst.ref.t === "builtin" ? undefined : store.decl(inst);
  if (decl?.privacy === "secret") return null; // never copied out of the Dashboard
  const at = st.at ?? now;
  const style = inst.style;
  // Recent activity is shaped the way the worker shapes it, from the log alone: the names on the Dashboard's own tile stay here.
  const data = inst.ref.t === "builtin" ? activityData((st.data as Recent).log, 5, at) : (st.data as WidgetData);
  const privacy = inst.ref.t === "builtin" ? "private" : decl?.privacy;
  return { id: inst.id, title: inst.title ?? data.title ?? store.titleOf(inst), data, privacy, ...(style ? { style } : {}), at };
}

/** Same widgets, in the same order, saying the same things (the fetch times, the card's and the data's own, do not count). */
const said = (n: StartNote): string => JSON.stringify(n.widgets.map(({ at: _at, data, ...rest }) => ({ ...rest, data: { ...data, updatedAt: undefined } })));
const sameNote = (a: StartNote, b: StartNote): boolean => said(a) === said(b);

/** Start keeping the note. Returns the function that stops it. */
export function watchStart(store: StartSource, kv: Pick<Kv, "set">, o: StartOptions): () => void {
  const now = o.now ?? Date.now;
  const delay = o.delayMs ?? 2000;
  const renew = o.renewMs ?? 5 * 60_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last: { workspace: string; note: StartNote; at: number } | undefined;

  const stop = effect(() => {
    const doc = store.doc.value;
    if (!doc) return;
    const at = now();
    const drawn: DrawnWidget[] = [];
    let loading = false;
    const aside = store.dayParts?.aside.value, kept = store.projectTiles?.record.value;
    for (const inst of doc.items) {
      if (!handable(inst) || aside?.has(inst.id)) continue; // kept for another part of the day (Labs): not drawn
      if (kept && Object.hasOwn(kept, inst.id)) continue; // kept for a project: other apps and the Agent read this note, in the project or not
      const st = store.state(inst.id).value;
      if (st.status === "loading" && st.data === undefined && !st.late) loading = true;
      const one = drawnOf(store, inst, st, at);
      if (one) drawn.push(one);
    }
    const note = noteOf(drawn, at);
    // Still loading and nothing to say yet: leave the last note alone rather than blank it while the widgets arrive.
    if (!note.widgets.length && loading) return;
    // The note is filed under the workspace the doc was read for, never the one on screen now: while the Dashboard is hidden a
    // workspace switch leaves the old doc in place until it is shown again, and that doc must not be written under the new key.
    const workspace = store.docWorkspace;
    if (timer !== undefined) clearTimeout(timer);
    if (workspace !== o.workspace()) { timer = undefined; return; }
    timer = setTimeout(() => {
      timer = undefined;
      if (o.workspace() !== workspace) return; // the person moved on; the next draw writes for the new one
      const t = now();
      if (last && last.workspace === workspace && sameNote(last.note, note) && t - last.at < renew) return;
      last = { workspace, note, at: t };
      void Promise.resolve(kv.set(START_KEY, note, workspace)).catch(() => { last = undefined; }); // best effort: the page just shows nothing
    }, delay);
  });
  return () => { stop(); if (timer !== undefined) clearTimeout(timer); timer = undefined; };
}
