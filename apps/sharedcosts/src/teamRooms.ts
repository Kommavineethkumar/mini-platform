// The rooms behind the groups a team shares (team.ts says what is in them). While the app is on screen in a team it keeps the
// list of shared groups open, and the room of the group on screen; every other group's room is opened for a moment, one after
// the other, so the copy kept on this computer is right for the list, the widget and the launcher. A change goes to the room
// first and into the copy after it.
import { createPast, type Gone, PAST_LIMITS, type Past, pastProblem, pastRoomName, type PastValue } from "@mini/past";
import type { CollabEntry, CollabOp, CollabRoom, CollabScope, MiniCollab } from "@mini/sdk";
import type { WorkerCtx } from "@mini/sdk/worker";
import { entryOut, type EntryOut } from "./answers";
import { didWords } from "./did";
import { freeName, type Teammate } from "./group";
import { allGroups, dropCopy, keepCopy, open, putInPlace, refuse, type TeamWriter } from "./store";
import { changesFrom, fromRoom, groupProblem, LIST_ROOM, listedFrom, listProblem, type Listed, peopleIn, readListed, reads, readsAlone, roomOf, rowsFor, same, TEAM_ENTRIES_MAX, toOwn, toShare, unreadCopy, type Whole } from "./team";
import { capital } from "./words";

type Value = Record<string, unknown>;
type Room = CollabRoom<Value, never>;
type Op = CollabOp<Value, never>;

/** How long what was written without a connection may take to go out, when a room is open for a moment only. */
const SEND_MS = 3000;
/** A group's room is not read again for its copy sooner than this. */
const READ_AGAIN_MS = 60_000;
/** A list that did not open is tried again after this long, and then again after a longer while. */
const AGAIN_MS = 5000, AGAIN_MOST_MS = 5 * 60_000;
/** The copy of a group that ends is saved again after this long, when that did not go through. */
const AGAIN_PUT_MS = 50;

/** What a change was made on: an undo gives way to what a teammate did since, and so does a form (`read`: the entry as it shows it). */
export interface Made {
  undo?: boolean; read?: EntryOut;
  /** Filled while the change is made, and given again with its undo: how many changes of teammates each entry had seen by then. */
  seen?: Map<string, number>;
}
/** The value of a cost or payment that was deleted, as the group's room held it (docs/design/shared-history.md). */
export type Kept = Value;
const costProblem = (id: string, v: unknown): string | null => (id.startsWith("e.") ? groupProblem(id, v) : "It is no cost or payment.");
/** What a form shows of an entry. The rest is the person's own, or follows from other entries. */
const shownOf = ({ next: _next, inSpending: _own, ...e }: EntryOut): unknown => JSON.parse(JSON.stringify(e));

export interface TeamDeps {
  cap: WorkerCtx["cap"];
  /** An action of another app: Spending's. */
  invoke: WorkerCtx["invoke"];
  collab: MiniCollab;
  onActive: (cb: (active: boolean) => void) => () => void;
  /** What is shown has changed. */
  changed: () => void;
  /** Something went wrong that no press is waiting for. */
  tell: (text: string) => void;
  /** The person changed a shared group, and the team has it: `words` go on from their name (did.ts). */
  did: (id: string, words: string) => void;
  /** The team no longer shares a group. */
  gone?: (id: string) => void;
}

