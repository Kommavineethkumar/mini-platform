// The project's shared list of open blockers, kept open while Check-ins shows a shared project. See openBlockers.ts.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useCollabRoom } from "@mini/kit";
import { COLLAB_LIMITS } from "@mini/types";
import type { Context, Update } from "./core";
import { clearedId, helpId, openBlockers, outdated, ROOM, wayProblem, type OpenBlocker, type WayEntry, type WayList, type WayValue } from "./openBlockers";
import { nameToKeep } from "./replies";
import type { Client } from "./service";
import { useNames, useRoom, whyNot, type Room, type RoomSpec } from "./useRoom";

const WAY: RoomSpec = { name: ROOM, validate: wayProblem, failed: "What is in the way could not be opened." };
const FULL = "This project’s list holds as much as it can right now.";
const LOST = "Something you pressed while offline could not be saved. The list shows what the project has.";
const NONE: WayList = { open: [], cleared: new Set() }, NO_ENTRIES: WayEntry[] = [];
const codeOf = (e: unknown): string => String((e as { collabCode?: unknown } | null)?.collabCode ?? "");

/** Null once it is on its way, else why it is not. */
type Went = Promise<string | null>;
export interface Way extends WayList {
  /** The room can be read, so what is cleared is known. */
  ready: boolean; canWrite: boolean; offline: boolean;
  /** What the list goes by, and what the project calls someone. */
  entries: readonly WayEntry[]; nameOf(id: string): string | undefined;
  /** What everyone who sees it is in: "Launch", or "this project". */
  place: string;
  /** The room did not open, and there are blockers it is needed for. */
  problem: string | null; retry(): void;
  help(b: OpenBlocker, on: boolean): Went;
  clear(b: OpenBlocker): Went;
  /** Takes back that it was cleared. */
  reopen(b: OpenBlocker): Went;
  /** What was pressed offline and then refused, once Mini was back online. */
  lost: string | null;
}

export function useOpenBlockers({ on, ctx, client, feed }: { on: boolean; ctx: Context; client: Client; feed: Update[] | null }): Way {
  const { room, problem, retry } = useRoom<WayValue>(on, ctx, WAY);
  const state = useCollabRoom<WayValue, never>(room);
  const same = !!room && state.room === room, entries = same ? state.entries as WayEntry[] : NO_ENTRIES;
  const self = room?.scope.self, me = self?.id ?? "me";
  const names = useNames(ctx, client, feed, entries.filter(e => e.value.kind === "help").map(e => e.by), self);
  const minute = Math.floor(Date.now() / 60_000);
  const list = useMemo(() => on && feed ? openBlockers(feed, entries, me, id => names.get(id), Date.now()) : NONE, [on, feed, entries, me, names, minute]);

  const ready = same && state.status !== "loading" && state.status !== "access-removed" && room.capabilities.canRead;
  const canWrite = !!room && !state.readOnly && state.status !== "access-removed" && state.status !== "closed";

  /** Writes whose own answer is still awaited, how many for each entry: they say themselves what went wrong. */
  const awaited = useRef(new Map<string, number>());
  const [lost, setLost] = useState<{ room: Room<WayValue>; text: string } | null>(null);
  useEffect(() => {
    if (!room) return;
    /** Another window of this person's may have said the same in the meantime. Then nothing is lost. */
    const gone = (id: string, wanted: boolean) => { if (!awaited.current.has(id) && !!room.get(id) !== wanted) setLost({ room, text: LOST }); };
    const offs = [
      room.subscribe("conflict", e => gone(e.id, e.mine !== undefined)),
      room.subscribe("unsent", e => {
        for (const w of e.writes) if (w.op !== "arr") gone(w.id, w.op === "set");
        if (e.writes.length) void room.discardUnsent(e.writes).catch(() => {});
      }),
    ];
    return () => { for (const off of offs) off(); };
  }, [room]);

  // Once for each reading of the check-ins, since they say what the list still goes by.
  const tidied = useRef<{ room: Room<WayValue>; feed: Update[] } | null>(null);
  useEffect(() => {
    if (!room || !same || !canWrite || state.status !== "live" || !feed?.length || (tidied.current?.room === room && tidied.current.feed === feed)) return;
    tidied.current = { room, feed };
    const old = outdated(entries, me, list, Date.now(), COLLAB_LIMITS.roomEntries);
    if (old.length) void room.batch(old.map(o => ({ op: "del" as const, id: o.id, ifSeq: o.seq }))).catch(() => { /* tried again with the next reading */ });
  }, [room, same, canWrite, state.status, feed, entries, me, list]);

  /**
   * Makes the entry be there with this value, or be gone. It says what is wanted and not "the other way round", and the room shows
   * it at once and sends in order, so a second press while the first is on its way is neither lost nor turned about.
   */
  const put = async (id: string, value: WayValue | null, what: string): Went => {
    if (!room) return `${what} The list is not open.`;
    setLost(null);
    awaited.current.set(id, (awaited.current.get(id) ?? 0) + 1);
    try {
      if (value) await room.update(id, value);
      else if (room.get(id)) await room.remove(id);
      return null;
    } catch (e) {
      // My other window was first and wanted the same.
      const now = room.get(id);
      return codeOf(e) === "collab_conflict" && (value ? now?.by === me : !now) ? null : whyNot(e, what, FULL, "It changed in the same moment. Try again.");
    } finally {
      const left = (awaited.current.get(id) ?? 1) - 1;
      if (left) awaited.current.set(id, left); else awaited.current.delete(id);
    }
  };
  const about = (b: OpenBlocker, kind: WayValue["kind"]): WayValue => ({ kind, who: b.who, words: b.words, name: nameToKeep(self?.name) });
  return {
    ...list, entries, nameOf: id => names.get(id), ready, canWrite, offline: state.status === "offline",
    place: room?.scope.label.project || "this project",
    problem: list.open.length ? problem : null, retry,
    help: (b, yes) => put(helpId(b.key, me), yes ? about(b, "help") : null, yes ? "The others were not told that you can help." : "You are still down as helping."),
    clear: b => put(clearedId(b.key), about(b, "cleared"), "It is still on the list."),
    reopen: b => put(clearedId(b.key), null, "It was not put back on the list."),
    lost: lost && lost.room === room ? lost.text : null,
  };
}
