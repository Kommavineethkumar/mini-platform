// Asking teammates to look at a frame that is "Ready to look at" (frameStands.ts), and what each of them said about it: "Looks good" or
// "Needs changes", with a line of their own. The shape and the words are those of a review in Reader (apps/reader/src/looks/model.ts).
//
//   ask:<person>:<frame>      a round: who is asked, and what was in the frame then (`framePrint`)
//   answer:<person>:<frame>   what one person said, and what was in the frame when they said it
//   back:<person>:<frame>     that person took back what they had said until then, also in a reply from their inbox. An entry of its
//                             own: a Canvas that does not know it leaves it out, and sees that the answer is gone
//
// The newest ask is the round. Somebody else than whoever began it can ask again, or ask one more: theirs goes on with that round
// (`began`), so it stays the one of the person who began it, who is told what is said.
//
// It is kept in a room beside the board. Everyone who may edit the board can write any entry of it, so one counts only when the writer
// the Portal recorded is the person its id names.
//
// Whoever is asked is told by a line in the board's chat, which puts one row in their inbox. A reply to that row is an answer too, and
// is read from the chat, where the Portal says who wrote it. Only plain words count as "Looks good" or "Needs changes": any other reply
// is shown as they wrote it, and nobody is made to agree to something they did not say.
//
// An answer is about the frame as it was. When it is something else now, the answer is one to an earlier version. Pure: no DOM, no host.
import { mentionToken } from "@mini/sdk/conversations";
import { addressParts, userAddress, type ChatMessage } from "@mini/types";
import type { FrameState } from "./frameStands";
import { isShapeId, type ShapeId } from "./model";

export const LOOKS_ROOM = "canvas-looks";
export const LIMITS = { people: 20, line: 280, name: 120, earlier: 6 } as const;

