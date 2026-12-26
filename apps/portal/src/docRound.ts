// A review of a shared document, between the person who shared it and the people who look at it: who was asked, what each of them
// said about which revision, and whose turn it is. Pure; docRoundApi.ts reads and sends, sections/DocumentRound.tsx draws.
//
// Who is asked and what they answer is kept in Reader's shared room of the project (docs/design/review-looks.md), so Reader and
// Portal always tell the same story:
//   ask:<person>:<review>      who is asked, by which day, and at which revision it was finished (`closed`). Portal's own, which
//                              Reader passes over: `ready`, what was changed, and for each person `since` and `reminded`
//   answer:<person>:<review>   what one person said, once for each revision they read
// Anyone who may write in the project can write any entry. One counts only when the writer the Portal recorded is the person its
// id names, a round only from somebody who shared the document or manages the project, and an answer only with that revision's
// own fingerprint. "Dealt with" is an ordinary reply to a note, so it reads as a sentence in Reader too.
import type { ReviewDetail, ReviewNote } from "./docReview";
import { andList } from "./touch";
import { plural } from "./util";

export const LOOKS_ROOM = "review-looks";
export const LINE_MAX = 280;
const PEOPLE_MAX = 20, ANSWERS_MAX = 8, NAME_MAX = 60;

export interface Person { id: string; name: string }
export interface Entry { id: string; value: unknown; by: string; at: number; seq: number }
export interface Room { entries: readonly Entry[]; /** This person may answer and ask here. */ canWrite: boolean }
export type Says = "good" | "changes";
export interface Look { rev: number; hash: string; says: Says; line: string; at: number }
/** `since`: when this person was asked, where the entry was written again later. `reminded`: when they were last reminded. */
export interface AskedPerson extends Person { since?: number; reminded?: number }
export interface Ask { by: Person; people: AskedPerson[]; day?: string; /** Finished, at this revision. */ closed?: number; at: number; /** What was changed, for this revision. */ ready?: { rev: number; line: string } }

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const isRevision = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 1;
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;
/** One line, without the characters that hide or turn round the text beside them. */
export const oneLine = (s: string): string => s.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim();
const cut = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const nameIn = (v: unknown): string => (typeof v === "string" ? oneLine(v).slice(0, NAME_MAX).trim() : "") || "A teammate";

export const askId = (me: string, review: string): string => `ask:${me}:${review}`;
export const answerId = (me: string, review: string): string => `answer:${me}:${review}`;
/** The review an entry of this kind is about, or null when it names somebody who did not write it. */
function about(kind: "ask" | "answer", e: Entry): string | null {
  const head = `${kind}:${e.by}:`;
  return e.by && e.id.startsWith(head) ? e.id.slice(head.length) || null : null;
}

/** The room as the Portal answered it. An entry that is not whole is left out. */
export function roomOf(raw: unknown): Room {
  const r = rec(raw), entries: Entry[] = [];
  for (const [id, v] of Object.entries(rec(r?.entries) ?? {})) {
    const e = rec(v);
    if (e && e.tomb !== true && typeof e.by === "string") entries.push({ id, value: e.value, by: e.by, at: Number(e.at) || 0, seq: Number(e.seq) || 0 });
  }
  return { entries, canWrite: rec(r?.capabilities)?.canWrite === true };
}

function readAsk(e: Entry): Ask | null {
  const v = rec(e.value);
  if (v?.v !== 1 || !Array.isArray(v.people)) return null;
  const people = new Map<string, AskedPerson>();
  for (const raw of v.people.slice(0, PEOPLE_MAX * 2)) {
    const p = rec(raw);
    if (typeof p?.id === "string" && p.id && p.id.length <= 120 && p.id !== e.by && people.size < PEOPLE_MAX) people.set(p.id, { id: p.id, name: nameIn(p.name), ...(isTime(p.since) ? { since: p.since } : {}), ...(isTime(p.reminded) ? { reminded: p.reminded } : {}) });
  }
  if (!people.size) return null;
  const ready = rec(v.ready);
  return {
    by: { id: e.by, name: nameIn(v.name) }, people: [...people.values()], at: e.at,
    ...(typeof v.day === "string" && /^20\d\d-\d\d-\d\d$/.test(v.day) && !Number.isNaN(Date.parse(v.day)) ? { day: v.day } : {}),
    ...(isRevision(v.closed) ? { closed: v.closed } : {}),
    ...(ready && isRevision(ready.rev) && typeof ready.line === "string" && oneLine(ready.line) ? { ready: { rev: ready.rev, line: cut(oneLine(ready.line), LINE_MAX) } } : {}),
  };
}

