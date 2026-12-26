// The round this computer makes for the pages a team watches (core/teamWatches.ts has the rules): look at what is due here, tell the
// person what is new to them, and make the task a change was to become. It runs in the worker, so also while the Browser is closed, and
// only on the computer of somebody who asked to be told.
//
// A worker can not open a room, so it reads and writes this one on the Portal's own route for it, as the person, with every write bound
// to what was read (`ifSeq`): of two computers that begin at once, the second finds the page taken and leaves it.
import { collabScopeKey, type CollabEntry } from "@mini/types";
import { boardTaskId, BOARD_APP } from "./core/boardTask";
import { isObj, type Person } from "./core/teamPages";
import { quietUntil, readPrefs } from "./core/updateSummary";
import { SEEN_ID, TEAM_WATCH_ROOM, afterLook, aimOf, dueHere, isSeen, keptLines, newsOf, newsWords, seenLine, seenRoom, taken, taskOwed, teamWatchProblem, teamWatchRows, watchTask, type TeamSeen, type TeamWatchEntry, type TeamWatchRow, type TeamWatchTask } from "./core/teamWatches";
import type { Settled } from "./watch/core/step";
import type { ProblemCode } from "./watch/core/types";

export const TEAM_WATCH_ACTION = "browser.team.watch.run.v1";
export const TEAM_WATCH_SCHEDULE = "team.watch";
/** Looks in one round. What is left is due again in the next. */
const LOOKS = 3;
const APP = "dev.mini.browser";
const LIST = "teamboard.tasks.list.v1", GET = "teamboard.task.get.v1", CREATE = "teamboard.task.create.v1";

export interface RunCtx {
  // biome-ignore lint/suspicious/noExplicitAny: what a capability answers is checked where it is read
  cap(capability: string, op: string, args?: Record<string, unknown>): Promise<any>;
  invoke?(action: string, input?: unknown): Promise<unknown>;
  context?: { account?: string; org?: string; workspace: string; project?: string };
  /** The organisation's published policy, by area. */
  policy?: Record<string, Record<string, unknown>>;
  settings?: Record<string, unknown>;
}
/** The page watcher, as the round uses it (teamWatchLook.ts). */
export interface Looker {
  /** Why this computer may not ask for the page at all: null when it may. */
  cannot(r: TeamWatchRow): Promise<ProblemCode | null>;
  /** Null when this computer can not look now: what background pages may cost is used up, or the trouble is its own and not the page's. `seen` is what an earlier look kept, on this computer or another. */
  look(r: TeamWatchRow, seen: TeamSeen | undefined): Promise<Settled | null>;
}

const bare = (v: string | undefined) => v?.split("/").at(-1) ?? "";
/** The key of the workspace or project the call works in, or null in a personal one. */
export function watchScope(c: RunCtx["context"]): string | null {
  if (!c?.account || !c.org) return null;
  return collabScopeKey(c.project ? "project" : "workspace", { account: c.account, orgId: c.org, workspaceId: c.workspace, ...(c.project ? { projectId: c.project } : {}) });
}
/** Who I am there. The view keeps it when the room opens, since the Portal's answer to a worker does not say. */
export const meKey = (scope: string): string => `team.watch.me:${scope}`;
/** The last change of a watch the person was told of on this computer. */
export const heardKey = (scope: string, id: string): string => `team.watch.heard:${scope}:${id}`;

