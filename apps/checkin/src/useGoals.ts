// The goals of what is shown: a project's shared room, kept open while Check-ins shows the project, or one's own on this device. See
// goals.ts for what is in them and ownGoals.ts for one's own.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { useCollabRoom } from "@mini/kit";
import { COLLAB_LIMITS } from "@mini/types";
import { explain, type Context, type Update } from "./core";
import { dayString } from "./days";
import {
  carriedOn, formValue, goalId, goalsOf, goalsProblem, inWayOf, isUnderWay, NOTE_MAX, cut, ONLY_ME, outdated, quietNews, readShown, ROOM, saidId, saidValue,
  type Ending, type Goal, type GoalEntry, type GoalForm, type GoalsValue, type GoalValue, type InWay, type SaidValue, type Saying, type Shown, type Tied,
} from "./goals";
import { KEPT, readOwn, writeOwn, type Writes } from "./ownGoals";
import { nameToKeep } from "./replies";
import type { Person } from "./round";
import { key, type Client } from "./service";
import type { Way } from "./useOpenBlockers";
import { useNames, useRoom, whyNot, type RoomSpec } from "./useRoom";

const SPEC: RoomSpec = { name: ROOM, validate: goalsProblem, failed: "Goals could not be opened." };
const FULL = "This project holds as many goals and changes as it can. Deleting an old goal makes room.";
const CHANGED = "Somebody changed this goal in the same moment. Look at it again, then try once more.";
const SINCE = "Somebody changed this goal since, so it stays as it is now.";
const NO_ENTRIES: GoalEntry[] = [];

/** What a change left behind, to take it back with one press: what to write, and over which entries (`over`: a goal as that change left it). */
export interface TakeBack { writes: Writes; over: Record<string, number> }
export type Outcome = { undo: TakeBack; id: string } | { why: string };

export interface Goals {
  shared: boolean; ready: boolean; canWrite: boolean; offline: boolean;
  /** What everyone who sees them is in: "Launch", or "this project". */
  place: string; me: string;
  problem: string | null; retry(): void;
  goals: readonly Goal[];
  /** On the way today, mine first: what a check-in can say something of. */
  current: readonly Goal[];
  /** What is said of goals with one check-in. */
  of(checkin: string): { goal: Goal; said: Goal["said"][number] }[];
  inWay(g: Goal): { still: InWay[]; sorted: number };
  save(form: GoalForm, was: Goal | null, people: readonly Person[]): Promise<Outcome>;
  /** Says where a goal is. With `on` it goes with that check-in. */
  say(s: Saying, from: { done: Tied[]; blockers: Tied[] }, on?: Update): Promise<Outcome>;
  /** The same for all that was chosen while a check-in was written, now that it is posted. Null, or why not all of it went. */
  sayWith(u: Update, says: readonly Saying[], from: { done: Tied[]; blockers: Tied[] }): Promise<string | null>;
  /** Takes out what I said of goals with a check-in of mine that was taken back. */
  unsayWith(checkin: string): Promise<void>;
  unsay(g: Goal, entry: string): Promise<Outcome>;
  finish(g: Goal, how: Ending, note: string): Promise<Outcome>;
  reopen(g: Goal): Promise<Outcome>;
  remove(g: Goal): Promise<Outcome>;
  /** Null once it is as it was. */
  takeBack(what: TakeBack): Promise<string | null>;
  /** A goal nobody has talked about lately, pointed out once on this device. It stays for this visit until it is put away. */
  quiet: Goal | null; seen(): void; putAway(): void;
  /** Something written offline that could not go after all. */
  lost: string | null;
}

