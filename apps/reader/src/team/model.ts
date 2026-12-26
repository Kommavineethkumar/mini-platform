// Team highlights (Labs: the Reader's `labsTeamMarks`; docs/design/reader-team-highlights.md): what goes into the team's shared
// space, how what comes out of it is read, and what this device still has to send. Pure: no DOM, no host, no SDK.
//
// One space for each workspace or project holds every shared document's highlights, one entry for each thing:
//   share:<person>:<file>   "I share my highlights in this document": its title, my name, the file's fingerprint and size
//   mark:<person>:<id>      one highlight: page, words (at most LIMITS.quote), where they stand on the page, my note
//   reply:<person>:<id>     one reply to a highlight
// Anyone in the team can write any entry, so an entry counts only when the writer the Portal recorded is the person its id
// names, and a highlight only while its author's share of that document is there. Everything else is passed over.
import { shownName } from "../live/people";
import { cut, noteText, oneLine, readStudy, type Excerpt } from "../study/model";

/** The name of the space. The fingerprint is not in it: opening it says nothing about what is being read. */
export const SPACE = "team-highlights";
export const LIMITS = {
  quote: 500, reply: 280, title: 200, name: 60,
  /** Highlights read from one person in one document, and replies read to one highlight. */
  perPerson: 400, replies: 50,
  /** Where new things stop: well inside the Portal's 2000 entries and 4 MB. */
  entries: 1800, bytes: 3_400_000,
} as const;

export interface Entry { id: string; value: unknown; by: string; at: number }
export interface ShareValue { doc: string; size: number; title: string; name: string }
export interface MarkValue { doc: string; page: number; quote: string; note: string; rects: Excerpt["rects"]; rot: Excerpt["rot"]; at: number }
export interface ReplyValue { to: string; text: string; name: string }

export interface Share extends ShareValue { by: string }
export interface Reply { id: string; by: string; name: string; text: string; at: number }
/** A teammate's highlight. `excerpt.id` is what the page and the list know it by; it is never one of the person's own ids. */
export interface TeamMark { entry: string; by: string; name: string; hue: number; excerpt: Excerpt }

const DOC = /^[0-9a-f]{64}$/;
const ID = /^x[a-z0-9]{10}$/;
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

export const shareId = (me: string, doc: string): string => `share:${me}:${doc}`;
export const markId = (me: string, excerpt: string): string => `mark:${me}:${excerpt}`;
export const replyId = (me: string, id: string): string => `reply:${me}:${id}`;
/** What comes after `kind:<writer>:`, or null when the entry is of another kind or names somebody who did not write it. */
const own = (kind: string, e: Entry): string | null => {
  const head = `${kind}:${e.by}:`;
  return e.by && e.id.startsWith(head) ? e.id.slice(head.length) : null;
};

/** The person's colour, as the SDK gives it to people who are here (sdk/js/src/collab.ts `hueOf`), so it is the same everywhere. */
export const hueOf = (id: string): number => { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0; return h % 8; };

export function readShare(e: Entry): Share | null {
  const doc = own("share", e), v = rec(e.value);
  if (doc === null || !DOC.test(doc) || v?.doc !== doc || !Number.isSafeInteger(v.size) || (v.size as number) <= 0) return null;
  const title = typeof v.title === "string" ? cut(oneLine(v.title), LIMITS.title) : "";
  return { by: e.by, doc, size: v.size as number, title, name: shownName(v.name) };
}

export const readShares = (entries: readonly Entry[]): Share[] => entries.flatMap((e) => readShare(e) ?? []);

/** A highlight's passage, through the same checks as one kept on this device. `pages`: the PDF's, so that none is past its end. */
function readMark(e: Entry, doc: string, pages: number): Excerpt | null {
  const id = own("mark", e), v = rec(e.value);
  if (id === null || !ID.test(id) || v?.doc !== doc) return null;
  const quote = typeof v.quote === "string" ? cut(v.quote, LIMITS.quote) : "";
  const at = readStudy({ v: 1, excerpts: [{ id, page: v.page, quote, rects: v.rects, rot: v.rot, note: v.note, parent: null, chapter: "", hue: "amber", at: v.at }] }, pages).excerpts[0];
  return at ? { ...at, id: `team:${encodeURIComponent(e.by)}:${id}` } : null;
}