class Room {
  entries = new Map<string, CollabEntry<unknown>>();
  private ctx: RunCtx; private me: Person;
  constructor(ctx: RunCtx, me: Person) { this.ctx = ctx; this.me = me; }
  private async ask(method: string, action: string, body?: unknown, room = TEAM_WATCH_ROOM): Promise<{ status: number; body: unknown }> {
    const c = this.ctx.context as { account?: string; org?: string; workspace: string; project?: string };
    const path = ["orgs", bare(c.org), "collab", c.project ? "project" : "workspace", bare(c.project ?? c.workspace), APP, room].map(encodeURIComponent).join("/") + action;
    return await this.ctx.cap("portal.api", "request", { account: c.account, method, path, ...(body === undefined ? {} : { body }) }) as { status: number; body: unknown };
  }
  /** "closed": the person is not in this workspace or project any more. */
  async read(): Promise<"open" | "closed" | "away"> {
    const r = await this.ask("GET", "").catch(() => null);
    if (r?.status === 403 || r?.status === 404) return "closed";
    if (r?.status !== 200 || !isObj(r.body) || !isObj(r.body.entries)) return "away";
    this.entries = new Map(Object.entries(r.body.entries).flatMap(([id, e]): [string, CollabEntry<unknown>][] =>
      isObj(e) && e.tomb !== true && typeof e.seq === "number" && typeof e.by === "string" && typeof e.at === "number" && teamWatchProblem(id, e.value) === null
        ? [[id, { id, value: e.value, seq: e.seq, by: e.by, at: e.at }]] : []));
    return "open";
  }
  rows(): TeamWatchRow[] { return teamWatchRows([...this.entries.values()], this.me.id); }
  row(id: string): TeamWatchRow | undefined { return this.rows().find((r) => r.id === id); }
  /** The page's lines as the last look left them, for these words and this address. */
  async seen(r: TeamWatchRow): Promise<{ value?: TeamSeen; seq: number }> {
    const a = await this.ask("GET", "", undefined, seenRoom(r.id)).catch(() => null), e = isObj(a?.body) && isObj(a.body.entries) ? a.body.entries[SEEN_ID] : undefined;
    if (!isObj(e) || e.tomb === true || typeof e.seq !== "number") return { seq: 0 };
    return { seq: e.seq, ...(isSeen(e.value) && e.value.by.id === e.by && e.value.aim === aimOf(r) ? { value: e.value } : {}) };
  }
  /** After the watch itself: should this one be lost, the watch still knows the page by its mark, and nothing is told twice. */
  async keep(r: TeamWatchRow, value: TeamSeen, seq: number): Promise<void> {
    await this.ask("POST", "/ops", { ops: [{ op: "set", id: SEEN_ID, value, ifSeq: seq }] }, seenRoom(r.id)).catch(() => {});
  }
  /** Write over exactly what was read. False when somebody was first, or it did not arrive. */
  async write(id: string, value: TeamWatchEntry, seq: number): Promise<boolean> {
    const r = await this.ask("POST", "/ops", { ops: [{ op: "set", id, value, ifSeq: seq }] }).catch(() => null);
    const done = r?.status === 200 && isObj(r.body) && Array.isArray(r.body.applied) ? r.body.applied.find((x) => isObj(x) && x.i === 0) as { seq?: unknown } | undefined : undefined;
    if (typeof done?.seq !== "number") return false;
    this.entries.set(id, { id, value, seq: done.seq, by: this.me.id, at: Date.now() });
    return true;
  }
}

export interface RunAnswer { looked: number; told: number; tasks: number; /** Asked for one page: how the look went. */ page?: "read" | "busy" | "held" | ProblemCode; /** And how many changes it has had. */ n?: number }

/** `only`: "Check now" on one watch, whether it is due or not. */
export async function runTeamWatches(ctx: RunCtx, looker: Looker, only?: string, now: () => number = Date.now): Promise<RunAnswer> {
  const out: RunAnswer = { looked: 0, told: 0, tasks: 0 }, scope = watchScope(ctx.context);
  if (!scope) return out;
  const kept = ((await ctx.cap("storage.kv", "get", { key: meKey(scope) })) as { value?: unknown } | undefined)?.value;
  if (!isObj(kept) || typeof kept.id !== "string" || !kept.id || typeof kept.name !== "string") return out;
  const me: Person = { id: kept.id, name: kept.name }, room = new Room(ctx, me), state = await room.read();
  // Nobody here is waiting for anything, or the person has left the team: this computer stops asking.
  if (state === "closed" || (state === "open" && !room.rows().some((r) => r.told))) { await ctx.cap("schedule", "remove", { id: TEAM_WATCH_SCHEDULE }).catch(() => {}); return out; }
  if (state !== "open") return out;

  const due = only === undefined ? room.rows().filter((r) => dueHere(r, me.id, now())).sort((a, b) => (a.state?.next ?? 0) - (b.state?.next ?? 0)).slice(0, LOOKS) : room.rows().filter((r) => r.id === only);
  for (const r of due) {
    const never = await looker.cannot(r);
    if (never) { if (only) out.page = never; continue; }
    if (!await room.write(`c:${r.id}`, taken(r, me, now()), r.stateSeq)) { if (only) out.page = "busy"; continue; }
    const seen = await room.seen(r), found = await looker.look(r, seen.value).catch(() => null), mine = room.entries.get(`c:${r.id}`);
    if (!mine) continue;
    if (!found) {
      // Not looked at after all: the page is free again, for this computer or another.
      if (only) out.page = "held";
      if (r.state) await room.write(`c:${r.id}`, { ...r.state, by: me }, mine.seq);
      continue;
    }
    const after = afterLook(r, me, found, now());
    // Refused when the watch was removed, or changed and looked at anew, while the page was loading.
    if (await room.write(`c:${r.id}`, after, mine.seq)) {
      out.looked++;
      if (found.memory && seen.value?.mark !== after.mark) await room.keep(r, keptLines(found.memory, after.aim, me), seen.seq);
    }
    if (only) { out.page = found.check.problem ?? "read"; out.n = room.row(r.id)?.state?.n ?? 0; }
  }

  // In the person's quiet hours it waits: the first round after them tells it (docs/design/page-updates.md).
  out.told = await tell(ctx, room, scope, !only && quietUntil(now(), readPrefs(ctx.settings).quiet) !== null);
  for (const r of room.rows()) if (taskOwed(r, now()) && await makeTask(ctx, room, r, me, now)) out.tasks++;
  return out;
}

