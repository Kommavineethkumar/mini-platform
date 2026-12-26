// The groups, the archive and the pins of the list (shelf.ts), kept in step with their room, and the ways to change them. Every shared
// change gives back a way to undo it that takes back only what is still as this person left it.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { useCollabRoom } from "@mini/kit";
import { onDevice } from "./kept";
import type { Person, SessionInfo } from "./model";
import { ME, useRoom, type Room } from "./rooms";
import { archivedEntry, groupEntry, groupName, hasShelf, keepHasShelf, memberEntry, newGroupId, readFolded, readPins, readShelf, readView, SHELF_ROOM, shelfProblemOf, writeFolded, writePin, writeView, type GroupColor, type ListView, type Shelf, type ShelfItem } from "./shelf";

/** Takes a change back. Resolves false when nothing of it is still there to take back. */
export type TakeBack = () => Promise<boolean>;
export interface GroupDraft { id?: string; name: string; color: GroupColor; /** Every session that is to be in it. */ sessions: ReadonlySet<string> }

export interface ShelfHere {
  shelf: Shelf;
  pins: ReadonlyMap<string, number>;
  /** The groups and the archive have been read (or cannot be): until then a session may turn out to be put away. */
  ready: boolean;
  /** This person may change what is shared. */
  canShare: boolean;
  /** Who else sees the groups and the archive: the project's or workspace's name, or null where it is one person's own. */
  place: string | null;
  me: string;
  view: ListView;
  setView: (v: ListView) => void;
  folded: ReadonlySet<string>;
  fold: (group: string, away: boolean) => void;
  pin: (session: string, on: boolean) => void;
  archive: (sessions: readonly string[]) => Promise<TakeBack>;
  unarchive: (sessions: readonly string[]) => Promise<TakeBack>;
  /** Puts sessions in a group, or in none. */
  move: (sessions: readonly string[], group: string | null) => Promise<TakeBack>;
  saveGroup: (g: GroupDraft) => Promise<TakeBack>;
  removeGroup: (group: string) => Promise<TakeBack>;
}

interface Write { id: string; value: ShelfItem | null }
/** A room takes this many changes in one go. */
const AT_ONCE = 40;
/** The list opens without its groups when they do not come. */
const READ_WAIT_MS = 1200;
/** What is left of a session that was taken off the list goes this long after it was written, a few at a time. */
const STALE_MS = 7 * 86_400_000, STALE_MOST = 10;

/** Two values that say the same, whatever the order of their keys. */
const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>, keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((k) => same(x[k], y[k]));
};

export async function writeShelf(room: Room<ShelfItem>, writes: readonly Write[]): Promise<TakeBack> {
  const send = async (list: readonly Write[]) => {
    for (let i = 0; i < list.length; i += AT_ONCE) {
      await room.batch(list.slice(i, i + AT_ONCE).map((w) => (w.value ? { op: "set" as const, id: w.id, value: w.value } : { op: "del" as const, id: w.id })));
    }
  };
  const now = (id: string) => room.get(id)?.value ?? null;
  const todo = writes.filter((w) => !same(now(w.id), w.value));
  const was = todo.map((w) => ({ id: w.id, value: now(w.id) }));
  await send(todo);
  return async () => {
    const mine = was.filter((_, i) => same(now(todo[i]?.id ?? ""), todo[i]?.value ?? null));
    if (mine.length === 0) return false;
    await send(mine);
    return true;
  };
}

