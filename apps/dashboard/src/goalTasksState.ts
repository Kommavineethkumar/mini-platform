// The boards behind the goals that count themselves (core/goalTasks.ts): each board is read once, whichever goals, labels and sheets
// need it, and again when Mini is told that tasks changed. There is no poll for a goal: a slow second look covers an event that got
// lost, and a read that failed is tried again now and then. Nothing is read while the Dashboard is off screen, in a personal
// workspace, or while no goal counts itself. The last counts stay on this device, for this person in this team.
import { mini, type CollabScope } from "@mini/sdk";
import type { Context } from "@mini/types";
import { effect, signal, untracked } from "@preact/signals";
import { BOARD_APP } from "./core/settle";
import { COUNTS_KEY, TASKS_READ, countOf, joined, keptCounts, readBoard, ruleKey, type BoardRead, type Count, type Counts, type Look, type TaskRule } from "./core/goalTasks";
import { plain } from "./core/teamToday";
import type { Store } from "./store";
import { collab } from "./teamRoom";

const LIST_TASKS = "teamboard.tasks.list.v1";
const LIST_PROJECTS = "teamboard.projects.list.v1";
/** Several events of one change are one read. */
const SETTLE_MS = 250;
/** Between two reads of a board: at least this, longer when reading it takes long. */
const GAP_MS = 2_000, GAP_MAX_MS = 60_000, GAP_TIMES = 10;
/** On screen again: a board read this recently, with no word of a change since, is not read again. */
const FRESH_MS = 60_000;
/** At a minute tick: after a failed read, and when nothing was heard for long. */
const AGAIN_MS = 2 * 60_000, LOST_MS = 10 * 60_000;

/** What is known of one board. `read` stays when a later read fails. */
export interface Board { state: "reading" | "ok" | "closed" | "none" | "failed"; read?: BoardRead; /** When it was read. */ at: number; /** When it was last asked for. */ tried: number }
/** What is needed now: the goals' rules, in this place. */
export interface Needs { scope: CollabScope | null; rules: readonly TaskRule[] }
interface Job { running: boolean; again: boolean; due: boolean; free: number; timer?: ReturnType<typeof setTimeout> }

const bare = (id: unknown): string => (typeof id === "string" ? id.slice(id.lastIndexOf("/") + 1) : "");
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(bare) : []);
const codeOf = (e: unknown) => (e as { code?: string } | null)?.code ?? "";

export class GoalBoards {
  /** By project; "" is the board of the place itself. */
  readonly boards = signal<ReadonlyMap<string, Board>>(new Map());
  readonly counts = signal<Counts>({});
  /** Whether Board is on this Mini. Null: not asked yet. */
  readonly here = signal<boolean | null>(null);
  /** Boards a sheet looks at, besides the goals'. */
  private readonly wants = signal<readonly string[]>([]);
  private jobs = new Map<string, Job>();
  private scope: CollabScope | null = null;
  private rules: readonly TaskRule[] = [];
  private shown = false;
  private gen = 0;
  private holds = 0;
  private stop: (() => void) | undefined;
  private settle: ReturnType<typeof setTimeout> | undefined;
  private changed = new Set<string>();
  private kept = "";

  /** `heard`: a board was just read. */
  constructor(private store: Store, private needs: () => Needs, private heard: () => void, private now: () => number) {}

