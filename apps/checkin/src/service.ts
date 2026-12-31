import { runCandidates, noteCandidates, type Answered, type Candidate, type SourceId, bare, cut, markdown, personal, scopeKey, type Context, type Health, type Milestone, type Signoff, type Task, type Update } from "./core";
import { dayString, plusDays } from "./days";
import { dueCandidates, focusCandidates, meetingCandidates, meetingDays, tickedCandidates, lookFrom } from "./yourDay";
import { sinceToday, withoutTaskTimes } from "./fromDay";
import { readPeople, type Member } from "./whosin";
import { readTasks, type BoardTasks, type Column } from "./boardTasks";
import { lastOwn } from "./leftOff";
import { pastOwn, putAway } from "./pastOwn";
import { boardCandidates, draftSince, readPicks, sinceOf, sinceWords, type Since, type SinceDraft } from "./sinceLast";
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
/** Whether a read of the Board failed because this Mini has no Board. */
export const noBoardHere = (error: unknown): boolean => isUnlistedAction(error) || /^No installed app provides teamboard\./.test((error as { message?: string } | null)?.message ?? "");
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
export type BoardAnswer = { board: { columns: Column[]; doneColumn?: unknown; reviewWorkflow?: { doneColumn?: unknown } | null; project?: { name?: unknown } | null; workspace?: { name?: unknown } | null }; tasks: Task[] };
/** The column that means finished: the one the board says, else its last. */
export function doneOf({ columns, doneColumn, reviewWorkflow }: BoardAnswer["board"]): string {
  const said = [doneColumn, reviewWorkflow?.doneColumn].find((id): id is string => columns.some(c => c.id === id));
  return said ?? columns.at(-1)?.id ?? "done";
}
/** A board as it was read. `name`: what the project, else the workspace, is called. */
export type NamedBoard = BoardTasks & { name?: string };
/** The board in front, or only my tasks on it. A person's own board has nobody else on it, and its tasks mostly do not say whose they are, so there only a bot's are left out, and the samples a new board starts with (`starter`), which are not work. */
export async function board(client: Client, c: Context, mine = false): Promise<NamedBoard> {
  if (personal(c)) {
    const r = await client.invoke<BoardAnswer>("teamboard.tasks.list.v1", { limit: 500 });
    const own = r.tasks.filter(t => (t as { starter?: unknown } | null)?.starter !== true);
    return { tasks: mine ? own.filter(t => !/^(?:bot|agent):/.test(String(t?.assignee ?? ""))) : own, columns: r.board.columns, doneColumn: doneOf(r.board) };
  }
  const r = await client.request<BoardAnswer>("GET", `${base(c)}/board${mine ? "?assignee=me" : ""}`);
  if (!Array.isArray(r?.board?.columns) || !r.board.columns.every(column => typeof column?.id === "string")
      || !Array.isArray(r.tasks) || !r.tasks.every(task => task && typeof task.id === "string"
        && typeof task.title === "string" && typeof (task.columnId ?? task.column) === "string")) {
    throw new Error("Portal returned an incomplete task board.");
  }
  const name = c.project ? r.board.project?.name : r.board.workspace?.name;
  return { tasks: r.tasks, columns: r.board.columns, doneColumn: doneOf(r.board), ...(typeof name === "string" && name.trim() ? { name: name.trim() } : {}) };
}
/** The same board with every task checked, for the parts that go by dates and names. */
export async function readBoard(client: Client, c: Context, mine = false): Promise<NamedBoard> {
  const read = await board(client, c, mine), tasks = readTasks(read.tasks);
  if (!tasks) throw new Error("The Board answered without its tasks.");
  return { ...read, tasks };
}
/** Who can add to a shared project: the people the portal sends with its board, asked for with the fewest tasks. */
export async function projectPeople(client: Client, c: Context): Promise<Member[] | null> {
  return personal(c) || !c.project ? null : readPeople(await client.request("GET", `${base(c)}/board?assignee=me`));
}
/** The signed-in person's id in a shared project, where only an id says whose a check-in is. */
export async function signedIn(client: Client): Promise<string | null> {
  const id = (await client.request<{ user?: { id?: unknown } }>("GET", "me"))?.user?.id;
  return typeof id === "string" ? bare(id) || null : null;
}
/** What counts as new: since the person's own last check-in, or the last 7 days when there is none or it cannot be read. */
async function readSince(client: Client, c: Context, now: number): Promise<Since> {
  try {
    const near = await updates(client, c), shared = !personal(c) && !!c.project;
    const me = !near.length ? null : shared ? await signedIn(client) : "only-me", last = lastOwn(near, me);
    // In a large team one's own may be further back than the newest ones.
    return sinceOf(last ?? lastOwn(await readFurther(client, c, near, () => !me), me), now);
  } catch { return sinceOf(null, now, true); }
}
/** What the person picked for today, when the Board here offers it. */
const picks = (client: Client) => client.invoke<unknown>("teamboard.today.list.v1", {}).then(readPicks, () => []);
export async function makeDraft(client: Client, c: Context, now = Date.now()): Promise<SinceDraft> {
  // The board first: without it there is no draft, and nothing else is asked.
  const mine = await readBoard(client, c, true);
  const [picked, since] = await Promise.all([picks(client), readSince(client, c, now)]);
  return draftSince(mine, picked, since, now);
}
export const healthValues: Health[] = ["on_track", "at_risk", "off_track"];
export function savedHistory(value: unknown, message = "The saved check-in history is invalid. Nothing was changed."): Update[] {
  if (!Array.isArray(value) || !value.every(item => item && typeof item.id === "string" && typeof item.body === "string"
    && Number.isFinite(item.createdAt) && healthValues.includes(item.health)
    && (item.title == null || typeof item.title === "string") && (item.author == null || typeof item.author.name === "string"))) {
    throw new Error(message);
  }
  return value;
}
/** How many of a person's own stand in the list of this device. Those before them are in pastOwn.ts. */
export const OWN_LISTED = 200;
/** One stored value holds 1 MB, and a list that is longer could not be saved any more. In Hindi or Japanese that is far fewer than 200 long check-ins. */
export const VALUE_BYTES = 900_000;
/** How long something is once it is stored, in bytes. */
export const bytesOf = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value) ?? "").length;
/** The newest of a list that stand in it: as many as it holds, and at least one. */
export function atHand(list: readonly Update[]): Update[] {
  let bytes = 0;
  const end = list.findIndex((u, i) => { bytes += bytesOf(u) + 1; return i >= OWN_LISTED || (i > 0 && bytes > VALUE_BYTES); });
  return end < 0 ? [...list] : list.slice(0, end);
}
/** Whether there can be earlier ones that were put away: the list has as many as it holds, or is nearly as long. */
export const isFull = (list: readonly Update[]): boolean => list.length >= OWN_LISTED || bytesOf(list) > VALUE_BYTES / 2;
/** How many of a project's check-ins the portal sends by itself, and the most it ever sends. */
export const FEED_FIRST = 50, FEED_MOST = 200;
/** `most`: ask a project for up to this many. */
export async function updates(client: Client, c: Context, most?: number): Promise<Update[]> {
  if (!personal(c) && c.project) {
    const reply = await client.request<{ updates: Update[] }>("GET", `${base(c)}/updates${most ? `?limit=${most}` : ""}`);
    return savedHistory(reply?.updates, "Portal returned an incomplete check-in list.");
  }
  return savedHistory((await client.get(key(c, "updates"))) ?? []);
}
/** The newest fifty say hardly more than a day of a large team. Where they do not say `enough`, as many as the portal sends are read. */
export const readFurther = async (client: Client, c: Context, near: Update[], enough: (feed: Update[]) => boolean): Promise<Update[]> =>
  personal(c) || !c.project || near.length < FEED_FIRST || enough(near) ? near : updates(client, c, FEED_MOST);