export function useGoals({ on, ctx, client, feed, way }: { /** A project is shown, so they are everyone's. */ on: boolean; ctx: Context; client: Client; feed: Update[] | null; way: Way }): Goals {
  const { room, problem, retry } = useRoom<GoalsValue>(on, ctx, SPEC);
  const state = useCollabRoom<GoalsValue, never>(room);
  const open = !!room && state.room === room, self = room?.scope.self, me = on ? self?.id ?? "me" : ONLY_ME;
  const own = useOwn(!on, ctx, client);
  const entries = on ? open ? state.entries as GoalEntry[] : NO_ENTRIES : own.entries;
  const names = useNames(ctx, client, on ? feed : null, on ? entries.flatMap(e => [e.by, ...(e.value.kind === "goal" && e.value.who ? [e.value.who.id] : [])]) : [], self);
  const nameOf = useCallback((id: string) => id === ONLY_ME ? "You" : names.get(id), [names]);
  const goals = useMemo(() => goalsOf(entries, { feed, me, shared: on, nameOf }), [entries, feed, me, on, nameOf]);
  const today = dayString(Date.now());
  const current = useMemo(() => goals.filter(g => isUnderWay(g, today)).sort((a, b) => Number(b.mine) - Number(a.mine)), [goals, today]);
  const ready = on ? open && state.status !== "loading" && state.status !== "access-removed" && room.capabilities.canRead : own.ready;
  const canWrite = on ? !!room && !state.readOnly && state.status !== "access-removed" && state.status !== "closed" : own.ready;
  const myName = on ? nameToKeep(self?.name) : "You";

  // ---------------------------------------------------------------- writing
  const awaited = useRef(new Set<string>()), [lost, setLost] = useState<{ room: unknown; text: string } | null>(null);
  useEffect(() => {
    if (!room) return;
    const gone = (id: string, value: unknown) => {
      if (awaited.current.has(id) || goalsProblem(id, value)) return;
      setLost({ room, text: (value as GoalsValue).kind === "said" ? "Something you said of a goal while offline could not be saved. The goal shows what the project has." : `Your change to “${(value as GoalValue).title}” could not be saved: somebody else changed it first.` });
    };
    const offs = [
      room.subscribe("conflict", e => gone(e.id, e.mine)),
      room.subscribe("unsent", e => { for (const w of e.writes) if (w.op === "set") gone(w.id, w.value); if (e.writes.length) void room.discardUnsent(e.writes).catch(() => {}); }),
    ];
    return () => { for (const off of offs) off(); };
  }, [room]);
  /** Null once it is on its way, else why it is not. A goal is written only over the one that was read (`over`). */
  const put = async (writes: Writes, what: string, over: Record<string, number> = {}, changed = CHANGED): Promise<string | null> => {
    if (!writes.length) return null;
    if (!on) { try { await writeOwn(client, ctx, writes, Date.now()); own.read(); return null; } catch (e) { return `${what} ${explain(e)}`; } }
    if (!room) return `${what} Goals are not open.`;
    if (entries.length + writes.filter(([id, v]) => v && !room.get(id)).length > COLLAB_LIMITS.roomEntries) return FULL;
    setLost(null);
    for (const [id] of writes) awaited.current.add(id);
    const at = (id: string) => over[id] === undefined ? {} : { ifSeq: over[id] };
    try {
      const [only] = writes;
      if (writes.length > 1 || !only) await room.batch(writes.map(([id, value]) => value ? { op: "set" as const, id, value, ...at(id) } : { op: "del" as const, id, ...at(id) }));
      else if (only[1]) await room.update(only[0], only[1], at(only[0]));
      else await room.remove(only[0]);
      return null;
    } catch (e) { return whyNot(e, what, FULL, changed); }
    finally { for (const [id] of writes) awaited.current.delete(id); }
  };
  const done = (why: string | null, id: string, writes: Writes): Outcome => {
    if (why) return { why };
    const left = writes.flatMap(([of]) => { const e = on && of.startsWith("g:") ? room?.get(of) : undefined; return e && !e.pending ? [[of, e.seq] as const] : []; });
    return { undo: { writes, over: Object.fromEntries(left) }, id };
  };
  const written = (g: Goal, value: GoalValue, what: string): Promise<string | null> => put([[goalId(g.id), value]], what, g.waiting ? {} : { [goalId(g.id)]: g.seq });

  // Deleted goals go for good after a week, with what was said of them. Whoever is here does it, once for each opening.
  const tidied = useRef<unknown>(null);
  useEffect(() => {
    if (!canWrite || !entries.length || (on && (state.status !== "live" || tidied.current === room)) || (!on && tidied.current === ctx)) return;
    tidied.current = on ? room : ctx;
    const old = outdated(entries, Date.now()).slice(0, 200);
    if (!old.length) return;
    // The goals first: what was said of one can be taken out by others only once it is gone.
    const first = old.filter(id => id.startsWith("g:")), rest = old.filter(id => !id.startsWith("g:"));
    void (async () => { for (const ids of [first, rest]) if (ids.length) { if (on) await room?.batch(ids.map(id => ({ op: "del" as const, id }))); else await writeOwn(client, ctx, ids.map(id => [id, null] as const), Date.now()); } })().catch(() => { /* tried again next time */ });
  }, [on, room, canWrite, state.status, entries, ctx, client]);

  // ---------------------------------------------------------------- a quiet goal, once
  const kv = (mini as Partial<typeof mini>).kv, shownKey = ready ? key(ctx, `goals-quiet:${encodeURIComponent(me)}`) : "";
  const [shown, setShown] = useState<{ key: string; kept: Shown } | null>(null), [held, setHeld] = useState<{ key: string; id: string } | null>(null);
  useEffect(() => {
    if (!shownKey || !kv) return;
    let live = true;
    // What was shown cannot be read: nothing is pointed out, rather than everything again.
    void kv.get<unknown>(shownKey, ctx.workspace).then(v => { if (live) setShown({ key: shownKey, kept: readShown(v) }); }, () => {});
    return () => { live = false; };
  }, [shownKey, kv, ctx.workspace]);
  const news = useMemo(() => shown?.key === shownKey && canWrite ? quietNews(goals, shown.kept, Date.now()) : [], [shown, shownKey, canWrite, goals]);
  const kept = held?.key === shownKey ? goals.find(g => g.id === held.id && quietNews([g], {}, Date.now()).length) : undefined, quiet = kept ?? news[0] ?? null;
  const seen = () => {
    if (!quiet || !shown || (shown.kept[quiet.id] ?? -1) >= quiet.talked) return;
    // One at a time, and one visit: the others that are quiet now count as pointed out with it, on the page they are all marked.
    const next = { ...Object.fromEntries(Object.entries(shown.kept).filter(([id]) => goals.some(g => g.id === id))), ...Object.fromEntries(news.map(g => [g.id, g.talked])) };
    setHeld({ key: shownKey, id: quiet.id }); setShown({ key: shownKey, kept: next });
    void kv?.set(shownKey, next, ctx.workspace).catch(() => { /* shown again next time */ });
  };

  const byCheckin = useMemo(() => { const all = new Map<string, { goal: Goal; said: Goal["said"][number] }[]>(); for (const goal of goals) for (const said of goal.said) if (said.on) all.set(said.on, [...(all.get(said.on) ?? []), { goal, said }]); return all; }, [goals]);
  const valueAt = (id: string): GoalsValue | null => entries.find(e => e.id === id)?.value ?? null;
  return {
    shared: on, ready, canWrite, offline: on && state.status === "offline", place: room?.scope.label.project || "this project", me,
    problem: on ? problem : own.problem, retry: on ? retry : own.read, goals, current,
    of: checkin => byCheckin.get(checkin) ?? [],
    inWay: g => inWayOf(g, { feed, open: way.ready ? way.open : null, shared: on }),
    save: async (form, was, people) => {
      const value = formValue(form, was, people, myName, Date.now()), id = was?.id ?? crypto.randomUUID();
      return done(was ? await written(was, value, "The goal was not changed.") : await put([[goalId(id), value]], "The goal was not added."), id, [[goalId(id), was ? was.value : { ...value, gone: Date.now() }]]);
    },
    say: async (s, from, u) => {
      const g = goals.find(x => x.id === s.goal), value = g && saidValue(s, g, from, u?.createdAt ?? Date.now(), myName, u?.id);
      if (!g || !value) return { why: "Give a number for where the goal is now." };
      const id = saidId(g.id, u?.id ?? crypto.randomUUID(), me);
      return done(await put([[id, value]], "This was not saved."), g.id, [[id, valueAt(id)]]);
    },
    sayWith: async (u, says, from) => {
      const writes = says.flatMap((s): [string, SaidValue][] => { const g = goals.find(x => x.id === s.goal), v = g && saidValue(s, g, from, u.createdAt, myName, u.id); return g && v ? [[saidId(g.id, u.id, me), v]] : []; });
      return put(writes, "What you said of your goals was not saved.");
    },
    unsayWith: async checkin => { await put((byCheckin.get(checkin) ?? []).filter(x => x.said.mine).map(x => [x.said.entry, null] as const), ""); },
    unsay: async (g, entry) => { const was = valueAt(entry); return done(await put([[entry, null]], "It was not taken back."), g.id, [[entry, was]]); },
    finish: async (g, how, note) => {
      const now = Date.now(), next = how === "carried" ? crypto.randomUUID() : undefined, name = myName;
      const value: GoalValue = { ...g.value, name, end: { how, note: cut(note.trim(), NOTE_MAX), at: now, name, ...(next ? { to: next } : {}) } };
      const go = next ? carriedOn(g, name, now) : null, writes: Writes = [[goalId(g.id), value], ...(next && go ? [[goalId(next), go] as const] : [])];
      return done(await put(writes, how === "carried" ? "The goal was not carried on." : "The goal was not finished.", g.waiting ? {} : { [goalId(g.id)]: g.seq }), next ?? g.id, [[goalId(g.id), g.value], ...(next && go ? [[goalId(next), { ...go, gone: now }] as const] : [])]);
    },
    reopen: async g => { const { end: _, ...value } = g.value; return done(await written(g, { ...value, name: myName }, "The goal was not opened again."), g.id, [[goalId(g.id), g.value]]); },
    remove: async g => done(await written(g, { ...g.value, name: myName, gone: Date.now() }, "The goal was not deleted."), g.id, [[goalId(g.id), g.value]]),
    takeBack: what => put(what.writes, "It was not put back.", what.over, SINCE),
    quiet, seen, putAway: () => { seen(); setHeld(null); if (quiet) setShown(s => s && { ...s, kept: { ...s.kept, ...Object.fromEntries(news.map(g => [g.id, g.talked])), [quiet.id]: quiet.talked } }); },
    lost: lost && lost.room === room ? lost.text : null,
  };
}

