// "What changed" on a project's Home (docs/design/portal-collaboration-and-pm.md, § 3): who did what lately, over every app, one
// row for each thing. Pure: sections/ProjectChanges.tsx reads, draws and opens.
//
// Four records say it, and none of them is written for this list: Mini's own room of changes (what apps told with
// `mini.shared.did`), the Portal's feed of changes for tasks, the tasks themselves for who added them (the feed starts again with
// the Portal and holds only the last ones), and what was shared to the project. The room is written by teammates' Minis and goes
// through the parser all of Mini uses.
import { parseCoreDoc } from "@mini/types/coreRoom";
import { parseActivity } from "@mini/types/teamActivity";
import { snapshotLabel } from "./collab";
import { nameOfItem } from "./itemDiscussions";
import { projectOfKey } from "./sharedProject";
import type { OrgTask, SnapshotMeta } from "./types";
import { bare } from "./util";

const DAY = 86_400_000;
/** How far back the list goes. */
export const CHANGE_DAYS = 14;
/** Rows before "Show all", and the most there are. */
export const CHANGE_LIMIT = 5;
export const CHANGE_MAX = 40;
/** The same thing done by the same person to several tasks, no further apart than this, is one row. */
export const TOGETHER_MS = 4 * 3_600_000;
export const BOARD = "dev.mini.teamboard";
export const PORTAL = "dev.mini.portal";

export type ChangeOpens =
  | { to: "item"; key: string }
  | { to: "task"; id: string }
  | { to: "board" }
  | { to: "tab"; tab: "updates" | "milestones" }
  | { to: "shared"; id: string };

export interface Change {
  id: string;
  /** Whose record it is, for the icon and the name. */
  app: string;
  title: string;
  /** "Priya added 3 tasks". */
  words: string;
  at: number;
  opens: ChangeOpens;
}

