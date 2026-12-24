// The team's runbooks in the room of shared commands (shareRoom.ts), and who ticked which step. Runbooks and marks are entries of their
// own: only its author changes a runbook, and a tick or a note stands under the person and the step, so two people never write over each
// other. What a run-through leaves behind (runThrough.ts) belongs to the runbook: its author takes it off, and it goes with the runbook.
import type { CollabRoom } from "@mini/sdk";
import type { CollabEntry } from "@mini/types";
import { newId, once, type SharedCommand, type SharedSnippet } from "./commandShare";
import { PLAN_KEPT, planKey, readPlan, type Plan } from "./plan";
import { bookId, bookKey, isBookKey, markOf, readMark, readRunbook, renewSteps, startKey, tickKey, tidyBook, type BookDraft, type Mark, type Runbook, type Step } from "./runbook";
import { RUNS_KEPT, noteKey, readNote, readRecord, recordAt, recordKey, recordOf, tidyNote, type RunRecord, type StepNote } from "./runThrough";
import type { Suggestion, Worked } from "./suggest";

/** Runbooks one person keeps shared. */
export const MY_BOOKS_MOST = 20;

/** Who did it, as they are called now ("You" for me), and when. */
export interface Tick { who: string; by: string; mine: boolean; at: number; /** The workspace's own order. */ seq: number; /** Kept on this device until there is a connection. */ waiting: boolean }
export interface TeamNote extends Tick { text: string }
/** Somebody plans to do it, at `when`. */
export interface TeamPlan extends Tick { when: number }
export interface TeamStep extends Step {
  /** The oldest first. Nobody has done it while this is empty. */
  ticks: Tick[];
  notes: TeamNote[];
  /** What the run-through before this one said of it. */
  last: { by: string; text: string }[];
}
/** A run-through that is over. */
export interface TeamRun extends Pick<RunRecord, "began" | "ended" | "left"> {
  run: string;
  /** Who kept the record. */
  by: string;
  waiting: boolean;
  /** Who ticked how many steps, the most first. */
  people: { by: string; ticked: number }[];
  steps: { id: string; done: boolean }[];
  done: number;
  notes: { step: number; by: string; text: string }[];
}
export interface TeamRunbook {
  key: string; by: string; mine: boolean; title: string; steps: TeamStep[];
  at: number;
  /** When the workspace got it as it is now, for what is new or changed since I last looked. */
  got: number; seq: number; waiting: boolean;
  /** How many steps are done. */
  done: number;
  /** Who started this run-through; null while it is the first. */
  started: Tick | null;
  /** This run-through's id; "" for the first. */
  run: string;
  /** The newest first, without this one. */
  earlier: TeamRun[];
  /** When all its steps were done last, and by whom. */
  lastDone: { at: number; people: string[] } | null;
  /** The soonest first: those made since it was last done, unless their time is long past. */
  plans: TeamPlan[];
}
export type Shared = SharedCommand | SharedSnippet | Runbook | Mark | Suggestion | Worked | StepNote | RunRecord | Plan;

export interface RunbookRoom {
  /** Newest first. */
  runbooks(): TeamRunbook[];
  /** Share one, or change the one of mine at `key`. Resolves to where it is, and whether it waits for a connection. */
  shareRunbook(what: Pick<BookDraft, "title" | "steps">, key?: string): Promise<{ key: string; waits: boolean }>;
  /** Tick a step as myself, or take my own tick off. */
  tick(key: string, step: string, on: boolean): Promise<void>;
  /** A run-through with no ticks, for everyone; what was done in the one before is kept. The answer brings that one back. */
  startOver(key: string): Promise<() => Promise<void>>;
  /** Write my note on a step, or change it. True when it waits for a connection. */
  note(key: string, step: string, text: string): Promise<boolean>;
  /** The answer puts it back. */
  takeNote(key: string, step: string): Promise<() => Promise<void>>;
  /** Tell the team when I plan to do it, or change that. True when it waits for a connection. */
  plan(key: string, when: number): Promise<boolean>;
  /** The answer puts it back. */
  unplan(key: string): Promise<() => Promise<void>>;
  /** For a runbook of mine: an earlier run-through goes for everyone. The answer puts it back. */
  forget(key: string, run: string): Promise<() => Promise<void>>;
}

