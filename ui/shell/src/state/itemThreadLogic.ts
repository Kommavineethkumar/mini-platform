// The messages of an item's discussion, as pure functions: runs, times, web addresses, mentions and the hand-over's words. Only the
// open sheet needs them (frame/ItemDiscussion.tsx), so they are apart from the rules the pane header uses (itemDiscussionsLogic.ts).
import { encodeMentions, noteLine, segments, NO_WORDS, type Names, type Person } from "@mini/sdk/conversations";
import type { Address, ChatMessage, Message } from "@mini/types";
import type { Decision } from "@mini/types/discussionIndex";
import { withoutEnd } from "@mini/types/itemLink";
import { answerIn, decidedLine, parseQuestion } from "./itemQuestionLogic";

export { HANDOVER_SUBJECT, NO_WORDS, handoverBody, viaWords } from "@mini/sdk/conversations";

/** The agent that wrote it for the person. One on its way out was typed here, so by nobody else. */
const viaOf = (m: ChatMessage): string | undefined => ("via" in m ? m.via : undefined);
/** Messages by one person within five minutes read as one block: the name and time once. What an agent wrote for them does not
 *  run on from their own words: its name has to show. */
export const RUN_MS = 5 * 60_000;
export const continuesRun = (before: ChatMessage | undefined, m: ChatMessage): boolean =>
  !!before && before.from === m.from && viaOf(before) === viaOf(m) && !before.subject && !m.subject && m.at - before.at < RUN_MS && new Date(before.at).toDateString() === new Date(m.at).toDateString();

/** The time of a message: the time alone today, with the day before that. */
export function saidAt(at: number, now: number): string {
  const d = new Date(at), today = new Date(now);
  const clock = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return clock;
  return `${d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(d.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) })}, ${clock}`;
}

/** The day of something, without a time: "24 Dec". */
export const dayAt = (at: number, now: number): string =>
  new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", ...(new Date(at).getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }) });

// ---------------------------------------------------------------- what comes of a message

type Said = Pick<Message, "body" | "mentions">;
/** A message as one short line: names for mentions, an item's link in words, cut at a length. Empty when nothing in it can be seen. */
export function lineOf(m: Said, nameOf: (address: string) => string): string {
  const names: Names = Object.fromEntries(m.mentions.map((a) => [a, nameOf(a)]));
  return noteLine(m.body, names);
}

/** The most of a message that goes into a task's description. The Portal takes 10 000 characters in all. */
const NOTES_MAX = 8000;
/** A task's description: where it came from, the whole message when the title is not all of it, and the way back to the item. */
export function taskNotes(m: Said, nameOf: (address: string) => string, o: { title: string; where: string; link: string | null }): string {
  const words = segments(m.body).map((s) => ("mention" in s ? `@${nameOf(s.mention)}` : s.text)).join("").trim();
  const all = [...words];
  return [o.where, words === o.title ? "" : all.length > NOTES_MAX ? `${all.slice(0, NOTES_MAX).join("")}…` : words, o.link ?? ""].filter(Boolean).join("\n\n");
}

/** A decision's line: the message's own words. Of a question, which of its answers it was comes from whoever marked it. */
function decidedWords(d: Pick<Decision, "text">, m: Message, nameOf: (address: string) => string): string {
  const q = parseQuestion(m), answer = q && answerIn(q, d.text);
  return q && answer !== null ? decidedLine(m, q, answer, nameOf) : lineOf(m, nameOf) || NO_WORDS;
}

/**
 * A decision as it may be shown. `message`: here is the message, and the line is its own words. `noted`: it could not be read, so the
 * line is only what whoever marked it left. One whose message is not in the discussion is no decision and is left out. `before`: the
 * same of the one it took the place of.
 */