export function readLooks(e: Pick<Entry, "value" | "at">): Look[] {
  const v = rec(e.value), out = new Map<number, Look>();
  if (v?.v !== 1 || !Array.isArray(v.answers)) return [];
  for (const raw of v.answers.slice(0, ANSWERS_MAX * 2)) {
    const a = rec(raw);
    if (!a || !isRevision(a.rev) || typeof a.hash !== "string" || !/^[0-9a-f]{64}$/.test(a.hash) || (a.says !== "good" && a.says !== "changes")) continue;
    out.set(a.rev, { rev: a.rev, hash: a.hash, says: a.says, line: a.says === "changes" && typeof a.line === "string" ? cut(oneLine(a.line), LINE_MAX) : "", at: e.at });
  }
  return [...out.values()].sort((a, b) => b.rev - a.rev).slice(0, ANSWERS_MAX);
}

/** Every round in the room, by the review it is about: the newest one a person began, not yet checked for who may begin one. */
export function asksIn(room: Room): { review: string; ask: Ask }[] {
  return room.entries.flatMap((e) => {
    const review = about("ask", e), ask = review ? readAsk(e) : null;
    return review && ask ? [{ review, ask }] : [];
  }).sort((a, b) => b.ask.at - a.ask.at);
}
/** Which revisions a person answered for, as the room says it. For a list that has not read the documents; `standingOf` checks. */
export const answeredBy = (room: Room, person: string, review: string): number[] =>
  room.entries.filter((e) => e.by === person && e.id === answerId(person, review)).flatMap((e) => readLooks(e).map((l) => l.rev));

// ---------------------------------------------------------------- notes

/** What a reply says when it settles its note, or opens it again. The newest of the two counts, whoever wrote it. */
export const DEALT = "Dealt with.", STILL_OPEN = "Still open.";
const marks = (body: string) => (/^Dealt with\.(?:\s|$)/.test(body) ? "dealt" : /^Still open\.(?:\s|$)/.test(body) ? "open" : undefined);
export const dealtBody = (words = ""): string => [DEALT, words.trim()].filter(Boolean).join("\n");

export interface NoteState { open: boolean; /** Who said so last, when somebody did. */ by?: string; byId?: string }
export function noteState(n: Pick<ReviewNote, "replies">): NoteState {
  const last = n.replies.filter((r) => marks(r.body)).at(-1);
  return last ? { open: marks(last.body) === "open", by: last.author.name, ...(last.author.id ? { byId: last.author.id } : {}) } : { open: true };
}
/** Whether somebody who shares the document answered this note, and who: the last one to do so. */
export const answererOf = (n: ReviewNote, sharers: ReadonlySet<string>): string | undefined =>
  n.replies.filter((r) => r.author.id && sharers.has(r.author.id) && r.author.id !== n.author.id).at(-1)?.author.name;

// ---------------------------------------------------------------- where it stands

export interface Reviewer extends Person {
  asked: boolean;
  /** When they were asked, and last reminded. */
  since?: number; reminded?: number;
  /** What they said about the newest revision. */
  look?: Look;
  /** The newest thing they said about an earlier one. */
  before?: Look;
  notes: number;
  /** Notes of theirs that nobody has dealt with. */
  open: number;
  /** The newest revision they answered for or wrote a note on; 0 when neither. */
  seen: number;
}
export interface Standing {
  latest: number;
  ask?: Ask;
  /** The round is over: nobody is waited for. */
  closed: boolean;
  /** Those who were asked know of the newest revision: they were asked, or told, after it was shared. */
  told: boolean;
  reviewers: Reviewer[];
  open: number;
  /** Who shared the document or added a revision. */
  sharers: ReadonlySet<string>;
  /** Rounds by these people count once it is known that they manage the project. */
  unsure: string[];
}

export function sharersOf(d: ReviewDetail): Set<string> {
  return new Set([d.review.createdBy?.id, ...(d.revisions ?? []).map((r) => r.createdBy?.id)].filter((id): id is string => !!id));
}

