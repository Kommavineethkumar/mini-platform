// Events in a project (Labs: Events in projects, `labs.projectEvents`; docs/design/projects.md, "Events"), the shell's side: Schedule is asked
// when each of a project's events is, by id and as the person, while that project is open in the sidebar. What it answers lives in memory:
// only a new title is kept, as for any thing of a project that was renamed. For a team's project it is also asked what comes up on that project's own
// schedule, and nothing of that is kept.
//
// Nothing is asked with a switch off, while Mini is out of sight, or while someone else may be looking (presenting, locked, someone beside
// the person); what was answered goes then too, and in another workspace.
import type { Context } from "@mini/types";
import { effect, signal } from "@preact/signals";
import { api } from "../api/client";
import { labProjectEvents, labProjects } from "./labSignals";
import { EVENTS_A_CALL, EVENTS_ACTION } from "./otherSchedules";
import { type Coming, comingDays, eventsOf, type Known, readComing, readWhen, WHEN_ACTION } from "./projectEvents";
import { itemKey, type Project, type ProjectItem, SCHEDULE_APP } from "./projects";
import { nameItems, onlyYou, projectsLocked, removeFromProject } from "./projectsStore";
import { appName } from "./sidebar";
import { activeContext, activeWorkspaceId, appById, contextFor, openView, toast } from "./store";

export const EVENTS_AT_ONCE = 4;
export const EVENT_TIMEOUT_MS = 6000;
/** How often an event is asked about again while its project is open. */
export const EVENTS_EVERY_MS = 60_000;
/** An answer is good until just before the next round. */
const GOOD_MS = EVENTS_EVERY_MS - 5000;

interface Seen { at: number; known: Known }
/** What Schedule said of each event, by the thing's key. */
export const seenEvents = signal<ReadonlyMap<string, Seen>>(new Map());
export const knownOf = (i: ProjectItem): Known => seenEvents.value.get(itemKey(i))?.known ?? null;

const on = () => labProjects.value && labProjectEvents.value && !projectsLocked.value && onlyYou.value;

const NONE: { key: string; list: readonly Coming[] } = { key: "", list: [] };
const coming = signal(NONE);
let comingAt = 0, comingTurn = 0;
function forgetComing() { comingAt = 0; comingTurn++; if (coming.peek() !== NONE) coming.value = NONE; }
const comingKey = (p: Project) => `${activeWorkspaceId.value}|${p.team ?? ""}`;
/** What comes up on the schedule of the team's project, as last heard. */
export const comingOf = (p: Project): readonly Coming[] => (p.team && on() && coming.value.key === comingKey(p) ? coming.value.list : []);

let turn = 0;
const asking = new Set<string>();
effect(() => {
  void activeWorkspaceId.value; void on();
  turn++;
  asking.clear();
  if (seenEvents.peek().size) seenEvents.value = new Map();
  forgetComing();
});

/** Where an event is kept: the person's own events are the same in every project of a workspace, the others are on one schedule. */
function placeOf(i: ProjectItem): Context | undefined {
  return i.id.startsWith("me:") ? activeContext.peek() ?? undefined : scheduleOf(i.place);
}
/** The workspace in front, or one of its team's projects. */
function scheduleOf(project: string | undefined): Context | undefined {
  const act = activeContext.peek();
  return act ? contextFor({ account: act.account, org: act.org, workspace: act.workspace, project }) : undefined;
}

/** One question to Schedule. Null when it did not answer, or not in time. */
async function question(action: string, input: Record<string, unknown>, context: Context | undefined): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<null>((done) => { timer = setTimeout(() => done(null), EVENT_TIMEOUT_MS); });
    const r = await Promise.race([api.invoke({ action, input, ...(context ? { context } : {}) }), late]);
    return r?.status === "ok" ? r.output : null;
  } catch { return null; } finally { clearTimeout(timer); }
}
const ask = async (i: ProjectItem): Promise<Known> => readWhen(await question(WHEN_ACTION, { id: i.id }, placeOf(i)));
/** Ask about these and note what is said. What comes late for another workspace, or after someone sat down beside the person, is dropped. */
async function look(items: readonly ProjectItem[]): Promise<void> {
  const mine = turn, now = Date.now(), wait = [...items], names = new Map<string, string>();
  for (const i of items) asking.add(itemKey(i));
  const worker = async () => {
    for (let i = wait.shift(); i && turn === mine; i = wait.shift()) {
      const known = await ask(i), key = itemKey(i);
      if (turn !== mine) return;
      asking.delete(key);
      seenEvents.value = new Map(seenEvents.peek()).set(key, { at: now, known });
      if (known && known !== "gone" && known.title && known.title !== i.title) names.set(key, known.title);
    }
  };
  await Promise.all(Array.from({ length: Math.min(EVENTS_AT_ONCE, items.length) }, worker));
  if (turn === mine && names.size) nameItems(names);
}
const canAsk = () => on() && document.visibilityState !== "hidden" && !!appById.peek().get(SCHEDULE_APP)?.enabled;
/** Ask what comes up on the schedule of a team's project, at most once a minute. */
export async function refreshComing(p: Project | null | undefined): Promise<void> {
  if (!p?.team || !canAsk()) return;
  const key = comingKey(p), now = Date.now();
  if (coming.peek().key === key && now - comingAt < GOOD_MS) return;
  if (coming.peek().key !== key) coming.value = { key, list: [] };
  comingAt = now;
  const mine = ++comingTurn, out = await question(EVENTS_ACTION, { ...comingDays(now), limit: EVENTS_A_CALL }, scheduleOf(p.team));
  if (mine === comingTurn) coming.value = { key, list: readComing(out, Date.now()) };
}
/** Open one of them where it lives: the whole window goes to the team's space, as with "Open the team's space". */
export function openComing(p: Project, e: Coming): void {
  const context = p.team ? scheduleOf(p.team) : undefined;
  if (context) openView({ appId: SCHEDULE_APP, viewId: "main", params: { eventId: e.id, day: e.day }, context });
}

/** Ask when the project's events are, the ones nobody asked about in the last minute. */
export async function refreshEvents(p: Project | null | undefined): Promise<void> {
  if (!p || !canAsk()) return;
  const now = Date.now(), seen = seenEvents.peek();
  const due = eventsOf(p).filter((i) => { const k = itemKey(i), at = seen.get(k)?.at; return !asking.has(k) && (at === undefined || now - at >= GOOD_MS); });
  if (due.length) await look(due);
}

/**
 * Open Schedule on an event, at its next time. One that Schedule had no more is asked for once again first, since a deletion can be undone;
 * when it is still gone the person can take it out, as with any other thing that its app can't find.
 */
export async function openEvent(p: Project, i: ProjectItem): Promise<void> {
  if (!appById.peek().get(SCHEDULE_APP)?.enabled) { toast(`${appName(SCHEDULE_APP)} is not in this workspace now.`, { icon: "warn" }); return; }
  const mine = turn;
  if (on() && knownOf(i) === "gone") {
    await look([i]);
    if (turn !== mine) return;
    if (knownOf(i) === "gone") {
      toast(`${appName(SCHEDULE_APP)} can't find this any more.`, { icon: "warn", action: "Take it out", onAction: () => removeFromProject(p.id, new Set([itemKey(i)])) });
      return;
    }
  }
  const context = placeOf(i);
  openView({ appId: SCHEDULE_APP, viewId: "main", params: { eventId: i.id, next: true }, ...(context ? { context } : {}) });
}