export type ShownDecision = { d: Decision; line: string; from: "message" | "noted"; before?: string };
/** What was found when a message was looked for: itself, null when the discussion has no such message, `unread` when nobody could say. */
export type Looked = Readonly<Record<string, Message | null | "unread">>;
export function shownDecisions(decided: readonly Decision[], messages: readonly Message[], looked: Looked, nameOf: (address: string) => string): { shown: ShownDecision[]; look: Decision[] } {
  const shown: ShownDecision[] = [], look: Decision[] = [];
  const read = (d: Decision): Omit<ShownDecision, "d"> | null => {
    const m = messages.find((x) => x.id === d.id) ?? (Object.hasOwn(looked, d.id) ? looked[d.id] : undefined);
    if (m === undefined) look.push(d);
    return m === "unread" ? { line: d.text, from: "noted" } : m ? { line: decidedWords(d, m, nameOf), from: "message" } : null;
  };
  for (const d of decided) {
    const now = read(d), was = d.was && read(d.was);
    if (now) shown.push({ d, ...now, ...(was ? { before: was.line } : {}) });
  }
  return { shown, look };
}

const SENTENCE = ".,;:!?";
/** An address without what belongs to the sentence after it. A bracket that was opened before the address closes after it. */
function trimmed(raw: string): string {
  let url = withoutEnd(raw, SENTENCE), open = 0;
  for (const c of url) open += c === "(" ? 1 : c === ")" ? -1 : 0;
  // Counted once: with thousands of brackets, counting again for each would hold up everyone who reads the comment.
  while (open < 0 && url.endsWith(")")) {
    let end = url.length;
    while (open < 0 && url.charAt(end - 1) === ")") { end--; open++; }
    url = withoutEnd(url.slice(0, end), SENTENCE);
  }
  return url;
}

const LINK = /https?:\/\/[^\s<>"'`{}|\\^]+/gi;
/** Text and the web addresses in it. Only http and https, and only what `URL` agrees is one. */
export function linkParts(text: string): ({ text: string } | { url: string })[] {
  const out: ({ text: string } | { url: string })[] = [];
  let last = 0;
  for (const m of text.matchAll(LINK)) {
    const url = trimmed(m[0]);
    const parsed = URL.canParse(url) ? new URL(url) : null;
    if (!parsed?.hostname || parsed.username || parsed.password) continue;
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push({ url });
    last = m.index + url.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** What is being written, with this person mentioned at its end; as it was when they are in it already. */
export function withMention<D extends { text: string; picked: Person[] }>(d: D, p: Person): D {
  const there = d.picked.some((x) => x.address === p.address);
  if (there && d.text.includes(`@${p.name}`)) return d;
  return { ...d, text: `${d.text}${!d.text || /\s$/.test(d.text) ? "" : " "}@${p.name} `, picked: there ? d.picked : [...d.picked, p] };
}

/** What is sent for what was typed. Two people picked under one name stay as text: better no notice than one to the wrong person. */
export function wireBody(text: string, picked: readonly Person[]): string {
  const by = new Map<string, Set<Address>>();
  for (const p of picked) by.set(p.name, (by.get(p.name) ?? new Set()).add(p.address));
  return encodeMentions(text.trim(), picked.filter((p, i) => p.name && by.get(p.name)?.size === 1 && picked.findIndex((x) => x.address === p.address) === i));
}

// ---------------------------------------------------------------- one of the team's items in what is written

/** An item put in what somebody writes: the box says `#` and its name, and the link goes in its place when it is sent. */
export interface PickedLink { name: string; link: string }

/** The words with the item noted. A name that already stands for another item gets a number, so that each leads to its own. */
export function notePick(had: readonly PickedLink[] | undefined, text: string, title: string, link: string): { name: string; items: PickedLink[] } {
  const items = (had ?? []).filter((i) => text.includes(`#${i.name}`));
  let name = title;
  for (let n = 2; items.some((i) => i.name === name && i.link !== link); n++) name = `${title} ${n}`;
  return { name, items: items.some((i) => i.name === name) ? items : [...items, { name, link }] };
}

const literal = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** What is sent for `#Launch plan`: the link. A name that was changed by hand stays the words it is. */
export function withLinks(text: string, items: readonly PickedLink[] | undefined): string {
  let out = text;
  for (const i of [...(items ?? [])].sort((a, b) => b.name.length - a.name.length))
    out = out.replace(new RegExp(`(^|\\s)#${literal(i.name)}(?=$|[\\s.,!?;:)])`, "g"), (_, lead: string) => `${lead}${i.link}`);
  return out;
}
