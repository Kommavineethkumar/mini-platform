// Asking teammates to look at a review (Labs: the Reader's `labsReviewMarks`; docs/design/review-looks.md): how what comes out of
// the project's shared room is read, and what goes into it. Pure: no DOM, no host, no SDK.
//
//   ask:<person>:<review>      a round: who is asked, by which day, and whether it was closed
//   answer:<person>:<review>   what one person said, once for each revision they read
// Anyone in the project can write any entry. One counts only when the writer the Portal recorded is the person its id names;
// a round only when that person may ask; an answer only for a revision that exists, with that revision's own fingerprint.
import { shownName } from "../live/people";
import type { Note, ReviewView } from "../review";
import { cut, oneLine } from "../study/model";

/** The room of a project. Its name says nothing about any review. */
export const LOOKS_ROOM = "review-looks";
export const LIMITS = { people: 20, line: 280, answers: 8, entries: 1800, bytes: 3_400_000 } as const;

export interface Entry { id: string; value: unknown; by: string; at: number; pending?: boolean }
export type Says = "good" | "changes";
export interface Person { id: string; name: string }
export interface Answer { rev: number; hash: string; says: Says; line: string }

const HASH = /^[0-9a-f]{64}$/;
const BARE = /^[A-Za-z0-9_-]{1,80}$/;
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const isRevision = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 1;

export const askId = (me: string, review: string): string => `ask:${me}:${review}`;
export const answerId = (me: string, review: string): string => `answer:${me}:${review}`;
/** The review an entry of this kind is about, or null when it is another kind or names somebody who did not write it. */
const about = (kind: string, e: Entry): string | null => {
  const head = `${kind}:${e.by}:`;
  if (!e.by || !e.id.startsWith(head)) return null;
  const review = e.id.slice(head.length);
  return BARE.test(review) ? review : null;
};

// ---------------------------------------------------------------------------------------------------------- days