export type Says = "good" | "changes";
export interface Person { id: string; name: string }
/** `note`: the id of the chat line that told them. `earlier`: those of the rounds before, so a late reply to one is still understood. `began`: whose round it is, when that is somebody else. */
export interface AskValue { v: 1; name: string; people: Person[]; print: string; note: string; earlier?: { note: string; print: string }[]; began?: Person }
export interface AnswerValue { v: 1; name: string; says: Says; line?: string; print: string; note?: string }
/** `note`: the line that told of the answer that was taken back, which still leads to its frame. */
export interface BackValue { v: 1; note?: string }
export type LookValue = AskValue | AnswerValue | BackValue;
export interface LookEntry { id: string; value: unknown; by: string; at: number; seq: number; pending?: true }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const short = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
/** Never ends in half a character. */
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…` : s);
const nameOf = (v: unknown): string => (typeof v === "string" && cut(oneLine(v), LIMITS.name)) || "Someone";

export const askId = (me: string, frame: ShapeId): string => `ask:${me}:${frame}`;
export const answerId = (me: string, frame: ShapeId): string => `answer:${me}:${frame}`;
export const backId = (me: string, frame: ShapeId): string => `back:${me}:${frame}`;
type Kind = "ask" | "answer" | "back";
const idParts = (id: string): { kind: Kind; who: string; frame: ShapeId } | null => {
  const m = /^(ask|answer|back):([^:]{1,120}):(.+)$/.exec(id), frame = m?.[3];
  return m && isShapeId(frame) ? { kind: m[1] as Kind, who: m[2] as string, frame } : null;
};

/** Why a value cannot be kept, or null: what does not fit is refused on the way out and left out on the way in. */
export function lookProblem(id: string, value: unknown): string | null {
  const at = idParts(id), v = rec(value);
  if (!at || v?.v !== 1) return "not a look at a frame";
  if (at.kind === "back") return null;
  if (!short(v.print, 40)) return "print is a short text";
  if (at.kind === "answer") return v.says === "good" || v.says === "changes" ? null : "an answer says good or changes";
  return Array.isArray(v.people) && v.people.length > 0 && short(v.note, 100) ? null : "an ask needs its people and its note";
}

// ------------------------------------------------------------------ reading

/** `by`: whose round it is. `sender`: who wrote this ask, when that is somebody else. */
export interface Ask { frame: ShapeId; by: string; name: string; sender?: Person; people: Person[]; print: string; note: string; earlier: { note: string; print: string }[]; at: number; seq: number; pending: boolean }
/** One person's answer. `says` is null for a reply from the inbox in other words: they looked, and `line` is what they wrote. */
export interface Look { says: Says | null; line: string; /** The frame is not as it was when they said it. */ earlier: boolean; at: number; /** Said by a reply to the notice, not here. */ chat?: true; pending?: true }
export interface Round {
  frame: ShapeId; by: string; byName: string; at: number; pending: boolean; print: string; note: string;
  /** Who asked again, or asked one more, when that is not whoever began it. */
  sender?: Person;
  /** The frame changed after the round began. */
  changed: boolean;
  people: (Person & { look?: Look })[];
}

type Written = Omit<Ask, "sender"> & { began?: Person };
/** An ask as its writer wrote it. */
const askOf = (e: LookEntry): Written | null => {
  const at = idParts(e.id), v = rec(e.value);
  if (at?.kind !== "ask" || !e.by || at.who !== e.by || lookProblem(e.id, v) || !v) return null;
  const people = new Map<string, Person>(), began = rec(v.began);
  for (const raw of (v.people as unknown[]).slice(0, LIMITS.people * 2)) {
    const p = rec(raw);
    if (short(p?.id, LIMITS.name)) people.set(p.id, { id: p.id, name: nameOf(p.name) });
  }
  const earlier = (Array.isArray(v.earlier) ? v.earlier : []).slice(-LIMITS.earlier).flatMap((raw) => { const x = rec(raw); return short(x?.note, 100) && short(x.print, 40) ? [{ note: x.note, print: x.print }] : []; });
  return {
    frame: at.frame, by: e.by, name: nameOf(v.name), people: [...people.values()], print: v.print as string, note: v.note as string, earlier, at: e.at, seq: e.seq, pending: !!e.pending,
    ...(short(began?.id, LIMITS.name) && began.id !== e.by ? { began: { id: began.id, name: nameOf(began.name) } } : {}),
  };
};
const newer = (a: Pick<Ask, "pending" | "at" | "seq">, b: Pick<Ask, "pending" | "at" | "seq">): boolean => (a.pending !== b.pending ? a.pending : a.at !== b.at ? a.at > b.at : a.seq > b.seq);

/** The round of each frame: the newest one, so that a teammate can ask others, or again. */
export function asksOf(entries: readonly LookEntry[]): Map<ShapeId, Ask> {
  const out = new Map<ShapeId, Ask>(), all = entries.flatMap((e) => { const a = askOf(e); return a ? [a] : []; });
  // Only somebody who did ask about this frame can have begun it, whatever a teammate's entry says.
  const own = new Map(all.map((a) => [`${a.by} ${a.frame}`, a.name]));
  for (const { began, ...a } of all) {
    const name = began && own.get(`${began.id} ${a.frame}`), had = out.get(a.frame);
    // Whoever asks is not one of those asked, unless they were asked in the round that they go on with.
    const people = (name === undefined ? a.people.filter((p) => p.id !== a.by) : a.people).slice(0, LIMITS.people);
    if (people.length && (!had || newer(a, had))) out.set(a.frame, { ...a, people, ...(began && name !== undefined ? { by: began.id, name, sender: { id: a.by, name: a.name } } : {}) });
  }
  return out;
}

const MENTION = /@\{[^{}\s]+\}/g;
/** What a reply to a notice says. */
export function readReply(body: string): { says: Says | null; line: string } | null {
  const words = oneLine(body.replace(MENTION, " ")).replace(/^[\s,.:;]+/, "");
  if (!words) return null;
  if (/^(?:👍|(?:this |it |that )?looks? good(?: to me)?|lgtm)(?:[\s,.!]|now|thanks|thank you|👍|🎉)*$/iu.test(words)) return { says: "good", line: "" };
  const m = /^(?:it |this )?needs? (?:some |a few )?changes?\b[\s:.,;–-]*(.*)$/iu.exec(words);
  if (m) return { says: "changes", line: cut(m[1] ?? "", LIMITS.line) };
  return { says: null, line: cut(words, LIMITS.line) };
}

/** Only a print made the way this Canvas makes them can say that something changed (`changedSince`). */
export const differs = (then: string, now: string | null): boolean => !!now && then !== now && then.slice(0, then.indexOf(":")) === now.slice(0, now.indexOf(":"));
type Line = Pick<ChatMessage, "from" | "body" | "at"> & { id?: string; clientId?: string; replyTo?: string; pending?: boolean };

/** What was written in answer to a notice: by its id in the chat, the newest line of each person. */
export function repliesTo(notes: ReadonlyMap<string, string>, items: readonly Line[]): Map<string, { by: string; note: string; body: string; at: number }[]> {
  const told = new Map<string, string>(), out = new Map<string, { by: string; note: string; body: string; at: number }[]>();
  for (const m of items) { const key = !m.pending && m.id && m.clientId ? notes.get(m.clientId) : undefined; if (key !== undefined && m.id) told.set(m.id, m.clientId as string); }
  for (const m of items) {
    const note = !m.pending && m.replyTo ? told.get(m.replyTo) : undefined, key = note && notes.get(note), who = m.from ? addressParts(m.from) : null;
    if (!note || key === undefined || who?.kind !== "user" || who.host !== null) continue;
    const list = out.get(key) ?? [];
    list.push({ by: who.id, note, body: m.body, at: m.at });
    out.set(key, list);
  }
  return out;
}

/** Every round with where it stands. `prints`: what is in each frame now. */
export function roundsOf(entries: readonly LookEntry[], items: readonly Line[], prints: (frame: ShapeId) => string | null): Map<ShapeId, Round> {
  const asks = asksOf(entries), out = new Map<ShapeId, Round>();
  if (!asks.size) return out;
  const notes = new Map([...asks.values()].flatMap((a) => [...a.earlier, a].map((x) => [x.note, a.frame] as const))), replies = repliesTo(notes, items);
  const answers = new Map<string, LookEntry>(), backs = new Map<string, LookEntry>();
  for (const e of entries) { const at = idParts(e.id); if (at && at.kind !== "ask" && e.by && at.who === e.by && !lookProblem(e.id, e.value)) (at.kind === "answer" ? answers : backs).set(`${at.who} ${at.frame}`, e); }
  for (const a of asks.values()) {
    const now = prints(a.frame), printOf = new Map([...a.earlier, a].map((x) => [x.note, x.print]));
    const people = a.people.map((p) => {
      const e = answers.get(`${p.id} ${a.frame}`), v = e && rec(e.value), back = backs.get(`${p.id} ${a.frame}`);
      let look: Look | undefined = e && v ? {
        says: v.says as Says, line: v.says === "changes" && typeof v.line === "string" ? cut(oneLine(v.line), LIMITS.line) : "", earlier: differs(v.print as string, now), at: e.at, ...(e.pending ? { pending: true as const } : {}),
      } : undefined;
      for (const r of replies.get(a.frame) ?? []) {
        // Taken back is taken back: only what they write after that counts.
        if (r.by !== p.id || (back && (back.pending || r.at <= back.at)) || (look && (look.pending || r.at <= look.at))) continue;
        const said = readReply(r.body);
        if (said) look = { ...said, earlier: differs(printOf.get(r.note) ?? a.print, now), at: r.at, chat: true };
      }
      return { ...p, ...(v && typeof v.name === "string" && v.name.trim() ? { name: nameOf(v.name) } : {}), ...(look ? { look } : {}) };
    }).sort((x, y) => x.name.localeCompare(y.name) || (x.id < y.id ? -1 : 1));
    out.set(a.frame, { frame: a.frame, by: a.by, byName: a.name, ...(a.sender ? { sender: a.sender } : {}), at: a.at, pending: a.pending, print: a.print, note: a.note, changed: differs(a.print, now), people });
  }
  return out;
}

/** The frame each line of the chat is about: an ask, now or before, and an answer. */
export function framesByNote(entries: readonly LookEntry[]): Map<string, ShapeId> {
  const out = new Map<string, ShapeId>();
  for (const e of entries) {
    const at = idParts(e.id), v = rec(e.value), a = askOf(e);
    if (a) for (const x of [...a.earlier, a]) out.set(x.note, a.frame);
    else if (at && at.kind !== "ask" && at.who === e.by && short(v?.note, 100)) out.set(v.note, at.frame);
  }
  return out;
}

// ------------------------------------------------------------------ the words

export interface Tally { asked: number; looked: number; changes: number; /** Answered an earlier version of the frame. */ before: number; done: boolean; allGood: boolean }
export function tallyOf(r: Pick<Round, "people">): Tally {
  const now = r.people.filter((p) => p.look && !p.look.earlier), changes = now.filter((p) => p.look?.says === "changes").length;
  const done = now.length === r.people.length;
  return { asked: r.people.length, looked: now.length, changes, before: r.people.filter((p) => p.look?.earlier).length, done, allGood: done && now.every((p) => p.look?.says === "good") };
}
export const SAYS: Readonly<Record<Says, string>> = { good: "Looks good", changes: "Needs changes" };
export const NOT_YET = "Has not looked yet";
export const looksWords = (l: Look | undefined): string => (!l ? NOT_YET : l.says ? SAYS[l.says] : "Replied");
/** I was asked and have not said anything about it. A frame that changed after my answer waits for me once I am asked again, not while it is being changed. */
export const waitsForMe = (r: Round | undefined, me: string): boolean => !!r?.people.some((p) => p.id === me && (!p.look || (p.look.earlier && !r.changed)));

/** "Ben", "Ben and Chen", "Ben, Chen and 2 more". */
export function names(people: readonly Pick<Person, "name">[]): string {
  const n = people.map((p) => p.name), last = n.length > 3 ? `${n.length - 2} more` : n[n.length - 1] ?? "";
  const first = n.length > 3 ? n.slice(0, 2) : n.slice(0, -1);
  return first.length ? `${first.join(", ")} and ${last}` : last;
}

/** The one line of a round: "2 of 3 looked, 1 needs changes", "Both looked, looks good to all". */
export function summaryWords(r: Round, me?: string): string {
  const t = tallyOf(r), only = r.people.length === 1 ? r.people[0] : undefined;
  if (only) {
    const you = only.id === me, who = you ? "You" : only.name;
    if (only.look?.earlier) return `${who} looked at an earlier version`;
    return !only.look ? (you ? "You have not looked yet" : `${who} has not looked yet`) : only.look.says ? `${who} looked: ${SAYS[only.look.says].toLowerCase()}` : `${who} replied`;
  }
  if (!t.looked && t.before) return t.before === t.asked ? "All answers are to an earlier version" : `${t.before} of ${t.asked} looked at an earlier version`;
  const who = t.done ? (t.asked === 2 ? "Both looked" : `All ${t.asked} looked`) : `${t.looked} of ${t.asked} looked`;
  return t.changes ? `${who}, ${t.changes} ${t.changes === 1 ? "needs" : "need"} changes` : t.allGood ? `${who}, looks good to all` : who;
}
/** The same in two or three words, for the pill beside the frame's name. */
export function pillWords(r: Round, me: string): string {
  const t = tallyOf(r), only = r.people.length === 1 ? r.people[0] : undefined;
  if (waitsForMe(r, me)) return "Waiting for your look";
  if (t.changes) return SAYS.changes;
  if (t.allGood) return only ? `Looks good to ${only.id === me ? "you" : only.name}` : "Looks good to all";
  if (t.before) return "Changed since they looked";
  return only ? (only.look ? `${only.id === me ? "You" : only.name} replied` : `Waiting for ${only.name}`) : `${t.looked} of ${t.asked} looked`;
}
/** What is still open when somebody is about to press Agreed, or did: the first of it, in the few words a menu row has room for. It tells and does not stop them. */
export function stillOpen(comments: number, r: Round | undefined): string {
  if (comments) return comments === 1 ? "1 comment still open" : `${comments} comments still open`;
  if (r?.people.some((p) => p.look?.says === "changes" && !p.look.earlier)) return "Changes asked for";
  return r?.people.some((p) => !p.look || p.look.earlier) ? "Not all looked" : "";
}

// ------------------------------------------------------------------ writing

/** `began`: whose round this goes on with, when it is not this person's own. */
export const askValue = (me: Person, people: readonly Person[], print: string, note: string, was?: Pick<Ask, "note" | "print" | "earlier">, began?: Person): AskValue => ({
  v: 1, name: nameOf(me.name), people: people.filter((p) => began || p.id !== me.id).slice(0, LIMITS.people).map((p) => ({ id: p.id, name: nameOf(p.name) })), print, note,
  ...(was ? { earlier: [...was.earlier, { note: was.note, print: was.print }].slice(-LIMITS.earlier) } : {}),
  ...(began ? { began: { id: began.id, name: nameOf(began.name) } } : {}),
});
/** Who is asked, and who of them is told, when `me` asks `people`. `round`: the one that is going on. */
export function askPlan(me: Person, people: readonly Person[], round: Round | undefined): { people: Person[]; tell: Person[]; began?: Person } {
  const others = people.filter((p) => p.id !== me.id), had = new Set(round?.people.map((p) => p.id)), added = others.filter((p) => !had.has(p.id));
  // Somebody else's round goes on: those asked stay asked, this person too if they are one of them, and what was said stays.
  const joins = !!round && round.by !== me.id, all = joins ? [...round.people.map(({ id, name }) => ({ id, name })), ...added] : others;
  const rest = all.filter((p) => p.id !== me.id), waits = rest.filter((p) => !round?.people.some((x) => x.id === p.id && x.look && !x.look.earlier));
  // Nobody is told of what they answered as it is now. While the frame is as it was, only those who are new to it are told, and the
  // one who began the round can remind those who said nothing.
  const tell = round && !round.changed && (added.length || joins) ? added : round && waits.length ? waits : rest;
  return { people: all, tell, ...(joins ? { began: { id: round.by, name: round.byName } } : {}) };
}
/** Who can be asked again: somebody other than this person answered, and the frame changed after that. */
export const canAskAgain = (r: Round, me: string): boolean => r.changed && r.people.some((p) => p.id !== me && p.look?.earlier);
/** Who is told what this person says: whoever began the round, or who asked them if that is themselves. Null when nobody is left to tell. */
export const tellsOf = (r: Pick<Round, "by" | "byName" | "sender">, me: string): Person | null => (r.by !== me ? { id: r.by, name: r.byName } : r.sender && r.sender.id !== me ? r.sender : null);
export const answerValue = (me: Person, says: Says, line: string, print: string, note?: string): AnswerValue => {
  const words = says === "changes" ? cut(oneLine(line), LIMITS.line) : "";
  return { v: 1, name: nameOf(me.name), says, ...(words ? { line: words } : {}), print, ...(note ? { note } : {}) };
};

/** A frame's name or a person's words in a line of the chat: an "@" in them calls nobody. */
const plain = (s: string): string => oneLine(s).replace(/@(?=\S)/g, "");
/**
 * The line that asks. It mentions everyone asked, so each finds it once in their inbox, and it is a question, so it waits there for them.
 * Null when nobody of them has an address.
 */
export function askNotice(o: { people: readonly Person[]; frame: string; board: string; again: boolean }): string | null {
  const to = o.people.flatMap((p) => { const a = userAddress(p.id); return a ? [mentionToken(a)] : []; });
  if (!to.length) return null;
  const what = `“${cut(plain(o.frame), 80)}” on the ${cut(plain(o.board), 80)} board`;
  return `${o.again ? `${what} has changed. Does it look good now?` : `Does ${what} look good?`} Asked: ${to.join(", ")}. Reply “Looks good”, or say what needs changes.`;
}
/** The line that tells whoever asked. */
export function answerNotice(o: { to: string; frame: string; board: string; says: Says; line: string }): string | null {
  const to = userAddress(o.to), line = plain(o.line);
  return to && `${mentionToken(to)} “${cut(plain(o.frame), 80)}” on the ${cut(plain(o.board), 80)} board ${o.says === "good" ? "looks good." : `needs changes${line ? `: ${line}` : "."}`}`;
}

/** A round counts while the frame is said to be ready. Working on it, or Agreed, ends the waiting. */
export const roundCounts = (state: FrameState | undefined): boolean => state === "ready";
