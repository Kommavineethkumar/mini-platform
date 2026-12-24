// The project's shared release checklist, for the milestone shown. See signoffs.ts for what is in the room.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useCollabRoom } from "@mini/kit";
import { COLLAB_LIMITS } from "@mini/types";
import type { Context, Signoff, Update } from "./core";
import { nameToKeep } from "./replies";
import type { Client } from "./service";
import { asSignoffs, checklistOf, LINE_MAX, newLineKey, notShared, oneLine, outdated, ROOM, saidKey, signProblem, WHY_MAX, type Line, type LineValue, type Removed, type SaidValue, type SignEntry, type SignValue } from "./signoffs";
import { collab, useNames, useRoom, whyNot, type Room, type RoomSpec } from "./useRoom";

const CHECKLIST: RoomSpec = { name: ROOM, validate: signProblem, failed: "The shared checklist could not be opened." };
/** After this long without an answer the page says so, and offers to try again. */
const SLOW_MS = 10_000;
const FULL = "The project’s checklists hold as much as they can. Remove lines that are no longer needed to make room.";
const CHANGED = "Someone changed this line first. Read it again, then try once more.";
const why = (e: unknown, what: string): string => whyNot(e, what, FULL, CHANGED);
const GONE = "This line is no longer on the checklist.";

/** Null once it is on its way, else why it is not. */
type Went = Promise<string | null>;
export interface SharedSigns {
  /** The room is still being opened or read. */
  opening: boolean;
  /** The checklist can be read, perhaps from this device's copy. */
  ready: boolean;
  /** It is the checklist as the project has it now, so readiness may go by it. */
  known: boolean;
  canWrite: boolean; offline: boolean;
  /** Something written here is not with the Portal yet. */
  saving: boolean;
  /** What everyone who sees it is in: "Launch", or "this project". */
  place: string;
  problem: string | null; retry(): void;
  lines: Line[]; removed: Removed[]; signoffs: Signoff[];
  add(title: string): Went;
  /** Puts these lines on the shared list, those it does not have yet. */
  share(titles: readonly string[]): Went;
  /** `seq`: the line as it was when the person began to change it. */
  rename(line: Pick<Line, "id" | "seq">, title: string): Went;
  remove(line: Pick<Line, "id" | "seq">): Went;
  putBack(line: string): Went;
  say(line: Line, say: SaidValue["say"], reason?: string): Went;
  takeBack(line: Line): Went;
  /** What was written offline and then refused, once Mini was back online. */
  lost: string | null; forget(): void;
}

export const canShareSignoffs = (): boolean => !!collab();

