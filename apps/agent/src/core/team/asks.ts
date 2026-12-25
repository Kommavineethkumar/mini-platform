// What a person's agent asked them, put to their team, and what teammates answer. An answer is words for the asker to read and use:
// it never reaches their agent by itself. What the room hands out passes `checkAsk` and `asksOf` before it is shown.
// docs/design/agent-shared-chats.md
import { namesOf } from "./checks";
import { cleanLine, cleanText, isPerson, type Person, type Row, TOKEN, whole } from "./shared";

/** `q<token>` is a question, `r<token>` one person's answer to one, `e<token>` how it ended, when its asker chose to say. */
export const ASKS_ROOM = "chat-asks";
export const ASK_CHARS = 1500;
export const ANSWER_CHARS = 2000;
export const CHOICE_CHARS = 200;
export const END_CHARS = 500;
export const MAX_PICKS = 12;
/** So many answers can be named as what it ended with. */
export const MAX_USED = 20;
/** How many a person can have waiting for the team at once. */
export const OPEN_EACH = 10;
/** A closed one stays a day, so those who answered see what became of it. An open one is off the list after a week. */
export const CLOSED_MS = 24 * 60 * 60 * 1000;
export const OPEN_MS = 7 * CLOSED_MS;
/** One whose asker said how it ended stays this long after that: people are told of it, and may look after a weekend. */
export const ENDED_MS = OPEN_MS;
const LATEST = 7_258_118_400_000;

export interface Ask { v: 1; id: string; by: Person; at: number; text: string; choices?: string[]; /** More than one choice may be picked. */ many?: true; closed?: number }
export interface Reply { v: 1; id: string; ask: string; by: Person; at: number; /** Which of the choices, by place. */ picks?: number[]; text?: string }
/** How a closed question ended. `used` holds the answers its asker went with, none of them when it is empty; without it they only wrote something. */
export interface End { v: 1; id: string; ask: string; by: Person; at: number; used?: string[]; text?: string }
export interface TeamAsk extends Ask { /** One per person, the newest last. */ replies: Reply[]; end?: End }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const only = (v: Record<string, unknown>, keys: readonly string[]) => Object.keys(v).every((k) => keys.includes(k));
const words = (v: unknown, max: number) => typeof v === "string" && v !== "" && v.length <= max && cleanText(v) === v;
const askIdOk = (v: unknown): v is string => typeof v === "string" && v.startsWith("q") && TOKEN.test(v.slice(1));
/** A key Mini opens the Agent at that names a question and not a chat. */
export const isAskKey = askIdOk;

/** Nothing when `value` is a question or an answer, otherwise what is wrong (for the SDK, never for the screen). */
export function checkAsk(id: string, value: unknown): string | null {
  if (!isRecord(value) || value.v !== 1 || value.id !== id || !TOKEN.test(id.slice(1))) return "not a question";
  if (!isPerson(value.by) || !whole(value.at, 1, LATEST)) return "no one wrote it";
  if (id.startsWith("r")) {
    if (!only(value, ["v", "id", "ask", "by", "at", "picks", "text"]) || !askIdOk(value.ask)) return "not an answer";
    const { picks, text } = value;
    if (picks === undefined && text === undefined) return "empty answer";
    if (picks !== undefined && !(Array.isArray(picks) && picks.length > 0 && picks.length <= MAX_PICKS && picks.every((p, i) => whole(p, 0, MAX_PICKS - 1) && picks.indexOf(p) === i))) return "picks not allowed";
    return text === undefined || words(text, ANSWER_CHARS) ? null : "text not allowed";
  }
  if (id.startsWith("e")) {
    const { used, text } = value;
    if (!only(value, ["v", "id", "ask", "by", "at", "used", "text"]) || !askIdOk(value.ask) || (used === undefined && text === undefined)) return "no end";
    if (used !== undefined && !(Array.isArray(used) && used.length <= MAX_USED && used.every((r, i) => typeof r === "string" && r.startsWith("r") && TOKEN.test(r.slice(1)) && used.indexOf(r) === i))) return "answers not allowed";
    return text === undefined || words(text, END_CHARS) ? null : "text not allowed";
  }
  if (!askIdOk(id) || !only(value, ["v", "id", "by", "at", "text", "choices", "many", "closed"])) return "not a question";
  if (!words(value.text, ASK_CHARS)) return "text not allowed";
  const { choices } = value;
  if (choices !== undefined && !(Array.isArray(choices) && choices.length > 0 && choices.length <= MAX_PICKS && choices.every((c) => typeof c === "string" && c !== "" && cleanLine(c, CHOICE_CHARS) === c))) return "choices not allowed";
  if (value.many !== undefined && (value.many !== true || choices === undefined)) return "choices not allowed";
  return value.closed === undefined || whole(value.closed, 1, LATEST) ? null : "closed when?";
}

