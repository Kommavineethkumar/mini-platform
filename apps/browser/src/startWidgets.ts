// The Dashboard's widgets on the new tab page. The Browser does not learn how to resolve widget data: it asks the Dashboard's
// one read-only action (`dashboard.widgets.read.v1`, side effect none) for the first few widgets, already drawable, and
// draws them with the kit's renderer. No Dashboard, an old one, a locked app or a bad answer all mean the same thing here:
// no row, no error. One exception: when the Dashboard says it has widgets but none is fresh (`stale`), one quiet line in the row's
// place asks the person to open it.
import { signal } from "@preact/signals";
import { storableWidgetStyle, type WidgetStyle } from "@mini/types";
import { mini } from "./mini";
import { settings } from "./state";

export const START_WIDGETS_ACTION = "dashboard.widgets.read.v1";
/** One row, at most this many (the Dashboard's own cap, asked for explicitly so an older answer cannot grow the row). */
export const START_WIDGETS_MAX = 4;
/**
 * A card older than this is not drawn. The Dashboard only keeps the numbers up to date while it is open, so older ones would look live
 * on a new tab page and not be. The Dashboard holds the same limit on its side (`START_MAX_AGE_MS`); this guards against an older answer.
 */
export const START_WIDGETS_MAX_AGE_MS = 3 * 60 * 60 * 1000;
/** The Dashboard's app id, for the quiet "Open Dashboard" link. */
export const DASHBOARD_APP = "dev.mini.dashboard";

export interface StartWidgetCard {
  id: string;
  title: string;
  /** `WidgetData` as the Dashboard normalized it. Drawn by the kit; never read here. */
  data: Record<string, unknown>;
  /** The widget's `privacy`, handed to `mini.redactWidget` before it is drawn. */
  privacy?: string;
  /** How the widget looks on the Dashboard (never the default look), so it looks the same here. */
  style?: WidgetStyle;
  /** When the Dashboard read the data (ms since epoch). */
  at: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The answer, read defensively: well-formed, recent cards only, in the Dashboard's order, at most `START_WIDGETS_MAX`. */
export function readStartWidgets(raw: unknown, now: number = Date.now()): StartWidgetCard[] {
  if (!isObj(raw) || !Array.isArray(raw.widgets)) return [];
  const out: StartWidgetCard[] = [];
  const seen = new Set<string>();
  for (const w of raw.widgets) {
    if (out.length >= START_WIDGETS_MAX) break;
    if (!isObj(w) || typeof w.id !== "string" || !w.id || seen.has(w.id)) continue;
    if (typeof w.title !== "string" || !w.title.trim() || !isObj(w.data) || typeof w.data.kind !== "string") continue;
    if (typeof w.at !== "number" || !Number.isFinite(w.at) || now - w.at > START_WIDGETS_MAX_AGE_MS) continue; // no age, or too old: not drawn as if it were live
    seen.add(w.id);
    const style = storableWidgetStyle(w.style);
    out.push({ id: w.id, title: w.title.trim().slice(0, 120), data: w.data, ...(typeof w.privacy === "string" ? { privacy: w.privacy } : {}), ...(style ? { style } : {}), at: w.at });
  }
  return out;
}

/** True only when the Dashboard says, in so many words, that the person has widgets but none is fresh enough to show. Never inferred. */
export function readStartStale(raw: unknown): boolean {
  return isObj(raw) && raw.stale === true;
}

/** `workspace` is the one the cards were read for: the Dashboard is per workspace, and the Browser stays open across a switch. `stale` is the Dashboard's word that it has widgets but none fresh. */
export type StartWidgetsState = { status: "idle" | "loading" | "ready"; widgets: StartWidgetCard[]; workspace?: string; stale?: boolean };
export const startWidgets = signal<StartWidgetsState>({ status: "idle", widgets: [] });
/** Goes up when the workspace changes under an open page, so the row asks again for the new one. */
export const startWidgetsEpoch = signal(0);

const workspaceNow = (): string | undefined => mini.context?.workspace;
/** The cards on hand, or none when they were read for another workspace. */
export const startWidgetsHere = (s: StartWidgetsState): StartWidgetCard[] => (s.workspace === workspaceNow() ? s.widgets : []);
/** Whether to ask the person to open the Dashboard: only for the workspace it was said for, and only when there is no card to draw. */
export const startWidgetsStaleHere = (s: StartWidgetsState): boolean => s.workspace === workspaceNow() && s.stale === true && !s.widgets.length;

let token = 0;
/** When the Dashboard last answered (or failed to), and whether a question is still out. */
let answeredAt = 0;
let asking = false;
/** How long an answer is reused. A new tab inside this window asks nothing, so the Dashboard's Activity is not filled with our reads. */
export const START_WIDGETS_FRESH_MS = 60_000;

/** Ask the Dashboard for the row. Asks nothing while the setting is off, while a question is out, or inside `START_WIDGETS_FRESH_MS` of the last answer. Never throws. */
export async function loadStartWidgets(): Promise<void> {
  if (!settings.peek().startWidgets) { answeredAt = 0; return; }
  const workspace = workspaceNow();
  // Another workspace's answer is no answer: drop it (and any question still out) before deciding whether to ask.
  if (startWidgets.peek().status !== "idle" && startWidgets.peek().workspace !== workspace) resetStartWidgets();
  if (asking || (answeredAt && Date.now() - answeredAt < START_WIDGETS_FRESH_MS)) return;
  // Keep what is on screen while the Dashboard answers again: the row does not blink on every new tab.
  if (startWidgets.peek().status === "idle") startWidgets.value = { status: "loading", widgets: [], workspace };
  const mine = ++token;
  asking = true;
  let widgets: StartWidgetCard[] = [];
  let stale = false;
  try {
    // Many people have no Dashboard: a call that can only be refused would stand as an error in the log at every new tab.
    const there = await mini.actions.list({ ids: [START_WIDGETS_ACTION] });
    if (mine === token && there.some((a) => a?.id === START_WIDGETS_ACTION)) {
      const answer = await mini.call(START_WIDGETS_ACTION, { limit: START_WIDGETS_MAX });
      widgets = readStartWidgets(answer);
      stale = !widgets.length && readStartStale(answer);
    }
  } catch { /* the Dashboard is not there, or not ready: no row */ }
  if (mine !== token) return;
  asking = false;
  if (workspace !== workspaceNow()) { resetStartWidgets(); return; } // the person switched while the Dashboard answered
  answeredAt = Date.now();
  startWidgets.value = { status: "ready", widgets, workspace, ...(stale ? { stale } : {}) };
}

/** The workspace changed (the SDK's `context` event): forget the old one's cards at once and let an open page ask again. */
export function startWidgetsContextChanged(): void {
  const s = startWidgets.peek();
  if (s.status !== "idle" && s.workspace === workspaceNow()) return;
  resetStartWidgets();
  startWidgetsEpoch.value++;
}

/** Forget the answer and any question still out. */
export function resetStartWidgets(): void { token++; asking = false; answeredAt = 0; startWidgets.value = { status: "idle", widgets: [] }; }
