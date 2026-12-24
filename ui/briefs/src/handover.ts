/**
 * How a task passes between two people, kept as ordinary comments on the task. Board and Portal write and read the same few
 * lines, so a hand-over made in one is answered in the other, and anybody reading the comments sees plain sentences.
 * Pure: no host, no clock. Only who wrote a comment is trusted, never what it says about somebody else.
 */

/** The part of a task comment read here; Board's `Comment` and Portal's fit it as they are. */
export interface HandoverComment {
  id: string;
  author: { id: string; name: string };
  /** Set when a bot wrote it for the author: a bot does not hand over or take work in a person's name. */
  from?: string | null;
  body: string;
  createdAt: number;
  thread?: { parentId?: string | null } | null;
}

export interface Handover {
  id: string;
  /** Who gave it. */
  by: { id: string; name: string };
  to: string;
  /** Where it stands, in the giver's words. */
  stands: string;
  /** What comes next, in the giver's words. */
  next: string;
  /** What everyone who was handed something at the same time should know, in the giver's words. */
  know?: string;
  at: number;
}
export type HandoverAnswer = "waiting" | "taken" | "returned";
export interface HandoverState { handover?: Handover; answer: HandoverAnswer; answeredAt?: number; /** Why it came back. */ why?: string }

const GAVE = /^Handed over to @\{(?:user:)?([^{}:\s]+)\}\.?$/;
const STANDS = "Where it stands: ", NEXT = "What is next: ", KNOW = "Good to know: ";
const TOOK = /^I have this\.(?:\s|$)/;
const BACK = /^Giving this back\.(?:\s|$)/;
const FINISHED = /^Finished\.(?:\s|$)/;
const READY = /^Ready for review\.(?:\s|$)/;
const ASKED = /^Asked for approval\.(?:\s|$)/;
const SENT_BACK = /^Sent back\.(?:\s|$)/;
/** Nothing else on its first line: "Looks good. @Ana, but the date is wrong" is a comment to be read. */
const LOOKED = /^Looks good\.(?: @\{[^{}\s]+\})?[ \t]*(?:\n|$)/;
const WANTED = /^Can I have this back\?(?:\s|$)/;

const mention = (id: string) => `@{${id}}`;
/** One line of what a person typed: a line break would read as the next field. */
const line = (text: string) => text.replace(/\s+/g, " ").trim();
const rest = (body: string) => body.split("\n").slice(1).join("\n").trim();
const noteOf = (kind: RegExp, c: HandoverComment) => !c.from && kind.test(c.body) ? rest(c.body) : undefined;

export function handoverBody(to: string, words: { stands?: string; next?: string; know?: string }): string {
  const stands = line(words.stands ?? ""), next = line(words.next ?? ""), know = line(words.know ?? "");
  return [`Handed over to ${mention(to)}.`, stands && STANDS + stands, next && NEXT + next, know && KNOW + know].filter(Boolean).join("\n");
}
export const takeBody = (giver?: string) => giver ? `I have this. ${mention(giver)}` : "I have this.";
export const giveBackBody = (giver: string, why = "") => [`Giving this back. ${mention(giver)}`, line(why)].filter(Boolean).join("\n");
/** The giver asks whoever has the task to give it back. The task stays where it is until they do. */
export const askBackBody = (holder: string) => `Can I have this back? ${mention(holder)}`;
/** The giver took back a task that nobody had answered. */
export const takeBackBody = (holder: string) => `Taking this back. ${mention(holder)}`;
/** What was done, told to the people who wait on it. */
export const finishedBody = (tell: readonly string[], what = "") =>
  [["Finished.", ...new Set(tell)].map((id, i) => i ? mention(id) : id).join(" "), what.trim()].filter(Boolean).join("\n");
