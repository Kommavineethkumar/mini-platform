// Duties that go round: the shared room behind them (teamRoom.ts opens and keeps it), and what this person does in it: hand one turn
// over, swap it, give it back, and the duties themselves. Whose turn it is is worked out in core/duties.ts. ui/Duties.tsx draws the
// lines on Team today, ui/DutyDialog.tsx writes one.
import type { CollabUnsentWrite } from "@mini/sdk";
import type { Context } from "@mini/types";
import { signal } from "@preact/signals";
import { uid } from "./core/doc";
import { dayNumber } from "./core/dates";
import {
  DUTIES_LAST_KEY, DUTIES_MAX, DUTIES_ROOM, FULL, ahead, called, dayIn, dutiesNow, dutiesProblem, dutyId, fromNow, handOver, leftOver, newDuty, newTurns, sameDuty, turnFrom, turnsId, turnsIn, untilWords,
  type DutiesValue, type Duty, type DutyFields, type DutyValue, type Every, type Handed, type Person, type Turn, type TurnsValue,
} from "./core/duties";
import type { RoomEntry } from "./core/teamLinks";
import { plain } from "./core/teamToday";
import type { Store } from "./store";
import { TeamRoom, codeOf, perStore, type Room, type Said } from "./teamRoom";

const PEOPLE = "teamboard.project.people.v1";
/** Who is in the team is asked again after this long, or after a failure. */
const ASK_AGAIN_MS = 30 * 60_000, ASK_FAILED_MS = 2 * 60_000;
const NAME_MAX = 64, TRIES = 5, WAIT_MS = 120;

const GONE = "Someone just removed this duty, so nothing was changed.";
const AFTER = "Someone changed this turn after you, so it stays as it is.";
const CHANGED_AFTER = "Someone changed this duty after you, so it stays as it is.";
const MOVED = "The workspace changed, so the duty was left as it is.";
const conflict = (e: unknown) => codeOf(e) === "collab_conflict";
/** What is typed for a new duty and not added yet. */
export interface DutyDraft { title: string; people: Person[]; every: Every; weekday: number }
type Change = Record<string, Handed | null>;

export class Duties extends TeamRoom<DutiesValue> {
  /** What the room holds, as it came. Null: not read yet. */
  readonly rows = signal<readonly RoomEntry[] | null>(null);
  readonly draft = signal<DutyDraft | null>(null);
  /** Why a press on a duty was not taken, by duty. It stays there until the person presses again. */
  readonly refused = signal<Readonly<Record<string, string>>>({});
  /** The team, as Board lists it. Null: not known. */
  readonly team = signal<readonly Person[] | null>(null);
  /** People who wrote something here, for when Board cannot say who is in the team. */
  readonly met = signal<readonly Person[]>([]);
  private asked = { key: "", at: -Infinity, ok: false };
  private had: Map<string, { start: string; who: string }> | null = null;

  constructor(store: Store, now?: () => number) {
    super(store, {
      name: DUTIES_ROOM, lastKey: DUTIES_LAST_KEY, validate: dutiesProblem,
      words: {
        forbidden: "You can no longer change these duties, so nothing was saved.",
        shut: "The team's duties could not be opened, so nothing was saved. Try again.",
        personal: "Duties like these are kept in a team workspace.",
        moved: "The workspace changed, so your change to the team's duties may not have been saved there.",
      },
    }, now);
  }

  protected forget(): void { this.rows.value = null; this.draft.value = null; this.refused.value = {}; this.team.value = null; this.met.value = []; this.had = null; this.asked = { key: "", at: -Infinity, ok: false }; }
  protected known(): boolean { return this.rows.peek() !== null; }
  protected take(entries: readonly RoomEntry[], from: "live" | "offline" | "kept"): void {
    // Offline with nothing kept by the room itself: what is on screen is still the last that was known.
    if (from === "offline" && !entries.length && this.rows.peek()?.length) return;
    if (JSON.stringify(entries) !== JSON.stringify(this.rows.peek())) this.rows.value = entries;
    if (from === "live") this.sayMine(entries);
  }
  /** Say once when somebody else put this person on a turn, or took theirs. What the calendar does is no news. */
  private sayMine(entries: readonly RoomEntry[]): void {
    const me = this.me(), now = this.now(), all = dutiesNow(entries, now), had = this.had;
    this.had = new Map(all.map((d) => [d.key, { start: d.turn.start, who: d.turn.who.id }]));
    const one = all.find((d) => { const w = had?.get(d.key); return w && w.start === d.turn.start && w.who !== d.turn.who.id && (w.who === me || d.turn.who.id === me); });
    const last = one && [entries.find((e) => e.id === turnsId(one.key)), entries.find((e) => e.id === dutyId(one.key))].sort((a, b) => (b?.seq ?? 0) - (a?.seq ?? 0))[0];
    if (!one || !last || last.by === me) return;
    this.store.announce.value = one.turn.who.id === me ? `Your turn: ${one.title} ${untilWords(one, now)}.` : `${one.turn.who.name} has ${one.title} in your place.`;
  }