const nameOf = (s: CollabScope): string => (s.kind === "project" ? `the project ${s.label.project ?? ""}`.trim() : s.label.workspace);
const codeOf = (e: unknown): string => (e as { collabCode?: string } | null)?.collabCode ?? "";
const pause = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));
const offline = (): Error => Object.assign(new Error("There is no connection."), { collabCode: "collab_offline" });
const newId = (): string => `p_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
const settled = (r: Room, done: () => boolean, ms: number): Promise<void> => new Promise((ok) => {
  if (done()) { ok(); return; }
  const end = (): void => { clearTimeout(timer); for (const off of offs) off(); ok(); };
  const look = (): void => { if (done()) end(); };
  const timer = setTimeout(end, ms), offs = [r.subscribe("status", look), r.subscribe("change", look)];
});

export class TeamGroups {
  /** The team this view is in. Null in someone's personal Mini. */
  scope: CollabScope | null = null;
  /** The shared groups as this computer has them: a change to one of these goes through here. */
  readonly copies = new Set<string>();
  private list: Room | null = null;
  private readonly rooms = new Map<string, { room: Promise<Room>; open: Room | null; holds: number }>();
  /** Each entry as this view last sent it, by its group and its place there (every group has a `g`), and what was there before. A teammate's
   *  change that was put together with it is not in there. */
  private readonly wrote = new Map<string, { sent: string | null; before?: Value; /** How many times a teammate's change was found between this view's own, and whose the last was. */ others: number; by: string | null }>();
  /** What was deleted in a group, for as long as the group is on screen: in a room beside its own. */
  private readonly pasts = new Map<string, Past<Kept>>();
  private readonly seenBy = new WeakMap<object, Map<string, number>>();
  private readonly readAt = new Map<string, number>();
  /** What the list last said of each group's changes. */
  private readonly heard = new Map<string, number>();
  private busy = 0;
  /** Writes on their way: what is refused meanwhile is said by the call that sent it. */
  private sending = 0;
  private wanted = false;
  /** Counts the openings: what an earlier one was still waiting for is dropped. */
  private turn = 0;
  private again: ReturnType<typeof setTimeout> | undefined;
  private wait = AGAIN_MS;
  private shown: { id: string; let: () => void } | null = null;
  private line: Promise<unknown> = Promise.resolve();
  private filling = false;
  private refill = false;
  /** The list did not open the last time. */
  private failed = false;
  private first: Promise<void> = Promise.resolve();

  constructor(private readonly deps: TeamDeps) {}

  /** Opens and closes the rooms with the view, until the answer is called. */
  start(): () => void {
    const offs = [
      this.deps.collab.onScope((s) => { if (this.wanted && s.key !== this.scope?.key) { this.close(); this.begin(); } else if (this.scope && s.key === this.scope.key) { this.scope = s; this.deps.changed(); } }),
      this.deps.onActive((active) => { this.wanted = active; if (active) this.begin(); else this.closeWhenDone(); }),
    ];
    return () => { this.wanted = false; for (const off of offs) off(); this.closeWhenDone(); };
  }

  // ---------------------------------------------------------------- what the view asks

  get place(): string { return this.scope ? nameOf(this.scope) : ""; }
  get canWrite(): boolean { return !!this.scope?.self && this.scope.capabilities.canWrite && !this.list?.readOnly; }
  get offline(): boolean { return !!this.scope && (this.failed || this.list?.status === "offline"); }
  /** In someone's personal Mini what a team shares stays out of sight. */
  get personal(): boolean { return !this.scope; }
  /** Whoever shared a group, and who runs the workspace, may take it out again. */
  canStop(id: string): boolean {
    const l = this.listed(id);
    return !!l && this.canWrite && (l.by.id === this.scope?.self?.id || this.scope?.role === "owner" || this.scope?.role === "admin");
  }
  /** Whether the team shares a group with this key. Null when that cannot be said, without a connection. */
  async has(id: string): Promise<boolean | null> {
    await this.first;
    if (this.listed(id)) return true;
    return !this.scope || this.list?.status === "live" ? false : null;
  }
  /** Once the list of shared groups has come, or there is none to wait for. */
  get listRead(): Promise<void> { return this.first; }
  /** Keeps the room of the group on screen open. */
  show(id: string | null): void {
    if (this.shown?.id === (id ?? undefined)) return;
    this.shown?.let();
    this.shown = null;
    this.letPasts(id);
    if (id && this.scope && this.wanted) this.shown = { id, let: this.hold(id) };
  }

  /** The writer the actions run with (store.ts). */
  writer(made: Made = {}): TeamWriter {
    return {
      fresh: async (id) => { if (this.copies.has(id)) await this.within(id, () => this.mirror(id)); },
      commit: (before, after) => this.commit(before, after, made),
    };
  }
  /** Runs an action here. Its undo remembers what teammates had changed by then, so that pressed later it does not take back what they did
   *  since. `undone`: the input of the undo that was pressed. */
  async run<T>(work: (ctx: WorkerCtx) => Promise<T>, made: Made = {}, undone?: object): Promise<T> {
    if (made.undo) return work(this.ctx({ ...made, seen: undone && this.seenBy.get(undone) }));
    const seen = new Map<string, number>(), out = await work(this.ctx({ ...made, seen })), undo = (out as { undo?: { input?: object } } | null)?.undo;
    if (undo?.input) this.seenBy.set(undo.input, seen);
    return out;
  }
  /** Storage for the actions while they run here: only in the workspace that this team is in. */
  ctx(made?: Made): WorkerCtx {
    const { scope } = this, { cap } = this.deps;
    const guarded = ((capability: string, op: string, args: Value = {}) => cap(capability, op, capability === "storage.kv" && scope ? { ...args, expectedWorkspace: scope.workspaceId } : args)) as WorkerCtx["cap"];
    return { cap: guarded, invoke: this.deps.invoke, context: { project: scope?.projectId }, team: this.writer(made) } as unknown as WorkerCtx;
  }

  // ---------------------------------------------------------------- opening and closing

  private begin(): void {
    clearTimeout(this.again);
    if (this.list || !this.wanted) return;
    let scope: CollabScope | null = null;
    try { scope = this.deps.collab.scope(); } catch { /* Mini has not said yet */ }
    this.scope = scope && scope.kind !== "personal" && scope.capabilities.canRead ? scope : null;
    this.deps.changed();
    const turn = ++this.turn;
    if (!this.scope) return;
    this.first = this.openRoom(LIST_ROOM, listProblem).then(async (r) => {
      if (turn !== this.turn) { r.close(); return; }
      this.list = r;
      this.failed = false;
      this.wait = AGAIN_MS;
      for (const on of ["change", "status", "access"] as const) r.subscribe(on, () => void this.listChanged(r));
      await this.listChanged(r);
    }).catch(() => {
      if (turn !== this.turn) return;
      this.failed = true;
      this.deps.changed();
      this.again = setTimeout(() => this.begin(), this.wait);
      this.wait = Math.min(this.wait * 4, AGAIN_MOST_MS);
    });
  }
  private closeWhenDone(): void { if (!this.busy) this.close(); }
  private close(): void {
    this.turn++;
    clearTimeout(this.again);
    this.shown?.let();
    this.shown = null;
    this.letPasts(null);
    this.list?.close();
    this.list = null;
  }
  private async openRoom(name: string, validate: (id: string, v: unknown) => string | null): Promise<Room> {
    const r = await this.deps.collab.room<Value, never>(name, { scope: "team", validate, presenceMs: 0 });
    await settled(r, () => r.status !== "loading", SEND_MS);
    return r;
  }

  /** Keeps a group's room open until the answer is called. */
  private hold(id: string): () => void {
    let h = this.rooms.get(id);
    if (!h) {
      const made: { room: Promise<Room>; open: Room | null; holds: number } = { holds: 0, open: null, room: this.openRoom(roomOf(id), groupProblem).then((r) => {
        made.open = r;
        for (const on of ["change", "status"] as const) r.subscribe(on, () => void this.mirror(id));
        r.subscribe("conflict", ({ id: row, theirs }) => { if (!this.sending) this.lost(r, [row], theirs?.by); });
        r.subscribe("unsent", () => this.lost(r));
        this.lost(r);
        void this.mirror(id).then(() => this.deps.changed());
        return r;
      }) };
      h = made;
      this.rooms.set(id, made);
      made.room.catch(() => { if (this.rooms.get(id) === made) this.rooms.delete(id); });
    }
    const held = h;
    held.holds++;
    let on = true;
    return () => {
      if (!on) return;
      on = false;
      if (--held.holds) return;
      if (this.rooms.get(id) === held) this.rooms.delete(id);
      held.room.then((r) => r.close(), () => {});
    };
  }
  /** What was deleted in a shared group. Null where Mini does not say who the person is. */
  past(id: string): Past<Kept> | null {
    return this.copies.has(id) ? this.pastOf(id) : null;
  }
  private pastOf(id: string): Past<Kept> | null {
    const { scope } = this, self = scope?.self;
    if (!self) return null;
    const there = this.pasts.get(id);
    if (there) return there;
    const past = createPast<Kept>({ self: { id: self.id, name: self.name }, same, room: async () => {
      const r = await this.deps.collab.room<PastValue<Kept>, unknown>(pastRoomName(roomOf(id)), { scope: "team", validate: pastProblem(costProblem), presenceMs: 0, maxEntryBytes: PAST_LIMITS.entryBytes });
      await settled(r as unknown as Room, () => r.status !== "loading", SEND_MS);
      return r;
    } });
    this.pasts.set(id, past);
    return past;
  }
  private letPasts(but: string | null): void { for (const [id, past] of [...this.pasts]) if (id !== but) { this.pasts.delete(id); past.close(); } }
  /** Keeps what a change deletes. Never in the way of the change: without a connection a cost can be deleted as before, and then the
   *  only way back is the person's own Undo. */
  private async keepGone(past: Past<Kept> | null, gone: readonly { id: string; value: Value }[]): Promise<void> {
    if (!past || !gone.length) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((ok) => { timer = setTimeout(ok, SEND_MS); });
    await Promise.race([late, (async () => { for (const g of gone) await past.keep(g.id, g.value).catch(() => {}); })()]);
    clearTimeout(timer);
  }
  /** Whether a cost or payment is in the group's room. */
  inRoom(id: string, row: string): boolean { return !!this.rooms.get(id)?.open?.get(row); }
  /** A deleted cost or payment in the words the group uses now, or null while the group is not read. */
  goneOut(id: string, row: string, value: Kept): EntryOut | null {
    const r = this.rooms.get(id)?.open, l = this.listed(id);
    const whole = r && l && fromRoom(id, [...r.entries().filter((e) => e.id !== row), { id: row, value, at: 0 }], this.meta(l.by)), e = whole?.entries.find((x) => `e.${x.id}` === row);
    return whole && e ? entryOut(e, whole.group) : null;
  }
  /** Puts a deleted cost or payment back for everyone, where it is still gone. One that a teammate put back first stays as it is. */
  bringBack(id: string, gone: Pick<Gone<Kept>, "of" | "value">): Promise<void> {
    return this.within(id, async (r) => {
      const name = this.listed(id)?.name ?? "This group";
      this.writable(r, name);
      if (r.get(gone.of)) return;
      if (r.entries().filter((e) => e.id.startsWith("e.")).length >= TEAM_ENTRIES_MAX) throw refuse(`The group is full: a shared group holds up to ${TEAM_ENTRIES_MAX} entries.`, "conflict");
      try { await this.send(r, [{ op: "set", id: gone.of, value: gone.value, ifSeq: 0 }]); } catch (e) { if (codeOf(e) !== "collab_conflict") throw e; return; }
      this.tooLate(r, [gone.of], name);
      // An Undo that is still on screen is from before this: it gives way.
      this.wrote.delete(`${id}/${gone.of}`);
      const group = this.wholeOf(id, r)?.group;
      if (group) void this.tellList(group);
      if (r.status === "live") this.deps.did(id, "payment" in gone.value ? "brought back a payment" : "brought back a cost");
      await this.mirror(id);
    });
  }
  /** Runs `work` on a group's room, open for that long at least. */
  private async within<T>(id: string, work: (r: Room) => Promise<T>): Promise<T> {
    const release = this.hold(id), h = this.rooms.get(id);
    this.busy++;
    try {
      if (!h) throw refuse("Mini did not answer. Try again.");
      return await work(await h.room.catch((e) => { throw codeOf(e) ? e : offline(); }));
    } catch (e) { throw this.plain(e); } finally {
      this.busy--;
      release();
      if (!this.wanted) this.closeWhenDone();
    }
  }
  /** A change that waited for a connection and was then refused. It is said once, and let go. */
  private lost(r: Room, rows = r.unsent().map((w) => w.id), by?: string): void {
    if (!rows.length) return;
    const names = rows.map((id) => { const v = r.get(id)?.value; return typeof v?.what === "string" ? `“${v.what}”` : typeof v?.name === "string" ? `“${v.name}”` : "a cost or payment"; });
    this.deps.tell(`Your change to ${[...new Set(names)].slice(0, 3).join(", ")} was not kept, because ${by ? this.teammate(r, by) : "a teammate"} changed the group first. Look at it again.`);
    if (r.unsent().length) void r.discardUnsent();
  }

  // ---------------------------------------------------------------- the copies

  private listed(id: string): Listed | null { return this.list ? readListed(id, this.list.get(id)?.value) : null; }
  /** One after the other: an older reading of a room never lands on a newer one. */
  private inLine<T>(work: () => Promise<T>): Promise<T> { const next = this.line.then(work, work); this.line = next.catch(() => {}); return next; }

  private meta(by: Teammate): Whole["group"]["team"] & object { const s = this.scope; return { scope: s?.key ?? "", project: s?.projectId ?? "", place: this.place, by, self: s?.self?.id ?? "" }; }
  private wholeOf(id: string, r: Room): Whole | null {
    const l = this.listed(id);
    return l && (r.status === "live" || r.status === "offline") ? fromRoom(id, r.entries(), this.meta(l.by)) : null;
  }
  /** Brings the copy of a group up to what its room holds. */
  private async mirror(id: string): Promise<void> {
    const changed = await this.inLine(async () => {
      const r = this.rooms.get(id)?.open, whole = r && this.wholeOf(id, r);
      if (!whole) return false;
      if (r.status === "live") this.readAt.set(id, Date.now());
      return keepCopy(this.ctx(), whole);
    }).catch(() => false);
    if (changed) this.deps.changed();
  }

  /** The list of shared groups came, or changed: copies come and go with it. Only an answer from the team lets one go. */
  private async listChanged(r: Room): Promise<void> {
    await this.inLine(async () => {
      if (r !== this.list || !this.scope || r.status === "loading" || r.status === "closed") return;
      const { key } = this.scope, shut = r.status === "access-removed", ctx = this.ctx();
      const listed = new Map((shut ? [] : r.entries()).flatMap((e) => { const l = readListed(e.id, e.value); return l ? [[e.id, l] as const] : []; }));
      const kept = await allGroups(ctx);
      for (const g of kept) {
        if (g.team?.scope !== key || listed.has(g.id)) continue;
        if (shut || r.status === "live") { await dropCopy(ctx, g.id); this.copies.delete(g.id); this.readAt.delete(g.id); } else this.copies.add(g.id);
      }
      for (const [id, l] of listed) {
        const was = kept.find((g) => g.id === id);
        if (was && !was.team) continue;
        this.copies.add(id);
        // The list says something else than the copy: the group's room is read again, however lately that was.
        if (was && (was.name !== l.name || !!was.archived !== !!l.archived || was.trip !== l.trip)) this.readAt.delete(id);
        if (l.changed !== undefined && l.changed !== this.heard.get(id)) { this.heard.set(id, l.changed); this.readAt.delete(id); }
        if (!was || was.team?.unread) await keepCopy(ctx, { group: unreadCopy(id, l, this.meta(l.by)), entries: [] }, true);
      }
    }).catch(() => {});
    this.deps.changed();
    // A room that opened before the list knew its group is read into its copy now.
    for (const id of this.rooms.keys()) void this.mirror(id);
    void this.fill();
  }

  /** Reads the groups that are not on screen, the ones never read before first. */
  private async fill(): Promise<void> {
    if (this.list?.status !== "live") return;
    if (this.filling) { this.refill = true; return; }
    this.filling = true;
    const { turn } = this;
    try {
      const due = (id: string): boolean => this.copies.has(id) && !this.rooms.has(id) && Date.now() - (this.readAt.get(id) ?? -Infinity) > READ_AGAIN_MS;
      const unread = new Set((await allGroups(this.ctx())).filter((g) => g.team?.unread).map((g) => g.id));
      for (const id of [...this.copies].sort((a, b) => Number(unread.has(b)) - Number(unread.has(a)))) {
        if (turn !== this.turn || !this.list) return;
        if (!due(id)) continue;
        const release = this.hold(id);
        try {
          const r = await this.rooms.get(id)?.room;
          // What was written here without a connection goes out while its room is open.
          if (r) { await settled(r, () => !r.entries().some((e) => e.pending), SEND_MS); await this.mirror(id); }
          this.readAt.set(id, Date.now());
        } catch { /* it stays as it was, and is read the next time */ } finally { release(); }
      }
    } catch { /* storage of another workspace by now */ } finally { this.filling = false; }
    // The list said something new meanwhile, maybe of a group that was read already.
    if (this.refill) { this.refill = false; void this.fill(); }
  }

  // ---------------------------------------------------------------- changes

  private teammate(r: Room, user: string | undefined): string { return peopleIn(r.entries()).find((p) => p.user === user)?.name ?? "a teammate"; }
  /** Who changed an entry last, unless that was the person: then a teammate's change was put together with theirs. */
  private changer(r: Room, user: string | undefined): string | null { return user !== undefined && user === this.scope?.self?.id ? null : capital(this.teammate(r, user)); }
  private plain(e: unknown): unknown {
    // The Portal says how much the room holds when it is the room that is full, not this one change that is too long.
    if (codeOf(e) === "collab_too_large" && Object.hasOwn((e as { detail?: object }).detail ?? {}, "maxEntries")) return refuse("There is no room left for this. Take something out first, then try again.");
    switch (codeOf(e)) {
      case "collab_forbidden": return refuse(`You can look at what is shared with ${this.place}, not change it.`, "conflict");
      case "collab_conflict": return refuse("A teammate changed this at the same moment. Look at it again, then try once more.", "conflict");
      case "collab_closed": return refuse("Shared costs was closed before this was done. Try again.", "conflict");
      case "collab_offline": return refuse(`This needs a connection to ${this.place}. Nothing was changed. Try again when you are online.`, "conflict");
      case "collab_too_large": case "collab_invalid": return refuse("That is too long to be shared. Shorten the note or the names of the items and try again.");
      default: return e;
    }
  }
  /** The room, when it can be written in. */
  private writable(r: Room, name: string): void {
    if (!r.get("g") && r.status !== "live" && r.status !== "access-removed") throw offline();
    if (r.status === "access-removed" || !r.get("g")) throw refuse(`“${name}” is not shared with you any more.`, "conflict");
    if (r.readOnly) throw refuse(`You can look at “${name}”, not change it.`, "conflict");
  }
  private async send(r: Room, ops: Op[], onApplied?: (i: number) => void): Promise<void> {
    if (!ops.length) return;
    this.sending++;
    try { await r.batch(ops, { onApplied }); } finally { this.sending--; }
  }
  /** Sends everything, and only if the team has all of it. Without a connection nothing waits: it is an error. */
  private async sendAll(r: Room, ops: Op[]): Promise<void> {
    if (r.status !== "live") throw offline();
    const done = new Set<number>();
    await this.send(r, ops, (i) => done.add(i));
    if (done.size < ops.length) throw offline();
  }

  /** After a change was sent: when the group went from the room and the change stands there alone, it came after whoever ended the sharing had
   *  taken everything along, so nobody has it. */
  private tooLate(r: Room, rows: readonly string[], name: string): void {
    if (r.status === "live" && !r.get("g") && rows.some((row) => r.get(row))) throw refuse(`“${name}” is not shared with you any more.`, "conflict");
  }

  private commit(before: Whole, after: Whole, made: Made): Promise<boolean> {
    const { id, name } = before.group, self = this.scope?.self;
    return this.within(id, async (r) => {
      this.writable(r, name);
      if (!self) throw refuse(`You can look at “${name}”, not change it.`, "conflict");
      const changes = changesFrom(before, after, self), ops: Op[] = [], key = (c: { id: string }): string => `${id}/${c.id}`, met = new Map<string, { others: number; by: string | null }>();
      for (const c of changes) {
        const there = r.get(c.id), now = reads(c.id, there?.value);
        // The copy was behind the room: it is read again, and the change made on that.
        if (c.id.startsWith("e.") && now !== c.was) return false;
        const mine = this.wrote.get(key(c)), since = !!mine && mine.sent !== now, by = since || !mine ? this.changer(r, there?.by) : mine.by;
        const others = (mine?.others ?? 0) + (since ? 1 : 0);
        met.set(key(c), { others, by });
        if (made.undo && mine && others > (made.seen?.get(key(c)) ?? mine.others)) throw refuse(by ? `${by} changed this since, so it was not undone.` : "A teammate changed this at the same moment, so it was not undone.", "conflict");
        const had = made.read && c.id === `e.${made.read.id}` ? before.entries.find((e) => e.id === made.read?.id) : undefined;
        if (made.read && had && !same(shownOf(made.read), shownOf(entryOut(had, before.group)))) throw refuse(`${by ? `${by} changed this` : "This was changed"} while you had it open. Close it and look at it again.`, "conflict");
        if (!c.value) { ops.push({ op: "del", id: c.id, ...(there && !there.pending ? { ifSeq: there.seq } : {}) }); continue; }
        let value = JSON.parse(JSON.stringify(c.value(there?.value ?? {}))) as Value;
        // Put back as it was, an entry has the question or the confirmation again that went with the change.
        if (made.undo && mine?.before && c.id.startsWith("e.") && readsAlone(c.id, value) === readsAlone(c.id, mine.before)) value = mine.before;
        ops.push({ op: "set", id: c.id, value, ...(there ? { base: there.value } : { ifSeq: 0 }) });
      }
      const were = changes.map((c) => r.get(c.id)?.value), [only] = changes;
      // Taking back what was just added is no loss, so it is not kept.
      const gone = made.undo ? [] : changes.flatMap((c, i) => { const value = were[i]; return !c.value && c.id.startsWith("e.") && value ? [{ id: c.id, value }] : []; }), past = gone.length ? this.past(id) : null;
      await this.keepGone(past, gone);
      try { await this.send(r, ops); } catch (e) {
        for (const g of gone) void past?.back(g.id);
        // Somebody wrote the same new entry down first, like the payment of one line: the action looks again and says so.
        if (codeOf(e) === "collab_conflict" && changes.length === 1 && only?.id.startsWith("e.") && only.was === null) return false;
        throw e;
      }
      ops.forEach((op, i) => {
        if (op.op === "arr") return;
        const { others, by } = met.get(key(op)) ?? { others: 0, by: null };
        this.wrote.set(key(op), { sent: reads(op.id, op.op === "set" ? op.value : undefined), before: were[i], others, by });
        if (!made.undo) made.seen?.set(key(op), others);
      });
      this.tooLate(r, changes.map((c) => c.id), name);
      await this.first;
      const listing = this.tellList(after.group);
      if (changes.some((c) => c.id === "g")) await listing;
      const words = didWords(before, after, changes, made.undo);
      // What waits for a connection may still be refused, so it is not told.
      if (words && r.status === "live") this.deps.did(id, words);
      await this.mirror(id);
      return true;
    });
  }
  /** The list has a group's name too, for who has not read the group yet, and says that the group changed, so it is read again where it is
   *  not on screen. When that does not go through, the group itself is right. */
  private async tellList(g: Whole["group"]): Promise<void> {
    const there = this.list?.get(g.id), was = this.listed(g.id);
    if (!there || !was) return;
    const changed = Date.now();
    this.heard.set(g.id, changed);
    await this.list?.update(g.id, { ...listedFrom(g, was.by, was.at), archived: !!g.archived, trip: g.trip ?? null, changed } as unknown as Value, { base: there.value }).catch(() => {});
  }

  /** Shares a person's own group: its room first, then the list, and only then their own copy gives way. */
  async share(id: string): Promise<void> {
    const { list, scope } = this, self = scope?.self;
    if (!self || !this.canWrite) throw refuse("You can look at what is shared here, not share anything.", "conflict");
    if (!list) throw this.plain(offline());
    const was = await open(this.ctx(), id), { name } = was.group;
    if (was.group.team) throw refuse(`“${name}” is shared already.`, "conflict");
    was.mustBeWhole();
    if (was.entries.length > TEAM_ENTRIES_MAX) throw refuse(`“${name}” has ${was.entries.length} entries. Up to ${TEAM_ENTRIES_MAX} can be shared. Settle it and start a new group to share.`, "conflict");
    const next = toShare({ group: was.group, entries: was.entries }, self, newId()), rows = rowsFor(next, self);
    await this.within(id, async (r) => {
      // What an earlier sharing left behind goes.
      const wanted = new Set(rows.map((x) => x.id)), stale = r.entries().filter((e) => !wanted.has(e.id));
      let done = false;
      try {
        await this.sendAll(r, [...stale.map((e): Op => ({ op: "del", id: e.id })), ...rows.map((x): Op => ({ op: "set", id: x.id, value: JSON.parse(JSON.stringify(x.value)) as Value }))]);
        // What was deleted in an earlier sharing went with it. An older Shared costs, or a lost connection, may have left it.
        await this.pastOf(id)?.empty();
        await this.sendAll(list, [{ op: "set", id, value: listedFrom(next.group, self, Date.now()) as unknown as Value }]);
        const whole = this.wholeOf(id, r);
        done = !!whole && await this.inLine(() => putInPlace(this.ctx(), was, whole));
        if (!done) throw refuse(`“${name}” changed while it was being shared. Try again.`, "conflict");
        this.copies.add(id);
        this.readAt.set(id, Date.now());
        this.deps.did(id, "shared it");
      } finally { if (!done) { if (list.get(id)) await list.remove(id).catch(() => {}); await this.clear(r); } }
    });
    this.deps.changed();
  }

  /** Takes a group out of the team again: it becomes this person's own, whole, before the others lose it. */
  async stop(id: string): Promise<void> {
    const { list } = this;
    if (!list || !this.canStop(id)) throw refuse("Only whoever shared this group, or an owner of the workspace, can stop sharing it.", "conflict");
    await this.within(id, async (r) => {
      if (r.status !== "live" || list.status !== "live") throw offline();
      /** What the room holds now, each thing with its version: so what came since can be told from what was read. */
      const read = (): Map<string, CollabEntry<Value>> => new Map(r.entries().map((e) => [e.id, e]));
      const first = read(), whole = this.wholeOf(id, r), past = this.past(id);
      if (!whole) throw refuse("This group could not be read. Try again.", "conflict");
      const put = async (next: Whole): Promise<boolean> => this.inLine(async () => putInPlace(this.ctx(), await open(this.ctx(), id), next));
      if (!(await put(toOwn(whole)))) throw refuse("The group was changed from another place at the same moment. Try again.", "conflict");
      // Gone from the list here means that it is on its way out, even when the answer did not come.
      try { await this.sendAll(list, [{ op: "del", id }]); } catch (e) { if (list.get(id)) { await put(whole); throw e; } }
      this.copies.delete(id);
      this.deps.gone?.(id);
      // What a teammate wrote in the last moment comes along, also what comes while this computer saves its copy: the room is emptied once
      // the copy has all of it, only of what was read, and then read again.
      const all = read(), team = whole.group.team ?? this.meta({ id: "", name: "" });
      let late = all.size !== first.size || [...all].some(([row, e]) => first.get(row)?.seq !== e.seq);
      const more = (): boolean => { for (const [row, e] of read()) if (e.pending || all.get(row)?.seq !== e.seq) { all.set(row, e); late = true; } return late; };
      for (let tries = 8; tries-- && r.entries().length;) {
        if (more()) {
          const now = fromRoom(id, [...all.values()], team);
          late = !!now && !(await put(toOwn(now)).catch(() => false));
          if (late) await pause(AGAIN_PUT_MS);
          if (more()) continue;
        }
        await this.send(r, [...read()].map(([row, { seq }]): Op => ({ op: "del", id: row, ifSeq: seq }))).catch(() => {});
      }
      await past?.empty().catch(() => {});
      this.letPasts(null);
    });
    this.deps.changed();
  }
  /** The group's room is emptied. Whatever stays is in no list, and goes when the group is shared again. */
  private async clear(r: Room): Promise<void> { await this.send(r, r.entries().map((e): Op => ({ op: "del", id: e.id }))).catch(() => {}); }

  /** Says who the person is in a group: one of the people in it, someone new, or nobody. */
  async iAm(id: string, person: { id: string } | "new" | null): Promise<void> {
    const self = this.scope?.self;
    await this.within(id, async (r) => {
      this.writable(r, this.listed(id)?.name ?? "This group");
      if (!self) return;
      const people = peopleIn(r.entries()), mine = people.filter((p) => p.user === self.id), ops: Op[] = [];
      const set = (row: string, change: Value): void => { const there = r.get(row); if (there) ops.push({ op: "set", id: row, value: { ...there.value, ...change }, base: there.value }); };
      for (const p of mine) if (person === null || person === "new" || person.id !== p.id) set(`p.${p.id}`, { user: null });
      if (person === "new") ops.push({ op: "set", id: `p.${newId()}`, value: { v: 1, name: freeName(self.name, people.map((p) => p.name)), pos: Math.floor(Date.now() / 1000), user: self.id }, ifSeq: 0 });
      else if (person) {
        const them = people.find((p) => p.id === person.id);
        if (!them) throw refuse("That person is not in the group any more.", "conflict");
        if (them.user && them.user !== self.id) throw refuse(`A teammate has just said that ${them.name} is them. Pick someone else.`, "conflict");
        if (!them.user) set(`p.${them.id}`, { user: self.id });
      }
      await this.send(r, ops);
      await this.mirror(id);
    });
  }
}
