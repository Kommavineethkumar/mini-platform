// Since you last looked: reads the team's rooms that this Dashboard shows anyway, keeps what this person has seen of them in their own
// storage on this device, and says which changes they missed. It opens no room and writes to none, so nobody else can tell what
// somebody has seen. What counts is in core/sinceLooked.ts, ui/Since.tsx draws it.
import { mini } from "@mini/sdk";
import { effect, signal, untracked } from "@preact/signals";
import { datesNow } from "./core/dates";
import { noticesNow } from "./core/notices";
import { questionsNow } from "./core/questions";
import {
  SOURCES, allSeen, dateThings, dutyThings, firstLook, forgotten, gist, goalThings, inOrder, linkThings, missed, noticeThings, offScreen, onScreen, parseLook, questionThings, readNow, sinceKey,
  type Look, type News, type Source, type Thing,
} from "./core/sinceLooked";
import { duties } from "./dutiesState";
import { teamGoals } from "./goalsState";
import { notices } from "./noticesState";
import { questions } from "./questionsState";
import type { Store } from "./store";
import { teamDates } from "./teamDatesState";
import { teamLinks } from "./teamLinksState";
import { perStore, type TeamRoom } from "./teamRoom";

/** Which parts this Dashboard shows. False: the person has it off. Undefined: not known yet, or it still waits. */
export type Here = Partial<Record<Source, boolean>>;
const DASHBOARD_APP = "dev.mini.dashboard";
/** While nothing changes, when the Dashboard was last on screen is written this often. */
const KEEP_MS = 10 * 60_000;
/** Longer than this the line does not wait for a room that does not open. */
const SLOW_MS = 4_000;

export class Since {
  /** What is remembered. Null: not read yet, or not in a team. */
  readonly look = signal<Look | null>(null);
  readonly here = signal<Here>({});
  /** Every part has answered, or will not: the line does not count up while the page opens. */
  readonly ready = signal(false);
  private key = "";
  private ws = "";
  private gen = 0;
  private loading = false;
  private kept = "";
  private keptAt = -Infinity;
  /** Writes go one after another, so the last one made is the one that stays. */
  private writing: Promise<unknown> = Promise.resolve();
  private writes = 0;
  /** The parts whose connection was gone in this look. */
  private late = new Set<Source>();
  private slow: ReturnType<typeof setTimeout> | undefined;

  constructor(private store: Store, private now: () => number = Date.now) {}

  hold(): () => void {
    const { store } = this, scope = notices(store).scope;
    const offs = [
      effect(() => {
        const key = scope.value?.key ?? "", gone = store.hiddenSince.value;
        untracked(() => { if (key !== this.key) this.enter(key); else if (gone === null) this.load(); else this.leave(); });
      }),
      // Another window of this person's wrote: what they have seen there they have seen.
      mini.on("storage.changed", (e) => { if (this.key && e.appId === DASHBOARD_APP && e.workspace === this.ws && e.key === sinceKey(this.key)) this.adopt(); }) ?? (() => {}),
      effect(() => { void store.minute.value; this.read(); }),
    ];
    return () => { for (const off of offs) off(); clearTimeout(this.slow); this.leave(); this.gen++; this.key = ""; this.look.value = null; this.ready.value = false; };
  }

  // ---------------------------------------------------------------- the record
  private enter(key: string): void {
    this.leave();
    this.gen++; this.key = key; this.ws = this.store.workspace(); this.kept = ""; this.look.value = null; this.ready.value = false;
    if (this.store.hiddenSince.peek() === null) this.load();
  }
  private me(): string { return notices(this.store).me() ?? ""; }
  private get(): Promise<unknown> { const { key, ws } = this; return this.writing.then(() => this.store.kv.get(sinceKey(key), ws)); }
  /** On screen, for the first time or again: go on from what is kept. What was on the page stays there meanwhile. */
  private load(): void {
    if (!this.key) return;
    const gen = ++this.gen, start = (had: Look | null) => {
      const now = this.now(), was = this.look.peek(), next = had ? onScreen(had, now) : firstLook(this.me(), now);
      this.loading = false;
      if (!was || next.from !== was.from) this.begin();
      this.look.value = next;
      untracked(() => this.read());
    };
    this.loading = true;
    void this.get().then((v) => { if (gen === this.gen) start(parseLook(v, this.me(), this.now())); }, () => {
      // Not to be read now: without a record nothing is listed, and nothing is written over it. The next time on screen tries again.
      const was = this.look.peek();
      if (gen === this.gen && was) start(was);
    });
  }
  private adopt(): void {
    const { gen, writes } = this;
    void this.get().then((v) => {
      const had = parseLook(v, this.me(), this.now());
      // This window wrote meanwhile: what was read is older than what it knows.
      if (gen !== this.gen || writes !== this.writes || this.loading || this.store.hiddenSince.peek() !== null || !had || gist(had) === this.kept) return;
      this.kept = gist(had);
      this.look.value = had;
      untracked(() => this.read());
    }, () => {});
  }
  private begin(): void {
    this.late.clear(); this.ready.value = false;
    clearTimeout(this.slow); this.slow = setTimeout(() => { this.ready.value = true; }, SLOW_MS);
  }
  private leave(): void {
    const l = this.look.peek();
    if (l && !this.loading) this.keep(offScreen(l, this.store.hiddenSince.peek() ?? this.now()), true);
  }
  private keep(l: Look, always = false): void {
    const text = gist(l), now = this.now();
    if (!always && text === this.kept && now - this.keptAt < KEEP_MS) return;
    this.kept = text; this.keptAt = now;
    this.writes++;
    const { key, ws } = this;
    this.writing = this.writing.then(() => this.store.kv.set(sinceKey(key), l, ws)).catch(() => { this.kept = ""; });
  }

