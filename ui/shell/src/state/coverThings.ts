// What falls to somebody who covers, besides the tasks (cover.ts): the meetings the person who is away runs and the days they are on
// duty, as one list by day. It is read with the reader's own access from what the team shares: the shared schedules they can open and
// the Dashboard's duties. A private event is in none of these, so it is never here. Schedule's and the Dashboard's own rules are
// fetched only when there is something to read.
import type { CollabScope, Context } from "@mini/types";
import type { CoreEntry } from "@mini/types/coreRoom";
import { dashboard } from "@mini/types/appIds";
import { dayOf, dayStart } from "@mini/types/teamStatus";
import { oneLine } from "@mini/types/oneLine";
import { scopeFor } from "./collabScope";
import { readTeamRoom, roomClosed } from "./coreRooms";
import type { DueTask } from "./cover";
import { STARTER_APPS } from "./starterApps";
import { contexts, openView } from "./store";

const DAY = 24 * 3_600_000;
/** Shared schedules looked in at most: the workspace's own, then its projects'. */
const PLACES_MAX = 9;
const MEETS_MAX = 40;

export type Thing =
  | { kind: "task"; key: string; day: string; title: string; task: DueTask }
  /** `more`: how many more times it happens while they are away. `project`: whose schedule it is in; none for the workspace's. */
  | { kind: "meeting"; key: string; day: string; title: string; event: string; /** The day Schedule opens it by (its occurrence's name), when that is not `day`. */ opens?: string; start: number; more: number; project?: { id: string; name: string } }
  /** `to`: the last of these days. `days`: how many of them, which is fewer when somebody else has some already. */
  | { kind: "duty"; key: string; day: string; title: string; to: string; days: number };
/** Everything but the tasks, which are read more often. */
export type Extra = Exclude<Thing, { kind: "task" }>;

export const inOrder = (due: readonly DueTask[], extra: readonly Extra[]): Thing[] =>
  [...due.map((t): Thing => ({ kind: "task", key: `task ${t.id}`, day: t.due, title: t.title, task: t })), ...extra].sort((a, b) => a.day.localeCompare(b.day) || (a.kind === "meeting" && b.kind === "meeting" ? a.start - b.start : 0) || a.title.localeCompare(b.title));

const words = (n: number, one: string, many: string): string => (n === 1 ? `1 ${one}` : `${n} ${many}`);
/** "2 tasks, 1 meeting and 3 duty days until then". */
export function thingsWords(all: readonly Thing[]): string {
  const n = (k: Thing["kind"]) => all.filter((t) => t.kind === k).length, days = all.reduce((sum, t) => sum + (t.kind === "duty" ? t.days : 0), 0), tasks = n("task"), meets = n("meeting");
  if (tasks && !meets && !days) return `${tasks === 1 ? "1 task is" : `${tasks} tasks are`} due before then`;
  const parts = [tasks && words(tasks, "task", "tasks"), meets && words(meets, "meeting", "meetings"), days && words(days, "duty day", "duty days")].filter(Boolean) as string[];
  return parts.length ? `${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0]} before then` : "";
}

const quiet = (e: unknown): CoreEntry[] => { if (roomClosed(e)) return []; throw e; };

/** The meetings they host from now until they are back, each once with its next time. One that takes whole days is no meeting to run. */
async function meetingsOf(entries: readonly CoreEntry[], who: string, now: number, back: number, project?: { id: string; name: string }): Promise<Extra[]> {
  const theirs = entries.filter((e) => (e.value as { host?: { id?: unknown } } | null)?.host?.id === who);
  if (!theirs.length) return [];
  const { eventProblem, expandEvents } = await import("../../../../apps/schedule/src/model");
  const events = theirs.flatMap((e) => (eventProblem(e.value) === null ? [{ id: e.id, value: e.value as Parameters<typeof expandEvents>[0][number]["value"], private: false, readOnly: true }] : []));
  const by = new Map<string, Extra & { kind: "meeting" }>();
  for (const o of expandEvents(events, { start: now, end: back }).filter((x) => x.value.end - x.value.start < DAY).sort((a, b) => a.value.start - b.value.start)) {
    const had = by.get(o.eventId);
    if (had) had.more++;
    else by.set(o.eventId, { kind: "meeting", key: `meeting ${o.eventId}`, day: dayOf(o.value.start), title: oneLine(o.value.title, 160) || "Untitled event", event: o.eventId, ...(o.day === dayOf(o.value.start) ? {} : { opens: o.day }), start: o.value.start, more: 0, ...(project ? { project } : {}) });
  }
  return [...by.values()];
}

