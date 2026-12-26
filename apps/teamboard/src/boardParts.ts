// A long personal board, kept in more than one value. The host refuses a value over 1 MB, which a board reaches at some 1,600
// tasks; from then on nothing on it could be added, moved or ticked. So once the board's own value grows past SPLIT_AT, finished
// tasks and their comments move to parts beside it, the ones left alone longest first, and the board names its parts (`more`).
// A smaller board is one value, as it always was.
//
// A part is written once, under a name of its own, and never changed: a change to a task in it makes a new part and drops the old
// one, together with the board's value and only while that is still what was read. So the board and its parts always agree, and a
// reader who finds a part gone reads the board again. Pure on the store; no DOM and no host calls here.
import type { KvStore, PersonalState } from "./personal";
import type { Comment, Task } from "./core";

/** Bytes: a board this large is taken apart; then its own value stays under MAIN_MAX, and goes back to MAIN_AIM when it is not. */
const SPLIT_AT = 900_000, MAIN_MAX = 600_000, MAIN_AIM = 400_000;
/** Bytes of one part, and how many there are. All of them and the board, twice, fit in one write of the host (4 MiB). */
const PART_MAX = 500_000, PARTS_MAX = 4;
/** Parts and all, a board smaller than this is one value again. */
const JOIN_AT = 500_000;
/** Bytes a board holds, all told. */
export const BOARD_ROOM = MAIN_AIM + PART_MAX * PARTS_MAX;

const PART_PREFIX = "personal:board-more:";
export const partKey = (boardKey: string, id: string): string => `${PART_PREFIX}${boardKey.slice(boardKey.indexOf(":board:") + 7)}:${id}`;

interface Part { v: 1; tasks: Task[]; comments: Comment[] }
type Stored = PersonalState & { /** The names of its parts. */ more?: string[] };
/** A board as it is kept: `raw` is its own value, for the swap; `state` is all of it. */
export interface Kept { raw: unknown; state: PersonalState | null; parts: Map<string, Part> }

export const boardIsFull = () => Object.assign(new Error("Not saved: your board is full. Delete old finished tasks to make room."), { code: "conflict", detail: { reason: "board_full" } });

/** Bytes of a text in UTF-8, counted without an encoder: the worker has none. */
export function bytesOf(text: string): number {
  let n = text.length;
  // Most of a board is plain letters, and passing those over in one go is much quicker in the worker than looking at each.
  for (const run of text.match(/[\u0080-\uffff]+/g) ?? []) {
    for (let i = 0; i < run.length; i++) {
      const c = run.charCodeAt(i);
      // A pair of halves is two units and four bytes.
      n += c < 0x800 || (c >= 0xd800 && c <= 0xdfff) ? 1 : 2;
    }
  }
  return n;
}
const sizeOf = (v: unknown): number => bytesOf(JSON.stringify(v));

const isState = (v: unknown): v is Stored => !!v && typeof v === "object" && (v as Stored).v === 1 && Array.isArray((v as Stored).tasks) && Array.isArray((v as Stored).comments);
const isPart = (v: unknown): v is Part => isState(v);

/** Said when what is stored cannot be read (cut short, or written by a newer Board). It is never written over. */
export const cannotRead = (what: string) => Object.assign(new Error(`${what} could not be read. Nothing was changed, and what was kept is still there. An update of Board, or a backup, may bring it back.`), { code: "conflict", detail: { reason: "unreadable" } });
/** Throws when something is stored under the board's key and it is not a board: an empty one would take its place. */
export function boardOrNothing({ raw, state }: Kept): void { if (raw !== undefined && raw !== null && !state) throw cannotRead("Your board"); }

const isRow = (v: Task | null): v is Task => !!v && typeof v.id === "string" && typeof v.title === "string";
const isSaid = (v: Comment | null): v is Comment => !!v && typeof v.id === "string" && typeof v.taskId === "string";
/** Nearly every board is whole, and copying a long one takes time. */
const only = <T>(rows: T[], good: (v: T) => boolean): T[] => (rows.every(good) ? rows : rows.filter(good));
const whole = (s: PersonalState): PersonalState => {
  const tasks = only(s.tasks, isRow), comments = only(s.comments, isSaid);
  return tasks === s.tasks && comments === s.comments ? s : { ...s, tasks, comments };
};
/** `next` with the rows that were left out when `was` was read, of its own value and of the parts in `gone`: they stay stored. */
export function withOdd(next: PersonalState, was: Kept, gone: readonly string[]): PersonalState {
  const from = [...(isState(was.raw) ? [was.raw] : []), ...gone.flatMap((id) => was.parts.get(id) ?? [])];
  const tasks = from.flatMap((p) => p.tasks.filter((t) => t !== null && !isRow(t))), comments = from.flatMap((p) => p.comments.filter((c) => c !== null && !isSaid(c)));
  return tasks.length + comments.length ? { ...next, tasks: [...next.tasks, ...tasks], comments: [...next.comments, ...comments] } : next;
}

