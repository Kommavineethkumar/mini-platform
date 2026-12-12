import { boardCandidates, runCandidates, focusCandidates, noteCandidates, type Candidate, type SourceId, bare, draft, markdown, personal, scopeKey, type Context, type Draft, type Health, type Milestone, type Signoff, type Task, type Update } from "./core";
export interface Client { get<T>(key: string): Promise<T | null>; set(key: string, value: unknown): Promise<void>; request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T>; invoke<T>(action: string, input: unknown): Promise<T> }
const enc = encodeURIComponent;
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
    if (known && !known.ids.has(action)) throw new Error(`No installed app provides ${action} here.`);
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
  return { tasks: r.tasks, doneColumn: r.board.columns.at(-1)?.id ?? "done" };
}
export async function makeDraft(client: Client, c: Context): Promise<Draft> { const b = await board(client, c, true); return draft(b.tasks, b.doneColumn); }
export async function updates(client: Client, c: Context): Promise<Update[]> {
  if (!personal(c) && c.project) return (await client.request<{ updates: Update[] }>("GET", `${base(c)}/updates`)).updates;
  return (await client.get<Update[]>(key(c, "updates"))) ?? [];
}
export async function post(client: Client, c: Context, d: { done: string; next: string; blockers: string; health: Health }): Promise<Update> {
  if (!["on_track", "at_risk", "off_track"].includes(d.health)) throw new Error("Choose a health status.");
  const body = markdown(d);
  if (!personal(c) && c.project) return (await client.request<{ update: Update }>("POST", `${base(c)}/updates`, { health: d.health, body, syncProjectHealth: false })).update;
  const u: Update = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`, health: d.health, body, createdAt: Date.now(), author: { name: "You" } };
  await client.set(key(c, "updates"), [u, ...await updates(client, c)].slice(0, 200)); return u;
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