/** The days they are on duty and nobody has them yet, one row for each duty. */
async function dutiesOf(entries: readonly CoreEntry[], who: string, now: number, back: string): Promise<Extra[]> {
  if (!entries.some((e) => e.id.startsWith("duty."))) return [];
  const { coverOn, dayIn, dayText, daysIn, dutiesNow, isWorkday, turnAt, turnsIn } = await import("../../../../apps/dashboard/src/core/duties");
  const rows = entries.map((e) => ({ ...e, pending: false }));
  return dutiesNow(rows, now).flatMap((d): Extra[] => {
    const turns = turnsIn(rows, d.key), covered = daysIn(rows, d.key), days: string[] = [];
    for (let n = dayIn(d.zone, now); dayText(n) < back && days.length < 370; n++) {
      if (d.every === "day" && !isWorkday(n)) continue;
      const day = dayText(n), t = turnAt(d, turns, day);
      // A turn that has not begun is nobody's yet.
      if (day >= t.start && (coverOn(t, covered, day) ?? t.who).id === who) days.push(day);
    }
    return days.length ? [{ kind: "duty", key: `duty ${d.key}`, day: days[0], title: d.title, to: days[days.length - 1], days: days.length }] : [];
  });
}

/** Whose shared schedules are looked in: the workspace's own, and those of its projects the reader can open. */
export function placesOf(scope: CollabScope): { scope: CollabScope; project: { id: string; name: string } | undefined }[] {
  const tree = contexts.peek(), at = tree?.active;
  if (!tree || !at?.account) return [];
  const projects = tree.accounts.find((a) => a.id === at.account)?.orgs.find((o) => o.id === at.org)?.workspaces.find((w) => w.id === scope.workspaceId)?.projects ?? [];
  return [{ scope, project: undefined }, ...projects.flatMap((p) => {
    const s = scopeFor({ ...tree, active: { account: at.account, org: at.org, workspace: at.workspace, project: p.id } }, "team");
    return s?.capabilities.canRead ? [{ scope: s, project: { id: p.id, name: p.name } }] : [];
  })].slice(0, PLACES_MAX);
}
/** What somebody who is away runs until `back`, as far as the reader may see it. A place that cannot be opened has nothing. */
export async function readExtra(scope: CollabScope, who: string, back: string, now = Date.now()): Promise<Extra[]> {
  const end = dayStart(back), places = placesOf(scope);
  if (end === null || end <= now || !places.length) return [];
  const [duties, ...meets] = await Promise.all([
    readTeamRoom(scope, dashboard, "duties").catch(quiet).then((e) => dutiesOf(e, who, now, back)),
    ...places.map((p) => readTeamRoom(p.scope, STARTER_APPS.event.id, "schedule").catch(quiet).then((e) => meetingsOf(e, who, now, end, p.project))),
  ]);
  return [...meets.flat().slice(0, MEETS_MAX), ...duties];
}

/** Bring up a meeting on its day, or the duties. True when it opened. */
export function openExtra(t: Extra): boolean {
  const at = contexts.peek()?.active;
  if (!at) return false;
  if (t.kind === "duty") return openView({ appId: dashboard, viewId: "main" }) !== null;
  const context: Context = { ...(at.account ? { account: at.account } : {}), ...(at.org ? { org: at.org } : {}), workspace: at.workspace, ...(t.project ? { project: t.project.id } : {}) };
  return openView({ appId: STARTER_APPS.event.id, viewId: "main", params: { eventId: t.event, day: t.opens ?? t.day }, context }) !== null;
}
