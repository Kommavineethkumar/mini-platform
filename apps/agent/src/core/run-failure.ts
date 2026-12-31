// Why an answer failed, in words for the person, with the one thing that helps. For every place that shows a failed run: what the loop does about
// a failure is decided in core/resilience.ts from its own classes, and nothing here changes that. A failure no rule knows
// keeps the message as it came, so nothing is guessed. The exact message stays one press away in every case.

import { REFUSED_WORDS, troubleOf } from "./backup-model";
import { OUT_OF_CREDIT, TOO_LARGE_FOR_ACCOUNT } from "./resilience";
import type { ModelTrouble, Run } from "./types";

/** What helps: put the key or account right in Settings, send the message again, or only another model. */
export type FailureHelp = "settings" | "retry" | "model";
export interface RunFailureWords { text: string; help: FailureHelp }

const NO_CREDIT: RunFailureWords = { text: "Your account with the AI service has no credit left, or has reached its limit. Add credit there, or choose another model, then try again.", help: "settings" };
const BUSY: RunFailureWords = { text: "The AI service is busy right now. Your message is fine. Wait a minute, then try again.", help: "retry" };
const NOT_REACHED: RunFailureWords = { text: "Mini could not reach the AI service. Check your internet connection, then try again.", help: "retry" };
const NOT_FOUND: RunFailureWords = { text: "Mini did not find the AI service at the address in Settings. Check the address, then try again.", help: "settings" };
const TOO_MANY: RunFailureWords = { text: "The AI service is getting too many requests from your account right now. Wait a minute, then try again.", help: "retry" };

