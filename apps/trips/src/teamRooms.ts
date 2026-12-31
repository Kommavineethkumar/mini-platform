// The rooms behind the trips a team shares (team.ts says what is in them). While the app is on screen in a team it keeps the list of
// shared trips open, and the room of the trip on screen; every other trip's room is opened for a moment, one after the other, so the
// copy kept on this computer is right for the list, the widget, the launcher and the reminder. A change goes to the room first and into
// the copy after it. The person's own packing list, and a code its owner keeps, are only ever in the copy.
import { createPast, type Gone, PAST_LIMITS, type Past, pastProblem, pastRoomName, type PastValue } from "@mini/past";
import type { CollabEntry, CollabOp, CollabRoom, CollabScope, MiniCollab } from "@mini/sdk";
import type { WorkerCtx } from "@mini/sdk/worker";
import { handOn, type Invoke, leftOnSchedule, takeOff } from "./alongside";
import { backWords, didWords } from "./did";
import { BOOKINGS_MAX, BRING_MAX, DATES_MAX, PLAN_MAX, TODO_MAX, problem, type Contents, type Teammate, type Trip, type TripTeam } from "./core";
import { hasJournal, moveJournal } from "./journalStore";
import { ticketed } from "./tickets";
import { allTrips, dropCopy, keepCopy, newId, openTrip, putInPlace, type TeamWriter } from "./store";
import { changesFrom, fromRoom, goingIn, goingRow, isForAll, isId, isPersons, leftWith, LIST_ROOM, listedFrom, listProblem, type Change, type Listed, onDay, readHead, readListed, readRow, reads, roomOf, rowsFor, same, shownOf, thingOf, toOwn, toShare, tripProblem, unreadCopy, votesOf, votesRow, type Vote, type Whole } from "./team";

type Value = Record<string, unknown>;
type Room = CollabRoom<Value, never>;
type Op = CollabOp<Value, never>;
type Place = Omit<TripTeam, "going" | "unread">;

/** How long what was written without a connection may take to go out, when a room is open for a moment only. */
const SEND_MS = 3000;
/** A trip's room is not read again for its copy sooner than this. */
const READ_AGAIN_MS = 60_000;
/** A list that did not open is tried again after this long, and then again after a longer while. */
const AGAIN_MS = 5000, AGAIN_MOST_MS = 5 * 60_000;
/** The copy of a trip that ends is saved again after this long, when that did not go through. */
const AGAIN_PUT_MS = 50;

/** What a change was made on: an undo gives way to what a teammate did since, and so does a form (`was`: what it showed, from `shownOf`). */
export interface Made {
  undo?: boolean; read?: { id: string; was: string };
  /** Filled while the change is made, and given again with its undo: how many changes of teammates each entry had seen by then. */
  seen?: Map<string, number>;
}

/** The value of something that was deleted from a trip, as the trip's room held it (docs/design/shared-history.md). A code or phone number
 *  that somebody keeps to themselves was never in there. */
export type Kept = Value;
const thingProblem = (id: string, v: unknown): string | null => (readRow(id, v) ? null : "It is nothing from a trip.");
/** As many as a trip can have of each kind. */
const MOST: Record<string, number> = { "p.": PLAN_MAX, "b.": BOOKINGS_MAX, "k.": BRING_MAX, "d.": DATES_MAX, "j.": TODO_MAX };

/** One press beside a notice. It answers with what came of it. */
export interface Offer { label: string; run: () => Promise<string> }
export interface TeamDeps {
  cap: WorkerCtx["cap"];
  collab: MiniCollab;
  onActive: (cb: (active: boolean) => void) => () => void;
  /** What is shown has changed. */
  changed: () => void;
  /** Something happened that no press is waiting for. `offer`: what the person can do about it with one press. */
  tell: (text: string, offer?: Offer) => void;
  /** The person changed a shared trip, and the team has it: `words` go on from their name (did.ts). */
  did: (id: string, words: string) => void;
  /** The team no longer shares a trip. */
  gone?: (id: string) => void;
  /** The person's other apps. Left out: there are none. */
  invoke?: Invoke;
}

const refuse = (message: string, code: Parameters<typeof problem>[1] = "conflict"): Error => problem(message, code);
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const nameOf = (s: CollabScope): string => (s.kind === "project" ? `the project ${s.label.project ?? ""}`.trim() : s.label.workspace);
const codeOf = (e: unknown): string => (e as { collabCode?: string } | null)?.collabCode ?? "";
const offline = (): Error => Object.assign(new Error("There is no connection."), { collabCode: "collab_offline" });
const pause = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));
/** The version of an entry that the team has, 0 for none: also while a change of one's own to it is still on its way, and `get` shows that. */
const seqOf = (r: Room, id: string): number => { const e = r.get(id); return e && !e.pending ? e.seq : Math.max(0, ...Object.values(r.versions(id))); };
const onItsWay = (r: Room, id: string): boolean => { const e = r.get(id); return e ? !!e.pending : seqOf(r, id) > 0; };
const settled = (r: Room, done: () => boolean, ms: number): Promise<void> => new Promise((ok) => {
  if (done()) { ok(); return; }
  const end = (): void => { clearTimeout(timer); for (const off of offs) off(); ok(); };
  const look = (): void => { if (done()) end(); };
  const timer = setTimeout(end, ms), offs = [r.subscribe("status", look), r.subscribe("change", look)];
});