/** Work that waits for somebody's look, with what to look at. */
export const readyBody = (reviewer: string, look = "") => [`Ready for review. ${mention(reviewer)}`, look.trim()].filter(Boolean).join("\n");
/** The answer to `readyBody` when nothing has to change. A look between teammates, not an approval: it moves nothing. */
export const looksGoodBody = (asker: string) => `Looks good. ${mention(asker)}`;
/** What an approver should check. It names nobody: Portal itself tells the people who may approve. */
export const askedBody = (check: string) => `Asked for approval.\n${check.trim()}`;
/** Why a task was not approved, told to whoever asked. */
export const sentBackBody = (to: string | undefined, why: string) => `Sent back.${to ? ` ${mention(to)}` : ""}\n${why.trim()}`;

export function handoverOf(c: HandoverComment): Handover | undefined {
  if (c.from) return undefined;
  const [first, ...more] = c.body.split("\n");
  const to = GAVE.exec(first.trim())?.[1];
  if (!to || to === c.author.id) return undefined;
  const say = (label: string) => more.find(l => l.startsWith(label))?.slice(label.length).trim() ?? "";
  const know = say(KNOW);
  return { id: c.id, by: c.author, to, stands: say(STANDS), next: say(NEXT), ...(know ? { know } : {}), at: c.createdAt };
}
/** Is this comment's text a hand-over note? For a list that has the text but not who wrote it. */
export const isHandoverNote = (body: string): boolean => GAVE.test(body.split("\n")[0].trim());
/** Does this comment ask for a task back? */
export const wantsBack = (c: HandoverComment): boolean => !c.from && WANTED.test(c.body);
/** The words of a "Finished" note, or undefined when the comment is not one. */
export const finishedNote = (c: HandoverComment): string | undefined => noteOf(FINISHED, c);
/** What to look at in a "Ready for review" note, what to check in a request for approval, and why a task was sent back: the same way. */
export const readyNote = (c: HandoverComment): string | undefined => noteOf(READY, c);
/** "Looks good": what was written under it, "" for the plain word. */
export const looksGoodNote = (c: HandoverComment): string | undefined => noteOf(LOOKED, c);
/** Did `who` say that the work asked about in this "Ready for review" note looks good, after it was asked? */
export const saidLooksGood = (comments: readonly HandoverComment[], ask: HandoverComment, who: string): boolean =>
  comments.some(c => c.author.id === who && c.createdAt >= ask.createdAt && looksGoodNote(c) !== undefined);
export const askedNote = (c: HandoverComment): string | undefined => noteOf(ASKED, c);
export const sentBackNote = (c: HandoverComment): string | undefined => noteOf(SENT_BACK, c);

/**
 * The words of the request that waits (`pending`), or of the decision that sent the task back (`rejected`). Only the newest of
 * both kinds counts: a line from an earlier round says nothing about this one.
 */
export function approvalSaid(comments: readonly HandoverComment[], status: string | null | undefined): { words: string; by: string } | undefined {
  const last = comments.filter(c => askedNote(c) !== undefined || sentBackNote(c) !== undefined).sort((a, b) => a.createdAt - b.createdAt).at(-1);
  const words = last && (status === "pending" ? askedNote(last) : status === "rejected" ? sentBackNote(last) : undefined);
  return last && words ? { words, by: last.author.name } : undefined;
}

/**
 * What came of what somebody asked of a teammate: the holder of a task they gave has it, gave it back (with why) or finished it
 * (with what was done), or whoever was asked for a look says it looks good.
 * Read from the text alone, for a list that has no author to check; undefined unless it names `giver`.
 */
export function outcomeNote(body: string, giver: string): { came: "taken" | "returned" | "finished" | "looked"; note: string } | undefined {
  const came = TOOK.test(body) ? "taken" : BACK.test(body) ? "returned" : FINISHED.test(body) ? "finished" : LOOKED.test(body) ? "looked" : undefined;
  const first = body.split("\n")[0];
  return came && (first.includes(mention(giver)) || first.includes(mention(`user:${giver}`))) ? { came, note: rest(body) } : undefined;
}

