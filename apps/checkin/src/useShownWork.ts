// What is shown with the check-ins here: a project's shared room, kept open while Check-ins shows the project, or one's own things on
// this device. See workShown.ts for what may be in them.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { useCollabRoom } from "@mini/kit";
import { COLLAB_LIMITS } from "@mini/types";
import { parseItemLink } from "@mini/types/itemLink";
import { explain, type Context, type Update } from "./core";
import { ONLY_ME, writerOf } from "./highlights";
import { nameToKeep } from "./replies";
import { keep, key, type Client } from "./service";
import { isHere, leftBehind, noRoom, OWN_BYTES, ownEntries, readOwnShown, ROOM, shownFor, shownId, shownProblem, shownWith, type LineOf, type OwnShown, type Shown, type ShownEntry, type ShownValue, type Thing } from "./workShown";
import { useRoom, whyNot, type RoomSpec } from "./useRoom";

const SPEC: RoomSpec = { name: ROOM, validate: shownProblem, failed: "What is shown with the check-ins could not be opened." };
const FULL = "This project holds as much shown work as it can. Taking off some of your older pictures makes room.";
const FULL_HERE = "There is no more room for pictures here. Take one off an older check-in first.";
const NONE: ShownEntry[] = [], NOTHING: Shown[] = [];

export interface ShownWork {
  shared: boolean; ctx: Context; /** Whose things these are; empty until it is known. */ me: string; canWrite: boolean;
  ready: boolean; offline: boolean; problem: string | null; retry(): void;
  /** Whether this is the person's own check-in, which they can put things with. */
  mayAdd(u: Update): boolean;
  /** What is shown with a check-in, and with one line of it that is told of elsewhere. */
  of(u: Update): readonly Shown[]; line(l: { on: string; words: string; who: string }): readonly Shown[];
  entries: readonly ShownEntry[];
  /** Null once it is on its way, else why not. */
  add(u: Update, line: LineOf | null, thing: Thing): Promise<string | null>;
  /** Takes one off. The answer puts it back as it was. */
  remove(id: string): Promise<{ back(): Promise<string | null> } | { why: string }>;
  /** Something added offline that could not be saved after all. */
  lost: string | null;
}