export class TeamTrips {
  /** The team this view is in. Null in someone's personal Mini. */
  scope: CollabScope | null = null;
  /** The shared trips as this computer has them: a change to one of these goes through here. */
  readonly copies = new Set<string>();
  private list: Room | null = null;
  private readonly rooms = new Map<string, { room: Promise<Room>; open: Room | null; holds: number }>();
  /** How each entry read as this view last sent it: a teammate's change that was put together with it is not in there. */
  private readonly wrote = new Map<string, { sent: string | null; /** How many times a teammate's change was found between this view's own, and whose the last was. */ others: number; by: string | null }>();
  /** Entries as the team had them when this view last changed them: a second change without a connection is still made on that. */
  private readonly onWhat = new Map<string, Value>();
  /** What was moved along with new dates without a connection, per trip: as it was, and as it was sent. */
  private readonly along = new Map<string, Map<string, { was: Value; sent: Value }>>();
  /** What was deleted from a trip, for as long as the trip is on screen: in a room beside its own. */
  private readonly pasts = new Map<string, Past<Kept>>();
  private readonly seenBy = new WeakMap<object, Map<string, number>>();
  private readonly readAt = new Map<string, number>();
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
  /** The list changed while trips were being read. */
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
  /** Whoever shared a trip, and who runs the workspace, may take it out again. */
  canStop(id: string): boolean {
    const l = this.listed(id);
    return !!l && this.canWrite && (l.by.id === this.scope?.self?.id || this.scope?.role === "owner" || this.scope?.role === "admin");
  }
  /** Whether the team shares a trip with this key. Null when that cannot be said, without a connection. */
  async has(id: string): Promise<boolean | null> {
    await this.first;
    if (this.listed(id)) return true;
    return !this.scope || this.list?.status === "live" ? false : null;
  }
  /** Whether a change to a trip goes through its room. The list of shared trips takes a moment to open, and this waits for it. */
  async owns(id: string): Promise<boolean> {
    if (this.copies.has(id)) return true;
    const { trip } = await openTrip(this.ctx(), id);
    if (!trip.team) return false;
    const there = await this.has(id);
    if (there || this.copies.has(id)) return true;
    throw there === null ? this.plain(offline()) : refuse(`“${trip.name}” is not shared with you any more.`);
  }
  /** Keeps the room of the trip on screen open. */
  show(id: string | null): void {
    if (this.shown?.id === (id ?? undefined)) return;
    this.shown?.let();
    this.shown = null;
    this.letPasts(id);
    if (id && this.scope && this.wanted) this.shown = { id, let: this.hold(id) };
  }