export interface ChangeInput {
  /** The room of changes, as the Portal answered it. */
  room: unknown;
  /** Lines of the organisation's feed, oldest first. */
  events: readonly unknown[];
  /** The project's tasks. A change to one that is not here any more is left out. */
  tasks: readonly OrgTask[];
  /** What is shared to the project now. */
  shared: readonly SnapshotMeta[];
  projectId: string;
  me: string;
  nameOf: (id: string) => string;
  now: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------------------------------------------------------------- tasks

/** What was done, the one worth telling first: of several things done to one task together, only the first is said. */
const DEEDS = ["finished", "added", "assigned", "moved", "asked", "decided", "commented", "changed"] as const;
type Deed = (typeof DEEDS)[number];
interface Did { task: string; who: string; deed: Deed; /** Where to, or to whom. */ to: string; at: number }

/** A line of the feed about a task, or null for one that is no news, like a new order inside one column. */
export function taskDid(e: unknown, project: string, tasks: ReadonlyMap<string, OrgTask>): Did | null {
  if (!isObj(e)) return null;
  const target = isObj(e.target) ? e.target : {}, scope = isObj(e.scope) ? e.scope : {}, d = isObj(e.data) ? e.data : {};
  const t = target.kind === "task" ? tasks.get(str(target.id)) : undefined, who = str(e.actorId), at = typeof e.at === "number" ? e.at : 0;
  // Who is not named when it was somebody's bot that others are not shown.
  if (!t || !who || !at || bare(str(scope.projectId)) !== project) return null;
  const from = str(d.from), to = str(d.to), moved = !!to && from !== to;
  const did = (deed: Deed, where = ""): Did => ({ task: t.id, who: bare(who), deed, to: where, at });
  switch (e.type) {
    case "task.created": return did("added");
    case "task.assigned": return did("assigned", str(d.assigneeLabel));
    case "task.commented": return did("commented");
    case "task.approval.requested": return did("asked");
    case "task.approval.decided": return did("decided");
    case "task.moved": return moved ? did(t.done && to === t.columnName ? "finished" : "moved", to) : null;
    case "task.updated": {
      if (moved) return did(t.done && to === t.columnName ? "finished" : "moved", to);
      const fields = Array.isArray(d.fields) ? d.fields.filter((f) => f !== "order" && f !== "column") : [];
      return fields.length ? did("changed") : null;
    }
    default: return null;
  }
}

const ONE: Record<Deed, (to: string) => string> = {
  finished: () => "finished it", added: () => "added it", assigned: (to) => (to ? `assigned it to ${to}` : "assigned it"), moved: (to) => `moved it to ${to}`,
  asked: () => "asked for its approval", decided: () => "decided on its approval", commented: () => "commented on it", changed: () => "changed it",
};
const MANY: Record<Deed, (n: number) => string> = {
  finished: (n) => `finished ${n} tasks`, added: (n) => `added ${n} tasks`, assigned: (n) => `assigned ${n} tasks`, moved: (n) => `moved ${n} tasks`,
  asked: (n) => `asked for approval of ${n} tasks`, decided: (n) => `decided on ${n} approvals`, commented: (n) => `commented on ${n} tasks`, changed: (n) => `changed ${n} tasks`,
};

function taskChanges({ events, tasks, projectId, me, nameOf, now }: ChangeInput): Change[] {
  const byId = new Map(tasks.map((t) => [t.id, t])), project = bare(projectId);
  const all = events.flatMap((e) => { const d = taskDid(e, project, byId); return d ? [d] : []; });
  const told = new Set(all.filter((d) => d.deed === "added").map((d) => d.task)), names = new Map<string, string>();
  for (const t of tasks) {
    const by = t.createdBy;
    if (!by?.id) continue;
    if (by.name) names.set(bare(by.id), by.name);
    if (t.createdAt && !told.has(t.id)) all.push({ task: t.id, who: bare(by.id), deed: "added", to: "", at: t.createdAt });
  }
  const late = all.filter((d) => now - d.at < CHANGE_DAYS * DAY).sort((a, b) => b.at - a.at);
  // One person's changes to one task that belong together are the one most worth telling, at the time of the last.
  const deeds: Did[] = [], last = new Map<string, Did>();
  for (const d of late) {
    const key = `${d.who} ${d.task}`, was = last.get(key);
    if (was && was.at - d.at < TOGETHER_MS) { if (DEEDS.indexOf(d.deed) < DEEDS.indexOf(was.deed)) { was.deed = d.deed; was.to = d.to; } continue; }
    const one = { ...d };
    last.set(key, one);
    deeds.push(one);
  }
  const groups: Did[][] = [], open = new Map<string, Did[]>();
  for (const d of deeds) {
    const key = `${d.who} ${d.deed}`, g = open.get(key);
    if (g && (g[0]?.at ?? 0) - d.at < TOGETHER_MS) { if (!g.some((o) => o.task === d.task)) g.push(d); continue; }
    const fresh = [d];
    open.set(key, fresh);
    groups.push(fresh);
  }
  return groups.flatMap((g): Change[] => {
    const [d] = g, t = d && byId.get(d.task);
    if (!d || !t) return [];
    const known = nameOf(d.who), who = d.who === bare(me) ? "You" : known && known !== "Someone" ? known : names.get(d.who) ?? "Someone", rest = g.length - 1;
    return [{
      id: `task ${d.who} ${d.deed} ${d.task} ${d.at}`, app: BOARD, at: d.at,
      title: rest ? `${t.title} and ${rest} more` : t.title,
      words: `${who} ${rest ? MANY[d.deed](g.length) : ONE[d.deed](d.to)}`,
      opens: rest ? { to: "board" } : { to: "task", id: t.id },
    }];
  });
}

// ---------------------------------------------------------------- what apps told, and what was shared

function told({ room, projectId, me, now }: ChangeInput): Change[] {
  return parseCoreDoc(room).entries.flatMap((raw): Change[] => {
    const e = parseActivity(raw);
    if (!e || now - e.at >= CHANGE_DAYS * DAY || nameOfItem(e.title) === null) return [];
    const who = e.by.id === bare(me) ? "You" : e.by.name, did = e.did.join(" and ") || "changed it";
    // The project itself is the page this is on, so its row says what was done instead of its name.
    if (e.app === PORTAL && projectOfKey(e.key) === bare(projectId)) {
      const lastly = e.did[e.did.length - 1] ?? "";
      return [{ id: e.id, app: PORTAL, title: upper(e.did.join(" and ") || "changed the project"), words: who, at: e.at, opens: { to: "tab", tab: lastly.includes("milestone") ? "milestones" : "updates" } }];
    }
    return [{ id: e.id, app: e.app, title: e.title, words: `${who} ${did}`, at: e.at, opens: { to: "item", key: e.key } }];
  });
}

const sharedChanges = ({ shared, me, nameOf, now }: ChangeInput): Change[] => shared.filter((m) => now - m.createdAt < CHANGE_DAYS * DAY).map((m) => ({
  id: `shared ${m.id}`, app: PORTAL, title: m.title, at: m.createdAt, opens: { to: "shared", id: m.id },
  words: `${bare(m.authorId) === bare(me) ? "You" : m.authorName ?? nameOf(m.authorId)} shared this ${snapshotLabel(m.kind).toLowerCase()}`,
}));

/** What changed in the project lately, the newest first. A time from the future is not believed: it reads as now. */
export function projectChanges(input: ChangeInput): Change[] {
  return [...taskChanges(input), ...told(input), ...sharedChanges(input)].map((c) => ({ ...c, at: Math.min(c.at, input.now) }))
    .sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)).slice(0, CHANGE_MAX);
}

// ---------------------------------------------------------------- the feed

export interface FeedPage { events?: unknown; cursor?: unknown; resync?: unknown; hasMore?: unknown }
export const FEED_PAGE = 500;
/** When the feed no longer holds its start: how far back from its head to ask, the most first. */
const FEED_BACK = [1000, 200, 40, 8];
const PAGES_MAX = 4;

/** The feed as far back as the Portal still holds it, oldest first. `get` asks for one page after a place in it. */
export async function readFeed(get: (since: number) => Promise<FeedPage | null>): Promise<unknown[]> {
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  let page = await get(0);
  if (page?.resync) {
    const head = num(page.cursor);
    for (const n of FEED_BACK) { page = await get(Math.max(0, head - n)); if (!page?.resync) break; }
  }
  const out: unknown[] = [];
  for (let i = 0; page && !page.resync && i < PAGES_MAX; i++) {
    if (Array.isArray(page.events)) out.push(...page.events);
    if (!page.hasMore) break;
    page = await get(num(page.cursor));
  }
  return out;
}