export function useShownWork({ on, ctx, client, feed }: { /** A project is shown, so they are everyone's. */ on: boolean; ctx: Context; client: Client; feed: Update[] | null }): ShownWork {
  const { room, problem, retry } = useRoom<ShownValue>(on, ctx, SPEC), state = useCollabRoom<ShownValue, never>(room);
  const open = !!room && state.room === room, self = room?.scope.self, me = on ? self?.id ?? "" : ONLY_ME, own = useOwn(!on, ctx, client);
  const entries = on ? open ? state.entries as ShownEntry[] : NONE : own.entries;
  const ready = on ? open && state.status !== "loading" && state.status !== "access-removed" && room.capabilities.canRead : own.ready;
  const canWrite = on ? !!room && !state.readOnly && state.status !== "access-removed" && state.status !== "closed" : own.ready;
  const withIt = useMemo(() => { const all = new Map<string, ShownEntry[]>(); for (const e of entries) all.set(e.value.on, [...(all.get(e.value.on) ?? []), e]); return all; }, [entries]);

  const awaited = useRef(new Set<string>()), [lost, setLost] = useState<{ room: unknown; text: string } | null>(null);
  useEffect(() => {
    if (!room) return;
    const gone = (id: string, value: unknown) => { if (!awaited.current.has(id) && !shownProblem(id, value)) setLost({ room, text: `“${(value as ShownValue).title || "What you added"}” could not be saved with your check-in. Add it again.` }); };
    const offs = [
      room.subscribe("conflict", e => gone(e.id, e.mine)),
      room.subscribe("unsent", e => { for (const w of e.writes) if (w.op === "set") gone(w.id, w.value); if (e.writes.length) void room.discardUnsent(e.writes).catch(() => {}); }),
    ];
    return () => { for (const off of offs) off(); };
  }, [room]);
  /** Null as the value takes it out. */
  const put = async (id: string, value: ShownValue | null, what: string): Promise<string | null> => {
    if (!room) return `${what} The project's shared page is not open.`;
    setLost(null); awaited.current.add(id);
    try { await (value ? room.update(id, value) : room.remove(id)); return null; }
    catch (e) { return whyNot(e, what, FULL, "It changed in the same moment. Try again."); }
    finally { awaited.current.delete(id); }
  };
  const ownSay = async (what: string, change: (list: OwnShown[]) => OwnShown[]): Promise<string | null> => {
    let full = false;
    try {
      await keep(client, ctx, ROOM, value => {
        const next = change(readOwnShown(value)); full = JSON.stringify(next).length > OWN_BYTES;
        return full ? value ?? [] : next;
      });
      own.read();
      return full ? FULL_HERE : null;
    } catch (e) { return `${what} ${explain(e)}`; }
  };
  const set = (id: string, v: ShownValue, at = Date.now()): Promise<string | null> => on ? put(id, v, "It was not added.") : ownSay("It was not added.", list => [...list.filter(x => shownId(x, ONLY_ME) !== id), { ...v, at }]);

  // My own things go once their check-in was taken back. Only when the list is first read here: a check-in that is taken back now can
  // still be put back, and has its things again.
  const tidied = useRef<unknown>(null), scope = on ? room : own.ready ? ctx : null;
  useEffect(() => {
    if (!scope || !ready || !canWrite || !feed?.length || tidied.current === scope || (on && state.status !== "live")) return;
    tidied.current = scope;
    const old = leftBehind(entries, me, feed, Date.now());
    if (!old.length) return;
    if (on) void room?.batch(old.map(id => ({ op: "del" as const, id }))).catch(() => { /* tried again next time */ });
    else void ownSay("", list => list.filter(x => !old.includes(shownId(x, ONLY_ME))));
  }, [scope, ready, canWrite, feed, entries, me, on, state.status]);

  return {
    shared: on, ctx, me, canWrite, ready, offline: on && state.status === "offline", problem: on ? problem : own.problem, retry: on ? retry : own.read, entries,
    mayAdd: u => ready && canWrite && !!me && writerOf(u).id === me,
    of: u => { const list = withIt.get(u.id); return list ? shownWith(list, u) : NOTHING; },
    line: l => { const list = withIt.get(l.on); return list ? shownFor(list, l) : NOTHING; },
    add: async (u, line, thing) => {
      const had = withIt.get(u.id), full = noRoom(had ? shownWith(had, u) : NOTHING, thing);
      if (full) return full;
      // What this project cannot open is not named in it either.
      const link = thing.kind === "item" ? parseItemLink(thing.link) : null, named = thing.kind === "item" && (!link || !isHere(link, ctx, on)) ? { ...thing, title: "" } : thing;
      const v: ShownValue = { ...named, on: u.id, said: u.createdAt, words: line?.words ?? "", line: line?.line ?? "", name: on ? nameToKeep(self?.name) : "You" }, id = shownId(v, me);
      if (had?.some(e => e.id === id)) return "That is there already.";
      if (on && entries.length >= COLLAB_LIMITS.roomEntries) return FULL;
      return shownProblem(id, v) ? "This cannot be shown here. Give it a short name, and try again." : set(id, v);
    },
    remove: async id => {
      const e = entries.find(x => x.id === id);
      if (!e || e.by !== me) return { why: "This is no longer here." };
      const why = on ? await put(id, null, "It is still there.") : await ownSay("It is still there.", list => list.filter(x => shownId(x, ONLY_ME) !== id));
      return why ? { why } : { back: () => set(id, e.value, e.at) };
    },
    lost: lost && lost.room === room ? lost.text : null,
  };
}

/** One's own things, read again whenever another window changes them. */
function useOwn(on: boolean, ctx: Context, client: Client): { entries: ShownEntry[]; ready: boolean; problem: string | null; read(): void } {
  const [state, setState] = useState<{ ctx: Context; entries: ShownEntry[] | null; problem: string | null } | null>(null), turn = useRef(0), k = key(ctx, ROOM);
  const read = useCallback(() => {
    const mine = ++turn.current;
    client.get<unknown>(k).then(readOwnShown).then(own => { if (mine === turn.current) setState({ ctx, entries: ownEntries(own), problem: null }); },
      e => { if (mine === turn.current) setState(s => ({ ctx, entries: s?.ctx === ctx ? s.entries : null, problem: explain(e) })); });
  }, [client, ctx, k]);
  useEffect(() => {
    if (!on) return;
    read();
    const off = mini.on("storage.changed", (e: unknown) => { const c = e as { workspace?: string; key?: string } | null; if (c?.key === k && (!c.workspace || c.workspace === ctx.workspace)) read(); });
    return () => { turn.current++; off(); };
  }, [on, read, k, ctx.workspace]);
  const here = state?.ctx === ctx ? state : null;
  return { entries: here?.entries ?? NONE, ready: !!here?.entries, problem: here?.problem ?? null, read };
}
