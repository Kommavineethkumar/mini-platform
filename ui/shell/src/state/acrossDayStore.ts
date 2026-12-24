// Today across your workspaces, the store's side (labs.acrossDay; the rules are in acrossDay.ts, the drawing in frame/HomeAcross.tsx).
//
// It reads Schedule and Board as the person, each through its own read-only action, in each workspace's own context, and only while the
// home page shows the section's place. Nothing is written down: what was read lives in memory until Mini closes, and goes with a
// workspace that is no longer the person's.
import { computed, signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import { isPersonalWorkspaceId } from "@mini/types/workspace";
import { api, type ShellApp } from "../api/client";
import { hold, lanesOf, placesOf, readDay, readDue, worthShowing, type Got, type Held, type Place, type Reading } from "./acrossDay";
import { SEARCH_SOURCE_TIMEOUT_MS, TEAMBOARD_APP } from "./crossSearch";
import { EVENTS_LIST } from "./crossSources";
import { SCHEDULE_APP, dayKey } from "./dayGlance";
import { TASKS_LIST } from "./dayGlanceAsk";
import { labAcrossDay } from "./labSignals";
import { canSplitWorkspaces, loadOtherApps, openOtherWorkspace, otherApps } from "./otherWorkspace";
import { onlyYou } from "./projectsStore";
import { now } from "./sidebar";
import { activeContext, appById, contexts, openView } from "./store";
import { visibleInterval } from "./visibleInterval";
import { orderedWorkspaces } from "./workspaceStepModel";

/** While the page stays in front, it reads again after this long. */
export const EVERY_MS = 5 * 60_000;
/** Coming back to the page or the window reads again, but not twice in a row. */
const AGAIN_MS = 10_000;
const EVENTS_MAX = 100, TASKS_MAX = 500;

const held = signal<ReadonlyMap<string, Held>>(new Map());
const where = computed(() => placesOf(contexts.value, activeContext.value));
/** The lab is on, there is another workspace, and nobody else may be looking. */
const mayRead = computed(() => labAcrossDay.value && onlyYou.value && where.value.places.length > 1);

/** What the section shows now, or null when there is nothing to draw. */
export const acrossDay = computed(() => {
  if (!mayRead.value) return null;
  const lanes = lanesOf(where.value.places, held.value, now.value, dayKey(now.value));
  return worthShowing(lanes) ? { lanes, more: where.value.more } : null;
});

// ------------------------------------------------------------------ reading

/** `ask`, or a failure once it has taken too long. */
async function inTime<T>(ask: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([ask, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("too slow")), SEARCH_SOURCE_TIMEOUT_MS); })]);
  } finally { clearTimeout(timer); }
}

/** The apps a workspace has, read again each time so one added or removed there is seen; null when that is not known. */
async function appsIn(p: Place): Promise<readonly ShellApp[] | null> {
  if (p.here) return [...appById.peek().values()];
  await inTime(loadOtherApps(p.context)).catch(() => undefined);
  const known = otherApps(p.context);
  return known.state === "ready" ? known.apps : null;
}

async function readPlace(p: Place, t: number): Promise<Reading> {
  const apps = await appsIn(p), today = dayKey(t);
  const ask = async <T>(appId: string, action: string, input: Record<string, unknown>, read: (out: unknown) => Got<T>): Promise<Got<T>> => {
    if (!apps) return "failed";
    if (!apps.some((a) => a.id === appId && a.enabled && a.manifest.actions?.some((x) => x.id === action && x.sideEffect === "none"))) return "none";
    try {
      const r = await inTime(api.invoke({ action, input, context: p.context }));
      return r.status === "ok" ? read(r.output) : "failed";
    } catch { return "failed"; }
  };
  const [events, tasks] = await Promise.all([
    ask(SCHEDULE_APP, EVENTS_LIST, { from: today, to: today, limit: EVENTS_MAX }, (out) => readDay(out, t)),
    // A personal board has one person and its tasks seldom name them: all of them are theirs, as Board's own widget counts them.
    ask(TEAMBOARD_APP, TASKS_LIST, { ...(isPersonalWorkspaceId(p.context.workspace) ? {} : { assignee: "me" }), limit: TASKS_MAX }, (out) => readDue(out, today)),
  ]);
  return { events, tasks };
}

let last = { front: "", at: 0, today: "" };
let run = 0;
/** Read every workspace's day, unless that was done less than `gap` ago in this workspace. What answered shows once all have, or ran out of time. */
export async function readAcross(gap = AGAIN_MS): Promise<void> {
  const { places } = where.peek(), t = Date.now(), today = dayKey(t), front = places.map((p) => p.key).join("\n");
  if (!mayRead.peek() || document.visibilityState === "hidden" || (last.front === front && last.today === today && t - last.at < gap)) return;
  last = { front, at: t, today };
  const n = ++run;
  const read = await Promise.all(places.map(async (p) => [p.key, await readPlace(p, t)] as const));
  if (n !== run) return; // a later read is on its way
  const mine = new Set(orderedWorkspaces(contexts.peek()).map((w) => w.context.workspace));
  const next = new Map([...held.peek()].filter(([key]) => mine.has(key.slice(0, key.lastIndexOf("|")))));
  for (const [key, r] of read) if (mine.has(key.slice(0, key.lastIndexOf("|")))) next.set(key, hold(next.get(key), r, today));
  held.value = next;
}

/** Keeps it read while the home page is drawn: at once, on a workspace switch, when the window comes back to the front, and every five minutes. */
export function useAcrossReads(): void {
  const on = mayRead.value, front = where.value.places.map((p) => p.key).join("\n");
  useEffect(() => {
    if (!on) return;
    void readAcross();
    // Going into an app beside the page blurs the window too, and is not leaving it.
    let away = false;
    const left = () => { if (document.visibilityState === "hidden" || !document.hasFocus()) away = true; };
    const back = () => { if (away && document.visibilityState !== "hidden") { away = false; void readAcross(); } };
    const seen = () => { left(); if (document.visibilityState !== "hidden") back(); };
    window.addEventListener("blur", left);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", seen);
    const stop = visibleInterval(() => void readAcross(EVERY_MS), 60_000);
    return () => {
      stop();
      window.removeEventListener("blur", left);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [on, front]);
}

// ------------------------------------------------------------------ opening

/** Open an app at something in its own workspace: `here` when that is the one in front, else in a pane beside, or by going there when there is no room for one. */
export function openIn(p: Place, appId: string, params: Record<string, unknown> | undefined, here: (appId: string, params?: unknown) => unknown): void {
  if (p.here) { here(appId, params); return; }
  if (canSplitWorkspaces.peek() && openOtherWorkspace({ context: p.context, app: appId, view: "main", params })) return;
  openView({ appId, viewId: "main", params, context: p.context });
}

/** Tests: forget what was read. */
export function resetAcrossForTests(): void { held.value = new Map(); last = { front: "", at: 0, today: "" }; run++; }