export const updatesUntil = async (client: Client, c: Context, enough: (feed: Update[]) => boolean): Promise<Update[]> => readFurther(client, c, await updates(client, c), enough);
/** Whether they go back to a moment. */
export const reachesBack = (feed: readonly Update[], to: number): boolean => feed.some(u => u.createdAt <= to);
/** The page of check-ins that comes before this one, newest first: a project's, or one's own that were put away (pastOwn.ts). Null from a portal that cannot look back that far yet: it sends the newest ones again. */
export async function earlierThan(client: Client, c: Context, u: Pick<Update, "id" | "createdAt">): Promise<Update[] | null> {
  if (personal(c) || !c.project) return (await pastOwn(client, c, u)).slice(0, FEED_MOST);
  const reply = await client.request<{ updates: Update[] }>("GET", `${base(c)}/updates?limit=${FEED_MOST}&before=${u.createdAt}&beforeId=${encodeURIComponent(u.id)}`);
  const list = savedHistory(reply?.updates, "Portal returned an incomplete check-in list.");
  return list.some(x => x.id === u.id || x.createdAt > u.createdAt) ? null : list;
}
/** A list, newest first, with one more where its time puts it. */
export const inPlace = (list: readonly Update[], u: Update): Update[] => {
  const at = list.findIndex(x => x.createdAt <= u.createdAt);
  return at < 0 ? [...list, u] : [...list.slice(0, at), u, ...list.slice(at)];
};
/** `at`: when it was written, for one of a person's own that counts for an earlier day than the one it is posted on. */
export async function post(client: Client, c: Context, d: { done: string; next: string; blockers: string; health: Health; answers?: readonly Answered[] }, at = Date.now()): Promise<Update> {
  if (!healthValues.includes(d.health)) throw new Error("Choose a health status.");
  const body = markdown(d);
  if (!personal(c) && c.project) return (await client.request<{ update: Update }>("POST", `${base(c)}/updates`, { health: d.health, body, syncProjectHealth: false })).update;
  const u: Update = { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`, health: d.health, body, createdAt: Math.min(at, Date.now()), author: { name: "You" } };
  if (bytesOf(u) > VALUE_BYTES / 2) throw new Error("This check-in is too long to keep. Shorten it, then post again. Nothing was posted.");
  const k = key(c, "updates"), expectedWorkspace = c.workspace;
  if (!client.history || !expectedWorkspace) throw new Error("Could not open check-in history in this workspace.");
  // A concurrent post can change the history between read and write. Only a confirmed conflict is safe to retry.
  for (let attempt = 0; attempt < 5; attempt++) {
    const read = await client.history("getMany", { keys: [k], expectedWorkspace }).catch(() => null);
    const values = read?.values;
    if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error("Could not read check-in history. Check the workspace and try again.");
    const present = Object.hasOwn(values, k);
    const previous = present ? savedHistory(values[k]) : [], all = inPlace(previous, u), stay = atHand(all), over = all.slice(stay.length);
    // The oldest make room, once they are kept elsewhere. Until then the list is a little longer, and the next one tries again.
    const away = !over.length || await putAway(client, c, over).then(() => true, () => false);
    const result = await client.history("compareExchange", {
      key: k, expectedWorkspace, expected: present ? { present, value: previous } : { present },
      replacement: { present: true, value: away ? stay : all },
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
export async function signs(client: Client, c: Context, id: string): Promise<Signoff[]> { return readSigns(await client.get(key(c, `signoffs:${id}`))) ?? []; }
/** As they are stored, null for none. A list that cannot be read throws: shown as an empty one, the next tick would write over it. */
export function readSigns(value: unknown): Signoff[] | null {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || !value.every(s => s && typeof s.id === "string" && typeof s.title === "string")) throw new Error("The saved sign-offs could not be read. Nothing was changed, and what was kept is still there.");
  return value;
}
export async function snapshot(client: Client, c: Context, kind: "note" | "report", title: string, content: string) {
  const org = bare(c.org), workspaceId = bare(c.workspace), projectId = bare(c.project);
  if (personal(c) || !org || !workspaceId || (c.project && !projectId)) throw new Error("Choose a workspace or project before sharing a snapshot.");
  return client.request("POST", "orgs/" + enc(org) + "/snapshots", {
    kind, title: cut(title, 120), content, visibility: "org", workspaceId,
    ...(projectId ? { projectId } : {}),
  });
}

/** `off`: no installed app offers it here, so it is not listed at all. */
export type SourceState = "ok" | "unavailable" | "off";
/** `since` says in words from when the items are. */
export interface Gathered { items: Candidate[]; state: Record<SourceId, SourceState>; since: string }
const DAY = 86_400_000;
/** The furthest back an open to-do of Notes is still offered, in days. */
const OVERDUE_DAYS = 366;
/**
 * What is new since the person's last check-in, each source fetched independently; a failing source is reported as unavailable,
 * never thrown. With `day` it is what is new today (fromDay.ts).
 */
export async function gather(client: Client, c: Context, now = Date.now(), day = false): Promise<Gathered> {
  const attempt = async (fn: () => Promise<Candidate[] | null>): Promise<Candidate[] | Exclude<SourceState, "ok">> => {
    try { return (await fn()) ?? "unavailable"; } catch (e) { return isUnlistedAction(e) ? "off" : "unavailable"; }
  };
  const last = await readSince(client, c, now), since = day ? { ...last, at: sinceToday(last.checkin?.createdAt ?? null, now) } : last;
  const from = since.at, today = dayString(now);
  const meetings = async () => {
    const shared = !personal(c);
    // A team schedule holds everyone's events: only the ones this person hosts or is asked to are theirs to report.
    const person = shared ? await signedIn(client) : "";
    if (shared && !person) return null;
    const days = { ...meetingDays(from, now), limit: 100 };
    const list = () => client.invoke("schedule.events.list.v1", { ...days, ...(person ? { person } : {}) });
    // The person's own workspace keeps its check-ins on this device, so there Schedule is asked for the day with the titles of
    // Only me events. Others read a check-in in a project: those titles are never asked for. Only the view calls this, never the
    // worker: another app may run the worker's actions, and Schedule would take that for Check-ins itself.
    const out = shared ? await list() : await client.invoke("schedule.day.v1", days).catch(list);
    return meetingCandidates(out, { now, since: from, shared });
  };
  // To-dos first, then the notes themselves; Notes counts as here when any of the three answers.
  const notes = async () => {
    const parts = await Promise.all([
      attempt(async () => tickedCandidates(await client.invoke("notes.todos.ticked.v1", { since: lookFrom(from, now) }))),
      attempt(async () => dueCandidates(await client.invoke("notes.todos.dated.v1", { today, from: plusDays(today, -OVERDUE_DAYS), to: today }), now)),
      attempt(async () => noteCandidates(await client.invoke("notes.list.v1", { limit: 50 }), from)),
    ]);
    const read = parts.filter(p => Array.isArray(p));
    return read.length ? read.flat() : parts.every(p => p === "off") ? "off" : "unavailable";
  };
  let onBoard: Task[] = [];
  const [board_, schedule, agent, focus, notes_] = await Promise.all([
    attempt(async () => { const mine = await readBoard(client, c, true); onBoard = mine.tasks; return boardCandidates(mine, await picks(client), since, now); }),
    attempt(meetings),
    attempt(async () => runCandidates(await client.invoke("agent.runs.list.v1", { limit: 100 }), from)),
    attempt(async () => focusCandidates(await client.invoke("focus.digest.list.v1", { sinceDays: Math.min(90, Math.max(1, Math.ceil((now - from) / DAY))), limit: 100 }), from, now)),
    notes(),
  ]);
  const parts = { board: board_, schedule, agent, focus, notes: notes_ };
  const state = Object.fromEntries((Object.keys(parts) as SourceId[]).map(k => { const p = parts[k]; return [k, typeof p === "string" ? p : "ok"]; })) as Record<SourceId, SourceState>;
  return { items: withoutTaskTimes(Object.values(parts).flatMap(p => (typeof p === "string" ? [] : p)), onBoard), state, since: sinceWords(since, now) };
}