/**
 * What a note asks of the person it names: to look at the work (with what to look at), to give the task back, or to change
 * what was not approved (with why). Read from the text alone; undefined unless it names `me`.
 */
export function requestNote(body: string, me: string): { asks: "review" | "return" | "change"; note: string } | undefined {
  const asks = READY.test(body) ? "review" : WANTED.test(body) ? "return" : SENT_BACK.test(body) ? "change" : undefined;
  const first = body.split("\n")[0];
  return asks && (first.includes(mention(me)) || first.includes(mention(`user:${me}`))) ? { asks, note: rest(body) } : undefined;
}

/**
 * Where the newest hand-over stands, for the person who holds the task now. Without a written hand-over (the task was only
 * assigned), `taken` still says that its holder answered "I have this".
 */
export function handoverState(comments: readonly HandoverComment[], holder: string | undefined): HandoverState {
  const byTime = [...comments].sort((a, b) => a.createdAt - b.createdAt);
  let handover: Handover | undefined, start = 0;
  byTime.forEach((c, i) => { const h = handoverOf(c); if (h) { handover = h; start = i + 1; } });
  const after = byTime.slice(start).filter(c => !c.from);
  if (handover) {
    const to = handover.to;
    const back = after.filter(c => c.author.id === to && BACK.test(c.body)).at(-1);
    if (back && holder !== to) return { handover, answer: "returned", answeredAt: back.createdAt, ...(rest(back.body) ? { why: rest(back.body) } : {}) };
    // Somebody passed it on without a note: the old hand-over says nothing about the person who holds it now.
    if (holder !== to) { handover = undefined; }
  }
  const took = holder ? after.filter(c => c.author.id === holder && (TOOK.test(c.body) || BACK.test(c.body))).at(-1) : undefined;
  const taken = took && TOOK.test(took.body);
  return { ...(handover ? { handover } : {}), answer: taken ? "taken" : "waiting", ...(taken ? { answeredAt: took.createdAt } : {}) };
}

/** A comment as the Portal answers it, or null for one that is not whole. An account's id stands before a person's own inside Mini; it is cut off. */
export function readComment(v: unknown): HandoverComment | null {
  const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x), str = (x: unknown) => (typeof x === "string" ? x : "");
  if (!isObj(v) || !str(v.id)) return null;
  const a = isObj(v.author) ? v.author : {}, t = isObj(v.thread) ? v.thread : null, id = str(a.id);
  return { id: str(v.id), author: { id: id.slice(id.lastIndexOf("/") + 1), name: str(a.name) || "Someone" }, from: str(v.from) || null, body: str(v.body), createdAt: Number(v.createdAt) || 0, thread: t && { parentId: str(t.parentId) || null } };
}

/** The newest thing one of the two said to the other. */
export interface LastWord { mine: boolean; at: number; body: string; /** They say it is done, or ready for a look: there is nothing to ask. */ says?: "finished" | "ready" }
/** What `holder` and `me`, who gave them the task, last said to each other on it. The hand-over's own words and "I have this" are not a word about how it goes, and what a bot says is not theirs. */
export function lastWord(said: readonly HandoverComment[], holder: string, me: string): LastWord | null {
  let last: LastWord | null = null;
  for (const c of said) {
    if (c.from || c.createdAt < (last?.at ?? 0)) continue;
    const word = { at: c.createdAt, body: c.body };
    if (c.author.id === holder && handoverState([c], holder).answer !== "taken") last = { mine: false, ...word, ...(finishedNote(c) !== undefined ? { says: "finished" } : readyNote(c) !== undefined ? { says: "ready" } : {}) };
    else if (c.author.id === me && !isHandoverNote(c.body) && (c.body.includes(`{${holder}}`) || c.body.includes(`{user:${holder}}`))) last = { mine: true, ...word };
  }
  return last;
}