/** One's own, read again whenever another window or the agent changes them. */
function useOwn(on: boolean, ctx: Context, client: Client): { entries: GoalEntry[]; ready: boolean; problem: string | null; read(): void } {
  const [state, setState] = useState<{ ctx: Context; own: GoalEntry[] | null; problem: string | null } | null>(null), turn = useRef(0), k = key(ctx, KEPT);
  const read = useCallback(() => {
    const mine = ++turn.current;
    client.get<unknown>(k).then(readOwn).then(own => { if (mine === turn.current) setState({ ctx, own, problem: null }); },
      e => { if (mine === turn.current) setState(s => ({ ctx, own: s?.ctx === ctx ? s.own : null, problem: explain(e) })); });
  }, [client, ctx, k]);
  useEffect(() => {
    if (!on) return;
    read();
    const off = mini.on("storage.changed", (e: unknown) => { const c = e as { workspace?: string; key?: string } | null; if (c?.key === k && (!c.workspace || c.workspace === ctx.workspace)) read(); });
    const back = mini.on("visibility", v => { if (v) read(); });
    return () => { turn.current++; off(); back(); };
  }, [on, read, k, ctx.workspace]);
  const here = on && state?.ctx === ctx ? state : null;
  return { entries: here?.own ?? NO_ENTRIES, ready: !!here?.own, problem: here?.problem ?? null, read };
}