  time(): number { return this.now(); }
  /** The duties at a moment. Read in a component, it draws again when they change. */
  list(now: number): Duty[] { return dutiesNow(this.rows.value ?? [], now); }
  find(key: string): Duty | undefined { return this.list(this.now()).find((d) => d.key === key); }
  full(now: number): boolean { return this.list(now).length >= DUTIES_MAX; }

  // ---------------------------------------------------------------- who is in the team
  /** Everyone who can be chosen, by name: the team as Board lists it, or whoever this Dashboard has met. */
  people(): Person[] {
    const self = this.scope.value?.self, team = this.team.value, all = new Map<string, Person>();
    for (const p of team ?? [...this.met.value, ...this.list(this.now()).flatMap((d) => d.people)]) if (!all.has(p.id)) all.set(p.id, p);
    if (self && !team) all.set(self.id, { id: self.id, name: plain(self.name, NAME_MAX) || "You" });
    return [...all.values()].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  }
  meet(entries: readonly { by: string; value: unknown }[]): void {
    const all = new Map(this.met.peek().map((p) => [p.id, p])), had = all.size;
    for (const e of entries) { const name = plain((e.value as { name?: unknown } | null)?.name, NAME_MAX); if (e.by && name && !all.has(e.by)) all.set(e.by, { id: e.by, name }); }
    if (all.size > had) this.met.value = [...all.values()];
  }
  /** They were in the team when they were chosen, and are not any more. Only said by somebody who is on the same list. */
  left(p: Person): boolean {
    const team = this.team.value, me = this.me();
    return p.team === true && !!team && team.some((x) => x.id === me) && !team.some((x) => x.id === p.id);
  }
  /** Ask Board who is in the team, now and then. Only names and ids are kept, and only while the page is open. */
  async askTeam(): Promise<void> {
    const s = this.scope.peek(), now = this.now();
    if (!s || this.store.hiddenSince.peek() !== null || (this.asked.key === s.key && now - this.asked.at < (this.asked.ok ? ASK_AGAIN_MS : ASK_FAILED_MS))) return;
    this.asked = { key: s.key, at: now, ok: false };
    const place: Context | undefined = s.account && s.orgId ? { account: s.account, org: s.orgId, workspace: s.workspaceId, ...(s.projectId ? { project: s.projectId } : {}) } : undefined;
    const out = await this.store.readOther(PEOPLE, {}, place).catch(() => null) as { people?: unknown } | null;
    if (this.scope.peek()?.key !== s.key || !Array.isArray(out?.people)) return;
    const team = out.people.flatMap((p: { id?: unknown; name?: unknown } | null) => { const name = plain(p?.name, NAME_MAX); return typeof p?.id === "string" && p.id && name ? [{ id: p.id, name, team: true as const }] : []; });
    if (!team.length) return;
    this.asked.ok = true;
    if (JSON.stringify(team) !== JSON.stringify(this.team.peek())) this.team.value = team;
  }

  // ---------------------------------------------------------------- one turn
  private later(e: { pending?: boolean }): string { return e.pending ? " It is sent when Mini is back online." : ""; }

  /** Say on the duty why a press was not taken, or in a line of its own when the duty has just gone. */
  async pressed(d: Duty, run: () => Promise<Said>): Promise<void> {
    const { [d.key]: _, ...rest } = this.refused.peek(), scope = this.scope.peek()?.key;
    this.refused.value = rest;
    const why = await run();
    if (!why || scope !== this.scope.peek()?.key) return;
    if (this.find(d.key)) this.refused.value = { ...this.refused.peek(), [d.key]: why };
    else this.store.say(why, "warn");
  }

