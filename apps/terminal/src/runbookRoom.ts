// The team's runbooks in the room of shared commands (shareRoom.ts), and who ticked which step. Runbooks and marks are entries of their
// own: only its author changes a runbook, and a tick stands under the person and the step, so two people never write over each other.
import type { CollabRoom } from "@mini/sdk";
import { newId, type SharedCommand, type SharedSnippet } from "./commandShare";
import { bookId, bookKey, isBookKey, markOf, readMark, readRunbook, renewSteps, startKey, tickKey, tidyBook, type BookDraft, type Mark, type Runbook, type Step } from "./runbook";
import type { Suggestion, Worked } from "./suggest";

/** Runbooks one person keeps shared, and all that are shown. */
export const MY_BOOKS_MOST = 20;
export const BOOKS_MOST = 100;

/** Who did it, as they are called now ("You" for me), and when. */
export interface Tick { by: string; mine: boolean; at: number; /** Kept on this device until there is a connection. */ waiting: boolean }
export interface TeamStep extends Step { /** Nobody has done it while this is empty. */ ticks: Tick[] }
export interface TeamRunbook {
  key: string; by: string; mine: boolean; title: string; steps: TeamStep[];
  at: number;
  /** When the workspace got it as it is now, for what is new or changed since I last looked. */
  got: number; seq: number; waiting: boolean;
  /** How many steps are done. */
  done: number;
  /** Who started this run-through; null while it is the first. */
  started: Tick | null;
}
export type Shared = SharedCommand | SharedSnippet | Runbook | Mark | Suggestion | Worked;

export interface RunbookRoom {
  /** Newest first. */
  runbooks(): TeamRunbook[];
  /** Share one, or change the one of mine at `key`. Resolves to where it is, and whether it waits for a connection. */
  shareRunbook(what: Pick<BookDraft, "title" | "steps">, key?: string): Promise<{ key: string; waits: boolean }>;
  /** Tick a step as myself, or take my own tick off. */
  tick(key: string, step: string, on: boolean): Promise<void>;
  /** A run-through with no ticks, for everyone. The answer brings back the one before. */
  startOver(key: string): Promise<() => Promise<void>>;
}

/** What it takes from shareRoom.ts, so whose an entry is and what an error says are decided in one place. */
export interface Rules {
  me: string; name: string;
  called(id: string, name: string): string;
  since(s: { at: number }, e: { at: number }): number;
  fair<T extends { writer: string }>(all: T[], most: number): T[];
  does<T>(f: () => Promise<T>): Promise<T>;
}

export function runbooksOf(room: CollabRoom<Shared, never>, { me, name, called, since, fair, does }: Rules): RunbookRoom & { leftovers(but?: string): string[] } {
  /** Each runbook's run-through: the start the workspace got last. */
  const starts = () => {
    const last = new Map<string, { run: string; seq: number; id: string; tick: Tick }>();
    for (const e of room.entries()) {
      const at = markOf(e.id, e.by), m = at && !at.step ? readMark(e.value) : null;
      if (at && m?.kind === "start" && e.seq > (last.get(at.book)?.seq ?? 0)) last.set(at.book, { run: m.run, seq: e.seq, id: e.id, tick: { by: called(e.by, m.by), mine: e.by === me, at: since(m, e), waiting: !!e.pending } });
    }
    return last;
  };

  const runbooks = (): TeamRunbook[] => {
    const start = starts(), ticks = new Map<string, Tick[]>();
    for (const e of room.entries()) {
      const at = markOf(e.id, e.by), m = at?.step ? readMark(e.value) : null;
      // One from an earlier run-through says nothing about this one.
      if (!at || m?.kind !== "tick" || m.run !== (start.get(at.book)?.run ?? "")) continue;
      const step = `${at.book}~${at.step}`;
      ticks.set(step, [...ticks.get(step) ?? [], { by: called(e.by, m.by), mine: e.by === me, at: since(m, e), waiting: !!e.pending }]);
    }
    const all: (TeamRunbook & { writer: string })[] = [];
    for (const e of room.entries()) {
      const b = isBookKey(e.id, e.by) ? readRunbook(e.value) : null;
      if (!b) continue;
      const id = bookId(e.id), steps = b.steps.map((s) => ({ ...s, ticks: (ticks.get(`${id}~${s.id}`) ?? []).sort((x, y) => x.at - y.at) }));
      all.push({ key: e.id, writer: e.by, by: called(e.by, b.by), mine: e.by === me, title: b.title, steps, at: since(b, e), got: e.at, seq: e.seq, waiting: !!e.pending, done: steps.filter((s) => s.ticks.length).length, started: start.get(id)?.tick ?? null });
    }
    return fair(all.sort((a, b) => b.at - a.at || b.seq - a.seq), MY_BOOKS_MOST).slice(0, BOOKS_MOST);
  };

  /** My marks that no run-through counts any more: their runbook, step or run is gone. A teammate's are theirs to remove. */
  const leftovers = (but?: string): string[] => {
    if (room.status !== "live") return [];
    const start = starts(), steps = new Map<string, Set<string>>();
    for (const e of room.entries()) if (isBookKey(e.id, e.by)) steps.set(bookId(e.id), new Set(readRunbook(e.value)?.steps.map((s) => s.id)));
    return room.entries().filter((e) => {
      const at = e.by === me && e.id !== but ? markOf(e.id, me) : null;
      if (!at) return false;
      const run = start.get(at.book);
      return at.step ? !steps.get(at.book)?.has(at.step) || readMark(e.value)?.run !== (run?.run ?? "") : !steps.has(at.book) || run?.id !== e.id;
    }).map((e) => e.id);
  };
  const mark = (kind: Mark["kind"], run: string): Mark => ({ v: 1, kind, by: name, at: Date.now(), run });

  return {
    runbooks, leftovers,
    async shareRunbook(what, key = bookKey(me)) {
      const was = readRunbook(room.get(key)?.value);
      if (!was && runbooks().filter((b) => b.mine).length >= MY_BOOKS_MOST) throw new Error(`You share ${MY_BOOKS_MOST} runbooks, the most one person can. Stop sharing one first.`);
      const { title, steps } = tidyBook(what);
      const value: Runbook = { v: 1, kind: "runbook", by: name, at: was?.at || Date.now(), title, steps: renewSteps(steps, was?.steps ?? []) };
      return does(async () => ({ key, waits: !!(await room.update(key, value)).pending }));
    },
    tick: (key, step, on) => does(async () => {
      const id = tickKey(key, step, me);
      if (!on) { await room.remove(id); return; }
      const old = leftovers(id);
      await room.update(id, mark("tick", starts().get(bookId(key))?.run ?? ""));
      // Housekeeping: the tick stands without it.
      if (old.length) await room.batch(old.map((o) => ({ op: "del" as const, id: o }))).catch(() => {});
    }),
    startOver: (key) => does(async () => {
      const id = startKey(key, me), before = starts().get(bookId(key)), was = before?.id === id ? room.get(id)?.value : undefined;
      await room.update(id, mark("start", newId()));
      return () => does(async () => {
        if (starts().get(bookId(key))?.id !== id) return; // someone started over since
        if (was) await room.update(id, was); else await room.remove(id);
      });
    }),
  };
}
