// Polls in a conversation (docs/PORTAL_API.md, "Ask a poll"): what one says, how a vote changes it, and what may be asked. Pure.
import { whoText, type Names } from "@mini/sdk/conversations";
import type { Address } from "@mini/types";

export const MIN_OPTIONS = 2, MAX_OPTIONS = 10, MAX_QUESTION = 200, MAX_OPTION = 100;

export interface PollOption { text: string; votes: number; /** Who chose it (bare ids), the first one first. Absent in a private poll: the portal does not say. */ by?: string[] }
export interface Poll {
  message: string; seq: number; question: string; options: PollOption[];
  multiple: boolean; private: boolean;
  /** How many people voted, and what this person chose, by place in `options`. */
  voters: number; mine: number[];
  canVote: boolean; canClose: boolean;
  closesAt?: number; closedAt?: number;
}
export interface PollInput { question: string; options: string[]; multiple: boolean; private: boolean; closesAt?: number }

const HEAD = /^Poll: (.+)$/, OPTION = /^\d+\. (.+)$/;
/** The question and options in the words of a message that asks a poll; `null` for any other. What it says is only words until the portal gives the poll. */
export function pollWords(body: string): { question: string; options: string[] } | null {
  const [first = "", ...rest] = body.split("\n"), question = HEAD.exec(first)?.[1];
  if (!question || rest.length < MIN_OPTIONS || rest.length > MAX_OPTIONS) return null;
  const options = rest.map((x, i) => (x.startsWith(`${i + 1}. `) ? OPTION.exec(x)?.[1] : undefined));
  return options.every((x): x is string => !!x) ? { question, options } : null;
}

const num = (x: unknown): number | undefined => (typeof x === "number" && Number.isFinite(x) ? x : undefined);
export function parsePoll(raw: unknown): Poll | null {
  const r = raw as Record<string, unknown> | null, seq = num(r?.seq);
  if (!r || typeof r.message !== "string" || seq === undefined || typeof r.question !== "string" || !Array.isArray(r.options) || !r.options.length) return null;
  const options = r.options.map((o: Record<string, unknown> | null): PollOption => ({ text: String(o?.text ?? ""), votes: num(o?.votes) ?? 0, ...(Array.isArray(o?.by) && r.private !== true ? { by: o.by.map(String) } : {}) }));
  const closesAt = num(r.closesAt), closedAt = num(r.closedAt);
  return { message: r.message, seq, question: r.question, options, multiple: r.multiple === true, private: r.private === true, voters: num(r.voters) ?? 0,
    mine: (Array.isArray(r.mine) ? r.mine : []).filter((x): x is number => Number.isInteger(x) && x >= 0 && x < options.length),
    canVote: r.canVote === true, canClose: r.canClose === true, ...(closesAt !== undefined ? { closesAt } : {}), ...(closedAt !== undefined ? { closedAt } : {}) };
}

/** What a press on one option makes of this person's choices. Pressing what is chosen takes it back. */
export const pressed = (p: Pick<Poll, "mine" | "multiple">, option: number): number[] =>
  p.mine.includes(option) ? p.mine.filter((x) => x !== option) : p.multiple ? [...p.mine, option].sort((a, b) => a - b) : [option];

/** The poll once `me` chose `choices`, before the portal has said so. */
export function withVote(p: Poll, me: string, choices: readonly number[]): Poll {
  const had = p.mine.length > 0, has = choices.length > 0;
  return { ...p, mine: [...choices], voters: p.voters + Number(has) - Number(had), options: p.options.map((o, i) => {
    const was = p.mine.includes(i), is = choices.includes(i);
    return was === is ? o : { ...o, votes: Math.max(0, o.votes + (is ? 1 : -1)), ...(o.by ? { by: is ? [...o.by.filter((x) => x !== me), me] : o.by.filter((x) => x !== me) } : {}) };
  }) };
}

/** How many in a hundred of those who voted chose it. */
export const share = (p: Pick<Poll, "voters">, o: Pick<PollOption, "votes">): number => (p.voters > 0 ? Math.min(100, Math.round((o.votes / p.voters) * 100)) : 0);
/** The options most people chose; none before the first vote, or when all are level. */
export function leading(p: Pick<Poll, "options">): number[] {
  const most = Math.max(0, ...p.options.map((o) => o.votes));
  const at = p.options.flatMap((o, i) => (most > 0 && o.votes === most ? [i] : []));
  return at.length === p.options.length ? [] : at;
}

/** People by name, this person first as "You". */
export const chosenBy = (o: Pick<PollOption, "by">, names: Names, me: Address): string[] =>
  [...(o.by ?? [])].sort((a, b) => Number(`user:${b}` === me) - Number(`user:${a}` === me)).map((id) => whoText(`user:${id}` as Address, names, me));

export const votesText = (n: number): string => `${n} ${n === 1 ? "vote" : "votes"}`;
/** "3 of 8 people voted". Someone who voted and left makes the whole smaller than the part, and then only the part is said. */
export function turnout(p: Pick<Poll, "voters">, people: number): string {
  if (!p.voters) return "No votes yet";
  return people >= p.voters && people > 1 ? `${p.voters} of ${people} people voted` : `${p.voters} ${p.voters === 1 ? "person" : "people"} voted`;
}