const stamp = (r: Row, own: number) => r.at > 0 && !r.pending ? r.at : own;
const over = (ask: Ask, at: number, now: number, end?: number) => ask.closed === undefined ? now - at >= OPEN_MS : now >= Math.max(ask.closed + CLOSED_MS, end === undefined ? 0 : Math.min(end, now) + ENDED_MS);
/** The newest word of each question's own asker on how it ended. Nobody else's counts. */
function endsOf(good: readonly Row[]): Map<string, End> {
  const by = new Map(good.filter((r) => r.id.startsWith("q")).map((r) => [r.id, r.by])), out = new Map<string, End>();
  for (const r of good) if (r.id.startsWith("e")) {
    const end = r.value as End, at = stamp(r, end.at), had = out.get(end.ask);
    if (by.get(end.ask) === r.by && (!had || at > had.at || (at === had.at && end.id > had.id))) out.set(end.ask, { ...end, at });
  }
  return out;
}

/**
 * What to show, newest first. Left out: a question or answer whose name is not the account that wrote it, an answer by the asker, one
 * that picks what was not offered, and what is too old. Of one person's answers only the newest counts.
 */
export function asksOf(rows: readonly Row[], now = Date.now()): TeamAsk[] {
  const good = rows.filter((r) => checkAsk(r.id, r.value) === null && (r.value as Ask | Reply | End).by.id === r.by), out = new Map<string, TeamAsk>(), ends = endsOf(good);
  // An entry is stamped again when it is closed, so its age is what its writer said it was, unless that is in the future.
  for (const r of good) if (r.id.startsWith("q")) {
    const ask = r.value as Ask, at = Math.min(ask.at, stamp(r, ask.at)), end = ask.closed === undefined ? undefined : ends.get(ask.id);
    if (!over(ask, at, now, end?.at)) out.set(ask.id, { ...ask, at, replies: [], ...(end && { end }) });
  }
  for (const r of good.filter((r) => r.id.startsWith("r")).map((r) => ({ ...(r.value as Reply), at: stamp(r, (r.value as Reply).at) })).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1))) {
    const ask = out.get(r.ask);
    if (!ask || ask.by.id === r.by.id || (r.picks && (r.picks.some((p) => p >= (ask.choices?.length ?? 0)) || (!ask.many && r.picks.length > 1)))) continue;
    ask.replies = [...ask.replies.filter((x) => x.by.id !== r.by.id), r];
  }
  return [...out.values()].sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1));
}

/** What the asker went with, as `me` reads it, or nothing when they only wrote something. */
export function endWords(ask: TeamAsk, me: string | undefined): string {
  if (!ask.end?.used) return "";
  const who = ask.by.id === me ? "You" : ask.by.name, from = ask.replies.filter((r) => ask.end?.used?.includes(r.id)).map((r) => r.by.id === me ? "you" : r.by.name);
  if (!ask.end.used.length) return `${who} went another way.`;
  if (!from.length) return "";
  return from.length > 1 ? `${who} went with the answers from ${namesOf(from)}.` : from[0] === "you" ? `${who} went with your answer.` : `${who} went with the answer from ${from[0]}.`;
}

/** One answer in a sentence: what was picked, then what was written. */
export function replyWords(ask: Pick<Ask, "choices">, reply: Pick<Reply, "picks" | "text">): string {
  const picked = (reply.picks ?? []).flatMap((p) => ask.choices?.[p] ?? []).join(", ");
  return picked && reply.text ? `${picked}. ${reply.text}` : picked || reply.text || "";
}

/** What one person's device clears: their questions once they are too old, with all that was said to them, and what they said to none. */
export function staleAsks(rows: readonly Row[], me: string, now = Date.now()): string[] {
  const good = rows.filter((r) => checkAsk(r.id, r.value) === null), ends = endsOf(good), asks = new Map<string, Row>(good.filter((r) => r.id.startsWith("q")).map((r) => [r.id, r]));
  const gone = new Set([...asks.values()].filter((r) => r.by === me && over(r.value as Ask, Math.min((r.value as Ask).at, stamp(r, (r.value as Ask).at)), now, ends.get(r.id)?.at)).map((r) => r.id));
  return [...gone, ...good.filter((r) => !r.id.startsWith("q") && (gone.has((r.value as Reply | End).ask) || (r.by === me && !asks.has((r.value as Reply | End).ask)))).map((r) => r.id)];
}

/** Open questions of others that this person hasn't answered: what a team waits for from them. */
export const waitFor = (asks: readonly TeamAsk[], me: string | undefined): TeamAsk[] =>
  asks.filter((a) => a.closed === undefined && a.by.id !== me && !a.replies.some((r) => r.by.id === me));