export function standingOf(d: ReviewDetail, room: Room | undefined, managers?: ReadonlySet<string>): Standing {
  const { id, latestRevision: latest } = d.review, sharers = sharersOf(d), unsure = new Set<string>();
  const hashes = new Map((d.revisions ?? []).map((r) => [r.revision, r.sha256]));
  const people = new Map<string, Reviewer>(), names = new Map<string, string>();
  const at = (p: Person, asked = false): Reviewer => {
    let r = people.get(p.id);
    if (!r) { r = { id: p.id, name: p.name, asked, notes: 0, open: 0, seen: 0 }; people.set(p.id, r); }
    return r;
  };
  const [ask] = asksIn(room ?? { entries: [], canWrite: false }).filter((a) => a.review === id).flatMap(({ ask: a }) => {
    if (sharers.has(a.by.id) || managers?.has(a.by.id)) return [a];
    if (!managers) unsure.add(a.by.id);
    return [];
  });
  for (const p of ask?.people ?? []) Object.assign(at(p, true), { since: p.since ?? ask?.at }, p.reminded ? { reminded: p.reminded } : {});
  for (const e of room?.entries ?? []) {
    if (about("answer", e) !== id) continue;
    for (const l of readLooks(e)) {
      if (l.rev > latest || hashes.get(l.rev) !== l.hash) continue;
      const r = at({ id: e.by, name: nameIn(rec(e.value)?.name) });
      if (l.rev === latest) r.look = l; else r.before ??= l;
      r.seen = Math.max(r.seen, l.rev);
    }
  }
  for (const n of d.comments) {
    if (n.author.id) names.set(n.author.id, n.author.name);
    for (const { author } of n.replies) if (author.id) names.set(author.id, author.name);
    if (!n.author.id || (sharers.has(n.author.id) && !people.has(n.author.id))) continue;
    const r = at({ id: n.author.id, name: n.author.name });
    r.notes++;
    if (noteState(n).open) r.open++;
    r.seen = Math.max(r.seen, n.revision);
  }
  // The Portal's own names come before what an entry says of itself.
  for (const r of people.values()) r.name = names.get(r.id) ?? r.name;
  const born = d.revisions?.find((r) => r.revision === latest)?.createdAt ?? 0;
  return {
    latest, ...(ask ? { ask } : {}), closed: ask?.closed !== undefined, told: !!ask && ask.at >= born,
    reviewers: [...people.values()].sort((a, b) => Number(b.asked) - Number(a.asked) || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1)),
    open: [...people.values()].reduce((n, r) => n + r.open, 0), sharers, unsure: [...unsure],
  };
}

export const waitsFor = (st: Standing, me: string): boolean => !st.closed && st.reviewers.some((r) => r.id === me && r.asked && !r.look);

// ---------------------------------------------------------------- the next step

export type Next =
  /** The author asks somebody to look. */
  | { kind: "ask" }
  /** The document changed since these people looked, or were asked. */
  | { kind: "tell"; people: Reviewer[] }
  /** The author has open notes to answer. */
  | { kind: "answer"; count: number }
  /** This person was asked and has not answered for the newest revision. */
  | { kind: "review" }
  /** Everybody asked says it looks good and no note is open. */
  | { kind: "finish" }
  /** These people were asked a few working days ago and have not looked. */
  | { kind: "remind"; people: Reviewer[] };