/** `list`: the room of the sessions, whose workspace this is of. Null until it is open. */
export function useShelf(list: Room<SessionInfo> | null): ShelfHere {
  const { room, error } = useRoom<ShelfItem>(list ? SHELF_ROOM : null, shelfProblemOf);
  const state = useCollabRoom<ShelfItem, unknown>(room);
  const scope = list?.scope.key ?? "";
  const here = !!room && room.scope.key === scope && state.status !== "loading";
  const shelf = useMemo(() => readShelf(here ? state.entries : []), [here, state.entries]);

  // The list waits for its order only where there was one the last time, so it never opens slower for nothing.
  const some = shelf.groups.length + shelf.archived.size > 0;
  useEffect(() => { if (here) keepHasShelf(scope, some); }, [here, scope, some]);
  const [late, setLate] = useState("");
  useEffect(() => {
    if (!scope || here) return;
    const t = setTimeout(() => setLate(scope), READ_WAIT_MS);
    return () => clearTimeout(t);
  }, [scope, here]);

  // What is this person's own, again when the values kept on this device come in or become someone else's.
  const [turn, setTurn] = useState(0);
  const again = useCallback(() => setTurn((n) => n + 1), []);
  useEffect(() => onDevice.onArrive(again), [again]);
  const pins = useMemo(() => (scope ? readPins(scope) : new Map<string, number>()), [scope, turn]);
  const folded = useMemo(() => (scope ? readFolded(scope) : new Set<string>()), [scope, turn]);
  const view = useMemo(readView, [turn]);

  const now = useRef({ room, list, shelf, scope });
  now.current = { room, list, shelf, scope };
  const acts = useMemo(() => {
    const person = (): Person => { const p = now.current.list?.scope.self; return p ? { id: p.id, name: p.name } : ME; };
    /** Entries of sessions nobody lists any more, a few of the oldest. */
    const stale = (r: Room<ShelfItem>): Write[] => {
      const l = now.current.list;
      if (l?.status !== "live") return [];
      return r.entries().filter((e) => e.value.t !== "group" && Date.now() - e.value.at > STALE_MS && !l.get(e.id.slice(e.id.indexOf(":") + 1))).slice(0, STALE_MOST).map((e) => ({ id: e.id, value: null }));
    };
    const write = async (make: (by: Person, at: number, shelf: Shelf) => Write[]): Promise<TakeBack> => {
      const r = now.current.room;
      if (!r) throw new Error("The groups and the archive are not here yet. Try again in a moment.");
      const back = await writeShelf(r, make(person(), Date.now(), now.current.shelf));
      const old = stale(r);
      if (old.length) void writeShelf(r, old).catch(() => { /* another time */ });
      return back;
    };
    const members = (sessions: Iterable<string>, group: string | null, by: Person, at: number): Write[] =>
      [...sessions].flatMap((s) => (now.current.shelf.groupOf.get(s)?.id === (group ?? undefined) ? [] : [{ id: memberEntry(s), value: group ? { t: "member" as const, group, by, at } : null }]));
    return {
      setView: (v: ListView) => { writeView(v); again(); },
      fold: (group: string, away: boolean) => {
        const s = now.current.scope, next = new Set(readFolded(s));
        if (away) next.add(group); else next.delete(group);
        writeFolded(s, next); again();
      },
      pin: (session: string, on: boolean) => { writePin(now.current.scope, session, on ? Date.now() : null); again(); },
      archive: (sessions: readonly string[]) => write((by, at, s) => sessions.filter((x) => !s.archived.has(x)).map((x) => ({ id: archivedEntry(x), value: { t: "archived", by, at } }))),
      unarchive: (sessions: readonly string[]) => write(() => sessions.map((x) => ({ id: archivedEntry(x), value: null }))),
      move: (sessions: readonly string[], group: string | null) => write((by, at) => members(sessions, group, by, at)),
      saveGroup: (g: GroupDraft) => write((by, at, s) => {
        const id = g.id ?? newGroupId(at), was = s.groups.find((x) => x.id === id), name = groupName(g.name);
        const left = [...s.groupOf].filter(([x, of]) => of.id === id && !g.sessions.has(x)).map(([x]) => x);
        return [
          ...(was?.name === name && was.color === g.color ? [] : [{ id: groupEntry(id), value: { t: "group" as const, name, color: g.color, by, at } }]),
          ...members(g.sessions, id, by, at), ...members(left, null, by, at),
        ];
      }),
      removeGroup: (group: string) => write((by, at, s) => [{ id: groupEntry(group), value: null }, ...members([...s.groupOf].filter(([, of]) => of.id === group).map(([x]) => x), null, by, at)]),
    };
  }, [again]);

  const label = list?.scope.label;
  return {
    shelf, pins, view, folded, ...acts,
    ready: here || error !== null || (scope !== "" && !hasShelf(scope)) || (scope !== "" && late === scope),
    canShare: here && !state.readOnly && state.status !== "closed" && state.status !== "access-removed",
    place: !list || list.scope.kind === "personal" ? null : label?.project ?? label?.workspace ?? null,
    me: list?.scope.self?.id ?? ME.id,
  };
}