/** One notice for what is new to the person. What somebody else's computer found is as new to them as what this one did. */
async function tell(ctx: RunCtx, room: Room, scope: string, quiet: boolean): Promise<number> {
  const rows = room.rows().filter((r) => r.told && r.state);
  if (!rows.length) return 0;
  const { values } = await ctx.cap("storage.kv", "getMany", { keys: rows.map((r) => heardKey(scope, r.id)) }) as { values: Record<string, unknown> };
  // Quiet hours: only where the person starts hearing from is kept.
  if (quiet) {
    for (const r of rows) if (values[heardKey(scope, r.id)] === undefined) await ctx.cap("storage.kv", "set", { key: heardKey(scope, r.id), value: r.state?.n });
    return 0;
  }
  const news = rows.flatMap((r) => {
    const was = values[heardKey(scope, r.id)], c = newsOf(r, typeof was === "number" ? was : undefined);
    return c ? [{ r, c }] : [];
  });
  // Kept first: a notice that is lost is better than one that comes every five minutes.
  for (const r of rows) if (values[heardKey(scope, r.id)] !== r.state?.n) await ctx.cap("storage.kv", "set", { key: heardKey(scope, r.id), value: r.state?.n });
  const [first] = news;
  if (!first) return 0;
  const text = news.length === 1 ? newsWords(first.r, first.c) : `${news.length} pages your team watches changed.`;
  await ctx.cap("notify", "toast", { text, action: "Open", view: { viewId: "main", params: news.length === 1 ? { url: first.r.url } : { team: "pages" } }, deliver: true }).catch(() => {});
  return news.length;
}

// ---------------------------------------------------------------- one change, one task

const idOf = (t: unknown) => boardTaskId({ handler: `${BOARD_APP}/`, output: { task: t as { id?: unknown } } });

/** Make the task the latest change was to become, once for everybody. True when this computer made it. */
async function makeTask(ctx: RunCtx, room: Room, r: TeamWatchRow, me: Person, now: () => number): Promise<boolean> {
  const owed = taskOwed(r, now()), invoke = ctx.invoke;
  if (!owed || !invoke) return false;
  const words = watchTask(r, owed.change), key = `k:${r.id}`;
  const note = (state: TeamWatchTask["state"], seq: number, task?: string) => room.write(key, { v: 1, n: owed.change.n, state, ...(task ? { task } : {}), at: now(), by: me }, seq);
  /** The task of this very change, if somebody's computer made it after all. Undefined when there is none; throws when the Board can not be read. */
  const made = async () => {
    const list = await invoke(LIST, { query: seenLine(owed.change), limit: 50 }) as { tasks?: { id?: unknown; notes?: unknown }[] } | undefined;
    if (!Array.isArray(list?.tasks)) throw new Error("no list");
    return idOf(list.tasks.find((t) => typeof t?.notes === "string" && t.notes.includes(seenLine(owed.change)) && t.notes.includes(r.url)));
  };
  // Asked before anything is taken: where this computer has no Board, somebody else's does it.
  let has: string | undefined;
  try { has = await made(); } catch { return false; }
  // One page that changes every hour does not fill the Board: while the task of an earlier change is open, there is no second one.
  const earlier = r.task?.task;
  let open = false;
  if (!has && earlier) open = await invoke(GET, { id: earlier }).then((t) => (t as { done?: unknown } | undefined)?.done === false, () => false);
  if (!await note(open ? "open" : "making", r.taskSeq, open ? earlier : undefined)) return false;
  if (open) return false;
  const seq = () => room.entries.get(key)?.seq ?? 0;
  if (has) { await note("made", seq(), has); return false; }
  try {
    const id = boardTaskId({ handler: `${BOARD_APP}/`, output: await invoke(CREATE, words) });
    await note("made", seq(), id);
    return true;
  } catch {
    // It may be there all the same: only the answer was lost. The Board has the last word, and without one nobody tries again.
    const id = await made().catch(() => undefined);
    await note(id ? "made" : "unsure", seq(), id);
    return !!id;
  }
}