function readReply(e: Entry): (Reply & { to: string }) | null {
  const id = own("reply", e), v = rec(e.value);
  if (!id || typeof v?.to !== "string" || typeof v.text !== "string") return null;
  const text = cut(noteText(v.text.slice(0, LIMITS.reply * 4)), LIMITS.reply);
  return text ? { id: e.id, by: e.by, name: shownName(v.name), text, at: e.at, to: v.to } : null;
}

export interface TeamDoc {
  /** My own share of this document is in the space, from whichever computer. */
  mine: boolean;
  /** The entries of my highlights that teammates can see. */
  own: ReadonlySet<string>;
  /** The other people who share it. */
  sharers: Share[];
  /** Their highlights, by page and then down it. */
  marks: TeamMark[];
  /** Replies by the entry they answer, oldest first. */
  replies: ReadonlyMap<string, readonly Reply[]>;
}
export const NO_TEAM: TeamDoc = { mine: false, own: new Set(), sharers: [], marks: [], replies: new Map() };

/** What the space holds about one document. */
export function readTeam(entries: readonly Entry[], doc: string | null, me: string, pages: number): TeamDoc {
  if (!doc) return NO_TEAM;
  const shares = new Map(readShares(entries).filter((s) => s.doc === doc).map((s) => [s.by, s]));
  if (!shares.size) return NO_TEAM;
  const marks: TeamMark[] = [], seenByAll = new Set<string>(), count = new Map<string, number>(), replies = new Map<string, Reply[]>();
  for (const e of entries) {
    const reply = readReply(e);
    if (reply) {
      const { to, ...r } = reply, list = replies.get(to) ?? [];
      list.push(r);
      replies.set(to, list);
      continue;
    }
    if (e.by === me && shares.has(me) && own("mark", e) !== null && rec(e.value)?.doc === doc) seenByAll.add(e.id);
    const share = shares.get(e.by), n = count.get(e.by) ?? 0;
    if (!share || e.by === me || n >= LIMITS.perPerson) continue;
    const excerpt = readMark(e, doc, pages);
    if (!excerpt) continue;
    count.set(e.by, n + 1);
    marks.push({ entry: e.id, by: e.by, name: share.name, hue: hueOf(e.by), excerpt });
  }
  marks.sort((a, b) => a.excerpt.page - b.excerpt.page || (a.excerpt.rects[0]?.y ?? 0) - (b.excerpt.rects[0]?.y ?? 0) || (a.entry < b.entry ? -1 : 1));
  for (const [to, list] of replies) replies.set(to, list.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1)).slice(-LIMITS.replies));
  return { mine: shares.has(me), own: seenByAll, sharers: [...shares.values()].filter((s) => s.by !== me).sort((a, b) => a.name.localeCompare(b.name) || (a.by < b.by ? -1 : 1)), marks, replies };
}

// ---------------------------------------------------------------------------------------------- what this device sends

/** Kept on this device for one document in one workspace or project. */
export interface Kept {
  /** This computer sends highlights made at or after `since` (0: all of them). `sent`: the ones it has sent. Absent: none. */
  share?: { since: number; sent: string[] };
  /** Whose highlights show. Absent: the person has not said. */
  view?: "everyone" | "mine";
  /** The entries of teammates (highlights and replies) that were there or have been looked at. Absent: this has not begun. */
  seen?: string[];
}
/** More than one document's worth of entries: past this, only the ones still in the space are remembered. */
const SEEN_MAX = 2500;
export const keptKey = (scope: string, doc: string): string => `mini.reader.teammarks.v1:${encodeURIComponent(scope)}:${doc}`;

export function readKept(v: unknown): Kept {
  const r = rec(v), s = rec(r?.share);
  return {
    ...(s && typeof s.since === "number" && s.since >= 0 && Array.isArray(s.sent) ? { share: { since: s.since, sent: s.sent.filter((x): x is string => typeof x === "string" && ID.test(x)) } } : {}),
    ...(r?.view === "everyone" || r?.view === "mine" ? { view: r.view } : {}),
    ...(Array.isArray(r?.seen) ? { seen: r.seen.filter((x): x is string => typeof x === "string" && x.length <= 200) } : {}),
  };
}