/** What it takes from shareRoom.ts, so whose an entry is and what an error says are decided in one place. */
export interface Rules {
  me: string; name: string;
  called(id: string, name: string): string;
  since(s: { at: number }, e: { at: number }): number;
  fair<T extends { writer: string }>(all: T[], most: number): T[];
  does<T>(f: () => Promise<T>): Promise<T>;
}

type Kept = TeamRun & { id: string; book: string; seq: number; value: RunRecord };
/** What goes at once with a runbook of mine: its records, whoever kept them, and my own notes and plan. */
export interface Along { ids: string[]; /** Puts it back, with one record for each run-through, as mine. */ back: { op: "set"; id: string; value: Shared }[] }

export function runbooksOf(room: CollabRoom<Shared, never>, { me, name, called, since, fair, does }: Rules): RunbookRoom & { leftovers(but?: string): string[]; goesWith(key: string): Along; /** Every mark, note and record of it, whoever wrote them. */ hangsOn(key: string): string[] } {
  const bookIn = once(readRunbook), markIn = once(readMark), noteIn = once(readNote), recordIn = once(readRecord), planIn = once(readPlan);
  /** Each runbook's run-through: the start the workspace got last. */
  const starts = () => {
    const last = new Map<string, { run: string; seq: number; id: string; tick: Tick }>();
    for (const e of room.entries()) {
      const at = markOf(e.id, e.by), m = at && !at.step ? markIn(e.value) : null;
      if (at && m?.kind === "start" && e.seq > (last.get(at.book)?.seq ?? 0)) last.set(at.book, { run: m.run, seq: e.seq, id: e.id, tick: tickOf(e, m) });
    }
    return last;
  };
  const tickOf = (e: CollabEntry<Shared>, m: { by: string; at: number }): Tick => ({ who: e.by, by: called(e.by, m.by), mine: e.by === me, at: since(m, e), seq: e.seq, waiting: !!e.pending });

  const readKept = (e: CollabEntry<Shared>): Kept | null => {
    const at = recordAt(e.id, e.by), r = at ? recordIn(e.value) : null;
    if (!at || !r) return null;
    const names = r.people.map((p) => called(p.id, p.name)), ended = since({ at: r.ended }, e);
    const people = names.map((by, i) => ({ by, ticked: r.steps.filter((s) => s.who.includes(i)).length })).filter((p) => p.ticked).sort((a, b) => b.ticked - a.ticked);
    return {
      ...at, id: e.id, seq: e.seq, value: r, by: called(e.by, r.by), waiting: !!e.pending, began: Math.min(r.began, ended), ended, people, left: r.left,
      steps: r.steps.map((s) => ({ id: s.id, done: s.who.length > 0 })), done: r.steps.filter((s) => s.who.length).length, notes: r.notes.map((n) => ({ step: n.step, by: names[n.who] ?? "", text: n.text })),
    };
  };
  /** By runbook, the newest first, and each run-through once: the last word on it, when two people kept it. */
  const records = (of?: string): Map<string, Kept[]> => {
    const all = new Map<string, Map<string, Kept>>();
    for (const e of room.entries()) {
      const r = readKept(e);
      if (!r || (of && r.book !== of)) continue;
      const runs = all.get(r.book) ?? new Map<string, Kept>();
      all.set(r.book, runs);
      if (r.seq > (runs.get(r.run)?.seq ?? 0)) runs.set(r.run, r);
    }
    return new Map([...all].map(([book, runs]) => [book, [...runs.values()].sort((a, b) => b.ended - a.ended || b.seq - a.seq)]));
  };
  const recordIds = (key: string, run?: string) => room.entries().filter((e) => { const at = recordAt(e.id, e.by); return at?.book === bookId(key) && (run === undefined || at.run === run); }).map((e) => e.id);
  const kept = (key: string) => records(bookId(key)).get(bookId(key)) ?? [];
  const asMine = (key: string, r: Kept) => ({ op: "set" as const, id: recordKey(key, r.run, me), value: { ...r.value, by: name } });
  const goesWith = (key: string): Along => {
    const notes = room.entries().filter((e) => /^[nd]~/.test(e.id) && markOf(e.id, me)?.book === bookId(key));
    return { ids: [...recordIds(key), ...notes.map((e) => e.id)], back: [...kept(key).map((r) => asMine(key, r)), ...notes.map((e) => ({ op: "set" as const, id: e.id, value: e.value }))] };
  };
  const hangsOn = (key: string) => [...room.entries().filter((e) => markOf(e.id, e.by)?.book === bookId(key)).map((e) => e.id), ...recordIds(key)];
  const finished = (r: Kept) => r.done === r.steps.length;
  /** Its author can change a step after all were done. The record of that holds, unless somebody took a tick back. */
  const stands = (r: Kept, now: readonly TeamStep[]) => now.every((s) => s.ticks.length || !r.steps.some((x) => x.id === s.id));

  const stale = (p: Plan) => p.when < Date.now() - PLAN_KEPT;
  /** `of`: that one alone, by the middle of its key. */
  const read = (of?: string): TeamRunbook[] => {
    const start = starts(), runs = records(of), ticks = new Map<string, Tick[]>(), notes = new Map<string, TeamNote[]>(), plans = new Map<string, TeamPlan[]>();
    const add = <T extends Tick>(to: Map<string, T[]>, step: string, x: T) => { to.set(step, [...to.get(step) ?? [], x].sort((a, b) => a.at - b.at)); };
    for (const e of room.entries()) {
      const at = markOf(e.id, e.by), plan = at && !at.step && e.id.startsWith("d~") ? planIn(e.value) : null;
      if (at && plan && !stale(plan)) plans.set(at.book, [...plans.get(at.book) ?? [], { ...tickOf(e, plan), when: plan.when }]);
      if (!at?.step || (of && at.book !== of)) continue;
      // One from an earlier run-through says nothing about this one.
      const run = start.get(at.book)?.run ?? "", step = `${at.book}~${at.step}`, m = markIn(e.value), n = noteIn(e.value);
      if (e.id.startsWith("t~") && m?.kind === "tick" && m.run === run) add(ticks, step, tickOf(e, m));
      if (e.id.startsWith("n~") && n?.run === run) add(notes, step, { ...tickOf(e, n), text: n.text });
    }
    const all: (TeamRunbook & { writer: string })[] = [];
    for (const e of room.entries()) {
      const b = isBookKey(e.id, e.by) && (!of || bookId(e.id) === of) ? bookIn(e.value) : null;
      if (!b) continue;
      const id = bookId(e.id), run = start.get(id)?.run ?? "", mine = runs.get(id) ?? [], earlier = mine.filter((r) => r.run !== run).slice(0, RUNS_KEPT);
      const said = (step: string) => earlier[0]?.notes.filter((n) => earlier[0]?.steps[n.step]?.id === step).map(({ by, text }) => ({ by, text })) ?? [];
      const steps = b.steps.map((s) => ({ ...s, ticks: ticks.get(`${id}~${s.id}`) ?? [], notes: notes.get(`${id}~${s.id}`) ?? [], last: said(s.id) }));
      const done = steps.filter((s) => s.ticks.length).length;
      const people = (list: { by: string }[]) => [...new Set(list.map((x) => x.by))];
      const was = mine.find((r) => finished(r) && (r.run !== run || stands(r, steps)));
      const lastDone = done === steps.length ? { at: Math.max(...steps.map((s) => s.ticks[0]?.at ?? 0)), people: people(steps.flatMap((s) => s.ticks)) } : was ? { at: was.ended, people: people(was.people) } : null;
      all.push({ key: e.id, writer: e.by, by: called(e.by, b.by), mine: e.by === me, title: b.title, steps, at: since(b, e), got: e.at, seq: e.seq, waiting: !!e.pending, done, started: start.get(id)?.tick ?? null, run, earlier, lastDone, plans: (plans.get(id) ?? []).filter((p) => p.at >= (lastDone?.at ?? 0)).sort((a, b) => a.when - b.when || a.seq - b.seq) });
    }
    return fair(all.sort((a, b) => b.at - a.at || b.seq - a.seq), MY_BOOKS_MOST);
  };
  const runbooks = () => read();
  const bookAt = (key: string) => read(bookId(key)).find((b) => b.key === key);

  /** My marks, notes, plans and records that nothing counts any more: their runbook, step or run is gone. A teammate's are theirs to remove. */
  const leftovers = (but?: string): string[] => {
    if (room.status !== "live") return [];
    const start = starts(), steps = new Map<string, Set<string>>();
    for (const e of room.entries()) if (isBookKey(e.id, e.by)) steps.set(bookId(e.id), new Set(bookIn(e.value)?.steps.map((s) => s.id)));
    return room.entries().filter((e) => {
      if (e.by !== me || e.id === but) return false;
      const at = markOf(e.id, me), record = recordAt(e.id, me);
      if (!at) return !!record && !steps.has(record.book);
      const run = start.get(at.book), plan = planIn(e.value);
      if (plan) return stale(plan) || !steps.has(at.book);
      return at.step ? !steps.get(at.book)?.has(at.step) || (markIn(e.value) ?? noteIn(e.value))?.run !== (run?.run ?? "") : !steps.has(at.book) || run?.id !== e.id;
    }).map((e) => e.id);
  };
  /** Records of this runbook past the newest ones, whoever kept them: they are the runbook's, and somebody has to let them go. */
  const spare = (key: string): string[] => {
    const b = room.status === "live" ? bookAt(key) : undefined, stay = new Set(b?.earlier.map((r) => r.run));
    const shown = new Set(kept(key).filter((r) => r.run === b?.run || stay.has(r.run)).map((r) => r.id));
    return b ? recordIds(key).filter((id) => !shown.has(id)) : [];
  };
  /** After a mark of mine at `id`, which stands without this. */
  const tidy = async (key: string, id: string) => {
    const old = [...new Set([...leftovers(id), ...spare(key)])];
    if (old.length) await room.batch(old.map((o) => ({ op: "del" as const, id: o }))).catch(() => {});
  };
  const mark = (kind: Mark["kind"], run: string): Mark => ({ v: 1, kind, by: name, at: Date.now(), run });

  /** Runbooks I ticked a step of since this opened. Once all of one's steps are done, whoever ticked last keeps the record: one of us. */
  const ticked = new Set<string>();
  const finish = () => {
    for (const key of ticked) {
      const b = room.status === "live" ? bookAt(key) : undefined, all = b?.steps.flatMap((s) => s.ticks) ?? [];
      if (!b || b.done < b.steps.length || all.some((t) => t.waiting)) continue;
      ticked.delete(key);
      if (all.reduce((a, t) => (t.seq > a.seq ? t : a)).mine) void room.update(recordKey(key, b.run, me), recordOf(b, name)).catch(() => { /* starting over keeps it too */ });
    }
  };
  room.subscribe("change", finish);
  /** After a note of mine in a run-through whose steps are all done: its record follows, and is the only one of it. */
  const follow = async (key: string) => {
    const b = room.status === "live" ? bookAt(key) : undefined;
    if (!b || b.done < b.steps.length) return;
    const id = recordKey(key, b.run, me);
    await room.batch([{ op: "set", id, value: recordOf(b, name) }, ...recordIds(key, b.run).filter((x) => x !== id).map((x) => ({ op: "del" as const, id: x }))]).catch(() => {});
  };

  return {
    runbooks, leftovers, goesWith, hangsOn,
    async shareRunbook(what, key = bookKey(me)) {
      const was = readRunbook(room.get(key)?.value);
      if (!was && runbooks().filter((b) => b.mine).length >= MY_BOOKS_MOST) throw new Error(`You share ${MY_BOOKS_MOST} runbooks, the most one person can. Stop sharing one first.`);
      const { title, steps } = tidyBook(what);
      const value: Runbook = { v: 1, kind: "runbook", by: name, at: was?.at || Date.now(), title, steps: renewSteps(steps, was?.steps ?? []) };
      return does(async () => ({ key, waits: !!(await room.update(key, value)).pending }));
    },
    tick: (key, step, on) => does(async () => {
      const id = tickKey(key, step, me), run = starts().get(bookId(key))?.run ?? "";
      if (!on) {
        // Not finished after all: the record that my last tick kept goes with it.
        const record = recordKey(key, run, me);
        ticked.delete(key);
        await room.batch([id, ...(room.get(record) ? [record] : [])].map((x) => ({ op: "del" as const, id: x })));
        return;
      }
      ticked.add(key);
      await room.update(id, mark("tick", run));
      finish();
      await tidy(key, id);
    }),
    startOver: (key) => does(async () => {
      const id = startKey(key, me), before = starts().get(bookId(key)), run = before?.run ?? "", was = before?.id === id ? room.get(id)?.value : undefined, b = bookAt(key);
      const record = recordKey(key, run, me), had = room.get(record)?.value, stood = recordIds(key, run);
      const onRecord = b && b.done < b.steps.length ? kept(key).find((r) => r.run === run && finished(r) && stands(r, b.steps)) : undefined;
      const keep = b?.done && !onRecord ? recordOf(b, name) : null;
      // In one piece, so there is never a fresh run-through without what the one before left.
      await room.batch([...(keep ? [{ op: "set" as const, id: record, value: keep }] : []), { op: "set", id, value: mark("start", newId()) }]);
      return async () => {
        // Two people can press at the same moment, so all that was started over since goes, and either one's Undo brings the ticks back.
        const marks = room.entries().filter((e) => markOf(e.id, e.by)?.book === bookId(key)), begun = marks.filter((e) => markIn(e.value)?.kind === "start");
        const since = begun.filter((e) => markIn(e.value)?.run !== run && e.seq > (before?.seq ?? 0)), runs = new Set(since.map((e) => markIn(e.value)?.run));
        if (!since.length) return; // somebody's Undo was first
        // A record of one of them: it had ticks, and somebody started that one over too.
        if (marks.some((e) => e.by !== me && !since.includes(e) && runs.has((markIn(e.value) ?? noteIn(e.value))?.run)) || kept(key).some((r) => runs.has(r.run))) throw new Error("A teammate has gone on with the new run-through, so it stays. The one before is under Earlier run-throughs.");
        const left = begun.filter((e) => !since.includes(e)).reduce<(typeof begun)[number] | null>((a, e) => (a && a.seq > e.seq ? a : e), null);
        /** The start of the one before is gone, or was mine and written over. */
        const again = run && markIn(left?.value)?.run !== run ? was ?? mark("start", run) : null;
        await does(() => room.batch([
          ...since.filter((e) => !again || e.id !== id).map((e) => ({ op: "del" as const, id: e.id })), ...(again ? [{ op: "set" as const, id, value: again }] : []),
          ...recordIds(key, run).filter((x) => !stood.includes(x)).map((x) => ({ op: "del" as const, id: x })), ...(keep && had ? [{ op: "set" as const, id: record, value: had }] : []),
        ]));
      };
    }),
    async note(key, step, text) {
      const b = bookAt(key), id = noteKey(key, step, me);
      if (!b?.steps.some((s) => s.id === step)) throw new Error("This step has changed or is gone.");
      return does(async () => {
        const waits = !!(await room.update(id, { v: 1, kind: "note", by: name, at: Date.now(), run: b.run, text: tidyNote(text) })).pending;
        await tidy(key, id);
        await follow(key);
        return waits;
      });
    },
    takeNote: (key, step) => does(async () => {
      const id = noteKey(key, step, me), was = room.get(id)?.value;
      await room.remove(id);
      await follow(key);
      return () => does(async () => { if (was && !room.get(id)) { await room.update(id, was); await follow(key); } });
    }),
    async plan(key, when) {
      if (!bookAt(key)) throw new Error("This runbook is no longer shared.");
      const id = planKey(key, me);
      return does(async () => {
        const waits = !!(await room.update(id, { v: 1, kind: "plan", by: name, at: Date.now(), when })).pending;
        await tidy(key, id);
        return waits;
      });
    },
    unplan: (key) => does(async () => {
      const id = planKey(key, me), was = room.get(id)?.value;
      await room.remove(id);
      return () => does(async () => { if (was && !room.get(id)) await room.update(id, was); });
    }),
    forget: (key, run) => does(async () => {
      const was = isBookKey(key, me) ? kept(key).find((r) => r.run === run) : undefined;
      // Both, when two people kept it. Put back, it is mine.
      if (was) await room.batch(recordIds(key, run).map((id) => ({ op: "del" as const, id })));
      return () => does(async () => { if (was) await room.batch([asMine(key, was)]); });
    }),
  };
}