  /** Runs an action here. Its undo remembers what teammates had changed by then, so that pressed later it does not take back what they did
   *  since. `undone`: the input of the undo that was pressed. */
  async run<T>(work: (ctx: WorkerCtx) => Promise<T>, made: Made = {}, undone?: object): Promise<T> {
    if (made.undo) return work(this.ctx({ ...made, seen: undone && this.seenBy.get(undone) }));
    const seen = new Map<string, number>(), out = await work(this.ctx({ ...made, seen })), undo = (out as { undo?: { input?: object } } | null)?.undo;
    if (undo?.input) this.seenBy.set(undo.input, seen);
    return out;
  }
  /** The writer the actions run with (store.ts). */
  writer(made: Made = {}): TeamWriter {
    return {
      fresh: async (id) => { if (this.copies.has(id)) await this.within(id, () => this.mirror(id)); },
      commit: (before, after) => this.commit(before, after, made),
    };
  }
  /** Storage for the actions while they run here: only in the workspace that this team is in. */
  ctx(made?: Made): WorkerCtx {
    const { scope } = this, { cap } = this.deps;
    const guarded = ((capability: string, op: string, args: Value = {}) => cap(capability, op, capability === "storage.kv" && scope ? { ...args, expectedWorkspace: scope.workspaceId } : args)) as WorkerCtx["cap"];
    return { cap: guarded, context: { project: scope?.projectId }, team: this.writer(made) } as unknown as WorkerCtx;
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

  /** Keeps a trip's room open until the answer is called. */
  private hold(id: string): () => void {
    let h = this.rooms.get(id);
    if (!h) {
      const made: { room: Promise<Room>; open: Room | null; holds: number } = { holds: 0, open: null, room: this.openRoom(roomOf(id), tripProblem).then((r) => {
        made.open = r;
        for (const on of ["change", "status"] as const) r.subscribe(on, () => void this.mirror(id));
        r.subscribe("conflict", ({ id: row, mine, theirs }) => { if (!this.sending && row === "t") void this.stayPut(r, id).catch(() => {}); if (!this.sending && !this.bothSaid(r, id, row, mine, theirs)) this.lost(r, [row], theirs?.by); });
        r.subscribe("unsent", () => this.lost(r));
        this.lost(r);
        void this.mirror(id).then(() => this.deps.changed());
        return r;
      }) };
      h = made;
      this.rooms.set(id, made);
      made.room.catch(() => {
        if (this.rooms.get(id) !== made) return;
        this.rooms.delete(id);
        // The next time it is shown it is opened again.
        if (this.shown?.id === id) this.shown = null;
      });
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
  /** What was deleted from a shared trip. Null where Mini does not say who the person is. */
  past(id: string): Past<Kept> | null {
    const { scope } = this, self = scope?.self;
    if (!self || !this.copies.has(id)) return null;
    const there = this.pasts.get(id);
    if (there) return there;
    const past = createPast<Kept>({ self: { id: self.id, name: self.name }, same, room: async () => {
      const r = await this.deps.collab.room<PastValue<Kept>, unknown>(pastRoomName(roomOf(id)), { scope: "team", validate: pastProblem(thingProblem), presenceMs: 0, maxEntryBytes: PAST_LIMITS.entryBytes });
      await settled(r as unknown as Room, () => r.status !== "loading", SEND_MS);
      return r;
    } });
    this.pasts.set(id, past);
    return past;
  }
  private letPasts(but: string | null): void { for (const [id, past] of [...this.pasts]) if (id !== but) { this.pasts.delete(id); past.close(); } }
  /** Keeps what a change deletes. Never in the way of the change: without a connection a thing can be deleted as before, and then the
   *  only way back is the person's own Undo. */
  private async keepGone(past: Past<Kept> | null, gone: readonly { id: string; value: Value }[]): Promise<void> {
    if (!past || !gone.length) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<void>((ok) => { timer = setTimeout(ok, SEND_MS); });
    await Promise.race([late, (async () => { for (const g of gone) await past.keep(g.id, g.value).catch(() => {}); })()]);
    clearTimeout(timer);
  }
  /** Whether something is in the trip's room. */
  inRoom(id: string, row: string): boolean { return !!this.rooms.get(id)?.open?.get(row); }
  /** Puts something that was deleted back for everyone, where it is still gone. What a teammate put back first stays as it is. */
  bringBack(id: string, gone: Pick<Gone<Kept>, "of" | "value">): Promise<void> {
    return this.within(id, async (r) => {
      const name = this.listed(id)?.head.name ?? "This trip";
      this.writable(r, name);
      if (r.get(gone.of)) return;
      await this.through(r, [gone.of]);
      const kind = gone.of.slice(0, 2), most = MOST[kind] ?? 0, mine = `${id}/${gone.of}`;
      if (r.entries().filter((e) => e.id.startsWith(kind)).length >= most) throw refuse(`The trip is full: it holds up to ${most} of these.`);
      try { await this.send(r, [{ op: "set", id: gone.of, value: gone.value, ifSeq: seqOf(r, gone.of) }]); } catch (e) { if (codeOf(e) !== "collab_conflict") throw e; return; }
      this.tooLate(r, [gone.of], name);
      // An Undo from before this gives way to what somebody does with it from now on.
      this.wrote.set(mine, { sent: reads(gone.of, gone.value), others: (this.wrote.get(mine)?.others ?? 0) + 1, by: null });
      this.did(r, id, backWords(gone.of));
      await this.mirror(id);
    });
  }
  /** Runs `work` on a trip's room, open for that long at least. */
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
    const names = rows.map((id) => { const v = r.get(id)?.value; const says = v?.text ?? v?.title ?? (isPersons(id) ? null : v?.name); return typeof says === "string" ? `“${says}”` : "the trip"; });
    const who = by && by === this.scope?.self?.id ? "you changed it somewhere else first" : `${by ? this.teammate(r, by) : "a teammate"} changed the trip first`;
    this.deps.tell(`Your change to ${[...new Set(names)].slice(0, 3).join(", ")} was not kept, because ${who}. Look at it again.`);
    if (r.unsent().length) void r.discardUnsent();
  }

  /** What a person said of the ideas on one computer without a connection, and on another meanwhile, goes together. False when it is something else. */
  private bothSaid(r: Room, id: string, row: string, mine: Value | undefined, theirs: { value: Value; by: string } | undefined): boolean {
    const self = this.scope?.self, vote = row.charAt(0) as Vote;
    if (!self || !mine || row !== `${vote}.${self.id}` || !("ids" in mine)) return false;
    const had = votesOf(this.onWhat.get(`${id}/${row}`)), here = votesOf(mine), there = votesOf(theirs?.value), all = [...there.filter((x) => here.includes(x) || !had.includes(x)), ...here.filter((x) => !had.includes(x) && !there.includes(x))];
    void this.send(r, [{ op: "set", id: row, value: { ...theirs?.value, ...votesRow(vote, self, all).value }, ifSeq: seqOf(r, row) }]).then(() => this.mirror(id), () => this.lost(r, [row], self.id));
    return true;
  }

  // ---------------------------------------------------------------- the copies

  private listed(id: string): Listed | null { return this.list ? readListed(id, this.list.get(id)?.value) : null; }
  /** One after the other: an older reading of a room never lands on a newer one. */
  private inLine<T>(work: () => Promise<T>): Promise<T> { const next = this.line.then(work, work); this.line = next.catch(() => {}); return next; }

  private whereBy(by: Teammate): Place { const s = this.scope; return { scope: s?.key ?? "", project: s?.projectId ?? "", place: this.place, by, self: s?.self ?? { id: "", name: "" } }; }
  /** What a trip's room holds, over what this computer keeps for itself. Null until the room has answered. */
  private wholeOf(id: string, r: Room, own: Contents): Whole | null {
    const l = this.listed(id);
    return l && (r.status === "live" || r.status === "offline") ? fromRoom(id, r.entries(), this.whereBy(l.by), own) : null;
  }
  /** Brings the copy of a trip up to what its room holds. */
  private async mirror(id: string): Promise<void> {
    const changed = await this.inLine(async () => {
      const r = this.rooms.get(id)?.open;
      if (!r || !this.listed(id)) return false;
      if (r.status === "live") this.readAt.set(id, Date.now());
      return keepCopy(this.ctx(), id, (own) => this.wholeOf(id, r, own));
    }).catch(() => false);
    if (changed) this.deps.changed();
  }

  /** The list of shared trips came, or changed: copies come and go with it. Only an answer from the team lets one go. */
  private async listChanged(r: Room): Promise<void> {
    await this.inLine(async () => {
      if (r !== this.list || !this.scope || r.status === "loading" || r.status === "closed") return;
      const { key } = this.scope, shut = r.status === "access-removed", ctx = this.ctx();
      const listed = new Map((shut ? [] : r.entries()).flatMap((e) => { const l = readListed(e.id, e.value); return l ? [[e.id, l] as const] : []; }));
      const kept = await allTrips(ctx), left: string[] = [], after: (() => Promise<void>)[] = [], shown = this.shown?.id;
      for (const t of kept) {
        if (t.team?.scope !== key || listed.has(t.id)) continue;
        if (shut || r.status === "live") {
          // What the person put there themselves, and what they packed, does not go with the trip.
          const told = await hasJournal(ctx, t.id), held = await ticketed(ctx, t.id), own = await dropCopy(ctx, t.id, (was) => leftWith(was, newId(), told, held));
          if (own && (told || held.size)) await moveJournal(ctx, t.id, own.id);
          if (own) { left.push(own.name); after.push(() => this.daysGoOn(t, own)); }
          else after.push(() => this.daysStay(t, t.id === shown));
          this.copies.delete(t.id);
          this.readAt.delete(t.id);
        } else this.copies.add(t.id);
      }
      for (const [id, l] of listed) {
        const was = kept.find((t) => t.id === id);
        if (was && !was.team) continue;
        this.copies.add(id);
        // Its name or dates are others by now: what was read of it is old, however short a time ago that was.
        if (was && (["name", "from", "to"] as const).some((k) => was[k] !== l.head[k])) this.readAt.delete(id);
        if (!was || was.team?.unread) await keepCopy(ctx, id, (own, there) => (there && !there.team?.unread ? null : { trip: unreadCopy(l, this.whereBy(l.by)), contents: own }));
      }
      for (const name of left) this.deps.tell(`“${name}” is not shared with ${this.place} any more. What you added and packed is in a trip of your own now.`);
      for (const work of after) void work();
    }).catch(() => {});
    this.deps.changed();
    void this.fill();
  }

  /** The person's own days on Schedule lead to the trip that stays theirs. */
  private async daysGoOn(was: Trip, own: Trip): Promise<void> {
    const { invoke } = this.deps, of = `The days of “${was.name}” on your Schedule`;
    const went = await handOn(invoke, was.id, own);
    if (went === true) return;
    this.deps.tell(went === "late" ? `Schedule did not answer. ${of} may still lead to the shared trip.` : `${of} still lead to the shared trip.`, { label: "Try again", run: async () => {
      if (await handOn(invoke, was.id, own) !== true) throw refuse("Schedule did not take it. You can change the event there.");
      return `${of} lead to your own trip now.`;
    } });
  }
  /** Nothing of the trip is the person's, so their days stay on Schedule until they say otherwise: they may be away all the same. */
  private async daysStay({ id, name }: Trip, shown: boolean): Promise<void> {
    const { invoke } = this.deps, gone = `“${name}” is not shared with ${this.place} any more.`, days = await leftOnSchedule(invoke, id), late = days === "late";
    if (late || days.length) this.deps.tell(`${gone} ${late ? "Schedule did not answer, so its days may still be there." : "Its days are still on your Schedule."}`, { label: "Take them off", run: async () => {
      if (late && (await leftOnSchedule(invoke, id)).length === 0) return "None of its days are on your Schedule";
      if (!(await takeOff(invoke, id)).off) throw refuse("Its days could not be taken off your Schedule. You can delete them there.");
      return `Taken off your Schedule: ${name}`;
    } });
    else if (shown) this.deps.tell(gone);
  }

  /** Reads the trips that are not on screen, the ones never read before first. */
  private async fill(): Promise<void> {
    if (this.filling) { this.refill = true; return; }
    if (this.list?.status !== "live") return;
    this.filling = true;
    const { turn } = this;
    try {
      const due = (id: string): boolean => this.copies.has(id) && !this.rooms.has(id) && Date.now() - (this.readAt.get(id) ?? -Infinity) > READ_AGAIN_MS;
      const unread = new Set((await allTrips(this.ctx())).filter((t) => t.team?.unread).map((t) => t.id));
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
    if (this.refill) { this.refill = false; void this.fill(); }
  }

  // ---------------------------------------------------------------- changes

  private teammate(r: Room, user: string | undefined): string { return goingIn(r.entries()).find((p) => p.id === user)?.name ?? "a teammate"; }
  /** Who changed an entry last, unless that was the person: then a teammate's change was put together with theirs. */
  private changer(r: Room, user: string | undefined): string | null { return user !== undefined && user === this.scope?.self?.id ? null : capital(this.teammate(r, user)); }
  private plain(e: unknown): unknown {
    // The Portal says how much the room holds when it is the room that is full, not this one change that is too long.
    if (codeOf(e) === "collab_too_large" && Object.hasOwn((e as { detail?: object }).detail ?? {}, "maxEntries")) return refuse("There is no room left for this. Take something out first, then try again.");
    switch (codeOf(e)) {
      case "collab_forbidden": return refuse(`You can look at what is shared with ${this.place}, not change it.`, "conflict");
      case "collab_conflict": return refuse("A teammate changed this at the same moment. Look at it again, then try once more.", "conflict");
      case "collab_closed": return refuse("Trips was closed before this was done. Try again.", "conflict");
      case "collab_offline": return refuse(`This needs a connection to ${this.place}. Nothing was changed. Try again when you are online.`, "conflict");
      case "collab_too_large": case "collab_invalid": return refuse("That is too long to be shared. Shorten the note and try again.", "invalid_input");
      default: return e;
    }
  }
  /** The room, when it can be written in. */
  private writable(r: Room, name: string): void {
    if (!r.get("t") && r.status !== "live" && r.status !== "access-removed") throw offline();
    if (r.status === "access-removed" || !r.get("t")) throw refuse(`“${name}” is not shared with you any more.`, "conflict");
    if (r.readOnly) throw refuse(`You can look at “${name}”, not change it.`, "conflict");
  }
  private async send(r: Room, ops: Op[], onApplied?: (i: number) => void): Promise<void> {
    if (!ops.length) return;
    this.sending++;
    try { await r.batch(ops, { onApplied }); } finally { this.sending--; }
  }
  /** New dates that waited for a connection were refused: what moved along goes back to its day, and keeps what somebody changed in it since. */
  private async stayPut(r: Room, id: string): Promise<void> {
    const moved = this.along.get(id);
    if (!moved?.size) return;
    this.along.delete(id);
    // The connection is only just coming back, and what moved is still on its way.
    for (const until = Date.now() + SEND_MS; Date.now() < until && (r.status !== "live" || [...moved.keys()].some((row) => onItsWay(r, row)));) await pause(10);
    const say = (v: unknown): string => JSON.stringify(v) ?? "";
    await this.send(r, [...moved].flatMap(([row, { was, sent }]): Op[] => {
      const now = r.get(row)?.value, mine = now ? Object.keys(sent).filter((k) => say(sent[k]) !== say(was[k]) && say(now[k]) === say(sent[k])) : [];
      return now && mine.length ? [{ op: "set", id: row, value: Object.fromEntries(Object.entries({ ...now, ...Object.fromEntries(mine.map((k) => [k, was[k]])) }).filter(([, v]) => v !== undefined)), ifSeq: seqOf(r, row) }] : [];
    }));
    await this.mirror(id);
  }
  /** Waits until what this view sent to these entries before is through: the next change is made on that. Without a connection it stays on its way. */
  private async through(r: Room, ids: readonly string[]): Promise<void> {
    for (const until = Date.now() + SEND_MS; r.status === "live" && Date.now() < until && ids.some((id) => onItsWay(r, id));) await pause(10);
  }
  /** Sends everything, and only if the team has all of it. Without a connection nothing waits: it is an error. */
  private async sendAll(r: Room, ops: Op[]): Promise<void> {
    if (r.status !== "live") throw offline();
    const done = new Set<number>();
    await this.send(r, ops, (i) => done.add(i));
    if (done.size < ops.length) throw offline();
  }

  /** After a change was sent: when the trip went from the room and the change stands there alone, it came after whoever ended the sharing had
   *  taken everything along, so nobody has it. */
  private tooLate(r: Room, rows: readonly string[], name: string): void {
    if (r.status === "live" && !r.get("t") && rows.some((row) => r.get(row))) throw refuse(`“${name}” is not shared with you any more.`);
  }
  /** What waits for a connection may still be refused, so it is not told. */
  private did(r: Room, id: string, words: string | null): void { if (words && r.status === "live") this.deps.did(id, words); }

  private commit(before: Whole, after: Whole, made: Made): Promise<boolean> {
    const { id, name } = before.trip;
    return this.within(id, async (r) => {
      this.writable(r, name);
      const changes = changesFrom(before, after);
      await this.through(r, changes.map((c) => c.id));
      const ops: Op[] = [], met = new Map<string, { others: number; by: string | null }>();
      for (const c of changes) {
        const there = r.get(c.id), now = reads(c.id, there?.value), mine = `${id}/${c.id}`;
        // The copy was behind the room: it is read again, and the change made on that.
        if (now !== c.was) return false;
        const had = this.wrote.get(mine), since = !!had && had.sent !== now, by = since || !had ? this.changer(r, there?.by) : had.by, others = (had?.others ?? 0) + (since ? 1 : 0);
        met.set(c.id, { others, by });
        if (made.undo && had && others > (made.seen?.get(mine) ?? had.others)) throw refuse(by ? `${by} changed this since, so it was not undone.` : "A teammate changed this at the same moment, so it was not undone.");
        if (made.read?.id === c.id && made.read.was !== shownOf(c.id, thingOf(before, c.id) ?? {})) throw refuse(`${by ? `${by} changed this` : "This was changed"} while you had it open. Close it and look at it again.`);
        if (there && !there.pending) this.onWhat.set(mine, there.value);
        // Two people's changes go together field by field, but only one of them can bring the tent.
        // What the team does not have yet cannot be put together there, so that is sent whole.
        const seq = seqOf(r, c.id), on = !there || !seq || c.claims ? { ifSeq: seq } : { base: (there.pending ? this.onWhat.get(mine) : null) ?? there.value };
        // What a newer Trips keeps in the entry, and this one does not know, stays in it.
        ops.push(c.value ? { op: "set", id: c.id, value: { ...there?.value, ...c.value }, ...on } : { op: "del", id: c.id, ifSeq: seq });
      }
      if (changes[0]?.id === "t") {
        const moved = (r.get("t")?.pending && this.along.get(id)) || new Map<string, { was: Value; sent: Value }>();
        for (const c of changes) { const was = r.get(c.id)?.value; if (c.id !== "t" && c.value && was) moved.set(c.id, { was: moved.get(c.id)?.was ?? was, sent: { ...was, ...c.value } }); }
        this.along.set(id, moved);
      }
      const wrote = (c: Change): void => {
        const { others, by } = met.get(c.id) ?? { others: 0, by: null }, mine = `${id}/${c.id}`;
        this.wrote.set(mine, { sent: reads(c.id, c.value ?? undefined), others, by });
        if (!made.undo) made.seen?.set(mine, others);
      };
      // Taking back what was just added is no loss, so it is not kept. Nor are the other suggestions, once the dates are set.
      const dated = changes.some((c) => c.id === "t"), gone = made.undo ? [] : changes.flatMap((c) => { const value = r.get(c.id)?.value; return !c.value && value && c.id !== "t" && !(dated && c.id.startsWith("d.")) ? [{ id: c.id, value }] : []; }), past = gone.length ? this.past(id) : null;
      await this.keepGone(past, gone);
      const landed = new Set<Change>();
      // The trip's own name and dates go first: what goes along with them stays as it is when a teammate set others at the same moment.
      const first = changes[0]?.id === "t" ? 1 : 0, land = (from: number) => (i: number): void => { const c = changes[from + i]; if (c) landed.add(c); };
      try { await this.send(r, ops.slice(0, first), land(0)); await this.send(r, ops.slice(first), land(first)); } catch (e) {
        // The team may have taken some of them all the same.
        for (const c of landed) wrote(c);
        for (const g of gone) if (![...landed].some((c) => c.id === g.id)) void past?.back(g.id);
        if (codeOf(e) !== "collab_conflict" || !changes.every((c) => c.claims)) throw e;
        // Who does what is decided again on what is there now.
        this.did(r, id, didWords([...landed], made.undo));
        return false;
      } finally { if (!r.get("t")?.pending) this.along.delete(id); }
      changes.forEach(wrote);
      this.tooLate(r, changes.map((c) => c.id), name);
      if (first) await this.rename(id, r);
      this.did(r, id, didWords(changes, made.undo));
      await this.mirror(id);
      return true;
    });
  }
  /** The list has a trip's name and dates too, for who has not read the trip yet: as the room has them now, with what a teammate changed at the
   *  same moment. When that does not go through, the trip itself is right. */
  private async rename(id: string, r: Room): Promise<void> {
    for (let i = 0; i < 3; i++) {
      const there = this.list?.get(id), was = this.listed(id), now = readHead(id, r.get("t")?.value);
      if (!there || !was || !now) return;
      try { await this.list?.update(id, listedFrom(now, was.by, was.at), { base: there.value }); return; } catch { /* a teammate was first: once more, on theirs */ }
    }
  }

  /** Shares a person's own trip: its room first, then the list, and only then their own copy gives way. They are going from the start.
   *  Without `codes`, booking codes and phone numbers stay with them. */
  async share(id: string, codes: boolean): Promise<void> {
    const { list, scope } = this, self = scope?.self;
    if (!self || !this.canWrite) throw refuse("You can look at what is shared here, not share anything.");
    if (!list) throw this.plain(offline());
    const was = await openTrip(this.ctx(), id), { name } = was.trip;
    if (was.trip.team) throw refuse(`“${name}” is shared already.`);
    if (!isId(id)) throw refuse(`“${name}” cannot be shared. Duplicate it, and share the copy.`);
    const next = toShare(was, self, codes), rows = [...rowsFor(next), goingRow(self)];
    await this.within(id, async (r) => {
      // What an earlier sharing left behind goes.
      const wanted = new Set(rows.map((x) => x.id)), stale = r.entries().filter((e) => !wanted.has(e.id));
      let done = false;
      try {
        await this.sendAll(r, [...stale.map((e): Op => ({ op: "del", id: e.id })), ...rows.map((x): Op => ({ op: "set", id: x.id, value: x.value }))]);
        await this.sendAll(list, [{ op: "set", id, value: listedFrom(next.trip, self, Date.now()) }]);
        await this.inLine(() => putInPlace(this.ctx(), id, (now) => {
          const mine = { ...toShare(now, self, codes).contents }, whole = this.wholeOf(id, r, mine);
          if (!whole || changesFrom(was, now).length) throw refuse(`“${name}” changed while it was being shared. Try again.`);
          return whole;
        }));
        done = true;
        this.copies.add(id);
        // An undo from before the sharing gives way to what a teammate does from now on, too.
        for (const x of rows) this.wrote.set(`${id}/${x.id}`, { sent: reads(x.id, x.value), others: 0, by: null });
        this.readAt.set(id, Date.now());
        this.deps.did(id, "shared it");
      } finally { if (!done) { if (list.get(id)) await list.remove(id).catch(() => {}); await this.clear(r); } }
    });
    this.deps.changed();
  }

  /** Takes a trip out of the team again: it becomes this person's own, whole, before the others lose it. */
  async stop(id: string): Promise<void> {
    const { list } = this;
    if (!list || !this.canStop(id)) throw refuse("Only whoever shared this trip, or an owner of the workspace, can stop sharing it.");
    await this.within(id, async (r) => {
      if (r.status !== "live" || list.status !== "live") throw offline();
      const by = this.listed(id)?.by ?? { id: "", name: "" }, team = this.whereBy(by), past = this.past(id);
      // As a trip of their own it no longer says which codes they kept to themselves, so that is read once, before.
      const { bookings, removed } = (await openTrip(this.ctx(), id)).contents;
      const put = (own: boolean, rows: readonly { id: string; value: Value }[]): Promise<void> => this.inLine(() => putInPlace(this.ctx(), id, (now) => {
        const whole = fromRoom(id, rows, team, { ...now.contents, bookings, removed });
        if (!whole) throw refuse("This trip could not be read. Try again.");
        return own ? toOwn(whole) : whole;
      }));
      /** What the room holds now, each thing with its version: so what came since can be told from what was read. */
      const read = (): Map<string, { e: CollabEntry<Value>; seq: number }> => new Map(r.entries().map((e) => [e.id, { e, seq: seqOf(r, e.id) }]));
      const rowsOf = (all: ReturnType<typeof read>) => [...all.values()].map((x) => x.e);
      const first = read();
      await put(true, rowsOf(first));
      // Gone from the list here means that it is on its way out, even when the answer did not come.
      try { await this.sendAll(list, [{ op: "del", id }]); } catch (e) { if (list.get(id)) { await put(false, r.entries()); throw e; } }
      this.copies.delete(id);
      this.deps.gone?.(id);
      // What a teammate wrote in the last moment comes along, also what comes while this computer saves its copy: the room is emptied once
      // the copy has all of it, only of what was read, and then read again.
      const all = read();
      let late = all.size !== first.size || [...all].some(([row, x]) => first.get(row)?.seq !== x.seq);
      const more = (): boolean => { for (const [row, x] of read()) if (all.get(row)?.seq !== x.seq) { all.set(row, x); late = true; } return late; };
      for (let tries = 8; tries-- && r.entries().length;) {
        if (more()) {
          late = false;
          try { await put(true, rowsOf(all)); } catch { late = true; await pause(AGAIN_PUT_MS); }
          if (more()) continue;
        }
        await this.send(r, [...read()].map(([row, { seq }]): Op => ({ op: "del", id: row, ifSeq: seq }))).catch(() => {});
      }
      await past?.empty().catch(() => {});
      this.letPasts(null);
    });
    this.deps.changed();
  }
  /** The trip's room is emptied. Whatever stays is in no list, and goes when the trip is shared again. */
  private async clear(r: Room): Promise<void> { await this.send(r, r.entries().map((e): Op => ({ op: "del", id: e.id }))).catch(() => {}); }

  /** Says whether the person is going on a trip. */
  async going(id: string, yes: boolean): Promise<void> {
    const self = this.scope?.self;
    await this.within(id, async (r) => {
      this.writable(r, this.listed(id)?.head.name ?? "This trip");
      if (!self) return;
      const { id: row, value } = goingRow(self), there = r.get(row);
      if (!!there !== yes) { await this.send(r, [yes ? { op: "set", id: row, value } : { op: "del", id: row }]); if (yes) this.did(r, id, "is going"); }
      await this.mirror(id);
    });
  }
  /** Says whether the person wants to do something on the plan. */
  async want(id: string, item: string, yes: boolean): Promise<void> {
    await this.vote("w", id, `p.${item}`, yes);
    // Who sat it out on an earlier day, and wants it now, is in again: else it would stay out of their days without a word.
    if (yes) await this.vote("s", id, `p.${item}`, false);
  }
  /** Says whether the person sits something on the plan out. */
  sitOut(id: string, item: string, yes: boolean): Promise<void> { return this.vote("s", id, `p.${item}`, yes); }
  /** Says whether the person did their own part of something that everyone does. */
  finish(id: string, item: string, yes: boolean): Promise<void> { return this.vote("e", id, `j.${item}`, yes); }
  /** Says whether suggested dates suit the person. */
  can(id: string, dates: string, yes: boolean, quiet?: boolean): Promise<void> { return this.vote("c", id, `d.${dates}`, yes, quiet); }
  /** All that a person says of the ideas, of the dates, of what they sit out, or of what they did is in one entry that only they write. */
  private async vote(vote: Vote, id: string, about: string, yes: boolean, /** It goes without saying. */ quiet = false): Promise<void> {
    const self = this.scope?.self, kind = about.slice(0, 2), item = about.slice(2);
    await this.within(id, async (r) => {
      this.writable(r, this.listed(id)?.head.name ?? "This trip");
      if (!self) return;
      if (yes && !r.get(about)) throw refuse({ w: "A teammate deleted this idea.", c: "A teammate deleted these dates.", s: "A teammate deleted this.", e: "A teammate deleted this." }[vote], "not_found");
      if (yes && vote === "e" && !isForAll(r.get(about)?.value)) throw refuse("A teammate changed who does this. Look at it again.");
      if (yes && (vote === "s" || vote === "e")) {
        if (vote === "s" && !onDay(r.get(about)?.value)) throw refuse("This is an idea without a day now, so there is nothing to sit out.");
        if (!r.get(goingRow(self).id)) throw refuse("Say that you are going first.");
      }
      // Their Mini on another computer can write at the same moment: then it is read again.
      // What was deleted keeps their word, for when it is brought back, as long as there is room.
      for (let tries = 4; ;) {
        const mine = votesRow(vote, self, []).id, key = `${id}/${mine}`;
        await this.through(r, [mine]);
        const there = r.get(mine), all = votesOf(there?.value), had = all.length < PLAN_MAX ? all : all.filter((x) => r.get(kind + x)), { id: row, value } = votesRow(vote, self, [...had.filter((x) => x !== item), ...(yes ? [item] : [])]);
        if (!there?.pending) this.onWhat.set(key, there?.value ?? {});
        try { if (had.includes(item) !== yes) await this.send(r, [{ op: "set", id: row, value: { ...there?.value, ...value }, ifSeq: seqOf(r, row) }]); break; } catch (e) { if (!--tries || codeOf(e) !== "collab_conflict") throw e; }
      }
      if (yes && !quiet) this.did(r, id, { w: "picked an idea", c: "said which dates suit them", s: "sits something out", e: "finished something to do" }[vote]);
      await this.mirror(id);
    });
  }
}