const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const dayOf = (at: number) => new Date(at).setHours(0, 0, 0, 0);
/** "today at 6:00 PM", "tomorrow at 9:00 AM", "Tue, Dec 29 at 9:00 AM". */
export function atText(at: number, now: number): string {
  const days = Math.round((dayOf(at) - dayOf(now)) / 86_400_000);
  const far = Math.abs(days) > 300;
  const day = days === 0 ? "today" : days === 1 ? "tomorrow" : days === -1 ? "yesterday" : new Date(at).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", ...(far ? { year: "numeric" } : {}) });
  return `${day} at ${clock(at)}`;
}
/** When it closes or closed; empty for one that somebody closes. The last hour is counted down. */
export function closingText(p: Pick<Poll, "closesAt" | "closedAt">, now: number): string {
  if (p.closedAt !== undefined) return `Closed ${atText(p.closedAt, now)}`;
  if (p.closesAt === undefined) return "";
  const left = p.closesAt - now;
  if (left <= 60_000) return "Closes in less than a minute";
  if (left <= 3_600_000) { const m = Math.round(left / 60_000); return m === 60 ? "Closes in an hour" : `Closes in ${m} ${m === 1 ? "minute" : "minutes"}`; }
  return `Closes ${atText(p.closesAt, now)}`;
}

// ---------------------------------------------------------------- asking one

export type Closing = "never" | "hour" | "day" | "days" | "week" | "pick";
export const CLOSINGS: { value: Closing; label: string }[] = [
  { value: "never", label: "When you close it" }, { value: "hour", label: "In an hour" }, { value: "day", label: "Tomorrow at this time" },
  { value: "days", label: "In 3 days" }, { value: "week", label: "In a week" }, { value: "pick", label: "At a day and time…" },
];
const AFTER: Partial<Record<Closing, number>> = { hour: 3_600_000 };
const DAYS: Partial<Record<Closing, number>> = { day: 1, days: 3, week: 7 };
/** The moment a choice names; a day later is the same time on that day, also over a change of the clocks. */
export function closesAt(closing: Closing, picked: string, now: number): number | undefined {
  if (closing === "pick") { const at = new Date(picked).getTime(); return Number.isFinite(at) ? at : undefined; }
  const days = DAYS[closing], after = AFTER[closing];
  if (days) { const d = new Date(now); d.setDate(d.getDate() + days); return d.getTime(); }
  return after ? now + after : undefined;
}
/** A moment as a date and time field holds it. */
export function fieldTime(at: number): string {
  const d = new Date(at), two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
}

export interface PollDraft { question: string; options: string[]; multiple: boolean; private: boolean; closing: Closing; picked: string }
export const EMPTY_POLL: PollDraft = { question: "", options: ["", ""], multiple: false, private: false, closing: "never", picked: "" };
const flat = (s: string) => s.replace(/\s+/g, " ").trim();

export interface PollTrouble { question?: string; /** By the option's place. */ options?: Record<number, string>; closing?: string }
/** What the draft asks, or what is still wrong with it. Empty lines among the options are left out. */
export function checkPoll(d: PollDraft, now: number): { ask: PollInput } | { wrong: PollTrouble } {
  const wrong: PollTrouble = {}, options: Record<number, string> = {}, question = flat(d.question);
  if (!question) wrong.question = "Write a question.";
  else if (question.length > MAX_QUESTION) wrong.question = `A question is at most ${MAX_QUESTION} characters.`;
  const seen = new Set<string>();
  d.options.forEach((raw, i) => {
    const o = flat(raw), key = o.toLowerCase();
    if (!o) return;
    if (o.length > MAX_OPTION) options[i] = `An option is at most ${MAX_OPTION} characters.`;
    else if (seen.has(key)) options[i] = "This option is there already.";
    seen.add(key);
  });
  const filled = d.options.map(flat).filter(Boolean);
  if (filled.length < MIN_OPTIONS && !Object.keys(options).length) {
    let need = MIN_OPTIONS - filled.length;
    d.options.forEach((o, i) => { if (!flat(o) && need-- > 0) options[i] = "Write an option."; });
  }
  if (Object.keys(options).length) wrong.options = options;
  const at = closesAt(d.closing, d.picked, now);
  if (d.closing === "pick" && (at === undefined || at <= now)) wrong.closing = at === undefined ? "Choose a day and time." : "Choose a time that is still to come.";
  else if (at !== undefined && at > now + 365 * 86_400_000) wrong.closing = "A poll closes within a year.";
  if (wrong.question || wrong.options || wrong.closing) return { wrong };
  return { ask: { question, options: filled, multiple: d.multiple, private: d.private, ...(at !== undefined ? { closesAt: at } : {}) } };
}

/** Several lines pasted into an option become one option each, from that place on, without their bullets or numbers. Past the most there may be, the rest is left out. */
export function pastedOptions(options: readonly string[], at: number, text: string): string[] | null {
  const lines = text.split(/\r?\n/).map((l) => flat(l.replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s+/, ""))).filter(Boolean);
  if (lines.length < 2) return null;
  const rest = options.slice(at + 1).filter((o) => flat(o));
  return [...options.slice(0, at), ...lines, ...rest].slice(0, MAX_OPTIONS);
}