/** The board with its parts. A part that stays away is left out and still named, so nothing written later forgets it. */
export async function readKept(store: Pick<KvStore, "get">, key: string): Promise<Kept> {
  for (let attempt = 0; ; attempt++) {
    const raw = await store.get<unknown>(key), parts: Kept["parts"] = new Map();
    if (!isState(raw)) return { raw, state: null, parts };
    if (!raw.more?.length) return { raw, state: whole(raw), parts };
    const values = await Promise.all(raw.more.map((id) => store.get<unknown>(partKey(key, id))));
    raw.more.forEach((id, i) => { const v = values[i]; if (isPart(v)) parts.set(id, v); });
    // One is gone: the board was changed between the two reads.
    if (parts.size < raw.more.length && attempt < 4) continue;
    const { more: _more, ...own } = raw, all = [...parts.values(), own];
    return { raw, parts, state: whole({ ...own, tasks: all.flatMap((p) => p.tasks), comments: all.flatMap((p) => p.comments) }) };
  }
}

interface Box { tasks: Task[]; bytes: number }
export interface Layout { main: Stored; add: Map<string, Part>; drop: string[] }

/** Where each task goes: where it was, unless that would grow too large. Null when the board is one value and stays it. */
export function layOut(s: PersonalState, was: Kept, done: string, newName: () => string): Layout | null {
  const named = isState(was.raw) ? was.raw.more ?? [] : [], text = JSON.stringify(s);
  // A letter takes one to three bytes, so most boards are known to be short, or long, without counting.
  if (!named.length && (text.length * 3 <= SPLIT_AT || bytesOf(text) <= SPLIT_AT)) return null;
  const lost = named.filter((id) => !was.parts.has(id));
  if (text.length <= JOIN_AT && bytesOf(text) <= JOIN_AT) return { main: lost.length ? { ...s, more: lost } : s, add: new Map(), drop: [...was.parts.keys()] };

  const said = new Map<string, Comment[]>();
  for (const c of s.comments) { const list = said.get(c.taskId); if (list) list.push(c); else said.set(c.taskId, [c]); }
  const partOf = (tasks: Task[]): Part => ({ v: 1, tasks, comments: tasks.flatMap((t) => said.get(t.id) ?? []) });
  const home = new Map([...was.parts].flatMap(([id, p]) => p.tasks.filter(isRow).map((t) => [t.id, id] as const)));
  const boxes = new Map<string, Box>([...was.parts.keys()].map((id) => [id, { tasks: [], bytes: 0 }])), own: Box = { tasks: [], bytes: 0 };
  for (const t of s.tasks) (boxes.get(home.get(t.id) ?? "") ?? own).tasks.push(t);
  const same = new Set<string>();
  for (const [id, box] of boxes) {
    const now = JSON.stringify(partOf(box.tasks));
    if (now === JSON.stringify(was.parts.get(id))) same.add(id);
    box.bytes = bytesOf(now);
  }
  const mine = new Set(s.tasks.map((t) => t.id)), loose = s.comments.filter((c) => !mine.has(c.taskId));
  const mainOf = (tasks: Task[], more: string[]): Stored => ({ ...s, tasks, comments: [...loose, ...partOf(tasks).comments], more });
  own.bytes = sizeOf(mainOf(own.tasks, named));

  // What has to move: what makes the board's own value or a part too large.
  const homeless: { task: Task; bytes: number }[] = [];
  const lighten = (box: Box, aim: number, order: (a: Task, b: Task) => number): void => {
    const out = new Set<Task>();
    for (const task of [...box.tasks].sort(order)) {
      if (box.bytes <= aim) break;
      const bytes = sizeOf(partOf([task]));
      out.add(task); box.bytes -= bytes; homeless.push({ task, bytes });
    }
    box.tasks = box.tasks.filter((t) => !out.has(t));
  };
  for (const box of boxes.values()) if (box.bytes > PART_MAX * 1.2) lighten(box, PART_MAX, (a, b) => b.updatedAt - a.updatedAt);
  // The longest untouched leaves first, finished ones before the others.
  if (own.bytes > MAIN_MAX) lighten(own, MAIN_AIM, (a, b) => Number(b.column === done) - Number(a.column === done) || a.updatedAt - b.updatedAt);
  for (const { task, bytes } of homeless) {
    let at = [...boxes].find(([, b]) => !b.tasks.length || b.bytes + bytes <= PART_MAX)?.[0];
    if (at === undefined) {
      if (boxes.size + lost.length >= PARTS_MAX) throw boardIsFull();
      at = newName();
      boxes.set(at, { tasks: [], bytes: 0 });
    }
    const box = boxes.get(at) as Box;
    box.tasks.push(task); box.bytes += bytes;
    same.delete(at);
  }

  const add: Layout["add"] = new Map(), drop: string[] = [], more: string[] = [...lost];
  for (const [id, box] of boxes) {
    if (same.has(id)) { more.push(id); continue; }
    const old = was.parts.has(id), name = old ? newName() : id;
    if (old) drop.push(id);
    if (box.tasks.length) { add.set(name, partOf(box.tasks)); more.push(name); }
  }
  return { main: mainOf(own.tasks, more), add, drop };
}
