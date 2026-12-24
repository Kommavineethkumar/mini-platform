// The project's shared room of replies, kept open while Check-ins shows a shared project. See replies.ts for what is in it.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini, type CollabRoom, type MiniCollab } from "@mini/sdk";
import { useCollabRoom } from "@mini/kit";
import { COLLAB_LIMITS } from "@mini/types";
import { authorId } from "./checkinBody";
import { makeTask, type Outcome } from "./blockerTask";
import { doneTask, explain, type Context, type Update } from "./core";
import { dateWords } from "./days";
import { board, key, projectPeople, type Client } from "./service";
import { abandoned, MAKING_MS, nameToKeep, newReplyKey, outdated, readSeen, ROOM, seenTo, talkProblem, taskInput, threads, withSeen, type Blocker, type Reply, type ReplyValue, type Seen, type TalkEntry, type TalkValue, type Thread } from "./replies";

type Room = CollabRoom<TalkValue, never>;
export const MAKE_TASK = "teamboard.task.create.v1";
/** Shorter than the time a blocker stays taken, so a task that waits for an approval is given up before someone else may start. */
const CREATE_MS = MAKING_MS - 30_000;
const NOBODY: Thread = { replies: [], tasks: [] };

export interface Talk {
  /** The room is open and this person may read it. */
  ready: boolean;
  /** Viewers read and cannot write. */
  canWrite: boolean; offline: boolean; full: boolean;
  project: string;
  /** The room did not open. The check-ins do not need it. */
  problem: string | null; retry(): void;
  thread(on: string): Thread;
  /** Up to when this check-in's replies were read here; undefined until that is known, and then nothing is called new. */
  seenTo(on: string): number | undefined;
  see(on: string, to: number): void;
  draft(on: string): string;
  setDraft(on: string, text: string): void;
  /** Null once it is on its way, else why it is not. The words go back to the draft then. */
  send(on: string, text: string): Promise<string | null>;
  remove(id: string): Promise<{ undo: ReplyValue } | { why: string }>;
  putBack(id: string, value: ReplyValue): Promise<string | null>;
  makeTask(u: Update, blocker: Blocker): Promise<Outcome>;
  /** Words that could not be sent after all, once Mini was back online. They are in that check-in's draft again. */
  returned: { on: string } | null;
}

const collab = (): MiniCollab | undefined => { try { return (mini as { collab?: MiniCollab }).collab; } catch { return undefined; } };
const codeOf = (e: unknown): string => String((e as { collabCode?: unknown } | null)?.collabCode ?? "");
export const FULL = `This project holds as many replies as it can (${COLLAB_LIMITS.roomEntries}). Deleting some of your own makes room.`;
const why = (e: unknown, what: string): string => {
  const code = codeOf(e);
  if (code === "collab_too_large") return FULL;
  if (code === "collab_forbidden") return `${what} Your access to this project is view only.`;
  if (code === "collab_closed") return `${what} You have left this project.`;
  return `${what} ${explain(e)}`;
};

/** The project's room, opened again when the shell names another project or account. Null while there is none. */
function useRoom(on: boolean, ctx: Context): { room: Room | null; problem: string | null; retry(): void } {
  const [state, setState] = useState<{ ctx: Context; room: Room | null; problem: string | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const c = collab();
    if (!on || !c) return;
    let live = true, opened: Room | null = null, opening = 0;
    // The shell tells the context and the scope apart. Only the room of the very project the check-ins are from will do.
    const here = () => { const s = c.scope(); return s.kind === "project" && s.projectId === ctx.project && s.workspaceId === ctx.workspace && s.account === ctx.account ? s : null; };
    const open = async () => {
      const turn = ++opening;
      opened?.close();
      opened = null;
      setState(null);
      if (!here()) return;
      try {
        const room = await c.room<TalkValue, never>(ROOM, { scope: "team", validate: talkProblem, presenceMs: 0, notifySetConfirmation: true });
        if (!live || turn !== opening || room.scope.key !== here()?.key) { room.close(); return; }
        opened = room;
        setState({ ctx, room, problem: null });
      } catch (e) {
        if (live && turn === opening) setState({ ctx, room: null, problem: `Replies could not be opened. ${explain(e)}` });
      }
    };
    void open();
    const off = c.onScope(s => { if (!opened || opened.status === "closed" || opened.scope.key !== s.key || opened.scope.self?.id !== s.self?.id) void open(); });
    return () => { live = false; off(); opened?.close(); };
  }, [on, ctx, attempt]);
  const mine = on && state?.ctx === ctx ? state : null;
  return { room: mine?.room ?? null, problem: mine?.problem ?? null, retry: () => setAttempt(n => n + 1) };
}

