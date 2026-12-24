import { boardCandidates, runCandidates, noteCandidates, type Candidate, type SourceId, bare, draft, markdown, personal, scopeKey, type Context, type Draft, type Health, type Milestone, type Signoff, type Task, type Update } from "./core";
import { dayKey, dueCandidates, focusCandidates, meetingCandidates, meetingDays, tickedCandidates, tickedSince } from "./yourDay";
import { dayTasks, withoutTaskTimes } from "./fromDay";
import { readPeople, type Member } from "./whosin";
export interface Client {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  history?(op: "getMany" | "compareExchange", args: Record<string, unknown>): Promise<{ values?: Record<string, unknown>; swapped?: boolean }>;
  request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T>;
  invoke<T>(action: string, input: unknown): Promise<T>;
}
const enc = encodeURIComponent;
// Retain read provenance without changing the existing Error seen by other callers.
const unlistedActionErrors = new WeakSet<Error>();
export function isUnlistedAction(error: unknown): boolean {
  return error instanceof Error && unlistedActionErrors.has(error);
}
/**
 * Another app's action, called only when an installed app provides it. Calling one nobody provides is a failed request (a 404 the
 * host logs as an error), so the installed actions are asked first (kept for a few seconds) and a missing one is refused up front
 * with the same words the host would use.
 */
