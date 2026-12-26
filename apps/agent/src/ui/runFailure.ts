// Why an answer failed, in words for the person, with the one thing that helps. Only for the thread: what the loop does about
// a failure is decided in core/resilience.ts from its own classes, and nothing here changes that. A failure no rule knows
// keeps the message as it came, so nothing is guessed. The exact message stays one press away in every case.

import { REFUSED_WORDS, troubleOf } from "../core/backup-model";
import { OUT_OF_CREDIT } from "../core/resilience";
import type { ModelTrouble, Run } from "../core/types";

/** What helps: put the key or account right in Settings, send the message again, or only another model. */
export type FailureHelp = "settings" | "retry" | "model";
export interface RunFailureWords { text: string; help: FailureHelp }

const TOO_MANY: RunFailureWords = { text: "The AI service is getting too many requests from your account right now. Wait a minute, then try again.", help: "retry" };

/** In order: an account out of credit is often reported as a rate limit, so it is looked for first. */
const KNOWN: readonly [RegExp, RunFailureWords][] = [
  [new RegExp(`${OUT_OF_CREDIT.source}|\\b402\\b|\\b(?:spend(?:ing)?|usage|budget) (?:limit|cap)\\b.{0,20}\\b(?:reached|exceeded)`, "i"),
    { text: "Your account with the AI service has no credit left, or has reached its limit. Add credit there, or choose another model, then try again.", help: "settings" }],
  [/(?:incorrect|invalid|expired|missing|revoked)[_\s-]+(?:x-)?api[_\s-]?key|api[_\s-]?key (?:is |was |has )?(?:not valid|invalid|incorrect|missing|expired|been revoked)|authentication[_\s-]?error|unauthori[sz]ed|\b401\b/i,
    { text: "The AI service did not accept your key. Check the key in Settings, then try again.", help: "settings" }],
  [/context[_\s-]?length|context[_\s-]?window|maximum context|prompt is too long/i,
    { text: "This chat has become too long for the model. Start a new chat, or choose a model that can read more.", help: "retry" }],
  [/rate[_\s-]?limit|too many requests|\b429\b/i,
    TOO_MANY],
  [/overloaded|temporarily unavailable|model is busy|server is busy|\b50[23]\b|\b529\b/i,
    { text: "The AI service is busy right now. Your message is fine. Wait a minute, then try again.", help: "retry" }],
  [/fetch failed|error sending request|econnrefused|econnreset|enotfound|dns error|network (?:error|is unreachable)|could not (?:connect|reach)|connection (?:reset|closed|refused|error)|failed to connect|\boffline\b/i,
    { text: "Mini could not reach the AI service. Check your internet connection, then try again.", help: "retry" }],
  [/stream timed out|model_idle_timeout|nothing arrived for|stream ended early|timed? ?out/i,
    { text: "The AI service stopped answering part way. Try again.", help: "retry" }],
];

/** The failure in plain words when it is one of the known ones; undefined for any other (and for none). */
export function runFailureWords(error: string | undefined): RunFailureWords | undefined {
  const text = (error ?? "").trim();
  // A limit by the minute can speak of quota and billing too, but it says when to come back: that is not an empty account.
  if (/retry (?:in|after)\b/i.test(text) && /quota|rate[_\s-]?limit|\b429\b/i.test(text)) return TOO_MANY;
  return text ? KNOWN.find(([re]) => re.test(text))?.[1] : undefined;
}

const GONE: RunFailureWords = { text: "This model is not available to your account any more. Choose another one.", help: "model" };
const BUSY = "The AI service is busy right now. Your message is fine.";

/** "at 3:40 PM", with the day when it is not today. */
function clockTime(at: number, now: number): string {
  const d = new Date(at), today = d.toDateString() === new Date(now).toDateString();
  return `${today ? "at " : `on ${d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })} at `}${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

/**
 * Why a run failed, in plain words, with what the run itself knows: what was wrong with its model, when the service takes
 * requests again, and why the backup model the person chose did not take over.
 */
export function runFailure(run: Pick<Run, "error" | "attempts">, now = Date.now()): RunFailureWords | undefined {
  const last = run.attempts?.at(-1), trouble: ModelTrouble | undefined = last?.trouble ?? troubleOf(run.error);
  let words = trouble === "gone" ? GONE : runFailureWords(run.error);
  if ((trouble === "busy" || trouble === "limit") && last?.until !== undefined && last.until > now) {
    words = { text: `${trouble === "limit" ? "You have reached this model's limit for now." : BUSY} It takes requests again ${clockTime(last.until, now)}.`, help: "retry" };
  } else if (!words && trouble === "busy") words = { text: `${BUSY} Wait a minute, then try again.`, help: "retry" };
  if (words && last?.notUsed) words = { ...words, text: `${words.text} Your backup model was not used: ${last.notUsed.model} ${REFUSED_WORDS[last.notUsed.why]}.` };
  return words;
}
