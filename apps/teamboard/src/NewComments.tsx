// Comments that are new to this person on a team board: "2 new" on a card and in My tasks, and in an opened task the line
// above the first of them. How far they read is kept on this device (readMarks.ts) and nobody else is told.
//
// The number of comments comes with every task. Only when it grew are that task's comments read, once, to leave out what this
// person wrote themselves in Portal, on another device or through an agent.
import { createContext } from "preact";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { RefObject } from "preact";
import { Button, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import { whoAmI } from "./api";
import { bare } from "./core";
import type { Comment, Ctx, Task } from "./core";
import { viewStore } from "./viewStore";
import type { KvStore } from "./personal";
import type { BoardApi } from "./portal";
import { byOthers, firstMarks, firstNew, fitMarks, forgetMarks, markRead, marksKey, newAmong, parseMarks, readOf } from "./readMarks";
import type { Marks } from "./readMarks";
import "./newComments.css";

/** Tasks whose comments are read at the same time. */
const AT_ONCE = 2;
/** A task whose comments could not be read is tried again after this long. */
const AGAIN_MS = 60_000;
/** Two windows that write at the same moment: how often one of them starts over. */
const TRIES = 6;
/** Back in sight: what came meanwhile arrives within this time. */
const BACK_MS = 5000;
/** The parts above the comments load a moment later: the line is brought back into place for this long. */
const LAND_MS = 2000;

type Change = (m: Marks | null) => Marks | null;
interface Checked { total: number; others: number[] }

export interface NewComments {
  /** How many comments of a task are new to this person. */
  of(taskId: string): number;
  /** How many are read; null when this board is new to them; undefined while it is not known. */
  read(task: Pick<Task, "id" | "boardId">): number | null | undefined;
  /** These comments were drawn for this person. */
  looked(task: Pick<Task, "id" | "boardId">, comments: readonly Comment[]): void;
}
const NOTHING: NewComments = { of: () => 0, read: () => undefined, looked: () => {} };
export const NewBy = createContext<NewComments>(NOTHING);

export function useNewComments(p: {
  /** A team board, or My tasks. */
  on: boolean; store: KvStore; org: string | undefined; meId: string; tasks: readonly Task[];
  /** The board that `tasks` are all of. My tasks has a few of many boards: it starts no record and forgets no task. */
  boardId?: string | undefined; api: Pick<BoardApi, "comments">;
}): NewComments {
  const { store, org, meId, tasks, boardId } = p, on = p.on && !!meId;
  const [tick, setTick] = useState(0);
  const latest = useRef(p);
  latest.current = p;
  // Everything here belongs to one person and one store: another one starts empty.
  const kept = useMemo(() => {
    /** The records as stored: null for a board never seen here, missing while that is not known. */
    const stored = new Map<string, Marks | null>();
    /** What was read in this window and is on its way to the store, or could not be kept: it counts either way. */
    const ahead = new Map<string, Set<Change>>();
    const s = { live: false, asked: new Set<string>(), checked: new Map<string, Checked>(), failed: new Map<string, number>(), reading: new Set<string>(), all: undefined as { key: string; ids: ReadonlySet<string> } | undefined };
    const paint = () => { if (s.live) setTick((n) => n + 1); };
    const marks = (key: string): Marks | null | undefined => {
      const base = stored.get(key);
      return base === undefined ? undefined : [...(ahead.get(key) ?? [])].reduce<Marks | null>((m, change) => change(m), base);
    };
    const load = async (key: string) => {
      s.asked.add(key);
      try { stored.set(key, parseMarks(await store.get(key))); paint(); }
      catch { s.asked.delete(key); /* nothing is called new, and nothing is written over what could not be read */ }
    };
    /** Changes the record as it is stored now, so what another window read meanwhile stays read. */
    const write = async (key: string, change: Change) => {
      const now = marks(key);
      if (now === undefined || change(now) === now) return;
      const mine = ahead.get(key) ?? new Set();
      ahead.set(key, mine.add(change));
      paint();
      try {
        for (let i = 0; i < TRIES; i++) {
          // With what an earlier write could not keep: a mark on a record that was never stored means nothing by itself.
          const raw = await store.get(key), was = parseMarks(raw), batch = [...mine], next = batch.reduce<Marks | null>((m, each) => each(m), was);
          let done = next === was;
          if (!done && store.compareExchange) {
            try { done = await store.compareExchange(key, raw ?? undefined, next); }
            catch (e) { if ((e as { code?: unknown })?.code !== "unsupported") throw e; await store.set(key, next); done = true; }
          } else if (!done) { await store.set(key, next); done = true; }
          if (done) { stored.set(key, next); for (const each of batch) mine.delete(each); paint(); return; }
          mini.kv?.invalidate?.(key);
        }
      } catch { /* it holds until this window closes */ }
    };
    return Object.assign(s, { marks, load, write, paint });
  }, [store, org, meId]);
  useEffect(() => { kept.live = true; return () => { kept.live = false; }; }, [kept]);

  const keyOf = (t: Pick<Task, "boardId">) => marksKey(org, meId, t.boardId);
  const keys = on ? [...new Set([...(boardId ? [marksKey(org, meId, boardId)] : []), ...tasks.map(keyOf)])].sort().join("\n") : "";
  useEffect(() => {
    const mine = keys ? keys.split("\n") : [];
    for (const key of mine) if (!kept.asked.has(key)) void kept.load(key);
    if (!mine.length) return;
    // Another window of this person read something, or this one was away while it did.
    const offs = [
      mini.on("storage.changed", (e) => { const key = (e as { key?: unknown } | null)?.key; if (typeof key === "string" && mine.includes(key)) void kept.load(key); }),
      mini.on("visibility", (v) => { if (v) for (const key of mine) void kept.load(key); }),
    ];
    return () => { for (const off of offs) off(); };
  }, [keys, kept]);

  // The board itself: the first visit makes everything on it read, and tasks that are gone leave the record.
  useEffect(() => {
    if (!on || !boardId) return;
    const key = marksKey(org, meId, boardId), marks = kept.marks(key);
    if (marks === undefined) return;
    if (marks === null) { void kept.write(key, (m) => m ?? firstMarks(tasks)); return; }
    const here = new Set(tasks.map((t) => t.id)), before = kept.all?.key === key ? kept.all.ids : undefined;
    // Later on only what this window saw go: another one may already know a task that is not in this list yet.
    const gone = (before ? [...before] : Object.keys(marks.read)).filter((id) => !here.has(id));
    kept.all = { key, ids: here };
    if (gone.length) void kept.write(key, (m) => m && forgetMarks(m, gone));
  }, [on, boardId, tasks, tick, kept]);

  // The tasks whose number grew: whose words are they?
  useEffect(() => {
    if (!on || mini.visible === false) return;
    const next = tasks.filter((t) => {
      const read = readOf(kept.marks(keyOf(t)), t.id);
      return read !== undefined && t.commentCount > read && (kept.checked.get(t.id)?.total ?? 0) < t.commentCount &&
        !kept.reading.has(t.id) && Date.now() - (kept.failed.get(t.id) ?? 0) > AGAIN_MS;
    }).slice(0, AT_ONCE - kept.reading.size);
    for (const t of next) {
      kept.reading.add(t.id);
      latest.current.api.comments(t.id).then((rows) => {
        if (!Array.isArray(rows)) throw new Error("incomplete");
        found(t, rows);
      }).catch(() => { kept.failed.set(t.id, Date.now()); }).finally(() => { kept.reading.delete(t.id); kept.paint(); });
    }
  }, [on, tasks, tick, kept]);

  const found = (t: Pick<Task, "id" | "boardId">, rows: readonly Comment[], drawn = false) => {
    const was = kept.checked.get(t.id)?.total ?? -1;
    if (rows.length > was) { kept.checked.set(t.id, { total: rows.length, others: byOthers(rows, meId) }); kept.paint(); }
    const key = keyOf(t), read = readOf(kept.marks(key), t.id);
    // Only my own words since: they are read, and are not looked at again.
    if (drawn || (read !== undefined && firstNew(rows, meId, read) === null)) void kept.write(key, (m) => m && fitMarks(markRead(m, t.id, rows.length), latest.current.tasks));
  };

  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  return useMemo(() => !on ? NOTHING : {
    of(id) {
      const t = byId.get(id), seen = t && kept.checked.get(id), read = t && readOf(kept.marks(keyOf(t)), id);
      return seen && read !== undefined ? newAmong(seen.others, read) : 0;
    },
    read(t) { const m = kept.marks(keyOf(t)); return m === undefined ? undefined : readOf(m, t.id) ?? null; },
    looked: (t, rows) => found(t, rows, true),
  }, [on, byId, tick, kept]);
}

const NO_TASKS: readonly Task[] = [];
/** The same for My tasks: tasks of the boards of this workspace. What was read on another workspace's boards is not kept here. */
export function useNewCommentsMine(ctx: Ctx, tasks: readonly Task[] | null, api: Pick<BoardApi, "comments">): NewComments {
  const store = useMemo(() => viewStore(ctx.workspace), [ctx.workspace]);
  const [meId, setMe] = useState("");
  useEffect(() => { let live = true; setMe(""); whoAmI(ctx.account ?? "").then((u) => { if (live) setMe(u?.id ?? ""); }, () => { /* then no task is marked */ }); return () => { live = false; }; }, [ctx.account]);
  const mine = useMemo(() => tasks?.filter((t) => t.workspaceId === bare(ctx.workspace)) ?? NO_TASKS, [tasks, ctx.workspace]);
  return useNewComments({ on: !!tasks, store, org: ctx.org, meId, tasks: mine, api });
}

/** "2 new", beside the number of comments; `alone`, where no number stands, the sign for comments says what is new. */
export function NewMark({ taskId, by, alone }: { taskId: string; by?: NewComments; alone?: boolean }) {
  const around = useContext(NewBy), n = (by ?? around).of(taskId);
  return n ? <span class={`new-cm${alone ? " alone" : ""}`} title={`${n} ${n === 1 ? "comment" : "comments"} you have not read`}>{alone && <Icon name="chat" size={12} />}{n} new<span class="sr-only"> {n === 1 ? "comment" : "comments"}</span></span> : null;
}

/** The line above the first new comment. */
export const NewLine = () => <li class="cm-line" tabIndex={-1}>New since you looked</li>;

/** At the top of the sheet when a card there kept it from going to the new comments: they are not missed under the fold. */
export function NewBelow({ line }: { line: NewLineState }) {
  return line.below ? <div><Button size="sm" kind="ghost" icon="chat" onClick={line.go}>{line.count} new {line.count === 1 ? "comment" : "comments"}</Button></div> : null;
}
export interface NewLineState {
  /** The comment the line stands above. */
  at: string | null;
  count: number;
  /** The sheet stayed at its top. */
  below: boolean; go: () => void;
}

/**
 * In an opened task: which comment the line stands above, and that what is drawn is read. The first time it also brings the line
 * into sight, without the keyboard, unless a card at the top of the sheet asks for something or the person is already at work.
 */
export function useNewLine({ reads = NOTHING, task, comments, meId, end, busy }: {
  reads: NewComments | undefined; task: Task; comments: Comment[] | null; meId: string; end: RefObject<HTMLElement>; busy: () => boolean;
}): NewLineState {
  const [{ at, count }, setAt] = useState<{ at: string | null; count: number }>({ at: null, count: 0 });
  const [below, setBelow] = useState(false);
  const [back, setBack] = useState(0);
  // Until when a new comment gets the line: the first look, and a moment after coming back to the open task.
  const until = useRef(Infinity), landed = useRef(false);
  useEffect(() => mini.onActive?.((active) => { if (active) { if (until.current !== Infinity) until.current = Date.now() + BACK_MS; setBack((n) => n + 1); } }), []);
  useLayoutEffect(() => {
    const read = reads.read(task);
    if (!comments || read === undefined || mini.visible === false) return;
    if (Date.now() <= until.current) {
      const first = read === null ? null : firstNew(comments, meId, read);
      if (first) { setAt({ at: first, count: newAmong(byOthers(comments, meId), read ?? 0) }); until.current = 0; } else if (until.current === Infinity) until.current = 0;
      if (!first) landed.current = true; // a line that comes later stands there, and moves nothing
    }
    if (read === null || read < comments.length) reads.looked(task, comments);
  }, [reads, task.id, task.boardId, comments, meId, back]);

  const parts = () => { const sheet = end.current?.closest<HTMLElement>(".mini-sheet > .db"); return { sheet, line: sheet?.querySelector<HTMLElement>(".cm-line") }; };
  const bring = (sheet: HTMLElement, line: HTMLElement) => { sheet.scrollTop += line.getBoundingClientRect().top - sheet.getBoundingClientRect().top - 12; };
  useLayoutEffect(() => {
    const { sheet, line } = parts();
    if (!at || landed.current || !sheet || !line) return;
    landed.current = true;
    if (sheet.querySelector(ASKS)) { setBelow(true); return; }
    if (sheet.scrollTop > 0 || busy()) return;
    const land = () => {
      const from = sheet.getBoundingClientRect(), to = line.getBoundingClientRect();
      // Already in sight with the start of its comment.
      if (sheet.scrollTop === 0 && to.bottom + 2 * to.height <= from.bottom) return;
      bring(sheet, line);
    };
    land();
    const body = sheet.firstElementChild;
    if (!body || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(land), stop = () => { ro.disconnect(); clearTimeout(timer); for (const e of MINE) sheet.removeEventListener(e, stop); };
    const timer = setTimeout(stop, LAND_MS);
    ro.observe(body);
    for (const e of MINE) sheet.addEventListener(e, stop, { passive: true });
    return stop;
  }, [at]);
  return { at, count, below, go: () => { const { sheet, line } = parts(); if (sheet && line) { bring(sheet, line); line.focus({ preventScroll: true }); } } };
}
/** What the sheet opens with when it is there: a hand-over, what was done or what to look at, and an approval to decide. */
const ASKS = ".ho-card, .done-note, .ap-acts";
/** The person moves or types: the sheet stays where they put it. */
const MINE = ["wheel", "pointerdown", "touchstart", "keydown"] as const;
