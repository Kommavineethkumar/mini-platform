// Which lines of a conversation one of the person's bots could take (Labs). Pure and worked out on this device from the messages
// already loaded, as the rest of a brief is: no model reads them, no bot sees them, and nothing starts until the person presses.
//
// It would rather say nothing than guess: only a fact to look up or something to put together, asked of the reader, by a person
// on their own portal. What is the reader's to decide, what needs them in person, and anything about money or signing in stays
// theirs. English only, like the other words Mini reads by pattern.
import { addressParts, type Address, type ChatMessage, type Conversation, type Message } from "@mini/types";
import type { Names } from "@mini/sdk/conversations";
import { answersOf, lineKey, linesOf, type Answers, type Line } from "./brief";
import type { BotJob } from "./bots";

/** `look`: a fact to find, then a reply to draft. `make`: something to write or put together. */
export type CouldKind = "look" | "make";
export interface Could { key: string; message: Message; line: Line; kind: CouldKind }
export const jobOfCould = (k: CouldKind): BotJob => (k === "look" ? "reply" : "do");

/** Older than this, an ask is no longer worth raising by itself. */
const FRESH_MS = 14 * 86_400_000;
const LINE_MAX = 300;

/** Never raised, whoever asks: money, signing in, signing, and what is nobody's to hand on. */
const THEIRS = /\b(?:pass(?:word|code|phrase|port)s?|pins?|otps?|(?:one[- ]time|verification|security|access|door) codes?|log[- ]?ins?|sign(?:ed|ing|ature)?[- ]?(?:in|up)?|credentials?|secrets?|api keys?|tokens?|pay(?:ing|ment|ments|roll|slip)?|paid|refunds?|invoices?|transfers?|wires?|banks?|ibans?|cards? (?:number|details)|gift cards?|salar(?:y|ies)|medical|doctors?|diagnos\w*|contracts?|confidential|private(?:ly)?|personal(?:ly)?)\b/i;
/** Asks for the reader's own mind or presence, not for a fact. */
const MIND = /\b(?:should|shall|would|want|prefer|like|love|feel|think|mind|happy|okay|ok|all right|alright|opinion|favou?rite|you|your|yours|me to|us to)\b/i;

/** Said before the ask itself: a greeting, a link word, whoever it is said to. */
const LEADS = [
  /^(?:and|also|so|then|ok(?:ay)?|hi|hey|hello|morning|thanks|great|one more(?: thing)?|quick question|btw|by the way|oh)\b[\s,.:!-]*/i,
  /^@\{[^}]*\}[\s,:]*/, /^\p{Lu}\p{L}+(?:\s+and\s+\p{Lu}\p{L}+)?,\s+/u,
];
const bare = (text: string): string => { const next = LEADS.reduce((s, r) => s.replace(r, ""), text); return next === text ? text.trim() : bare(next); };
const TELL = /^(?:(?:(?:can|could|would|will) (?:you|someone|anyone)|please|do(?:es)? (?:you|anyone|someone)|any(?:one)? (?:idea|know)s?)\s+)?(?:please\s+)?(?:(?:tell|remind) (?:me|us)|know|have any idea|find out|look up|check|confirm|remember)\s+(?=(?:what|when|where|which|how|if|whether)\b)/i;
const FACT = /^(?:what|when|where|which|how (?:many|much|long|far|big|high|wide|heavy|old|often|late|early)|(?:is|are|was|were) there|(?:has|have|did|does) (?:the|we|any|our|they|it)|do (?:the|any|they))\b/i;
const ASKED = /^(?:(?:can|could|would|will) (?:you|someone|anyone)(?: please| kindly| also| maybe| quickly)*|please|kindly|i need you to|(?:can|could) (?:we|i) (?:get|have)(?= (?:a|an|the)\b))\s+/i;
const LOOK_FOR = /^(?:find(?: out)?|look (?:up|into|for)|check|research|confirm|verify)\b/i;
const PAPERS = "(?:list|summary|notes?|minutes|overview|table|spreadsheet|sheet|report|draft|outline|agenda|plan|schedule|timeline|checklist|description|caption|text|copy|page|doc(?:ument)?|update|post|announcement|invitation|figures|numbers|totals?|comparison|translation|steps|instructions)";
const MAKE = new RegExp(`^(?:(?:write(?! (?:to|back|down)\\b)|draft|summari[sz]e|sum up|compare|translate|proofread|outline|list)\\b(?!\\s*[?.!]*$)|(?:make|create|prepare|put together|collect|gather|compile|update|send (?:me|us|over)|share|get|have|tidy up|clean up|add to)\\b[^?.!]*\\b${PAPERS}\\b)`, "i");

/** What a bot could do with one line, or null. */
export function couldOf(text: string): CouldKind | null {
  if (text.length > LINE_MAX || THEIRS.test(text)) return null;
  const said = bare(text);
  const told = said.replace(TELL, "");
  const question = /[?？]\W*$/u.test(said);
  // "Do you know when the doors close?" and "Please check whether the hall is free" ask for a fact in other words.
  if (told !== said) return MIND.test(told) ? null : "look";
  if (question && FACT.test(said)) return MIND.test(said) ? null : "look";
  const asked = said.replace(ASKED, (m) => (/^(?:can|could) (?:we|i)/i.test(m) ? m.replace(/^.*(?=get|have)/i, "") : ""));
  if (asked === said) return null;
  return LOOK_FOR.test(asked) ? "look" : MAKE.test(asked) ? "make" : null;
}

/** Someone who writes from here, themselves: what a bot or another portal asks for is never raised. */
const fromHere = (a: string): boolean => { const p = addressParts(a); return p?.kind === "user" && !p.host; };

/**
 * The lines of a conversation a bot could take, newest first: asked of the reader, not answered, and nothing written by them
 * since. One that names nobody is asked of the reader in a pair or a mail; in a channel it is not theirs to hand on.
 */
export function couldTake(c: Pick<Conversation, "kind" | "members">, items: readonly ChatMessage[], me: Address, names: Names, now: number, answers: Answers = answersOf(items, names)): Could[] {
  if (!c.members.includes(me)) return [];
  const said = items.filter((m): m is Message => !m.pending && !m.notice);
  const pinned = new Set([...answers.values()].flat().map((a) => a.message));
  const since = said.reduce((n, m, i) => (m.from === me && !pinned.has(m) ? i + 1 : n), 0);
  const out: Could[] = [];
  for (const m of said.slice(since)) {
    if (m.from === me || m.replyTo || now - m.at > FRESH_MS || !fromHere(m.from)) continue;
    if (!m.body.includes(`@{${me}}`) && (m.body.includes("@{") || (c.members.length !== 2 && c.kind !== "mail"))) continue;
    for (const line of linesOf(m.body)) {
      const key = lineKey(m.id, line), kind = line.quoted || answers.has(key) ? null : couldOf(line.text);
      if (kind) out.push({ key, message: m, line, kind });
    }
  }
  return out.reverse();
}
