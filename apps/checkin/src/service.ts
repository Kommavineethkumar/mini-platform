import { boardCandidates, runCandidates, focusCandidates, noteCandidates, type Candidate, type SourceId, bare, draft, markdown, personal, scopeKey, type Context, type Draft, type Health, type Milestone, type Signoff, type Task, type Update } from "./core";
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
export async function board(client: Client, c: Context, mine = false): Promise<{ tasks: Task[]; doneColumn: string }> {
  if (personal(c)) {
    const r = await client.invoke<{ board: { columns: { id: string }[] }; tasks: Task[] }>("teamboard.tasks.list.v1", mine ? { assignee: "me" } : {});
    return { tasks: r.tasks, doneColumn: r.board.columns.at(-1)?.id ?? "done" };
  }
  const r = await client.request<{ board: { columns: { id: string }[] }; tasks: Task[] }>("GET", `${base(c)}/board${mine ? "?assignee=me" : ""}`);
  if (!Array.isArray(r?.board?.columns) || !r.board.columns.every(column => typeof column?.id === "string")
      || !Array.isArray(r.tasks) || !r.tasks.every(task => task && typeof task.id === "string"
        && typeof task.title === "string" && typeof (task.columnId ?? task.column) === "string")) {
    throw new Error("Portal returned an incomplete task board.");
  }
  return { tasks: r.tasks, doneColumn: r.board.columns.at(-1)?.id ?? "done" };
}
/** Who can add to a shared project: the people the portal sends with its board, asked for with the fewest tasks. */
export async function projectPeople(client: Client, c: Context): Promise<Member[] | null> {
  return personal(c) || !c.project ? null : readPeople(await client.request("GET", `${base(c)}/board?assignee=me`));
}
export async function makeDraft(client: Client, c: Context): Promise<Draft> { const b = await board(client, c, true); return draft(b.tasks, b.doneColumn); }
const healthValues: Health[] = ["on_track", "at_risk", "off_track"];
function checkedHistory(value: unknown, message = "The saved check-in history is invalid. Nothing was changed."): Update[] {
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
    return checkedHistory(reply?.updates, "Portal returned an incomplete check-in list.");
  }
  return checkedHistory((await client.get(key(c, "updates"))) ?? []);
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
    const previous = present ? checkedHistory(values[k]) : [];
    const result = await client.history("compareExchange", {
      key: k, expectedWorkspace, expected: present ? { present, value: previous } : { present },
      replacement: { present: true, value: [u, ...previous.slice(0, 199)] },
    }).catch(() => null);
    if (result?.swapped === true) return u;
    if (result?.swapped !== false) throw new Error("Could not confirm the check-in. Review recent posts before trying again.");
  }
  throw new Error("Check-ins changed while posting. Please try again.");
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
export async function signs(client: Client, c: Context, id: string): Promise<Signoff[]> { return (await client.get<Signoff[]>(key(c, `signoffs:${id}`))) ?? []; }
export async function snapshot(client: Client, c: Context, kind: "note" | "report", title: string, content: string) {
  const org = bare(c.org), workspaceId = bare(c.workspace), projectId = bare(c.project);
  if (personal(c) || !org || !workspaceId || (c.project && !projectId)) throw new Error("Choose a workspace or project before sharing a snapshot.");
  return client.request("POST", "orgs/" + enc(org) + "/snapshots", {
    kind, title: title.slice(0, 120), content, visibility: "org", workspaceId,
    ...(projectId ? { projectId } : {}),
  });
}

export type SourceState = "ok" | "unavailable";
export interface Gathered { items: Candidate[]; state: Record<SourceId, SourceState> }
/** Fetch each source independently; a failing source is reported as unavailable, never thrown. */
export async function gather(client: Client, c: Context): Promise<Gathered> {
  const attempt = async (fn: () => Promise<Candidate[] | null>): Promise<Candidate[] | null> => { try { return await fn(); } catch { return null; } };
  const [b, a, f, n] = await Promise.all([
    attempt(async () => { const r = await board(client, c, true); return boardCandidates(r.tasks, r.doneColumn); }),
    attempt(async () => runCandidates(await client.invoke("agent.runs.list.v1", { limit: 30 }))),
    attempt(async () => focusCandidates(await client.invoke("focus.digest.list.v1", { sinceDays: 3, limit: 10 }))),
    attempt(async () => noteCandidates(await client.invoke("notes.list.v1", { limit: 8 }))),
  ]);
  const parts = { board: b, agent: a, focus: f, notes: n } as const;
  const state = Object.fromEntries((Object.keys(parts) as SourceId[]).map(k => [k, parts[k] ? "ok" : "unavailable"])) as Record<SourceId, SourceState>;
  return { items: [b, a, f, n].flatMap(x => x ?? []), state };
}