/** What to call the people who wrote: the project's people and the check-ins' authors by id. The people are asked for only when someone is missing. */
function useNames(ctx: Context, client: Client, feed: readonly Update[] | null, entries: readonly TalkEntry[], self: { id: string; name: string } | undefined) {
  const [people, setPeople] = useState<{ ctx: Context; names: Map<string, string> } | null>(null);
  const asked = useRef(new Set<string>()), here = useRef(ctx);
  here.current = ctx;
  useEffect(() => { asked.current = new Set(); }, [ctx]);
  const names = useMemo(() => {
    const all = new Map<string, string>();
    for (const u of feed ?? []) { const id = authorId(u); if (id && u.author?.name.trim() && !all.has(id)) all.set(id, u.author.name.trim()); }
    if (people?.ctx === ctx) for (const [id, name] of people.names) all.set(id, name);
    if (self?.name) all.set(self.id, self.name);
    return all;
  }, [ctx, feed, people, self?.id, self?.name]);
  const missing = entries.map(e => e.by).filter(id => id && !names.has(id) && !asked.current.has(id));
  const who = [...new Set(missing)].sort().join(" ");
  useEffect(() => {
    if (!who) return;
    for (const id of who.split(" ")) asked.current.add(id);
    projectPeople(client, ctx).then(list => { if (here.current === ctx && list) setPeople({ ctx, names: new Map(list.map(p => [p.id, p.name])) }); }, () => { /* the names in the entries do */ });
  }, [who, client, ctx]);
  return names;
}