/** In order: an account out of credit is often reported as a rate limit, so it is looked for first. */
const KNOWN: readonly [RegExp, RunFailureWords][] = [
  [new RegExp(`${OUT_OF_CREDIT.source}|\\b402\\b|\\b(?:spend(?:ing)?|usage|budget) (?:limit|cap)\\b.{0,20}\\b(?:reached|exceeded)`, "i"), NO_CREDIT],
  [/(?:incorrect|invalid|expired|missing|revoked)[_\s-]+(?:x-)?api[_\s-]?key|api[_\s-]?key (?:is |was |has )?(?:not valid|invalid|incorrect|missing|expired|been revoked)|authentication[_\s-]?error|unauthori[sz]ed|\b401\b/i,
    { text: "The AI service did not accept your key. Check the key in Settings, then try again.", help: "settings" }],
  [/\b(?:country|region|territory)\b[^.\n]{0,40}\bnot (?:supported|available)/i,
    { text: "This AI service is not offered in the country you are in now. Choose a model from another service.", help: "model" }],
  // A limit by the minute that this one request is over by itself: waiting never lifts it.
  [TOO_LARGE_FOR_ACCOUNT,
    { text: "This is more than your account with the AI service may send to this model at once. Start a new chat, or choose another model.", help: "model" }],
  [/context[_\s-]?(?:length|window|size|limit)|maximum context|prompt is too long|maximum number of tokens/i,
    { text: "This chat has become too long for the model. Start a new chat, or choose a model that can read more.", help: "retry" }],
  [/request[_\s](?:entity[_\s])?too[_\s]large|payload too large|request exceeds the maximum size|\b413\b/i,
    { text: "This message, with its files and the chat so far, is too large for the AI service. Take out a file or picture, or start a new chat.", help: "retry" }],
  [/^(?:404 page not found|not found)\.?$|^cannot post \/|<title>\s*404|unexpected endpoint or method/i, NOT_FOUND],
  [/does(?: not|n't) support (?:tools?|function calling)/i,
    { text: "This model can only chat. It cannot do things in your apps. Choose another model.", help: "model" }],
  [/rate[_\s-]?limit|too many requests|\b429\b/i,
    TOO_MANY],
  [/overloaded|temporarily unavailable|model is busy|server is busy|\b50[23]\b|\b529\b/i,
    BUSY],
  [/could not reach the ollama provider/i,
    { text: "Mini could not reach Ollama. Check that Ollama is running, then try again.", help: "retry" }],
  [/connection (?:to the (?:provider|model|AI service) )?was lost/i,
    { text: "The connection to the AI service was lost part way. Check your internet connection, then try again.", help: "retry" }],
  [/fetch failed|error sending request|econnrefused|econnreset|enotfound|dns error|network (?:error|is unreachable)|could not (?:connect|reach)|connection (?:reset|closed|refused|error)|failed to connect|\boffline\b/i,
    NOT_REACHED],
  [/stream timed out|model_idle_timeout|nothing arrived for|stream ended early|timed? ?out/i,
    { text: "The AI service stopped answering part way. Try again.", help: "retry" }],
];

/** What the run itself noted about its model, for a refusal whose words say none of the above ("nope"). */
const BY_TROUBLE: Partial<Record<ModelTrouble, RunFailureWords>> = {
  busy: BUSY,
  key: { text: "The AI service did not let your account or key do this. Check both, or choose another model, then try again.", help: "settings" },
  spent: NO_CREDIT, limit: TOO_MANY, down: NOT_REACHED,
};

/** A page or a record where a sentence should be: a sign-in page of a network, a proxy, or a wrong address. */
const NO_SENTENCE = /^\s*(?:<!doctype|<html|<\?xml|<head|\{\s*"|\[\s*\{)/i;
const UNREADABLE: RunFailureWords = { text: "The AI service did not send an answer that Mini can read. A VPN or your network may be in the way. Try again, or check the address in Settings.", help: "settings" };
/** What is left when neither the words nor the run say what was wrong. */
const LAST: readonly [RegExp, RunFailureWords][] = [
  [/^the provider returned an error without a message$/i,
    { text: "The AI service refused this without saying why. Try again, or choose another model.", help: "retry" }],
  // A fault of Mini's own, in words for a programmer.
  [/^(?:TypeError|ReferenceError|SyntaxError|RangeError)\b|^cannot read propert|\bis not (?:a function|iterable|defined)\b|^unexpected (?:token|end of (?:json|input))|^\[object \w+\]$|^(?:undefined|null)$/i,
    { text: "Something in Mini did not work. It was not your message. Try again.", help: "retry" }],
];

/** The failure in plain words when it is one of the known ones; undefined for any other (and for none). */
export function runFailureWords(error: string | undefined): RunFailureWords | undefined {
  const text = (error ?? "").trim();
  // A limit by the minute can speak of quota and billing too, but it says when to come back: that is not an empty account.
  if (/retry (?:in|after)\b/i.test(text) && /quota|rate[_\s-]?limit|\b429\b/i.test(text)) return TOO_MANY;
  return text ? KNOWN.find(([re]) => re.test(text))?.[1] : undefined;
}

const GONE: RunFailureWords = { text: "This model is not available to your account any more. Choose another one.", help: "model" };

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
  const known = runFailureWords(run.error);
  let words = trouble === "gone" && known !== NOT_FOUND ? GONE : known;
  if ((trouble === "busy" || trouble === "limit") && last?.until !== undefined && last.until > now) {
    words = { text: `${trouble === "limit" ? "You have reached this model's limit for now." : "The AI service is busy right now. Your message is fine."} It takes requests again ${clockTime(last.until, now)}.`, help: "retry" };
  }
  words ??= trouble !== "busy" && NO_SENTENCE.test(run.error ?? "") ? UNREADABLE : trouble ? BY_TROUBLE[trouble] : LAST.find(([re]) => re.test((run.error ?? "").trim()))?.[1];
  if (words && last?.notUsed) words = { ...words, text: `${words.text} Your backup model was not used: ${last.notUsed.model} ${REFUSED_WORDS[last.notUsed.why]}.` };
  return words;
}

/** The same for a place that holds only the message (a list, a card, a bot's page): the plain words, else the message as it came. */
export const failureLine = (error: string): string => runFailure({ error })?.text ?? error;

/**
 * A run that ended well by its own account and left the person nothing to read: some models stop after thinking, or after a
 * tool's answer, without a word. A card, a question or a plan is an answer too, and nobody reads a run that a schedule began.
 */
export function noAnswer(run: Run): string | undefined {
  if (run.status !== "done" || !(run.reason === undefined || run.reason === "end_turn") || run.parentRunId || run.triggerSource || run.plan || run.review || run.liveBoard) return undefined;
  if (run.segments.some((s) => s.type === "text" && s.text.trim()) || run.steps.some((s) => s.surface || s.together || s.ask || s.virtual === "handoff")) return undefined;
  return run.steps.some((s) => s.kind !== "model")
    ? "The model ended without writing an answer. Ask it what it found or did."
    : "The model did not write an answer. Try again, or choose another model.";
}