  // ---------------------------------------------------------------- what there is
  private room(s: Source): TeamRoom<unknown> {
    const { store } = this;
    const all = { notices, questions, goals: teamGoals, dates: teamDates, duties, links: teamLinks } satisfies Record<Source, (store: Store) => unknown>;
    return all[s](store) as unknown as TeamRoom<unknown>;
  }
  /** What one part of the Dashboard holds now. Null: not read yet. */
  private things(s: Source, now: number): Thing[] | null {
    const { store } = this;
    switch (s) {
      case "notices": { const t = notices(store), rows = t.rows.value; return rows && t.hidden.value ? noticeThings(noticesNow(rows, now), t.me(), (n) => t.folded(n)) : null; }
      case "questions": { const t = questions(store), rows = t.rows.value; return rows && t.hidden.value ? questionThings(questionsNow(rows, now), t.me(), t.canWrite.value, (q) => t.folded(q)) : null; }
      case "goals": { const t = teamGoals(store); return t.rows.value && goalThings(t.byHand(), t.me()); }
      case "dates": { const t = teamDates(store), rows = t.rows.value; return rows && dateThings(datesNow(rows, now), t.me(), now); }
      case "duties": { const t = duties(store), rows = t.rows.value; return rows && dutyThings(t.list(now), rows, t.me(), now); }
      case "links": { const t = teamLinks(store), list = t.list.value; return list && linkThings(list, t.me()); }
    }
  }
  /** Take in what the rooms say. Runs again whenever one of them says something, and with every minute. */
  private read(): void {
    const now = this.now(), here = this.here.value, was = this.look.peek();
    let waits = false;
    const seen = SOURCES.map((s) => {
      const r = this.room(s), off = r.offline.value, answered = r.answered.value, same = r.scope.value?.key === this.key;
      if (off) this.late.add(s);
      if (here[s] !== true) { waits ||= here[s] === undefined && s !== "links"; return null; }
      const things = answered && !off && same ? this.things(s, now) : null;
      if (!things && !off && !r.failed.value && !r.shut.value) waits = true;
      return things;
    });
    if (!was || this.loading || this.store.hiddenSince.peek() !== null) return;
    let l = onScreen(was, now);
    if (l.from !== was.from) { const late = SOURCES.filter((s) => this.room(s).offline.peek()); this.begin(); for (const s of late) this.late.add(s); }
    for (const [i, s] of SOURCES.entries()) {
      const things = seen[i];
      if (here[s] === false) l = forgotten(l, s); else if (things) l = readNow(l, s, things, this.late.has(s));
    }
    if (!waits) this.ready.value = true;
    this.keep(l);
    this.look.value = l;
  }

  // ---------------------------------------------------------------- for the page
  /** What the person missed, what waits for them first. Read in a component, it draws again when that changes. */
  list(now: number): News[] {
    const l = this.look.value, here = this.here.value;
    return l && this.ready.value ? inOrder(SOURCES.flatMap((s) => (here[s] === true && !this.room(s).shut.value ? missed(l, s, this.things(s, now) ?? []) : []))) : [];
  }
  seen(): void {
    const l = this.look.peek(), now = this.now();
    if (!l) return;
    const things = Object.fromEntries(SOURCES.flatMap((s) => { const t = untracked(() => this.things(s, now)); return t ? [[s, t]] : []; }));
    const next = allSeen(l, now, things);
    this.keep(next);
    this.look.value = next;
  }
}

export const since = perStore((store) => new Since(store));
