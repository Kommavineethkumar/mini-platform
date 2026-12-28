// "Your work across workspaces", the store's side (labs.acrossDay; the line of hours is acrossDay.ts, the list of work acrossWork.ts, the
// drawing frame/HomeAcross.tsx).
//
// It reads Schedule here, and through acrossWorkStore.ts what else is the person's: always as the person, in each workspace's own context, and
// only while the home page shows the section's place. Nothing is written down: what was read lives in memory until Mini closes, and goes
// with a workspace that is no longer the person's.
import { batch, computed, signal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { ShellApp } from "../api/client";
import { hasEvents, hold, lanesOf, placesOf, readDay, type DayEvents, type Held, type Place } from "./acrossDay";
import { workElsewhere, type WorkRow } from "./acrossWork";
import { acrossWork, listedWork, openAsk, readAsk, readWork, resetAcrossWorkForTests, signedInTree } from "./acrossWorkStore";
import { askApp, canAsk, inTime, type Got } from "./askApp";
import { EVENTS_LIST } from "./crossSources";
import { SCHEDULE_APP, dayKey } from "./dayGlance";
import { labAcrossDay } from "./labSignals";
import { canSplitWorkspaces, loadOtherApps, openOtherWorkspace, otherApps } from "./otherWorkspace";
import { bare } from "./inboxLogic";
import { onlyYou } from "./projectsStore";
import { now } from "./sidebar";
import { activeContext, appById, openView } from "./store";
import { visibleInterval } from "./visibleInterval";
import { orderedWorkspaces } from "./workspaceStepModel";

/** While the page stays in front, it reads again after this long, and sooner when something could not be read. */
export const EVERY_MS = 5 * 60_000;
const TICK_MS = 60_000;
/** Coming back to the page or the window reads again, but not twice in a row. */
const AGAIN_MS = 10_000;
const EVENTS_MAX = 100;

const held = signal<ReadonlyMap<string, Held>>(new Map());
const where = computed(() => placesOf(signedInTree.value, activeContext.value));
/** The lab is on, there is another workspace, and nobody else may be looking. */
const mayRead = computed(() => labAcrossDay.value && onlyYou.value && where.value.places.length > 1);

/** What the section shows now, or null when there is nothing of another workspace: the one in front has its own Schedule, Board and inbox. */
export const acrossDay = computed(() => {
  if (!mayRead.value) return null;
  const lanes = lanesOf(where.value.places, held.value, now.value, dayKey(now.value)), work = acrossWork.value;
  return lanes.some((l) => !l.place.here && hasEvents(l)) || workElsewhere(work.rows) ? { lanes, work, more: where.value.more } : null;
});
/** What could not be read, in words, also when there is nothing to show. */
export const acrossUnread = computed(() => (mayRead.value ? acrossWork.value.note : ""));
/** What it says already, for the parts of the page under it. */
export const acrossListed = computed(() => listedWork(acrossDay.value?.work.rows ?? []));

// ------------------------------------------------------------------ reading

/** The apps a workspace has, read again each time so one added or removed there is seen; null when that is not known. */
async function appsIn(p: Place): Promise<readonly ShellApp[] | null> {
  if (p.here) return [...appById.peek().values()];
  await inTime(loadOtherApps(p.context)).catch(() => undefined);
  const known = otherApps(p.context);
  return known.state === "ready" ? known.apps : null;
}

async function readPlace(p: Place, apps: readonly ShellApp[] | null, t: number): Promise<Got<DayEvents>> {
  const today = dayKey(t);
  if (!apps) return "failed";
  return canAsk(apps, SCHEDULE_APP, EVENTS_LIST) ? askApp(p.context, EVENTS_LIST, { from: today, to: today, limit: EVENTS_MAX }, (out) => readDay(out, t)) : "none";
}

let last = { front: "", at: 0, today: "" };
let run = 0;
/** The last read got an answer from everywhere. */
let whole = true;
let going: Promise<void> = Promise.resolve();
/** Read every workspace, unless that was done less than `gap` ago in this workspace. What answered shows once all have, or ran out of time. */
export async function readAcross(gap = AGAIN_MS): Promise<void> {
  const { places } = where.peek(), t = Date.now(), today = dayKey(t), front = places.map((p) => p.key).join("\n");
  if (!mayRead.peek() || document.visibilityState === "hidden" || (last.front === front && last.today === today && t - last.at < gap)) return;
  last = { front, at: t, today };
  going = readNow(places, t, today);
  await going;
}

async function readNow(places: readonly Place[], t: number, today: string): Promise<void> {
  const n = ++run;
  // Each workspace's apps are read once for all of it.
  const known = new Map<string, Promise<readonly ShellApp[] | null>>();
  const apps = (p: Place) => { const had = known.get(p.key) ?? appsIn(p); known.set(p.key, had); return had; };
  const [read, showWork] = await Promise.all([Promise.all(places.map(async (p) => [p.key, await readPlace(p, await apps(p), t)] as const)), readWork(places, apps, t)]);
  if (n !== run) return going; // a later read is on its way, and it is what shows
  const mine = new Set(orderedWorkspaces(signedInTree.peek()).map((w) => w.context.workspace));
  const next = new Map([...held.peek()].filter(([key]) => mine.has(key.slice(0, key.lastIndexOf("|")))));
  for (const [key, r] of read) if (mine.has(key.slice(0, key.lastIndexOf("|")))) next.set(key, hold(next.get(key), r, today));
  batch(() => { held.value = next; showWork(); });
  whole = !acrossWork.peek().note && !read.some(([, r]) => r === "failed");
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
    const stop = visibleInterval(() => void readAcross(whole ? EVERY_MS : TICK_MS / 2), TICK_MS);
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
export function openIn(p: Pick<Place, "context" | "here">, appId: string, params: Record<string, unknown> | undefined, here: (appId: string, params?: unknown, view?: string) => unknown, view = "main"): void {
  if (p.here) { here(appId, params, view); return; }
  if (canSplitWorkspaces.peek() && openOtherWorkspace({ context: p.context, app: appId, view, params })) return;
  openView({ appId, viewId: view, params, context: p.context });
}

/** Opens a row of the list: a task on its board, an app's record in the app, what somebody asks where the inbox opens it. */
export function openWork(r: WorkRow, here: (appId: string, params?: unknown) => unknown): void {
  const { context } = r.place, front = activeContext.peek();
  if (!context || (r.ask && !r.taskId)) { if (r.ask) openAsk(r.ask); return; }
  // A workspace's Board opens its projects' tasks too, so the window need not go into the project.
  const { project, ...at } = context, own = bare(project), inFront = at.workspace === front?.workspace && (!front.project || bare(front.project) === own);
  openIn({ context: at, here: inFront }, r.appId, r.record ? r.record.params : { task: r.taskId, ...(own ? { project: own } : {}) }, here, r.record?.view);
  if (r.ask) readAsk(r.ask);
}

/** Tests: forget what was read. */
export function resetAcrossForTests(): void { held.value = new Map(); resetAcrossWorkForTests(); last = { front: "", at: 0, today: "" }; whole = true; run++; going = Promise.resolve(); }
