// The welcome for someone who has just been added to a team's workspace or project (docs/design/project-starters.md, "Welcome"): the
// rules. Pure: who counts as new, whom to name, and what to do first. The reads and the signals are newHereStore.ts, the card is
// frame/NewHereCard.tsx.
//
// Mini tells "new to this person" from "new to this computer" by remembering, for each person, the places that were there before. A
// person Mini sees for the first time on this computer is new everywhere only when they joined the organisation lately; otherwise
// everything they have today is known, and only what is added after that is news.

/** Someone who joined the organisation within this time is new to all of it. */
export const JOINED_LATELY_MS = 14 * 864e5;
/** The card goes by itself this long after it first showed. */
export const WELCOME_MS = 3 * 864e5;
const KNOWN_MAX = 400, PEOPLE_MAX = 5, THINGS_MAX = 3;

export interface Mine { /** Scope keys of places that are no news. */ known: string[]; /** Places being welcomed to, and since when. */ since: Record<string, number> }
export type Book = Record<string, Mine>;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export function parseBook(v: unknown): Book {
  const book: Book = {};
  for (const [who, m] of Object.entries(isObj(v) ? v : {})) {
    if (!isObj(m) || !Array.isArray(m.known)) continue;
    const since = Object.fromEntries(Object.entries(isObj(m.since) ? m.since : {}).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1])));
    book[who] = { known: m.known.filter((k) => typeof k === "string").slice(-KNOWN_MAX), since };
  }
  return book;
}

/** The first time this person is seen here: `places` are all they have today. */
export const begin = (places: readonly string[], joinedAt: number | null, now: number): Mine =>
  ({ known: joinedAt !== null && now - joinedAt < JOINED_LATELY_MS ? [] : places.slice(-KNOWN_MAX), since: {} });
/** The welcome is up from now on, unless it has been. */
export const greeted = (m: Mine, place: string, now: number): Mine => (m.since[place] === undefined ? { ...m, since: { ...m.since, [place]: now } } : m);
/** This place is no news any more. */
export function known(m: Mine, place: string): Mine {
  const { [place]: _gone, ...since } = m.since;
  return { known: [...m.known.filter((k) => k !== place), place].slice(-KNOWN_MAX), since };
}
export const isNews = (m: Mine, place: string, now: number): boolean => !m.known.includes(place) && now - (m.since[place] ?? now) < WELCOME_MS;

// ------------------------------------------------------------------ who

export interface Member { userId: string; name: string; role: string }
export interface Face { id: string; name: string; /** What to say about them; absent for anyone else. */ word?: string; here: boolean }

/** Whoever helps most first: who leads it, who is here now, who looks after it, then by name. */
export function faces(members: readonly Member[], me: string, lead: string | null, here: ReadonlySet<string>): { shown: Face[]; more: number } {
  const looksAfter = (m: Member) => m.role === "owner" || m.role === "admin" || m.role === "manager";
  const rank = (m: Member) => (m.userId === lead ? 0 : here.has(m.userId) ? 1 : looksAfter(m) ? 2 : 3);
  const all = members.filter((m) => m.userId !== me && m.name.trim()).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  // One name too many is shown rather than "and 1 more".
  const cut = all.length > PEOPLE_MAX + 1 ? PEOPLE_MAX : all.length;
  return { shown: all.slice(0, cut).map((m) => ({ id: m.userId, name: m.name.trim(), here: here.has(m.userId), ...(m.userId === lead ? { word: "Leads it" } : looksAfter(m) ? { word: "Looks after it" } : {}) })), more: all.length - cut };
}

// ------------------------------------------------------------------ what to do first

export interface BoardTask { id: string; title: string; column: string; due: string | null; assignee: string | null }
export interface OnBoard { tasks: BoardTask[]; /** The column finished tasks are in. */ done: string | null }
/** The board as the Portal answers it. Titles were written by teammates and are drawn as text. */
export function parseBoard(raw: unknown): OnBoard {
  const r = isObj(raw) ? raw : {}, board = isObj(r.board) ? r.board : r;
  const columns = Array.isArray(board.columns) ? board.columns.filter(isObj) : [], flow = isObj(board.reviewWorkflow) ? board.reviewWorkflow : {};
  const last = columns[columns.length - 1]?.id, done = typeof flow.doneColumn === "string" ? flow.doneColumn : typeof last === "string" ? last : null;
  const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
  const tasks = (Array.isArray(r.tasks) ? r.tasks : []).filter(isObj).flatMap((t) => {
    const id = str(t.id), title = str(t.title), column = str(t.column);
    return id && title && column ? [{ id, title, column, due: str(t.due), assignee: str(t.assignee) }] : [];
  });
  return { tasks, done };
}

export interface ShelfThing { id: string; title: string; note?: string }
export type Thing = { key: string; title: string; sub: string } & ({ kind: "task"; taskId: string } | { kind: "shelf"; entryId: string });

const byDue = (a: BoardTask, b: BoardTask) => (a.due ?? "9999").localeCompare(b.due ?? "9999");
/**
 * What matters now, the first thing to do first: a task that is already theirs, then what the team keeps on its shelf, and when no
 * task is theirs, one that nobody has. `mayTake`: they can change tasks here.
 */
export function thingsFirst(board: OnBoard, shelf: readonly ShelfThing[], me: string, mayTake: boolean, day: (key: string) => string): Thing[] {
  const open = board.tasks.filter((t) => t.column !== board.done).sort(byDue), mine = open.filter((t) => t.assignee === `user:${me}`);
  const task = (t: BoardTask, said: string): Thing => ({ kind: "task", key: `task:${t.id}`, taskId: t.id, title: t.title, sub: t.due ? `${said}, due ${day(t.due)}` : said });
  const free = mine.length || !mayTake ? undefined : open.find((t) => !t.assignee);
  const kept = shelf.map((s): Thing => ({ kind: "shelf", key: `shelf:${s.id}`, entryId: s.id, title: s.title, sub: s.note ? `On the team shelf: ${s.note}` : "On the team shelf" }));
  const rest = [...mine.slice(1).map((t) => task(t, "Yours")), ...(free ? [task(free, "Nobody has this yet")] : [])];
  return [...mine.slice(0, 1).map((t) => task(t, "Yours")), ...kept.slice(0, 2), ...rest].slice(0, THINGS_MAX);
}