  /**
   * Change who has some turns, in one write. `seen`: those turns as the person saw them. When somebody else wrote first, theirs is
   * read again: a change to another turn stands beside this one, a change to one of these is not written over.
   */
  private async put(r: Room<DutiesValue>, name: string, key: string, seen: readonly Turn[], give: (d: DutyFields, turns: Readonly<Record<string, Handed>>) => Change, lost: string | null): Promise<string | { change: Change; before: Change; e: { pending?: boolean } }> {
    const id = turnsId(key);
    for (let i = 0; i < TRIES; i++) {
      const d = dutiesNow(r.entries(), this.now()).find((x) => x.key === key), cur = r.get(id), turns = turnsIn(r.entries(), key);
      if (!d) return GONE;
      for (const t of seen) {
        const at = turnFrom(d, turns, t.start);
        if (!at) return lost ?? "Someone just changed how often turns change on this duty, so nothing was changed. Look again who has it.";
        if ((dayNumber(at.end) ?? 0) <= dayIn(d.zone, this.now())) return "That turn is over, so nothing was changed.";
        if (at.who.id !== t.who.id) return lost ?? `Someone was first: ${at.who.id === this.me() ? "you have" : `${at.who.name} has`} this turn now, so nothing more was changed.`;
      }
      const change = give(d, turns), next = ahead(turns, d, this.now()), before: Change = {};
      for (const [day, h] of Object.entries(change)) { before[day] = turns[day] ?? null; if (h) next[day] = h; else delete next[day]; }
      try { return { change, before, e: await r.update(id, newTurns(next, name), cur?.pending ? undefined : { ifSeq: cur?.seq ?? 0 }) }; }
      catch (e) { if (!conflict(e)) throw e; }
      // What was first can reach this page a moment after the refusal.
      if (r.get(id)?.seq === cur?.seq) await new Promise((go) => setTimeout(go, WAIT_MS * (i + 1)));
    }
    return "Others are changing this duty right now, so nothing was changed. Try again.";
  }
  private async turn(d: Duty, seen: readonly Turn[], give: (d: DutyFields, turns: Readonly<Record<string, Handed>>) => Change, said: string): Promise<Said> {
    return this.change(async (r, self) => {
      const done = await this.put(r, self.name, d.key, seen, give, null);
      if (typeof done === "string") return done;
      const now = dutiesNow(r.entries(), this.now()).find((x) => x.key === d.key), turns = turnsIn(r.entries(), d.key);
      const mine = now ? Object.keys(done.change).flatMap((day) => turnFrom(now, turns, day) ?? []) : [];
      this.offerUndo(`${said}${this.later(done.e)}`, async (back, me) => {
        const undone = await this.put(back, me.name, d.key, mine, () => done.before, AFTER);
        return typeof undone === "string" ? undone : undefined;
      }, `${d.title} is as it was.`, "The workspace changed, so the turn was left as it is.");
    });
  }
  /** What a turn becomes when this person has it: nothing is kept of one that goes to whose it is anyway. */
  private to(d: DutyFields, start: string, p: Person, pair?: string): Handed | null { return turnFrom(d, {}, start)?.who.id === p.id ? null : handOver(p, d.every, pair); }
  private when(d: Duty, t: Turn): string { const now = this.now(), only = { ...d, turn: t, until: t.end, on: t.start === d.turn.start && d.on, after: d.next }; return untilWords(only, now); }

  hand(d: Duty, t: Turn, p: Person): Promise<Said> {
    return this.turn(d, [t], (now) => ({ [t.start]: this.to(now, t.start, p) }), `${p.id === this.me() ? "You have" : `${p.name} has`} ${d.title} ${this.when(d, t)}. Everyone in ${this.place()} sees it.`);
  }
  swap(d: Duty, t: Turn, u: Turn): Promise<Said> {
    const me = this.me(), [a, b] = t.who.id === me ? [t, u] : [u, t];
    return this.turn(d, [t, u], (now) => ({ [t.start]: this.to(now, t.start, u.who, u.start), [u.start]: this.to(now, u.start, t.who, t.start) }),
      `${a.who.id === me ? "You" : a.who.name} and ${called(b.who, me)} swapped turns: ${called(u.who, me)} ${this.when(d, t)}, ${called(t.who, me)} ${this.when(d, u)}.`);
  }
  /** Back to whose it is by the order; the other half of a swap goes back too, while it is still that. */
  giveBack(d: Duty, t: Turn): Promise<Said> {
    return this.turn(d, [t], (now, turns) => {
      const pair = turns[t.start]?.pair, other = pair ? turnFrom(now, turns, pair) : null;
      return { [t.start]: null, ...(pair && other && turns[pair]?.pair === t.start && (dayNumber(other.end) ?? 0) > dayIn(now.zone, this.now()) ? { [pair]: null } : {}) };
    }, `${t.by.id === this.me() ? "You have" : `${t.by.name} has`} ${d.title} ${this.when(d, t)} again.`);
  }

  // ---------------------------------------------------------------- the duties
  /** Those who are in the team now are written down as such, so it can be told once they have left. */
  private written(v: DutyFields): DutyFields { const team = this.team.peek(); return { ...v, people: v.people.map((p) => (team?.some((x) => x.id === p.id) ? { ...p, team: true as const } : p)) }; }