  hold(): () => void {
    if (this.holds++ === 0) {
      const on = (type: string) => mini.on?.(type as "portal.invalidate", (e: unknown) => this.told(type, e as Record<string, unknown>));
      const offs = ["portal.invalidate", "portal.resync"].map(on);
      const off = effect(() => {
        const { scope, rules } = this.needs(), shown = this.store.hiddenSince.value === null, wants = this.wants.value;
        untracked(() => this.follow(scope, rules, wants, shown));
      });
      // Nobody listens any more: whatever holds it next reads again.
      this.stop = () => { off(); for (const f of offs) f?.(); this.rest(); this.shown = false; for (const j of this.jobs.values()) j.due = true; };
    }
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      if (--this.holds === 0) { this.stop?.(); this.stop = undefined; }
    };
  }
  /** A sheet looks at this board while it is open. */
  want(project = ""): () => void {
    this.wants.value = [...this.wants.peek(), project];
    let on = true;
    return () => { if (!on) return; on = false; const rest = [...this.wants.peek()], i = rest.indexOf(project); if (i >= 0) rest.splice(i, 1); this.wants.value = rest; };
  }

  /** What this person's Mini knows of the tasks a rule names. Read in a component, it draws again when that changes. */
  look(r: TaskRule): Look {
    const b = this.boards.value.get(r.project ?? "");
    if (b?.state === "closed" || b?.state === "none") return { state: b.state };
    if (b?.read) return { state: "count", count: countOf(b.read, r, b.at), old: b.state === "failed", name: b.read.name };
    const last = this.counts.value[ruleKey(r)];
    if (last) return { state: "count", count: last, old: true, name: "" };
    return { state: b?.state === "failed" ? "failed" : "reading" };
  }
  board(project = ""): Board | undefined { return this.boards.value.get(project); }

  /** The place of a board, named in full: a read or an open never lands somewhere else because the person moved on. */
  place(project?: string): Context | undefined {
    const s = this.scope;
    if (!s?.account || !s.orgId) return undefined;
    const p = project ?? s.projectId;
    return { account: s.account, org: s.orgId, workspace: s.workspaceId, ...(p ? { project: p } : {}) };
  }
  /** The projects of the workspace the goals are in, by name. */
  async projects(): Promise<{ id: string; name: string }[]> {
    const place = this.place();
    if (!place) throw new Error("no place");
    const out = await this.store.readOther(LIST_PROJECTS, {}, place) as { projects?: unknown } | null;
    if (!Array.isArray(out?.projects)) throw new Error("not a list of projects");
    return out.projects.flatMap((p: { id?: unknown; name?: unknown } | null) => { const id = bare(p?.id), name = plain(p?.name, 80); return id && name ? [{ id, name }] : []; }).sort((a, z) => a.name.localeCompare(z.name));
  }
  async findBoard(): Promise<void> {
    const has = await this.store.host.actions({ ids: [LIST_TASKS] }).then((all) => all.some((a) => a.id === LIST_TASKS), () => null);
    if (has !== null) this.here.value = has;
  }

  /** Read it now, because the person asked. */
  again(project = ""): void { const j = this.job(project); j.free = 0; this.read(project); }
  /** At a minute tick. */
  tick(): void {
    if (!this.shown) return;
    for (const [p, b] of this.boards.peek()) if (b.tried && this.now() - b.tried >= (b.state === "failed" ? AGAIN_MS : LOST_MS)) this.read(p);
  }

  // ---------------------------------------------------------------- when to read
  private follow(scope: CollabScope | null, rules: readonly TaskRule[], wants: readonly string[], shown: boolean): void {
    if (scope?.key !== this.scope?.key) {
      this.rest(); this.gen++; this.jobs.clear();
      this.boards.value = new Map(); this.counts.value = {}; this.kept = "";
      this.scope = scope;
      if (scope) void this.recall(scope, this.gen);
    }
    this.scope = scope; this.rules = rules;
    const back = shown && !this.shown;
    this.shown = shown;
    if (!shown) { this.rest(); return; }
    const needed = new Set(scope?.capabilities.canRead ? [...rules.map((r) => r.project ?? ""), ...wants] : []), was = this.boards.peek();
    if ([...was.keys()].some((p) => !needed.has(p))) this.boards.value = new Map([...was].filter(([p]) => needed.has(p)));
    for (const p of needed) {
      const b = this.boards.peek().get(p), j = this.jobs.get(p);
      if (!b) { this.set(p, { state: "reading", at: 0, tried: 0 }); this.read(p); }
      else if (back && (j?.due || this.now() - b.tried >= FRESH_MS)) this.read(p);
    }
    this.persist();
  }
  /** Off screen, or nobody needs it: nothing is read. What was heard of is owed. */
  private rest(): void {
    if (this.settle !== undefined) { clearTimeout(this.settle); this.settle = undefined; for (const p of this.changed) this.job(p).due = true; this.changed.clear(); }
    for (const j of this.jobs.values()) if (j.timer !== undefined) { clearTimeout(j.timer); j.timer = undefined; j.due = true; }
  }
  /** The Portal said that something changed: only the boards it can have been on are read again. */
  private told(type: string, e: Record<string, unknown>): void {
    const s = this.scope;
    if (!s || (e.account && e.account !== s.account) || (e.orgId && bare(e.orgId) !== bare(s.orgId))) return;
    // `tree` and `members`: a project was removed or renamed, or somebody may see more or less than before.
    if (type === "portal.invalidate" && Array.isArray(e.scopes) && !e.scopes.some((x) => x === "tasks" || x === "tree" || x === "members")) return;
    const all = type !== "portal.invalidate" || !Array.isArray(e.scopes) || !e.scopes.includes("tasks"), workspaces = strings(e.workspaceIds), projects = strings(e.projectIds), ws = bare(s.workspaceId);
    const hit = (p: string) => all || (!workspaces.length && !projects.length) || (p ? projects.includes(p) || (!projects.length && workspaces.includes(ws)) : workspaces.includes(ws));
    for (const p of this.boards.peek().keys()) if (hit(p || bare(s.projectId))) { if (this.shown) this.changed.add(p); else this.job(p).due = true; }
    if (!this.changed.size || this.settle !== undefined) return;
    this.settle = setTimeout(() => { this.settle = undefined; const go = [...this.changed]; this.changed.clear(); for (const p of go) this.read(p); }, SETTLE_MS);
  }
  private job(p: string): Job { const j = this.jobs.get(p) ?? { running: false, again: false, due: false, free: 0 }; this.jobs.set(p, j); return j; }
  private read(p: string): void {
    const j = this.job(p);
    if (!this.boards.peek().has(p)) return;
    if (!this.shown) { j.due = true; return; }
    if (j.running) { j.again = true; return; }
    if (j.timer !== undefined) { clearTimeout(j.timer); j.timer = undefined; }
    const wait = Math.min(j.free - this.now(), GAP_MAX_MS);
    if (wait > 0) { j.timer = setTimeout(() => { j.timer = undefined; this.read(p); }, wait); return; }
    j.running = true; j.due = false;
    const from = this.now(), gen = this.gen;
    void this.ask(p, gen).finally(() => {
      j.running = false;
      if (gen !== this.gen) return;
      j.free = this.now() + Math.max(GAP_MS, Math.min(GAP_MAX_MS, (this.now() - from) * GAP_TIMES));
      if (j.again) { j.again = false; this.read(p); }
    });
  }

  // ---------------------------------------------------------------- the read itself
  private set(p: string, b: Board): void { this.boards.value = new Map([...this.boards.peek(), [p, b]]); }
  private async ask(p: string, gen: number): Promise<void> {
    const at = this.now(), place = this.place(p || undefined);
    // Without a full name of the place the answer could be another board's.
    const list = async (column?: string): Promise<BoardRead> => {
      if (!place) throw new Error("no place");
      const b = readBoard(await this.store.readOther(LIST_TASKS, { limit: TASKS_READ, ...(column ? { column } : {}) }, place), column);
      if (!b) throw new Error("not a board");
      return b;
    };
    let next: Board;
    try {
      let read = await list();
      // More than one read returns: a column at a time, so what is still open is not what gets left out.
      if (read.moreDone || read.moreOpen) read = joined(read, await Promise.all(read.columns.map((c) => list(c.id))));
      next = { state: "ok", read, at, tried: at };
      this.here.value = true;
    } catch (e) {
      const no = codeOf(e) === "forbidden" || codeOf(e) === "not_found";
      if (no) await this.findBoard();
      const was = this.boards.peek().get(p);
      // Refused: what was counted before is not shown to somebody who may not see it any more.
      next = no ? { state: this.here.peek() === false ? "none" : "closed", at, tried: at } : { state: "failed", ...(was?.read ? { read: was.read } : {}), at: was?.at ?? 0, tried: at };
    }
    if (gen !== this.gen || !this.boards.peek().has(p)) return;
    this.set(p, next);
    if (next.state === "closed") this.counts.value = Object.fromEntries(Object.entries(this.counts.peek()).filter(([k]) => !k.startsWith(`${p}|`)));
    this.persist();
    this.heard();
  }

  // ---------------------------------------------------------------- the last known counts
  private persist(): void {
    const s = this.scope;
    let here = "";
    try { here = collab()?.scope().key ?? ""; } catch { /* not hosted */ }
    if (!s || here !== s.key) return; // storage is the workspace's on screen
    const next: Counts = {};
    for (const r of this.rules) {
      const key = ruleKey(r), b = this.boards.peek().get(r.project ?? ""), last = this.counts.peek()[key];
      const c: Count | undefined = b?.state === "ok" && b.read ? countOf(b.read, r, b.at) : last;
      if (c && b?.state !== "closed") next[key] = c;
    }
    // Written again for another number, and otherwise once a minute at most.
    const text = JSON.stringify(Object.entries(next).map(([k, c]) => [k, { ...c, at: Math.floor(c.at / 60_000) }]));
    if (text === this.kept || (!this.kept && text === "[]" && !Object.keys(this.counts.peek()).length)) return;
    this.kept = text; this.counts.value = next;
    void this.store.kv.set(COUNTS_KEY, { v: 1, scope: s.key, me: s.self?.id ?? "", counts: next }, this.store.workspace()).catch(() => { this.kept = ""; });
  }
  private async recall(s: CollabScope, gen: number): Promise<void> {
    const kept = await this.store.kv.get(COUNTS_KEY, this.store.workspace()).catch(() => null);
    if (gen !== this.gen || !s.capabilities.canRead) return;
    // A board that was refused meanwhile: its count is not shown again, and goes from this device.
    const was = keptCounts(kept, s.key, s.self?.id ?? ""), may = Object.entries(was).filter(([k]) => this.boards.peek().get(k.slice(0, k.indexOf("|")))?.state !== "closed");
    this.counts.value = { ...Object.fromEntries(may), ...this.counts.peek() };
    if (!this.kept && Object.keys(was).length) this.kept = "read";
    this.persist();
  }
}

/** A task on Board, where its board is. */
export const boardTask = (id: string) => ({ app: BOARD_APP, view: "main", params: { task: id } });
