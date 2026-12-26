// The copies keepDamaged.ts made of what Mini could not read: what each one is, and bringing back what this version can read of it.
// Only what is not here yet is added, by its id, so newer work stays as it is and a second time adds nothing. A copy stays until the
// person deletes it.
import { readSnippets, saveSnippets, type Snippet, SNIPPETS_KEY, snippetsIn } from "../frame/palette/content";
import { damagedCopies, dropDamaged, type DamagedCopy } from "./keepDamaged";
import { MAX_ROOMS, parseRooms, type Room } from "./rooms";
import { addRooms, roomsIn, ROOMS_KEY } from "./roomsStore";
import { addSavedLayouts, MAX_NAME, MAX_SAVED_LAYOUTS, parseSavedLayouts, SAVED_LAYOUTS_KEY, savedLayouts, type SavedLayout } from "./savedLayouts";

/** `workspace`: whose rooms they are. `back`: how many things in it can come back now. `says`: the same in words, with what cannot be read. */
export interface KeptCopy { id: string; what: string; workspace?: string; at?: number; back: number; says: string }

/** One kind of thing that is kept on this device. `read`: what can be read in a stored text, and how many things there are in it. */
interface Kind<T extends { id: string }> {
  what: string; one: string; many: string; file: string; max?: number;
  read: (stored: unknown) => T[]; count: (stored: unknown) => number;
  now: () => readonly T[]; add: (rows: T[]) => void;
}
const size = (v: unknown): number => (Array.isArray(v) ? v.length : 0);
/** One made since may have the name: two with one name could not be told apart. */
function apart(name: string, taken: readonly string[]): string {
  const earlier = " (earlier)";
  return taken.some((t) => t.toLowerCase() === name.toLowerCase()) ? name.slice(0, MAX_NAME - earlier.length) + earlier : name;
}
const named = <T extends { name: string }>(rows: readonly T[], now: readonly T[]): T[] => rows.map((r) => ({ ...r, name: apart(r.name, now.map((n) => n.name)) }));

const SNIPPETS: Kind<Snippet> = {
  what: "Your saved snippets", one: "snippet", many: "snippets", file: "saved-snippets-copy.json", read: snippetsIn, count: size,
  now: readSnippets, add: (rows) => { const now = readSnippets(); saveSnippets([...now, ...rows.map((r) => ({ ...r, title: apart(r.title, now.map((n) => n.title)) }))]); },
};
const LAYOUTS: Kind<SavedLayout> = {
  what: "Your saved layouts", one: "layout", many: "layouts", file: "saved-layouts-copy.json", max: MAX_SAVED_LAYOUTS, read: parseSavedLayouts, count: size,
  now: () => savedLayouts.peek(), add: (rows) => addSavedLayouts(named(rows, savedLayouts.peek())),
};
const roomsOf = (ws: string): Kind<Room> => ({
  what: "Your saved rooms", one: "room", many: "rooms", file: "saved-rooms-copy.json", max: MAX_ROOMS, read: (v) => parseRooms(v).rooms, count: (v) => size((v as { rooms?: unknown } | null)?.rooms),
  now: () => roomsIn(ws), add: (rows) => addRooms(ws, named(rows, roomsIn(ws)).map((r) => ({ ...r, layout: { ...r.layout, name: r.name } }))),
});
const PLAIN: Kind<{ id: string }> = { what: "Something Mini saved", one: "thing", many: "things", file: "saved-copy.json", read: () => [], count: () => 0, now: () => [], add: () => {} };

const workspaceOf = (key: string): string | undefined => (key.startsWith(`${ROOMS_KEY}.`) ? key.slice(ROOMS_KEY.length + 1) : undefined);

interface Look { what: string; file: string; back: number; says: string; bring: () => string; settle: () => void }
function look<T extends { id: string }>(k: Kind<T>, raw: string): Look {
  let stored: unknown = null;
  try { stored = JSON.parse(raw); } catch { /* cut short: nothing in it can be read */ }
  const rows = k.read(stored), here = new Set(k.now().map((r) => r.id)), back = rows.filter((r) => !here.has(r.id)), left = Math.max(0, k.count(stored) - rows.length);
  const many = (n: number): string => `${n} ${n === 1 ? k.one : k.many}`, rest = left ? ` ${left} more cannot be read.` : "";
  const says = !rows.length ? "This version of Mini cannot read it. A later one may." : `${back.length ? `${many(back.length)} can come back.` : "What can be read in it is here already."}${rest}`;
  return {
    what: k.what, file: k.file, back: back.length, says,
    bring: () => {
      if (!back.length) return says;
      const over = k.max === undefined ? 0 : here.size + back.length - k.max;
      if (over > 0) throw new Error(`Mini keeps up to ${k.max} ${k.many}. Delete ${over} to bring these back.`);
      try { k.add(back); } catch { throw new Error("Mini could not save it, so nothing was brought back. The copy is still here."); }
      return `Brought back ${many(back.length)}.${rest}`;
    },
    settle: () => k.add([]),
  };
}
function lookAt(c: DamagedCopy): Look {
  if (c.key === SNIPPETS_KEY) return look(SNIPPETS, c.raw);
  if (c.key === SAVED_LAYOUTS_KEY) return look(LAYOUTS, c.raw);
  const ws = workspaceOf(c.key);
  return ws === undefined ? look(PLAIN, c.raw) : look(roomsOf(ws), c.raw);
}
function copyOf(id: string): DamagedCopy {
  const c = damagedCopies().find((x) => x.id === id);
  if (!c) throw new Error("That copy is not here any more.");
  return c;
}

export function keptCopies(): KeptCopy[] {
  return damagedCopies().map((c) => {
    const { what, back, says } = lookAt(c), workspace = workspaceOf(c.key);
    return { id: c.id, what, back, says, ...(workspace === undefined ? {} : { workspace }), ...(c.at === undefined ? {} : { at: c.at }) };
  });
}
/** Adds what is not here yet, all of it in one write, and says how much came back. Throws in plain words, with nothing changed, when it cannot. */
export const bringBackCopy = (id: string): string => lookAt(copyOf(id)).bring();
/** The copy as it was kept, for a file of the person's own. */
export function copyAsFile(id: string): { name: string; text: string } { const c = copyOf(id); return { name: lookAt(c).file, text: c.raw }; }
export function deleteCopy(id: string): void {
  const c = copyOf(id);
  // Nothing was saved since: the damage still stands where it was found, and a new copy of it would be made at the next start.
  if (localStorage.getItem(c.key) === c.raw) try { lookAt(c).settle(); } catch { throw new Error("Mini could not delete the copy, because its storage on this device is full."); }
  dropDamaged(id);
}