  add(v: DutyFields): Promise<Said> {
    return this.change(async (r, self) => {
      if (dutiesNow(r.entries(), this.now()).length >= DUTIES_MAX) return FULL;
      const e = await r.update(dutyId(uid("u").slice(0, 24)), newDuty(this.written(v), self.name), { ifSeq: 0 });
      this.draft.value = null;
      if (this.store.teamHidden.peek()) this.store.showTeam(true); // hidden, it would seem to have gone nowhere
      this.store.say(e.pending ? `${v.title} is added.${this.later(e)}` : `${v.title} is added. Everyone in ${this.place()} sees whose turn it is.`);
    });
  }

  /** `was`: the duty as this person opened it. What somebody made of it since is not written over unseen. */
  edit(was: Duty, v: DutyFields): Promise<Said> {
    return this.change(async (r, self) => {
      const id = dutyId(was.key), e = r.get(id);
      if (!e) return GONE;
      if (sameDuty(was, v)) return;
      const before = structuredClone(e.value) as DutyValue, next = newDuty(this.written(v), self.name, "changed");
      let now: { pending?: boolean };
      try { now = await r.update(id, next, e.pending ? undefined : { ifSeq: was.seq }); }
      catch (x) {
        if (!conflict(x)) throw x;
        const cur = dutiesNow(r.entries(), this.now()).find((d) => d.key === was.key);
        return cur ? `${cur.by === this.me() ? "You" : cur.name || "Someone"} just changed this duty too. What you left alone shows as it is now. Save again to keep yours.` : GONE;
      }
      this.offerUndo(`${v.title} is changed for everyone.${this.later(now)}`, async (back, me) => {
        const cur = back.get(id);
        if (!cur || cur.by !== me.id || JSON.stringify(cur.value) !== JSON.stringify(next)) return CHANGED_AFTER;
        try { await back.update(id, newDuty(before, me.name, "changed"), cur.pending ? undefined : { ifSeq: cur.seq }); }
        catch (x) { if (conflict(x)) return CHANGED_AFTER; throw x; }
      }, `${before.title} is as it was.`, MOVED);
    });
  }
  /** Somebody who left comes out of the order; a turn they were on goes to the next person. */
  takeOut(d: Duty, p: Person): Promise<Said> {
    const now = fromNow(d, this.now()), people = now.people.filter((x) => x.id !== p.id);
    return people.length ? this.edit(d, { ...now, people }) : Promise.resolve(`${p.name} is the only one on this duty. Change it to choose somebody else.`);
  }

  remove(was: Duty): Promise<Said> {
    return this.change(async (r) => {
      const id = dutyId(was.key), e = r.get(id);
      if (!e) return;
      const value = structuredClone(e.value) as DutyValue, turns = structuredClone(r.get(turnsId(was.key))?.value) as TurnsValue | undefined;
      try { await r.remove(id, e.pending ? undefined : { ifSeq: was.seq }); }
      catch (x) {
        if (!conflict(x)) throw x;
        return r.get(id) ? `Someone just changed ${was.title}, so it was not removed.` : undefined;
      }
      const there = (x: unknown) => { if (!conflict(x)) throw x; };
      this.offerUndo(`${was.title} is removed for everyone.${this.later({ pending: r.status === "offline" })}`, async (back, me) => {
        await back.update(id, newDuty(value, me.name, "back"), { ifSeq: 0 }).catch(there);
        // Turns that were handed over stay for a while by themselves; somebody may have cleared them.
        if (turns && !back.get(turnsId(was.key))) await back.update(turnsId(was.key), newTurns(turns.turns, me.name), { ifSeq: 0 }).catch(there);
      }, `${was.title} is back.`, "The workspace changed, so the duty was not put back.");
    });
  }

  protected override conflict(id: string, theirs: RoomEntry | undefined): void {
    this.store.say(id.startsWith("turns.") ? "Someone else changed who has a turn while you were offline, so theirs was kept. Look whether it is still right."
      : theirs ? "Someone else changed the same duty while you were offline, so theirs was kept." : "Someone else removed a duty you changed while you were offline.", "info");
  }
  /** Changes the Portal would not take after all: say so once. */
  protected unsent(_r: Room<DutiesValue>, _lost: readonly CollabUnsentWrite[]): void {
    this.store.say("Some of your changes to the team's duties did not reach your team. Look who has which turn, and make them again.", "warn");
  }

  /** At a minute tick: try a room that would not open, ask who is in the team, clear what is over. */
  tick(): void {
    this.tryAgain();
    if (this.rows.peek()?.length) void this.askTeam();
    if (this.room && !this.busy) this.sweep(leftOver(this.room.entries(), this.now()));
  }
}

/** The Dashboard's one list of the team's duties. Nothing opens until something holds it. */
export const duties = perStore((store) => new Duties(store));