const two = (n: number) => String(n).padStart(2, "0");
/** The day a moment falls on where the person is, as `YYYY-MM-DD`. */
export function dayOf(at: number): string {
  const d = new Date(at);
  return `${String(d.getFullYear()).padStart(4, "0")}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
/** A day that is in the calendar, or undefined. */
export function readDay(v: unknown): string | undefined {
  const m = typeof v === "string" ? /^(20\d\d)-(\d\d)-(\d\d)$/.exec(v) : null;
  if (!m) return undefined;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === v ? (v as string) : undefined;
}
const number = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86_400_000;
const said = (day: string, o: Intl.DateTimeFormatOptions) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { ...o, timeZone: "UTC" });
export const overdue = (day: string | undefined, today: string): boolean => !!day && day < today;
/** "By today", "By Friday", "By Jan 12", "Overdue since Dec 20". */
export function dayWords(day: string, today: string): string {
  const in_ = number(day) - number(today);
  const date = said(day, { month: "short", day: "numeric", ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
  if (in_ < 0) return `Overdue since ${in_ === -1 ? "yesterday" : date}`;
  return `By ${in_ === 0 ? "today" : in_ === 1 ? "tomorrow" : in_ < 7 ? said(day, { weekday: "long" }) : date}`;
}

// ---------------------------------------------------------------------------------------------------------- reading

interface Ask { by: string; name: string; people: Person[]; day?: string; closed?: number; at: number; pending: boolean }

function readAsk(e: Entry, review: string): Ask | null {
  const v = rec(e.value);
  if (about("ask", e) !== review || v?.v !== 1 || !Array.isArray(v.people)) return null;
  const people = new Map<string, Person>();
  for (const raw of v.people.slice(0, LIMITS.people * 2)) {
    const p = rec(raw);
    if (typeof p?.id === "string" && p.id && p.id.length <= 120 && p.id !== e.by && people.size < LIMITS.people) people.set(p.id, { id: p.id, name: shownName(p.name) });
  }
  if (!people.size) return null;
  const day = readDay(v.day);
  return { by: e.by, name: shownName(v.name), people: [...people.values()], ...(day ? { day } : {}), ...(isRevision(v.closed) ? { closed: v.closed } : {}), at: e.at, pending: !!e.pending };
}

/** What a person's entry says, one answer a revision, the last one written counting. */
export function readAnswers(value: unknown): Answer[] {
  const v = rec(value), out = new Map<number, Answer>();
  if (v?.v !== 1 || !Array.isArray(v.answers)) return [];
  for (const raw of v.answers.slice(0, LIMITS.answers * 2)) {
    const a = rec(raw);
    if (!a || !isRevision(a.rev) || typeof a.hash !== "string" || !HASH.test(a.hash) || (a.says !== "good" && a.says !== "changes")) continue;
    const line = a.says === "changes" && typeof a.line === "string" ? cut(oneLine(a.line.slice(0, LIMITS.line * 4)), LIMITS.line) : "";
    out.set(a.rev, { rev: a.rev, hash: a.hash, says: a.says, line });
  }
  return [...out.values()].sort((a, b) => b.rev - a.rev).slice(0, LIMITS.answers);
}

/** What the Portal says about a review; the list of reviews knows less than an open one. */
export interface ReviewFacts {
  id: string;
  latest: number;
  /** Who shared it or added a revision, as far as is known. */
  sharers: ReadonlySet<string>;
  /** Each revision's fingerprint, when known. */
  hashes?: ReadonlyMap<number, string>;
  /** Names the Portal gave: they come before what an entry says of itself. */
  names?: ReadonlyMap<string, string>;
}
/** One person's answer for one revision. */
export interface Look extends Person, Answer { pending: boolean }
export interface Round {
  by: string; byName: string; day?: string;
  /** The revision counted: the newest, or the one it was closed at. */
  rev: number;
  closed: boolean; pending: boolean;
  people: (Person & { look?: Look })[];
}
export interface Looks {
  round?: Round;
  /** Answers for that revision from people who were not asked. */
  others: Look[];
  /** Answers for earlier revisions, newest first. */
  earlier: Look[];
  /** People whose round is only shown once it is known that they manage the project. */
  unsure: string[];
}

export function readLooks(entries: readonly Entry[], review: ReviewFacts, managers?: ReadonlySet<string>): Looks {
  const asks: Ask[] = [], unsure = new Set<string>();
  const looks: Look[] = [], names = new Map<string, string>();
  for (const e of entries) {
    const ask = readAsk(e, review.id);
    if (ask) {
      if (review.sharers.has(ask.by) || managers?.has(ask.by)) asks.push(ask);
      else if (!managers) unsure.add(ask.by);
    } else if (about("answer", e) === review.id) {
      const name = shownName(rec(e.value)?.name);
      names.set(e.by, name);
      for (const a of readAnswers(e.value)) {
        if (a.rev > review.latest || (review.hashes && review.hashes.get(a.rev) !== a.hash)) continue;
        looks.push({ id: e.by, name, ...a, pending: !!e.pending });
      }
    }
  }
  const named = (p: Person): string => shownName(review.names?.get(p.id) ?? names.get(p.id) ?? p.name);
  for (const l of looks) l.name = named(l);
  // The newest round counts, so that whoever manages the project can close or change one that someone else began.
  const [ask] = asks.sort((a, b) => Number(b.pending) - Number(a.pending) || b.at - a.at || (a.by < b.by ? -1 : 1));
  const rev = Math.min(ask?.closed ?? review.latest, review.latest);
  const here = new Map(looks.filter((l) => l.rev === rev).map((l) => [l.id, l]));
  const asked = new Set(ask?.people.map((p) => p.id));
  const byName = (a: Person, b: Person) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1);
  return {
    ...(ask ? { round: {
      by: ask.by, byName: named({ id: ask.by, name: ask.name }), ...(ask.day ? { day: ask.day } : {}), rev, closed: ask.closed !== undefined, pending: ask.pending,
      people: ask.people.map((p) => { const look = here.get(p.id); return { id: p.id, name: named(p), ...(look ? { look } : {}) }; }).sort(byName),
    } } : {}),
    others: [...here.values()].filter((l) => !asked.has(l.id)).sort(byName),
    earlier: looks.filter((l) => l.rev < rev).sort((a, b) => b.rev - a.rev || byName(a, b)),
    unsure: [...unsure],
  };
}

/** The facts of an open review. */
export function factsOf(view: ReviewView): ReviewFacts {
  const names = new Map<string, string>(), sharers = new Set<string>();
  const { createdBy } = view.review;
  if (createdBy?.id) { sharers.add(createdBy.id); names.set(createdBy.id, createdBy.name); }
  for (const r of view.revisions) if (r.createdBy?.id) { sharers.add(r.createdBy.id); names.set(r.createdBy.id, r.createdBy.name); }
  for (const n of view.comments) for (const { author } of [n, ...n.replies]) if (author?.id) names.set(author.id, author.name);
  return { id: view.review.id, latest: view.review.latestRevision, sharers, names, hashes: new Map(view.revisions.map((r) => [r.revision, r.sha256])) };
}

// ---------------------------------------------------------------------------------------------------------- words

export interface Tally { asked: number; looked: number; changes: number; done: boolean; allGood: boolean }
export function tally(r: Round): Tally {
  const looked = r.people.filter((p) => p.look).length, changes = r.people.filter((p) => p.look?.says === "changes").length;
  const done = looked === r.people.length;
  return { asked: r.people.length, looked, changes, done, allGood: done && !changes };
}
export const SAYS: Record<Says, string> = { good: "Looks good", changes: "Needs changes" };
export const NOT_YET = "Has not looked yet";

/** "2 of 3 looked, 1 needs changes". */
export function summaryWords(r: Round, me?: string): string {
  const t = tally(r), only = r.people[0];
  if (r.people.length === 1 && only) {
    const you = only.id === me;
    return only.look ? `${you ? "You" : only.name} looked: ${SAYS[only.look.says].toLowerCase()}` : you ? "You have not looked yet" : `${only.name} has not looked yet`;
  }
  const who = t.done ? (t.asked === 2 ? "Both looked" : `All ${t.asked} looked`) : `${t.looked} of ${t.asked} looked`;
  if (t.changes) return `${who}, ${t.changes} ${t.changes === 1 ? "needs" : "need"} changes`;
  return t.done ? `${who}, looks good to all` : who;
}
/** The day, while somebody has still to answer. */
export const roundDay = (r: Round, today: string): string => (r.day && !r.closed && !tally(r).done ? dayWords(r.day, today) : "");

export const waitsFor = (r: Round | undefined, me: string): boolean => !!r && !r.closed && r.people.some((p) => p.id === me && !p.look);

/** The same in short, for a row in the list of reviews. "" when nobody was asked. */
export function shortWords(r: Round | undefined, me: string, today: string): string {
  if (!r) return "";
  if (r.closed) return `Closed: ${summaryWords(r, me)}`;
  return [waitsFor(r, me) ? "Waits for you" : summaryWords(r, me), roundDay(r, today)].filter(Boolean).join(" · ");
}

/** What waits for me (overdue and nearest day first), then open rounds of mine, then the rest as they came: newest first. */
export function inOrder<T extends { round?: Round }>(rows: readonly T[], me: string): T[] {
  const rank = ({ round: r }: T) => (waitsFor(r, me) ? 0 : r && !r.closed && r.by === me ? 1 : 2);
  const day = (x: T) => (rank(x) < 2 ? x.round?.day ?? "9999" : "");
  return rows.map((row, i) => ({ row, i })).sort((a, b) => rank(a.row) - rank(b.row) || day(a.row).localeCompare(day(b.row)) || a.i - b.i).map(({ row }) => row);
}

// ---------------------------------------------------------------------------------------------------------- writing

export type Op = { op: "set"; id: string; value: unknown } | { op: "del"; id: string };

export const askOp = (me: Person, review: string, people: readonly Person[], day: string | undefined, closedAt?: number): Op => ({
  op: "set", id: askId(me.id, review),
  value: { v: 1, name: shownName(me.name), people: people.filter((p) => p.id !== me.id).slice(0, LIMITS.people).map((p) => ({ id: p.id, name: shownName(p.name) })), ...(day ? { day } : {}), ...(closedAt ? { closed: closedAt } : {}) },
});

/** My entry with this revision's answer changed (or taken back); my answers for other revisions stay. */
export function answerOp(entries: readonly Entry[], me: Person, review: string, rev: number, answer: Omit<Answer, "rev"> | null): Op {
  const id = answerId(me.id, review), had = entries.find((e) => e.id === id && e.by === me.id);
  const kept = readAnswers(had?.value).filter((a) => a.rev !== rev);
  const answers = (answer ? [{ ...answer, rev }, ...kept] : kept).sort((a, b) => b.rev - a.rev).slice(0, LIMITS.answers);
  if (!answers.length) return { op: "del", id };
  return { op: "set", id, value: { v: 1, name: shownName(me.name), answers: answers.map((a) => ({ rev: a.rev, hash: a.hash, says: a.says, ...(a.says === "changes" && a.line ? { line: cut(oneLine(a.line), LIMITS.line) } : {}) })) } };
}

/** Whether there is room for this. Something already there can always be changed or taken out. */
export function fits(entries: readonly Entry[], op: Op): boolean {
  if (op.op === "del" || entries.some((e) => e.id === op.id)) return true;
  return entries.length < LIMITS.entries && new TextEncoder().encode(JSON.stringify([entries.map((e) => [e.id, e.value]), op.value])).length < LIMITS.bytes;
}

// ---------------------------------------------------------------------------------------------------------- people to ask

export interface MemberRow { id: string; name: string; role: string; email: string }
export interface Members { project: MemberRow[] | null; workspace: MemberRow[] | null; org: MemberRow[] | null }

/** A list of members as the Portal sent it, with the rows that cannot be used left out. Null: it did not come. */
export function readMembers(raw: unknown): MemberRow[] | null {
  const list = rec(raw)?.members;
  if (!Array.isArray(list)) return null;
  return list.flatMap((m) => {
    const v = rec(m);
    if (typeof v?.userId !== "string" || !v.userId || (typeof v.status === "string" && v.status !== "active")) return [];
    const email = typeof v.email === "string" ? cut(oneLine(v.email), 120) : "";
    return [{ id: v.userId, name: shownName(typeof v.name === "string" && v.name.trim() ? v.name : email), role: String(v.role ?? ""), email }];
  });
}

/** Who manages the project, by the Portal's rule for adding a revision to someone else's review. */
export function managersOf(m: Members): Set<string> {
  const ids = (rows: MemberRow[] | null, roles: string[]) => (rows ?? []).filter((r) => roles.includes(r.role)).map((r) => r.id);
  return new Set([...ids(m.project, ["manager"]), ...ids(m.workspace, ["admin"]), ...ids(m.org, ["owner", "admin"])]);
}

export interface Choice extends Person { email?: string }
/**
 * Who can be asked: the project's and the workspace's members and the people seen in the review, without me and without those who
 * may only look (they could not answer). Nobody else: Reader makes no names up.
 */
export function choicesOf(m: Members | null, seen: readonly Person[], me: string): Choice[] {
  const guests = new Set((m?.org ?? []).filter((r) => r.role === "guest").map((r) => r.id));
  const manages = m ? managersOf(m) : new Set<string>();
  const role = new Map<string, string>();
  for (const r of m?.workspace ?? []) role.set(r.id, r.role);
  for (const r of m?.project ?? []) if (r.role !== "viewer" || !role.has(r.id)) role.set(r.id, r.role);
  const out = new Map<string, Choice>();
  for (const r of [...m?.project ?? [], ...m?.workspace ?? []]) out.set(r.id, { id: r.id, name: r.name, ...(r.email ? { email: r.email } : {}) });
  for (const p of seen) if (!out.has(p.id)) out.set(p.id, { id: p.id, name: shownName(p.name) });
  return [...out.values()].filter((p) => p.id !== me && !guests.has(p.id) && (role.get(p.id) !== "viewer" || manages.has(p.id)))
    .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

// ---------------------------------------------------------------------------------------------------------- open comments

/** Comments that nobody has resolved: those on the revision shown first, by page, then the others, newest revision first. */
export function openComments(notes: readonly Note[], resolved: (id: string) => boolean, revision: number): Note[] {
  return notes.filter((n) => !resolved(n.id)).sort(openOrder(revision));
}
const openOrder = (revision: number) => (a: Note, b: Note): number =>
  Number(b.revision === revision) - Number(a.revision === revision) || b.revision - a.revision || a.anchor.page - b.anchor.page || a.createdAt - b.createdAt || Number(a.id > b.id) - Number(a.id < b.id);
/** The one after `last` (or before it, with `back`), whether or not that one is still open; round again at the end. */
export function nextOpen(open: readonly Note[], last: Note | undefined, revision: number, back = false): Note | undefined {
  const order = openOrder(revision);
  if (back) return (last && open.filter((n) => order(n, last) < 0).at(-1)) ?? open.at(-1);
  return (last && open.find((n) => order(n, last) > 0)) ?? open[0];
}
