// "Waiting for you": the blockers in teammates' newest check-ins that name the person reading, or whose task they hold. Pure:
// WaitingCard.tsx draws it, App.tsx gives it the check-ins, the replies and the Board.
//
// Nobody is told that something waits for them on a guess. A blocker names a person only by a mention, by their whole name when
// exactly one member has it, or by the task it became. Part of a name, or a name inside a longer one, says nothing.
import type { BoardNow } from "./boardNow";
import { authorId, isAutomatic, newestFirst } from "./checkinBody";
import type { Update } from "./core";
import { blockersOf, type Blocker, type Thread } from "./replies";
import type { Member } from "./whosin";

/** One check-in with something in it for this person. */
export interface Waiting { update: Update; who: string; blockers: Blocker[] }

const fold = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const LETTER = /[\p{L}\p{N}\p{M}_]/u;
/** Whether a word ends or starts here, so "Ben" is not found in "Benefits", "Ben-Ami" or "ben@example.com". */
function apart(text: string, start: number, end: number): boolean {
  const before = [...text.slice(Math.max(0, start - 3), start)], after = [...text.slice(end, end + 3)];
  const b = before.at(-1) ?? "", a = after[0] ?? "";
  if (LETTER.test(b) || LETTER.test(a) || a === "@") return false;
  if ((b === "@" || b === "-" || b === ".") && LETTER.test(before.at(-2) ?? "")) return false;
  return !(a === "-" && LETTER.test(after[1] ?? ""));
}
function spots(text: string, name: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  for (let at = text.indexOf(name); name && at >= 0; at = text.indexOf(name, at + 1)) if (apart(text, at, at + name.length)) out.push({ start: at, end: at + name.length });
  return out;
}

/** Names that also begin a sentence as an ordinary word: "Will be late", "Mark it done", "Grant access". */
const WORDS = new Set(["will", "may", "mark", "grant", "bill", "hope", "drew", "chase", "sue", "rob", "pat", "art"]);

/** Whether one line means `me` and nobody else. Without the project's people only a mention by id is certain. */
export function namesYou(words: string, me: string, people: readonly Member[] | null): boolean {
  if (!me) return false;
  if (words.includes(`@{${me}}`) || words.includes(`@{user:${me}}`)) return true;
  const mine = fold(people?.find(p => p.id === me)?.name ?? "");
  if (!people || !mine) return false;
  // The same letters in the same places as `text`, so a capital can be looked up where a name ends.
  const plain = words.normalize("NFKC").replace(/\s+/g, " "), text = plain.toLowerCase();
  const names = people.map(p => ({ me: p.id === me, name: fold(p.name) })), compact = mine.replace(/ /g, "");
  // "@AshaRao", as a comment on the Board writes it.
  if (names.filter(n => n.name.replace(/ /g, "") === compact).length === 1 && spots(text, compact).some(s => text[s.start - 1] === "@")) return true;
  if (names.filter(n => n.name === mine).length !== 1) return false;
  const longer = names.filter(n => n.name.length > mine.length && n.name.includes(mine)).flatMap(n => spots(text, n.name));
  const free = spots(text, mine).filter(s => !longer.some(l => l.start <= s.start && l.end >= s.end));
  if (mine.includes(" ") || text.length !== plain.length) return free.length > 0;
  // One word is less certain: it has to be written as the name is, "Ben Smith" when only a "Ben" is here may be somebody
  // else, and "Will" at the start may be no name at all.
  const written = people.find(p => p.id === me)?.name.normalize("NFKC").trim() ?? "";
  return free.some(s => plain.slice(s.start, s.end) === written && !/^ \p{Lu}/u.test(plain.slice(s.end))
    && !(WORDS.has(mine) && !plain.slice(0, s.start).trim() && /^ \p{Ll}/u.test(plain.slice(s.end))));
}

export interface WaitingInput {
  feed: readonly Update[];
  me: string;
  /** Undefined while it is being read: nothing is said yet. Null when it cannot be read: then only a mention counts. */
  board: BoardNow | null | undefined;
  thread(on: string): Thread;
}

/** The check-ins with something for this person, the one that has waited longest first. */
export function waitingForYou({ feed, me, board, thread }: WaitingInput): Waiting[] {
  if (!me || board === undefined) return [];
  const by = new Map<string, Update[]>();
  for (const u of newestFirst(feed)) {
    const raw = String((u.author as { id?: unknown } | undefined)?.id ?? ""), who = authorId(u);
    if (who && who !== me && !raw.startsWith("bot:") && !isAutomatic(u)) by.set(who, [...(by.get(who) ?? []), u]);
  }
  return [...by.values()].flatMap((theirs): Waiting[] => {
    const [newest] = theirs;
    if (!newest) return [];
    // The same words in an earlier check-in are the same blocker: what was answered or made into a task there still counts.
    const told = theirs.map(u => ({ thread: thread(u.id), words: new Set(blockersOf(u).map(b => b.words)) }));
    const blockers = blockersOf(newest).filter(b => {
      const where = told.filter(t => t.words.has(b.words)).map(t => t.thread);
      if (where.some(t => t.replies.some(r => r.mine))) return false;
      const tasks = where.flatMap(t => t.tasks.flatMap(x => (x.state === "made" && x.words === b.words ? [board?.tasks.get(x.task)] : [])));
      if (tasks.some(t => t?.done)) return false;
      return tasks.some(t => t?.holder?.id === me) || [b.text, ...b.more].some(line => namesYou(line, me, board?.people ?? null));
    });
    return blockers.length ? [{ update: newest, who: newest.author?.name.trim() || "A teammate", blockers }] : [];
  }).sort((a, b) => a.update.createdAt - b.update.createdAt);
}

/** Whether the Board has to be read for this at all: some teammate's newest check-in has a blocker. */
export function mayWait(feed: readonly Update[], me: string): boolean {
  const seen = new Set<string>();
  return newestFirst(feed).some(u => {
    const who = authorId(u);
    if (!who || who === me || seen.has(who) || isAutomatic(u)) return false;
    seen.add(who);
    return blockersOf(u).length > 0;
  });
}