/** `milestones`: those that are open, once they are read. `giveBack`: words of a line that could not be added after all. */
export function useSignoffs({ on, ctx, client, feed, milestone, milestones, giveBack }: {
  on: boolean; ctx: Context; client: Client; feed: Update[] | null; milestone: string; milestones: readonly string[] | null; giveBack(milestone: string, title: string): void;
}): SharedSigns {
  const { room, problem, retry } = useRoom<SignValue>(on, ctx, CHECKLIST);
  const state = useCollabRoom<SignValue, never>(room);
  const entries = state.room === room ? state.entries as SignEntry[] : [];
  const self = room?.scope.self, me = self?.id ?? "me";
  const names = useNames(ctx, client, feed, entries.filter(e => e.value.on === milestone).map(e => e.by), self);
  const minute = Math.floor(Date.now() / 60_000);
  const { lines, removed } = useMemo(() => checklistOf(entries, milestone, me, id => names.get(id), Date.now()), [entries, milestone, me, names, minute]);
  const signoffs = useMemo(() => asSignoffs(lines), [lines]);

  const [slow, setSlow] = useState(false);
  const waits = on && !problem && (!room || state.status === "loading");
  useEffect(() => {
    setSlow(false);
    if (!waits) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [waits, ctx]);

  /** Writes whose own answer is still awaited: they say themselves what went wrong. */
  const awaited = useRef(new Set<string>());
  const [lost, setLost] = useState<{ room: Room<SignValue>; text: string } | null>(null);
  const back = useRef(giveBack);
  back.current = giveBack;
  useEffect(() => {
    if (!room) return;
    const gone = (id: string, op: "set" | "del", value: unknown) => {
      if (awaited.current.has(id)) return;
      const v = op === "set" && !signProblem(id, value) ? value as SignValue : null;
      const now = room.get(id)?.value, line = room.get(id.startsWith("s:") ? id.slice(2, id.lastIndexOf("~")) : id)?.value;
      const title = v?.kind === "line" ? v.title : v?.kind === "said" ? v.words : line?.kind === "line" ? line.title : "";
      if (v?.kind === "line" && !now && !v.gone) back.current(v.on, v.title);
      setLost({ room, text: `${id.startsWith("s:") ? "Your sign-off" : "Your change"}${title ? ` on “${title}”` : ""} was made offline and could not be saved. The list shows what the project has.` });
    };
    const offs = [
      room.subscribe("conflict", e => gone(e.id, e.mine === undefined ? "del" : "set", e.mine)),
      room.subscribe("unsent", e => {
        for (const w of e.writes) if (w.op !== "arr") gone(w.id, w.op, w.value);
        if (e.writes.length) void room.discardUnsent(e.writes).catch(() => {});
      }),
    ];
    return () => { for (const off of offs) off(); };
  }, [room]);

  const canWrite = !!room && !state.readOnly && state.status !== "access-removed" && state.status !== "closed";
  const tidied = useRef<Room<SignValue> | null>(null);
  useEffect(() => {
    if (!room || !canWrite || state.status !== "live" || state.room !== room || !milestones || tidied.current === room) return;
    tidied.current = room;
    const old = outdated(entries, me, milestones, Date.now(), COLLAB_LIMITS.roomEntries);
    if (old.length) void room.batch(old.map(o => ({ op: "del" as const, id: o.id, ifSeq: o.seq }))).catch(() => { /* tried again the next time it is opened */ });
  }, [room, canWrite, state.status, state.room, milestones, entries, me]);

  const write = async (ids: string[], what: string, act: (r: Room<SignValue>) => Promise<unknown>): Went => {
    if (!room) return `${what} The shared checklist is not open.`;
    setLost(null);
    for (const id of ids) awaited.current.add(id);
    try { await act(room); return null; }
    catch (e) { return why(e, what); }
    finally { for (const id of ids) awaited.current.delete(id); }
  };
  const name = nameToKeep(self?.name);
  const lineNow = (id: string): LineValue | null => { const v = room?.get(id)?.value; return v?.kind === "line" ? v : null; };
  const tooLong = (s: string): string | null => { const over = s.replace(/\s+/g, " ").trim().length - LINE_MAX; return over > 0 ? `Shorten it by ${over} ${over === 1 ? "character" : "characters"} to add it.` : null; };
  const twice = (title: string, but?: string): string | null => lines.some(l => l.id !== but && oneLine(l.title).toLowerCase() === title.toLowerCase()) ? `“${title}” is already on the checklist.` : null;
  const addAll = async (titles: readonly string[], what: string): Went => {
    if (entries.length + titles.length > COLLAB_LIMITS.roomEntries) return FULL;
    const now = Date.now(), ops = titles.map((title, i) => ({ op: "set" as const, id: newLineKey(milestone, now + i), value: { kind: "line" as const, on: milestone, title, name }, ifSeq: 0 }));
    return write(ops.map(o => o.id), what, r => r.batch(ops));
  };
  const change = (line: Pick<Line, "id" | "seq">, what: string, make: (v: LineValue) => LineValue): Went => {
    const v = lineNow(line.id), waiting = room?.get(line.id)?.pending;
    if (!v) return Promise.resolve(`${what} ${GONE}`);
    return write([line.id], what, r => r.update(line.id, make(v), waiting ? {} : { ifSeq: line.seq }));
  };

  const ready = !!room && state.room === room && state.status !== "loading" && state.status !== "access-removed" && room.capabilities.canRead;
  const label = room?.scope.label;
  return {
    opening: waits && !slow, ready, known: ready && state.status === "live", canWrite, offline: state.status === "offline",
    saving: entries.some(e => e.pending),
    place: (ctx.project ? label?.project : label?.workspace) || (ctx.project ? "this project" : "this workspace"),
    problem: problem ?? (state.status === "access-removed" ? "You no longer have access to this project’s checklist." : waits && slow ? "The shared checklist is taking longer than usual to open." : null),
    retry, lines, removed, signoffs,
    add: async title => {
      const words = oneLine(title);
      return tooLong(title) ?? twice(words) ?? addAll([words], `“${words}” was not added.`);
    },
    share: titles => {
      const left = notShared(titles.map(title => ({ title })), lines);
      return left.length ? addAll(left, "Your checklist was not shared.") : Promise.resolve(null);
    },
    rename: async (line, title) => {
      const words = oneLine(title);
      return tooLong(title) ?? twice(words, line.id) ?? change(line, "The words were not changed.", v => ({ ...v, title: words, name }));
    },
    remove: line => change(line, "The line was not removed.", v => ({ ...v, name, gone: true })),
    putBack: id => {
      const seq = room?.get(id)?.seq ?? 0;
      return change({ id, seq }, "The line was not put back.", ({ gone: _, ...v }) => ({ ...v, name }));
    },
    say: async (line, say, reason) => {
      const now = lineNow(line.id), said = oneLine(reason ?? "", WHY_MAX);
      if (!now || now.gone) return GONE;
      const id = saidKey(line.id, me);
      // The words it was given for are those that were on the page, whatever someone changes them to in the same moment.
      return write([id], "Your sign-off was not saved.", r => r.update(id, { kind: "said", on: milestone, line: line.id, words: oneLine(line.title), name, say, ...(say === "not_ready" && said ? { why: said } : {}) }));
    },
    takeBack: line => {
      const id = saidKey(line.id, me);
      return room?.get(id) ? write([id], "Your sign-off was not taken back.", r => r.remove(id)) : Promise.resolve(null);
    },
    lost: lost && lost.room === room ? lost.text : null, forget: () => setLost(null),
  };
}
