// Asking a teammate to look at something on the board, and seeing that they did. A comment or a reply names one person
// ("@Ben is this the right price?"), and its thread then says where that stands: "Waiting for Ben", "Ben is on it", "Ben
// answered", until it is resolved. The ask is one optional field of the thread (feedback.ts `Ask`).
//
// Who is asked is read from the words themselves, never kept beside them: a saved draft, an edit or a deleted name can then not
// leave somebody asked whom the text no longer names. The composer shows who will be told before anything is sent.
//
// Pure: who can be asked, whom a text asks, what a thread says, and the words of the notice. Reading, writing and telling them is
// useAsks.ts.
import { mentionToken } from "@mini/sdk/conversations";
import { userAddress, type ChatMessage } from "@mini/types";
import { repliesTo } from "./frameLooks";
import type { Ask, Author, ThreadId, ThreadView } from "./feedback";

export interface AskPerson { id: string; name: string; email?: string }
/** Someone who can be asked, with what a comment calls them. */
export interface Askable { person: AskPerson; label: string }

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
const NAME_MAX = 120;

/**
 * The people of the board's workspace or project who can answer here, from the Portal's own list: not me, and not those who may
 * only look, who could not reply. A workspace lists a guest of the organisation as one of its members, so `guests`, the Portal's list of
 * those, says who they are. Null when it is no list of people.
 */