/** The same day on this person's clock. */
export const sameDay = (a: number, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString();

/** What is not settled yet, in sentences: what finishing now would leave as it is. Empty when everybody asked agrees. */
export function leftOver(st: Standing, me: string): string[] {
  const names = (people: readonly Reviewer[]) => whoWords(people.map((r) => (r.id === me ? { ...r, name: "You" } : r)));
  const have = (people: readonly Reviewer[]) => (people.length > 1 || people[0]?.id === me ? "have" : "has");
  const asked = st.reviewers.filter((r) => r.asked && !r.look), away = asked.filter((r) => r.seen < st.latest), quiet = asked.filter((r) => r.seen >= st.latest);
  const want = st.reviewers.filter((r) => r.look?.says === "changes"), open = st.reviewers.filter((r) => r.open);
  return [
    away.length ? `${names(away)} ${have(away)} not looked${st.latest > 1 ? ` at revision ${st.latest}` : ""} yet.` : "",
    quiet.length ? `${names(quiet)} ${have(quiet)} not said how it looks.` : "",
    want.length ? `${names(want)} ${want.length > 1 || want[0]?.id === me ? "want" : "wants"} changes.` : "",
    st.open ? `${plural(st.open, "note")} from ${names(open)} ${st.open === 1 ? "is" : "are"} still open.` : "",
  ].filter(Boolean);
}
/** Everybody asked says that the newest revision looks good, and no note is open. */
export const agreed = (st: Standing): boolean => st.reviewers.some((r) => r.asked) && !leftOver(st, "").length;

/**
 * The one thing this person can do next, or null when it is somebody else's turn. `author`: may share a new revision. `late`: who
 * may be reminded today (docFinish.ts).
 */
export function nextStep(st: Standing, me: string, author: boolean, late: readonly Reviewer[] = []): Next | null {
  if (waitsFor(st, me)) return { kind: "review" };
  if (!author) return null;
  const others = st.reviewers.filter((r) => r.id !== me);
  if (st.closed) {
    // Finished, and then a new revision came: whoever looked is told, which opens the review again.
    if (st.ask?.closed === undefined || st.ask.closed >= st.latest) return null;
    const people = others.filter((r) => !r.look);
    return people.length ? { kind: "tell", people } : { kind: "ask" };
  }
  if (!st.told && st.latest > 1) {
    const people = others.filter((r) => !r.look && (r.asked || r.seen));
    if (people.length) return { kind: "tell", people };
  }
  if (st.open) return { kind: "answer", count: st.open };
  if (st.ask && agreed(st)) return { kind: "finish" };
  if (late.length) return { kind: "remind", people: [...late] };
  return st.ask || others.some((r) => r.look) ? null : { kind: "ask" };
}
/** Who asked or told whom, for whoever wants to be sure that it went: "You told Ben revision 2 is ready". */
export function askedWords(st: Standing, me: string): string {
  const { ask } = st;
  if (!ask) return "";
  const by = ask.by.id === me ? "You" : ask.by.name, who = whoWords(st.reviewers.filter((r) => r.asked).map((r) => (r.id === me ? { ...r, name: "you" } : r)));
  return ask.ready?.rev === st.latest || (st.latest > 1 && st.told && st.reviewers.some((r) => r.asked && r.seen && r.seen < st.latest)) ? `${by} told ${who} that revision ${st.latest} is ready` : `${by} asked ${who}`;
}
/** Names who is told. Only for people who all looked at an earlier revision is it another look. */
export const tellWords = (people: readonly (Person & { seen?: number })[], latest: number): string =>
  `Tell ${whoWords(people)} ${people.every((p) => p.seen) ? "it is ready for another look" : `about revision ${latest}`}`;
export const whoWords = (people: readonly Person[]): string => (people.length > 3 ? `${people.length} people` : andList(people.map((p) => p.name)));

export function nextWords(n: Next, latest: number): string {
  switch (n.kind) {
    case "ask": return "Ask for a review…";
    case "tell": return tellWords(n.people, latest);
    case "answer": return `Answer ${plural(n.count, "open note")}`;
    case "review": return "Review";
    case "finish": return "Finish this review…";
    case "remind": return `Remind ${whoWords(n.people)}…`;
  }
}

// ---------------------------------------------------------------- words

/** ", 2 of 3 notes still open". `counted`: the sentence has just said how many notes there are. */
const openWords = (r: Reviewer, counted = false): string => {
  if (!r.notes) return "";
  if (!r.open) return counted ? ", now dealt with" : r.notes === 1 ? ", and the note is dealt with" : ", and all notes are dealt with";
  return counted ? `, ${r.open === r.notes ? "" : `${r.open} `}still open` : r.open === r.notes ? `, with ${plural(r.open, "note")} still open` : `, with ${r.open} of ${r.notes} notes still open`;
};

function personWords(r: Reviewer, st: Standing, me: string): string {
  const you = r.id === me, who = you ? "You" : r.name, have = you ? "have" : "has";
  if (r.look) return `${r.look.says === "good" ? `${who} ${you ? "say" : "says"} it looks good` : `${who} ${you ? "want" : "wants"} changes`}${openWords(r)}`;
  if (r.seen === st.latest) return `${who} left ${plural(r.notes, "note")}${openWords(r, true)}, and ${have} not said how it looks`;
  if (!r.seen) return `${who} ${you ? "were" : "was"} asked and ${have} not looked yet`;
  const then = r.before ? `${r.before.says === "changes" ? "wanted changes in" : "liked"} revision ${r.before.rev}${openWords(r)}` : `left ${plural(r.notes, "note")} on revision ${r.seen}${openWords(r, true)}`;
  return `${who} ${then}, and ${have} not looked at revision ${st.latest} yet`;
}

/** Where the document stands, in a sentence or two: who was asked, who has looked, who wants changes and how many notes are open. */
export function standingWords(st: Standing, me: string): string {
  const all = st.reviewers;
  if (!all.length) return "Nobody has been asked to review it yet.";
  const asked = all.filter((r) => r.asked), looked = asked.filter((r) => r.look || r.seen === st.latest).length, changes = all.filter((r) => r.look?.says === "changes").length;
  const said = all.length <= 3 ? all.map((r) => `${personWords(r, st, me)}.`)
    : [asked.length ? `${looked} of ${asked.length} have looked.` : `${plural(all.length, "person", "people")} looked without being asked.`,
      changes ? `${changes} ${changes === 1 ? "wants" : "want"} changes.` : "", st.open ? `${plural(st.open, "note")} still open.` : ""].filter(Boolean);
  const at = st.ask?.closed ?? 0;
  if (st.closed && at < st.latest) return `Finished at revision ${at}. Revision ${st.latest} came after that, and nobody has been asked about it.`;
  return [...(st.closed ? [`Finished at revision ${st.latest}.`] : []), ...said].join(" ");
}

// ---------------------------------------------------------------- writing

const named = (p: AskedPerson): AskedPerson => ({ id: p.id, name: nameIn(p.name), ...(p.since ? { since: p.since } : {}), ...(p.reminded ? { reminded: p.reminded } : {}) });
/** Who is asked now. The day of an earlier round stays while it has not passed. */
export const askValue = (me: Person, people: readonly AskedPerson[], o: { day?: string | undefined; ready?: { rev: number; line: string } | undefined; closed?: number } = {}) => ({
  v: 1, name: nameIn(me.name), people: people.filter((p) => p.id !== me.id).slice(0, PEOPLE_MAX).map(named), ...(o.day ? { day: o.day } : {}),
  ...(o.ready && oneLine(o.ready.line) ? { ready: { rev: o.ready.rev, line: cut(oneLine(o.ready.line), LINE_MAX) } } : {}), ...(o.closed ? { closed: o.closed } : {}),
});
/** This person's entry with their answer for one revision; what they said about the others stays. */
export function answerValue(had: Entry | undefined, me: Person, look: Pick<Look, "rev" | "hash" | "says" | "line">) {
  const answers = [look, ...(had ? readLooks(had).filter((l) => l.rev !== look.rev) : [])].sort((a, b) => b.rev - a.rev).slice(0, ANSWERS_MAX);
  return { v: 1, name: nameIn(me.name), answers: answers.map((a) => ({ rev: a.rev, hash: a.hash, says: a.says, ...(a.says === "changes" && oneLine(a.line) ? { line: cut(oneLine(a.line), LINE_MAX) } : {}) })) };
}

export interface MemberRow { userId: string; name: string; email?: string | undefined; role?: string | undefined }
/** `sub` tells two people of one name apart. */
export interface Choice extends Person { sub?: string }
const canManage = (rows: readonly MemberRow[] | null, roles: readonly string[]) => (rows ?? []).filter((r) => roles.includes(r.role ?? "")).map((r) => r.userId);
export interface Members { project: MemberRow[] | null; workspace: MemberRow[] | null; org: MemberRow[] | null }
export const managersOf = (m: Members): Set<string> =>
  new Set([...canManage(m.project, ["manager"]), ...canManage(m.workspace, ["admin"]), ...canManage(m.org, ["owner", "admin"])]);
/** Who can be asked: people of the project and its workspace who may answer. Not those who may only look, and not `me`. */
export function whoCanReview(m: Members, me: string): Choice[] {
  const guests = new Set((m.org ?? []).filter((r) => r.role === "guest").map((r) => r.userId)), manages = managersOf(m);
  const role = new Map<string, string>(), out = new Map<string, Choice>();
  for (const r of m.workspace ?? []) role.set(r.userId, r.role ?? "");
  for (const r of m.project ?? []) if (r.role !== "viewer" || !role.has(r.userId)) role.set(r.userId, r.role ?? "");
  for (const r of [...(m.project ?? []), ...(m.workspace ?? [])]) if (r.userId) out.set(r.userId, { id: r.userId, name: nameIn(r.name), ...(r.email ? { sub: r.email } : {}) });
  const list = [...out.values()], twice = (n: string) => list.filter((p) => p.name === n).length > 1;
  return list.map((p): Choice => (twice(p.name) ? p : { id: p.id, name: p.name })).filter((p) => p.id !== me && !guests.has(p.id) && (role.get(p.id) !== "viewer" || manages.has(p.id)))
    .sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}