/** The highlights that go to the team: the person's own, made at or after `since`. A copy of a teammate's is not theirs to send. */
export const toShare = (excerpts: readonly Excerpt[], since: number): Excerpt[] => excerpts.filter((e) => !e.from && e.at >= since);

export const shareValue = (doc: string, size: number, title: string, name: string): ShareValue =>
  ({ doc, size, title: cut(oneLine(title), LIMITS.title), name: cut(oneLine(name), LIMITS.name) });
export const markValue = (doc: string, e: Excerpt): MarkValue =>
  ({ doc, page: e.page, quote: cut(e.quote, LIMITS.quote), note: e.note, rects: e.rects, rot: e.rot, at: e.at });
export const replyValue = (to: string, text: string, name: string): ReplyValue =>
  ({ to, text: cut(noteText(text), LIMITS.reply), name: cut(oneLine(name), LIMITS.name) });

/** The same words whatever order the fields come back in. */
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (rec(x) ? Object.fromEntries(Object.entries(x as object).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const bytesOf = (id: string, value: unknown): number => new TextEncoder().encode(JSON.stringify(value) ?? "").length + id.length;

export type Op = { op: "set"; id: string; value: unknown } | { op: "del"; id: string };
export interface Plan { ops: Op[]; sent: string[]; /** Highlights that found no space. */ left: number }

/** How much more the space takes. */
export function spaceLeft(entries: readonly Entry[]): { entries: number; bytes: number } {
  let bytes = 0;
  for (const e of entries) bytes += bytesOf(e.id, e.value);
  return { entries: Math.max(0, LIMITS.entries - entries.length), bytes: Math.max(0, LIMITS.bytes - bytes) };
}
export const fits = (entries: readonly Entry[], ops: readonly Op[]): boolean => {
  const free = spaceLeft(entries), there = new Set(entries.map((e) => e.id));
  const sets = ops.flatMap((o) => (o.op === "set" && !there.has(o.id) ? [bytesOf(o.id, o.value)] : []));
  return sets.length <= free.entries && sets.reduce((a, b) => a + b, 0) <= free.bytes;
};

/**
 * What to write so that the space holds this device's highlights of `doc` as they are now. Only what this device sent is ever
 * taken away: a highlight the person shares from another computer is not in this device's study, and stays.
 */
export function plan(entries: readonly Entry[], me: string, doc: string, excerpts: readonly Excerpt[], share: { since: number; sent: readonly string[] }): Plan {
  const there = new Map(entries.map((e) => [e.id, e])), kept = new Set(excerpts.map((e) => e.id));
  const ops: Op[] = [], sent: string[] = [];
  for (const id of share.sent) if (!kept.has(id) && there.get(markId(me, id))?.by === me) ops.push({ op: "del", id: markId(me, id) });
  const free = spaceLeft(entries);
  let left = 0;
  for (const e of toShare(excerpts, share.since)) {
    const id = markId(me, e.id), value = markValue(doc, e), old = there.get(id);
    if (old?.by === me && canon(old.value) === canon(value)) { sent.push(e.id); continue; }
    if (!old) {
      const size = bytesOf(id, value);
      if (free.entries < 1 || free.bytes < size) { left++; continue; }
      free.entries--; free.bytes -= size;
    }
    ops.push({ op: "set", id, value });
    sent.push(e.id);
  }
  return { ops, sent, left };
}

/** Everything of mine about one document, my share first: without it the highlights count for nobody. */
export const stopOps = (entries: readonly Entry[], me: string, doc: string): Op[] => [
  { op: "del", id: shareId(me, doc) },
  ...entries.filter((e) => own("mark", e) !== null && e.by === me && rec(e.value)?.doc === doc).map((e): Op => ({ op: "del", id: e.id })),
];

/** What of mine is left over: highlights of a document I no longer share, and replies to a highlight that is gone. */
export function leftovers(entries: readonly Entry[], me: string): Op[] {
  const docs = new Set(readShares(entries).filter((s) => s.by === me).map((s) => s.doc)), ids = new Set(entries.map((e) => e.id));
  return entries.filter((e) => e.by === me && (
    (own("mark", e) !== null && !docs.has(String(rec(e.value)?.doc)))
    || (own("reply", e) !== null && !ids.has(String(rec(e.value)?.to)))
  )).map((e) => ({ op: "del", id: e.id }));
}

/** The person's own highlight with a teammate's words on the same page, if there is one. */
export const sameWords = (excerpts: readonly Excerpt[], m: Excerpt): Excerpt | undefined =>
  excerpts.find((e) => e.page === m.page && cut(e.quote, LIMITS.quote) === m.quote);

// ------------------------------------------------------------------------------------------------------------- words

/** "Asha", "Asha and Ben", "Asha, Ben and 2 others". */
export function names(all: readonly string[]): string {
  const n = [...new Set(all)];
  if (n.length > 3) return `${n.slice(0, 2).join(", ")} and ${n.length - 2} others`;
  return n.length > 1 ? `${n.slice(0, -1).join(", ")} and ${n.at(-1)}` : n[0] ?? "";
}
export const count = (n: number): string => `${n} ${n === 1 ? "highlight" : "highlights"}`;

/** The one line that says teammates share highlights here; "" when they have none yet. */
export function sharedWords(marks: readonly TeamMark[]): string {
  return marks.length ? `${names([...new Map(marks.map((m) => [m.by, m.name])).values()])} shared ${count(marks.length)} in this document` : "";
}

/** The words to look for in the text: a long passage was cut when it was shared, and ends in a mark that is not in it. */
export const wordsOf = (quote: string): string => (quote.length >= LIMITS.quote - 2 && quote.endsWith("…") ? quote.slice(0, -1).trimEnd() : quote);

/** Something of a teammate's that this person has not looked at: a highlight, or a reply on a card they have here. */
export interface Fresh { id: string; name: string }
/** `cards`: the entries of the person's own highlights that have a card here. A reply that no card shows is not counted. */
export function freshOf(team: TeamDoc, seen: ReadonlySet<string>, me: string, cards: ReadonlySet<string>): Fresh[] {
  const shown = new Set([...cards, ...team.marks.map((m) => m.entry)]);
  return [
    ...team.marks.filter((m) => !seen.has(m.entry)).map((m) => ({ id: m.entry, name: m.name })),
    ...[...team.replies].flatMap(([to, list]) => (shown.has(to) ? list.filter((r) => r.by !== me && !seen.has(r.id)).map((r) => ({ id: r.id, name: r.name })) : [])),
  ];
}
/** "3 new from Ben and Sara"; "" for none. */
export const freshWords = (fresh: readonly Fresh[]): string => (fresh.length ? `${fresh.length} new from ${names(fresh.map((f) => f.name))}` : "");
/** What to remember once `more` was looked at. `there`: everything the space holds about this document now. */
export function remember(seen: readonly string[], more: Iterable<string>, there: ReadonlySet<string>): string[] {
  const all = [...new Set([...seen, ...more])];
  return all.length > SEEN_MAX ? all.filter((id) => there.has(id)) : all;
}

/** What came since `seen` (entry ids), in a sentence each for highlights and for replies to mine; "" for nothing. */
export function news(seen: ReadonlySet<string>, team: TeamDoc, me: string, pageOf: (entry: string) => number | undefined): { marks: string; replies: string } {
  const marks = team.marks.filter((m) => !seen.has(m.entry));
  const replies = [...team.replies].flatMap(([to, list]) => (to.startsWith(`mark:${me}:`) ? list.filter((r) => r.by !== me && !seen.has(r.id)).map((r) => ({ to, r })) : []));
  const only = replies.length === 1 ? replies[0] : undefined, page = only && pageOf(only.to);
  return {
    marks: !marks.length ? "" : `${names(marks.map((m) => m.name))} added ${marks.length === 1 ? `a highlight on page ${marks[0]?.excerpt.page}` : count(marks.length)}.`,
    replies: !replies.length ? "" : `${names(replies.map((x) => x.r.name))} replied to your ${replies.length === 1 ? `highlight${page ? ` on page ${page}` : ""}` : "highlights"}.`,
  };
}
export const seenIds = (team: TeamDoc): Set<string> => new Set([...team.marks.map((m) => m.entry), ...[...team.replies.values()].flat().map((r) => r.id)]);