export function guardedInvoke(
  listActions: () => Promise<{ actions?: { id?: string }[] } | null | undefined>,
  invoke: <T>(action: string, input: unknown) => Promise<T>,
  now: () => number = Date.now,
): Client["invoke"] {
  let known: { ids: Set<string>; at: number } | null = null;
  let inflight: Promise<{ ids: Set<string>; at: number } | null> | null = null;
  return async <T,>(action: string, input: unknown): Promise<T> => {
    if (!known || now() - known.at > 5000) {
      if (!inflight) {
        inflight = Promise.resolve().then(listActions).catch(() => null).then((r) => {
          known = r && Array.isArray(r.actions) ? { ids: new Set(r.actions.map((a) => String(a.id))), at: now() } : null;
          inflight = null;
          return known;
        });
      }
      await inflight;
    }
    // An unreadable list says nothing: try the call, as before.
    if (known && !known.ids.has(action)) {
      const error = new Error(`No installed app provides ${action} here.`);
      unlistedActionErrors.add(error);
      throw error;
    }
    return invoke<T>(action, input);
  };
}
export const key = (c: Context, name: string) => `checkin:${scopeKey(c)}:${name}`;
const base = (c: Context) => c.project ? `projects/${enc(bare(c.project))}` : `workspaces/${enc(bare(c.workspace))}`;
export async function board(client: Client, c: Context, mine = false): Promise<{ tasks: Task[]; doneColumn: string; /** What the project, else the workspace, is called. */ name?: string }> {
  if (personal(c)) {
    const r = await client.invoke<{ board: { columns: { id: string }[] }; tasks: Task[] }>("teamboard.tasks.list.v1", mine ? { assignee: "me" } : {});
    return { tasks: r.tasks, doneColumn: r.board.columns.at(-1)?.id ?? "done" };
  }
  const r = await client.request<{ board: { columns: { id: string }[]; project?: { name?: unknown } | null; workspace?: { name?: unknown } | null }; tasks: Task[] }>("GET", `${base(c)}/board${mine ? "?assignee=me" : ""}`);
  if (!Array.isArray(r?.board?.columns) || !r.board.columns.every(column => typeof column?.id === "string")
      || !Array.isArray(r.tasks) || !r.tasks.every(task => task && typeof task.id === "string"
        && typeof task.title === "string" && typeof (task.columnId ?? task.column) === "string")) {
    throw new Error("Portal returned an incomplete task board.");
  }
  const name = c.project ? r.board.project?.name : r.board.workspace?.name;
  return { tasks: r.tasks, doneColumn: r.board.columns.at(-1)?.id ?? "done", ...(typeof name === "string" && name.trim() ? { name: name.trim() } : {}) };
}
/** Who can add to a shared project: the people the portal sends with its board, asked for with the fewest tasks. */
export async function projectPeople(client: Client, c: Context): Promise<Member[] | null> {
  return personal(c) || !c.project ? null : readPeople(await client.request("GET", `${base(c)}/board?assignee=me`));
}
export async function makeDraft(client: Client, c: Context): Promise<Draft> { const b = await board(client, c, true); return draft(b.tasks, b.doneColumn); }
const healthValues: Health[] = ["on_track", "at_risk", "off_track"];
export function savedHistory(value: unknown, message = "The saved check-in history is invalid. Nothing was changed."): Update[] {
  if (!Array.isArray(value) || !value.every(item => item && typeof item.id === "string" && typeof item.body === "string"
    && Number.isFinite(item.createdAt) && healthValues.includes(item.health)
    && (item.title == null || typeof item.title === "string") && (item.author == null || typeof item.author.name === "string"))) {
    throw new Error(message);
  }
  return value;
}
export async function updates(client: Client, c: Context): Promise<Update[]> {
  if (!personal(c) && c.project) {
    const reply = await client.request<{ updates: Update[] }>("GET", `${base(c)}/updates`);
    return savedHistory(reply?.updates, "Portal returned an incomplete check-in list.");
  }
  return savedHistory((await client.get(key(c, "updates"))) ?? []);
}
export async function post(client: Client, c: Context, d: { done: string; next: string; blockers: string; health: Health }): Promise<Update> {
  if (!healthValues.includes(d.health)) throw new Error("Choose a health status.");
  const body = markdown(d);
  if (!personal(c) && c.project) return (await client.request<{ update: Update }>("POST", `${base(c)}/updates`, { health: d.health, body, syncProjectHealth: false })).update;
  const u: Update = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`, health: d.health, body, createdAt: Date.now(), author: { name: "You" } };
  const k = key(c, "updates"), expectedWorkspace = c.workspace;
  if (!client.history || !expectedWorkspace) throw new Error("Could not open check-in history in this workspace.");
  // A concurrent post can change the history between read and write. Only a confirmed conflict is safe to retry.
  for (let attempt = 0; attempt < 5; attempt++) {
    const read = await client.history("getMany", { keys: [k], expectedWorkspace }).catch(() => null);
    const values = read?.values;
    if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error("Could not read check-in history. Check the workspace and try again.");
    const present = Object.hasOwn(values, k);
    const previous = present ? savedHistory(values[k]) : [];
    const result = await client.history("compareExchange", {
      key: k, expectedWorkspace, expected: present ? { present, value: previous } : { present },
      replacement: { present: true, value: [u, ...previous.slice(0, 199)] },
    }).catch(() => null);
    if (result?.swapped === true) return u;
    if (result?.swapped !== false) throw new Error("Could not confirm the check-in. Review recent posts before trying again.");
  }
  throw new Error("Check-ins changed while posting. Please try again.");
}
/** Changes one value this app keeps for the project or workspace, starting again when another window changed it meanwhile. */
export async function keep(client: Client, c: Context, name: string, change: (value: unknown) => unknown): Promise<void> {
  const expectedWorkspace = c.workspace, k = key(c, name);
  for (let attempt = 0; attempt < 5 && client.history; attempt++) {
    const values = (await client.history("getMany", { keys: [k], expectedWorkspace }))?.values;
    if (!values || typeof values !== "object" || Array.isArray(values)) break;
    const present = Object.hasOwn(values, k), value = values[k];
    const result = await client.history("compareExchange", { key: k, expectedWorkspace, expected: present ? { present, value } : { present }, replacement: { present: true, value: change(value) } });
    if (result?.swapped === true) return;
  }
  throw new Error("Mini could not keep this.");
}
export async function addLocalMilestone(client: Client, c: Context, milestone: Milestone, current: () => boolean): Promise<Milestone[] | null> {
  const expectedWorkspace = c.workspace, k = key(c, "milestones");
  if (!personal(c) || !client.history || !expectedWorkspace) throw new Error("Mini cannot safely save milestones in this workspace.");
  for (let attempt = 0; attempt < 5 && current(); attempt++) {
    const read = await client.history("getMany", { keys: [k], expectedWorkspace }).catch(() => null);
    if (!current()) return null;
    const values = read?.values;
    if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error("Mini could not safely read local milestones. Nothing was changed.");
    const present = Object.hasOwn(values, k), value = present ? values[k] : [];
    if (!Array.isArray(value) || !value.every(row => row && typeof row.id === "string" && typeof row.title === "string")) {
      throw new Error("The saved milestone list is invalid. Nothing was changed.");
    }
    const previous: Milestone[] = value;
    const existing = previous.filter(row => row.id === milestone.id);
    if (existing.length) {
      if (existing.length === 1 && existing[0]?.title === milestone.title) return previous;
      throw new Error("Mini found a different milestone with that ID. Nothing was changed.");
    }
    const next = [...previous, milestone];
    const result = await client.history("compareExchange", {
      key: k, expectedWorkspace, expected: present ? { present, value: previous } : { present },
      replacement: { present: true, value: next },
    }).catch(() => null);
    if (result?.swapped === true) return next;
    if (result?.swapped !== false) throw new Error("Mini could not confirm the milestone. Check the list before trying again.");
  }
  if (!current()) return null;
  throw new Error("The milestone list kept changing. Try again.");
}
export async function milestones(client: Client, c: Context): Promise<Milestone[]> {
  if (personal(c)) return (await client.get<Milestone[]>(key(c, "milestones"))) ?? [];
  return (await client.request<{ milestones: Milestone[] }>("GET", `${base(c)}/milestones`)).milestones.filter(m => m.status !== "closed");
}
/** The sign-offs this person keeps for themselves. A shared project has its own (signoffs.ts). */
export async function signs(client: Client, c: Context, id: string): Promise<Signoff[]> { return (await client.get<Signoff[]>(key(c, `signoffs:${id}`))) ?? []; }
export async function snapshot(client: Client, c: Context, kind: "note" | "report", title: string, content: string) {
  const org = bare(c.org), workspaceId = bare(c.workspace), projectId = bare(c.project);
  if (personal(c) || !org || !workspaceId || (c.project && !projectId)) throw new Error("Choose a workspace or project before sharing a snapshot.");
  return client.request("POST", "orgs/" + enc(org) + "/snapshots", {
    kind, title: title.slice(0, 120), content, visibility: "org", workspaceId,
    ...(projectId ? { projectId } : {}),
  });
}

/** `off`: no installed app offers it here, so it is not listed at all. */
export type SourceState = "ok" | "unavailable" | "off";
export interface Gathered { items: Candidate[]; state: Record<SourceId, SourceState> }
/** The furthest back an open to-do of Notes is still offered, in days. */
const OVERDUE_DAYS = 366;
/** Fetch each source independently; a failing source is reported as unavailable, never thrown. `last`: the person's own last check-in, or, with `day`, since when the day is gathered (fromDay.ts). */
export async function gather(client: Client, c: Context, last: number | null = null, now = Date.now(), day = false): Promise<Gathered> {
  const attempt = async (fn: () => Promise<Candidate[] | null>): Promise<Candidate[] | Exclude<SourceState, "ok">> => {
    try { return (await fn()) ?? "unavailable"; } catch (e) { return isUnlistedAction(e) ? "off" : "unavailable"; }
  };
  const meetings = async () => {
    const shared = !personal(c);
    // A team schedule holds everyone's events: only the ones this person hosts or is asked to are theirs to report.
    const person = shared ? bare((await client.request<{ user?: { id?: string } }>("GET", "me")).user?.id) : "";
    if (shared && !person) return null;
    return meetingCandidates(await client.invoke("schedule.events.list.v1", { ...meetingDays(last, now), limit: 100, ...(person ? { person } : {}) }), { now, last, shared });
  };
  // To-dos first, then the notes themselves; Notes counts as here when any of the three answers.
  const notes = async () => {
    const parts = await Promise.all([
      attempt(async () => tickedCandidates(await client.invoke("notes.todos.ticked.v1", { since: tickedSince(last, now) }))),
      attempt(async () => dueCandidates(await client.invoke("notes.todos.dated.v1", { today: dayKey(now), from: dayKey(now - OVERDUE_DAYS * 86_400_000), to: dayKey(now) }), now)),
      attempt(async () => noteCandidates(await client.invoke("notes.list.v1", { limit: 8 }))),
    ]);
    const read = parts.filter(p => Array.isArray(p));
    return read.length ? read.flat() : parts.every(p => p === "off") ? "off" : "unavailable";
  };
  let onBoard: Task[] = [];
  const [board_, schedule, agent, focus, notes_] = await Promise.all([
    attempt(async () => {
      // On the person's own board nobody has to be named for a task to be theirs, so the day asks for all of it.
      const r = await board(client, c, !(day && personal(c)));
      if (Array.isArray(r.tasks)) onBoard = r.tasks;
      return boardCandidates(day && last !== null && Array.isArray(r.tasks) ? dayTasks(r.tasks, r.doneColumn, last, now) : r.tasks, r.doneColumn);
    }),
    attempt(meetings),
    attempt(async () => runCandidates(await client.invoke("agent.runs.list.v1", { limit: 30 }))),
    attempt(async () => focusCandidates(await client.invoke("focus.digest.list.v1", { sinceDays: 3, limit: 100 }), last)),
    notes(),
  ]);
  const parts = { board: board_, schedule, agent, focus, notes: notes_ };
  const state = Object.fromEntries((Object.keys(parts) as SourceId[]).map(k => { const p = parts[k]; return [k, typeof p === "string" ? p : "ok"]; })) as Record<SourceId, SourceState>;
  return { items: withoutTaskTimes(Object.values(parts).flatMap(p => (typeof p === "string" ? [] : p)), onBoard), state };
}