export function useTalk({ on, ctx, client, feed }: { on: boolean; ctx: Context; client: Client; feed: Update[] | null }): Talk {
  const { room, problem, retry } = useRoom(on, ctx);
  const state = useCollabRoom<TalkValue, never>(room);
  const entries = state.room === room ? state.entries as TalkEntry[] : [];
  const self = room?.scope.self, me = self?.id ?? "me";
  const names = useNames(ctx, client, feed, entries, self);
  const [, tick] = useState(0), redraw = useCallback(() => tick(n => n + 1), []);
  const now = Date.now();
  const byCheckin = useMemo(() => threads(entries, me, id => names.get(id), Date.now()), [entries, me, names, Math.floor(now / 1000)]);

  // A place someone took and never finished is offered again when its time is up.
  const next = Math.min(...entries.filter(e => e.value.kind === "task" && e.value.state === "making" && !abandoned(e, now)).map(e => e.at + MAKING_MS));
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(redraw, Math.min(Math.max(next - Date.now(), 0), MAKING_MS) + 1000);
    return () => clearTimeout(timer);
  }, [next, redraw]);

  // What was read is remembered on this device, for each person and project.
  const kv = (mini as Partial<typeof mini>).kv, seenKey = room && self ? key(ctx, `replies-seen:${encodeURIComponent(self.id)}`) : "";
  const [seen, setSeen] = useState<{ key: string; value: Seen } | null>(null);
  const latest = useRef(seen);
  const keepSeen = (value: Seen) => { latest.current = { key: seenKey, value }; setSeen(latest.current); };
  useEffect(() => {
    if (!seenKey) return;
    let live = true;
    const read = () => {
      const saved = kv ? kv.get<unknown>(seenKey, ctx.workspace) : Promise.resolve(null);
      void saved.catch(() => null).then(v => {
        if (!live) return;
        const value = readSeen(v, Date.now()), had = latest.current?.key === seenKey ? latest.current.value : null;
        const merged = had ? Object.entries(value.at).reduce((s, [id, t]) => withSeen(s, value, id, t), had) : value;
        keepSeen(merged);
        // The first look starts the count, so what comes later is new however long it waits.
        if (!v && !had) void kv?.set(seenKey, merged, ctx.workspace).catch(() => { /* asked again next time */ });
      });
    };
    read();
    // Another window of this person's may have read some since.
    const off = mini.on("visibility", v => { if (v) read(); });
    return () => { live = false; off(); };
  }, [seenKey, kv, ctx.workspace]);
  const known = seen?.key === seenKey ? seen.value : null;

  const drafts = useRef(new Map<string, string>());
  const [returned, setReturned] = useState<{ room: Room; on: string } | null>(null);
  const at = (checkin: string) => `${room?.scope.key ?? ""}\n${me}\n${checkin}`;
  const setDraft = (checkin: string, text: string) => { if (text) drafts.current.set(at(checkin), text); else { drafts.current.delete(at(checkin)); setReturned(r => r?.on === checkin ? null : r); } redraw(); };
  /** The words that did not go, before any typed since. */
  const giveBack = (place: string, text: string) => {
    const typed = drafts.current.get(place) ?? "";
    drafts.current.set(place, typed.trim() ? `${text}\n${typed}` : text);
    redraw();
  };
  /** Writes whose own answer is still awaited: they say themselves what went wrong. */
  const awaited = useRef(new Set<string>());
  useEffect(() => {
    if (!room) return;
    const lost = (id: string, value: unknown) => {
      if (awaited.current.has(id) || talkProblem(id, value) || (value as TalkValue).kind !== "reply") return;
      const v = value as ReplyValue;
      giveBack(`${room.scope.key}\n${me}\n${v.on}`, v.text);
      setReturned({ room, on: v.on });
    };
    const offs = [
      // A reply written offline that the Portal then refused.
      room.subscribe("conflict", e => lost(e.id, e.mine)),
      room.subscribe("unsent", e => {
        const mine = e.writes.filter(w => w.op === "set" && w.id.startsWith("r:"));
        for (const w of mine) lost(w.id, w.value);
        if (e.writes.length) void room.discardUnsent(e.writes).catch(() => {});
      }),
    ];
    return () => { for (const off of offs) off(); };
  }, [room, me]);

  const write = async (id: string, value: ReplyValue, what: string): Promise<string | null> => {
    if (!room) return `${what} Replies are not open.`;
    awaited.current.add(id);
    try { await room.update(id, value, { ifSeq: 0 }); return null; }
    catch (e) { return why(e, what); }
    finally { awaited.current.delete(id); }
  };

  // Room is made by letting go of my own replies under check-ins that are no longer listed. Once for each reading of the list.
  const canWrite = !!room && !state.readOnly && state.status !== "access-removed" && state.status !== "closed";
  const tidied = useRef<{ room: Room; feed: Update[] } | null>(null);
  useEffect(() => {
    if (!room || !canWrite || state.status !== "live" || !feed?.length || (tidied.current?.room === room && tidied.current.feed === feed)) return;
    tidied.current = { room, feed };
    const old = outdated(entries, me, feed, Date.now(), COLLAB_LIMITS.roomEntries);
    if (old.length) void room.batch(old.map(id => ({ op: "del" as const, id }))).catch(() => { /* tried again with the next reading */ });
  }, [room, canWrite, state.status, feed, entries, me]);

  const place = useRef({ ctx, room });
  place.current = { ctx, room };
  return {
    ready: !!room && state.room === room && state.status !== "loading" && state.status !== "access-removed" && room.capabilities.canRead,
    canWrite, offline: state.status === "offline", full: entries.length >= COLLAB_LIMITS.roomEntries,
    project: room?.scope.label.project ?? "",
    problem, retry,
    thread: checkin => byCheckin.get(checkin) ?? NOBODY,
    seenTo: checkin => known ? seenTo(known, checkin) : undefined,
    see: (checkin, to) => {
      const had = latest.current;
      if (had?.key !== seenKey || !seenKey || to <= seenTo(had.value, checkin)) return;
      const value = withSeen(had.value, had.value, checkin, to);
      keepSeen(value);
      if (!kv) return;
      // What another window wrote in between is kept.
      void kv.get<unknown>(seenKey, ctx.workspace).then(saved => kv.set(seenKey, withSeen(value, saved ? readSeen(saved, Date.now()) : value, checkin, to), ctx.workspace)).catch(() => { /* new again next time */ });
    },
    draft: checkin => drafts.current.get(at(checkin)) ?? "",
    setDraft,
    send: async (checkin, text) => {
      if (entries.length >= COLLAB_LIMITS.roomEntries) return FULL;
      const words = text.trim(), from = at(checkin);
      setDraft(checkin, "");
      const failed = await write(newReplyKey(), { kind: "reply", on: checkin, text: words, name: nameToKeep(self?.name) }, "Your reply was not sent.");
      if (failed) giveBack(from, text);
      return failed;
    },
    remove: async id => {
      const entry = room?.get(id);
      if (!room || entry?.value.kind !== "reply" || entry.by !== me) return { why: "This reply is no longer here." };
      try { await room.remove(id); }
      catch (e) { return { why: why(e, "Your reply was not deleted.") }; }
      return { undo: { ...entry.value, at: Math.min(entry.value.at ?? entry.at, entry.at) } };
    },
    putBack: (id, value) => write(id, value, "Your reply was not put back."),
    makeTask: (u, blocker) => {
      if (!room) return Promise.resolve({ is: "gone" });
      const who = u.author?.name.trim() ?? "";
      const context = { workspace: ctx.workspace, ...(ctx.account ? { account: ctx.account } : {}), ...(ctx.org ? { org: ctx.org } : {}), ...(ctx.project ? { project: ctx.project } : {}) };
      return makeTask({
        room: room as Parameters<typeof makeTask>[0]["room"], blocker, on: u.id, name: nameToKeep(self?.name),
        input: taskInput(blocker, who, dateWords(u.createdAt, Date.now(), true)),
        offered: async () => {
          const list = await mini.cap<{ actions?: { id?: string }[] } | null>("actions.invoke", "list", {});
          return !Array.isArray(list?.actions) || list.actions.some(a => a.id === MAKE_TASK);
        },
        open: async () => { const b = await board(client, ctx); return b.tasks.filter(t => !doneTask(t, b.doneColumn)); },
        // Named here, so a switch of project in between cannot send the task to another board.
        create: input => mini.call(MAKE_TASK, input, { context, timeoutMs: CREATE_MS }),
        current: () => place.current.ctx === ctx && place.current.room === room,
      });
    },
    returned: returned && returned.room === room ? { on: returned.on } : null,
  };
}

/** The newest time in these replies, to remember them as read. */
export const readTo = (replies: readonly Reply[]): number => replies.reduce((t, r) => (r.waiting ? t : Math.max(t, r.sent)), 0);