export function readMembers(answer: unknown, me: string, guests?: unknown): AskPerson[] | null {
  const of = (x: unknown): unknown => (x as { members?: unknown } | null | undefined)?.members, list = of(answer), only = of(guests);
  if (!Array.isArray(list)) return null;
  const looks = new Set((Array.isArray(only) ? only as ({ userId?: unknown; role?: unknown } | null)[] : []).flatMap((g) => (g?.role === "guest" ? [g.userId] : [])));
  const out = new Map<string, AskPerson>();
  for (const m of list as ({ userId?: unknown; name?: unknown; email?: unknown; role?: unknown } | null)[]) {
    if (!m || typeof m.userId !== "string" || !m.userId || m.userId.length > NAME_MAX || m.userId === me || m.role === "viewer" || m.role === "guest" || looks.has(m.userId)) continue;
    const email = typeof m.email === "string" ? oneLine(m.email) : "", name = (typeof m.name === "string" ? oneLine(m.name) : "") || email;
    if (name) out.set(m.userId, { id: m.userId, name: name.slice(0, NAME_MAX), ...(email ? { email } : {}) });
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** A name two people share, or that a bot here goes by, says nobody for certain: those are called by their e-mail address. */
export function askable(people: readonly AskPerson[], bots: readonly string[] = []): Askable[] {
  const seen = new Map<string, number>();
  for (const n of [...people.map((p) => p.name), ...bots]) seen.set(n.toLowerCase(), (seen.get(n.toLowerCase()) ?? 0) + 1);
  return people.map((person) => ({ person, label: (seen.get(person.name.toLowerCase()) ?? 0) > 1 && person.email ? person.email : person.name }));
}

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whom a text asks: the first person it names after an "@". `others`: everyone else it names, who are not told. */
export function askedIn(text: string, people: readonly Askable[], bots: readonly string[] = []): { who: Askable; others: Askable[] } | null {
  if (!people.length || !text.includes("@")) return null;
  const by = new Map(people.map((p) => [p.label.toLowerCase(), p]));
  // The longest name first, so "@Ben Okafor" is never read as "@Ben", and "@Ben Reviewer" stays the bot's.
  const names = [...new Set([...by.keys(), ...bots.map((b) => b.toLowerCase())])].sort((a, b) => b.length - a.length).map(escaped);
  const found: Askable[] = [];
  for (const m of text.matchAll(new RegExp(`(?<=^|\\s)@(${names.join("|")})(?![\\p{L}\\p{N}_])`, "giu"))) {
    const p = by.get((m[1] ?? "").toLowerCase());
    if (p && !found.includes(p)) found.push(p);
  }
  const [who, ...others] = found;
  return who ? { who, others } : null;
}

/** The people whose name, or a word of it, starts with what is typed. */
export function suggestPeople(people: readonly Askable[], query: string, limit = 6): Askable[] {
  const q = query.toLowerCase();
  return people.filter(({ person, label }) => !q || [label, person.name, person.email ?? "", ...person.name.split(/\s+/)].some((w) => w.toLowerCase().startsWith(q))).slice(0, limit);
}

/** The text with the `@query` being typed made into `@label` and a space. */
export function insertName(text: string, at: { start: number; query: string }, label: string): { text: string; caret: number } {
  const name = `@${label} `;
  return { text: text.slice(0, at.start) + name + text.slice(at.start + 1 + at.query.length), caret: at.start + name.length };
}

/**
 * The threads, each with what the person it asks answered from their inbox. The question reached them as a line of the board's chat, so a
 * reply there answers it, and nobody has to say it a second time on the board. A thread nobody answered that way is the same object.
 */
export function withReplies(views: readonly ThreadView[], items: readonly ChatMessage[]): ThreadView[] {
  const notes = new Map(views.flatMap((v) => (v.value.ask ? [...(v.value.ask.earlier ?? []), v.value.ask.note].map((n) => [n, v.id as string] as const) : [])));
  const replies = notes.size ? repliesTo(notes, items) : null;
  if (!replies?.size) return views as ThreadView[];
  return views.map((v) => {
    const last = replies.get(v.id)?.filter((r) => r.by === v.value.ask?.to.id).at(-1), text = last && oneLine(last.body.replace(/@\{[^{}\s]+\}/g, " ")).replace(/^[\s,.:;]+/, "");
    return last && text ? { ...v, inbox: { text, at: last.at } } : v;
  });
}

export type AskState = "waiting" | "on" | "answered";

/** Where a thread's ask stands, or null when nobody is asked. A resolved thread is finished: nobody is waited for. */
export function askState(v: Pick<ThreadView, "value" | "replies" | "inbox">): AskState | null {
  const a = v.value.ask;
  if (!a || v.value.resolved) return null;
  const from = a.after === undefined ? 0 : v.replies.findIndex((r) => r.id === a.after) + 1;
  // The reply they were asked after has not come yet (0): only what they wrote since counts.
  const since = a.after !== undefined && !from ? v.replies.filter((r) => r.value.created >= a.at) : v.replies.slice(from);
  if (v.inbox || since.some((r) => r.value.author.id === a.to.id)) return "answered";
  return a.on === undefined ? "waiting" : "on";
}

const weekend = (d: Date): boolean => d.getDay() === 0 || d.getDay() === 6;
/** A working day after `at`: a question of Friday afternoon has had one on Monday afternoon, and one of a weekend when Monday is over. */
export function workdayAfter(at: number): number {
  const d = new Date(at);
  while (weekend(d)) { d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0); }
  do d.setDate(d.getDate() + 1); while (weekend(d));
  return d.getTime();
}
/**
 * Whether a question may be asked again: more than a working day has gone since it was asked, or since they said they are on it. Asking
 * again starts that day anew for everybody here, so nobody is told of one question twice in a day, whoever presses.
 */
export const mayAskAgain = (ask: Pick<Ask, "at" | "on">, now: number): boolean => now > workdayAfter(Math.max(ask.at, ask.on ?? 0));

/** The threads that wait for me: asked, and not answered yet. */
export const forMe = (views: readonly ThreadView[], me: string): Set<ThreadId> =>
  new Set(views.filter((v) => v.value.ask?.to.id === me && !v.pending && (askState(v) === "waiting" || askState(v) === "on")).map((v) => v.id));

const named = (a: Author): string => a.name.trim() || "Someone";
/** "Waiting for Ben", "Ben is on it", "Ben answered"; to the one who is asked, "Asha asked you", "You are on it", "You answered". */
export function askWords(ask: Ask, state: AskState, me: string): string {
  const mine = ask.to.id === me, who = named(ask.to);
  if (state === "waiting") return mine ? `${ask.by.id === me ? "You" : named(ask.by)} asked you` : `Waiting for ${who}`;
  return mine ? (state === "on" ? "You are on it" : "You answered") : `${who} ${state === "on" ? "is on it" : "answered"}`;
}

/** "5 open, 2 for you" */
export const openWords = (open: number, mine: number): string => [open ? `${open} open` : "", mine ? `${mine} for you` : ""].filter(Boolean).join(", ");

/**
 * The line in the board's chat that brings the ask to their inbox: it mentions them, and says the board, the frame and the
 * question. Nobody else is told, so any other "@" of the text loses its sign.
 */
export function noticeOf(o: { to: Author; label: string; board: string; frame: string; text: string }): string | null {
  const address = userAddress(o.to.id);
  if (!address) return null;
  const name = `@${escaped(o.label)}`;
  const words = o.text.trim().replace(new RegExp(`^${name}[\\s,.:;]*|[\\s,]*${name}$`, "giu"), "").replace(/@(?=\S)/g, "").trim();
  const about = `Question on the ${oneLine(o.board)} board, about ${oneLine(o.frame)}`;
  return `${mentionToken(address)} ${about}${words ? `: ${words}` : "."}`;
}
