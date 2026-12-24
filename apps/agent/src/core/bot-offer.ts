// A bot that introduces itself. When the person has asked for the same thing at about the same time on several days, the card that
// already offers to save it as a skill (core/skillHints.ts) can also say "this could happen without you". If one of their bots
// already does this kind of work, that bot is named instead: a second one is the last thing to propose.
//
// What the card shows is what the bot would be, worked out from the finished runs alone: no model call, and nothing exists until
// the person admits it. An admitted bot starts with the least that did the job: the actions those runs used, asking first, and
// only reading when they only read. It runs on its own only after the person turns its schedule on in its chat. Pure.
import { BOT_LIMITS, BOT_NAME_MAX, isBotScope } from "./bot-limits";
import { contentSet, overlap } from "./memory/text";
import { looksUnsafe } from "./skillDraft";
import { toolActions } from "./skillHints";
import type { ActionInfo, ConversationSummary, Mode, Run } from "./types";

/** How far apart in the day the runs may start and still be "about the same time". */
export const RHYTHM_SPREAD_MIN = 120;
export const RHYTHM_DAYS = 3;
/** Shared words over the smaller set before an existing bot is said to do this already. */
export const SAME_WORK = 0.6;
const NAME_MAX = 40;

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export interface LocalTime { day: string; weekday: number; minutes: number }
const localTime = (at: number): LocalTime => {
  const d = new Date(at);
  return { day: `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`, weekday: d.getDay(), minutes: d.getHours() * 60 + d.getMinutes() };
};

/**
 * When these runs happen, in words a schedule is set with ("Every weekday at 09:00", `scheduleArgsFromHint`). Undefined unless
 * they fall on `RHYTHM_DAYS` different days within `RHYTHM_SPREAD_MIN` of each other in the day. The time is the earliest one,
 * rounded down to a quarter hour, so the work is there when the person would have asked.
 */
export function rhythmOf(starts: readonly number[], timeOf: (at: number) => LocalTime = localTime): string | undefined {
  const times = starts.map(timeOf);
  if (new Set(times.map((t) => t.day)).size < RHYTHM_DAYS) return undefined;
  const first = Math.min(...times.map((t) => t.minutes)), last = Math.max(...times.map((t) => t.minutes));
  if (last - first > RHYTHM_SPREAD_MIN) return undefined;
  const at = Math.floor(first / 15) * 15;
  const clock = `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`;
  const weekdays = new Set(times.map((t) => t.weekday));
  const [day] = weekdays;
  if (weekdays.size === 1 && day !== undefined) return `Every ${DAYS[day]} at ${clock}`;
  return [...weekdays].some((d) => d === 0 || d === 6) ? `Every day at ${clock}` : `Every weekday at ${clock}`;
}

export interface BotProposal {
  kind: "new";
  name: string;
  role: string;
  instructions: string;
  greeting: string;
  /** When it would run, as a schedule's words; it is suggested in the bot's chat, never switched on here. */
  when: string;
  /** What it would be asked each time: the person's latest wording. */
  prompt: string;
  mode: Mode;
  /** The actions it may change things with, and their titles as the host names them. Empty when it only reads. */
  scopes: string[];
  uses: string[];
  /** What one of those runs used, on average. */
  tokens: number;
}
export interface BotMatch { kind: "existing"; id: string; name: string; prompt: string }

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const nameFrom = (title: string): string => {
  const t = oneLine(title).replace(/[.!?…]+$/, "");
  const cut = t.length > NAME_MAX ? t.slice(0, NAME_MAX).replace(/\s+\S*$/, "") : t;
  return `${cut.charAt(0).toUpperCase()}${cut.slice(1)}`;
};
const free = (name: string, taken: readonly string[]): string => {
  const used = new Set(taken.map((t) => t.trim().toLowerCase()));
  let out = name;
  for (let n = 2; used.has(out.toLowerCase()); n++) out = `${name} ${n}`.slice(0, BOT_NAME_MAX);
  return out;
};

export interface BotOfferInput {
  /** The runs behind the skill offer, newest first. */
  runs: readonly Run[];
  title: string;
  bots: readonly Pick<ConversationSummary, "id" | "title" | "bot" | "archived" | "botRole" | "botIdentity">[];
  actions: readonly ActionInfo[];
  timeOf?: (at: number) => LocalTime;
}

/** The bot to introduce for these runs, one the person already has for this work, or nothing. */
export function botOffer(i: BotOfferInput): BotProposal | BotMatch | undefined {
  const prompt = i.runs[0]?.prompt.trim();
  const when = rhythmOf(i.runs.map((r) => r.startedAt), i.timeOf);
  if (!prompt || !when || i.runs.some((r) => looksUnsafe(r.prompt))) return undefined;
  const words = contentSet(prompt);
  const mine = i.bots.filter((b) => b.bot && !b.archived);
  const match = mine.map((b) => ({ b, score: overlap(words, contentSet([b.title, b.botRole, b.botIdentity?.tagline].filter(Boolean).join(" "))) })).sort((a, z) => z.score - a.score)[0];
  if (match && match.score >= SAME_WORK) return { kind: "existing", id: match.b.id, name: match.b.title, prompt };

  const used = [...new Set(i.runs.flatMap((r) => toolActions(r.steps)))];
  const known = new Map(i.actions.map((a) => [a.id, a]));
  // An action the host no longer lists cannot be named or granted: a bot that needs it could not do the work, so none is offered.
  if (used.some((id) => !id.startsWith("local_agent.") && !known.has(id))) return undefined;
  // An outside agent did this work with its own tools; a bot here would not have them.
  if (used.some((id) => id.startsWith("local_agent."))) return undefined;
  const writes = used.filter((id) => known.get(id)?.sideEffect !== "none");
  if (writes.length > BOT_LIMITS.scopes || writes.some((id) => !isBotScope(id))) return undefined;
  const name = free(nameFrom(i.title), mine.map((b) => b.title));
  const others = [...new Set(i.runs.slice(1).map((r) => r.prompt.trim()))].filter((p) => p !== prompt);
  const instructions = [
    "You do one task that your owner used to ask for by hand. Do it the way they asked:",
    prompt,
    ...(others.length ? ["They have also put it this way:", ...others.map((p) => `- ${oneLine(p)}`)] : []),
    "Look at what is there now each time. If something you need is missing, say what it is instead of guessing. If nothing has changed since last time, say so in a line.",
  ].join("\n\n");
  if (instructions.length > BOT_LIMITS.instructions) return undefined;
  const uses = writes.map((id) => (known.get(id) as { title?: string }).title?.trim() || id);
  const tokens = Math.round(i.runs.reduce((n, r) => n + r.tokens.inputTokens + r.tokens.outputTokens, 0) / i.runs.length);
  return {
    kind: "new", name, role: oneLine(i.title).slice(0, BOT_LIMITS.role), instructions, when, prompt,
    greeting: `Hello, I'm ${name}. You asked for this ${i.runs.length} times lately, so I can take it on. Try me now, or turn on my schedule in this chat.`.slice(0, BOT_LIMITS.greeting),
    mode: writes.length ? "ask" : "read", scopes: writes, uses, tokens,
  };
}
