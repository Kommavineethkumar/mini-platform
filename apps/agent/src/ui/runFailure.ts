// Why an answer failed, in words for the person, with the one thing that helps. Only for the thread: what the loop does about
// a failure is decided in core/resilience.ts from its own classes, and nothing here changes that. A failure no rule knows
// keeps the message as it came, so nothing is guessed. The exact message stays one press away in every case.

/** What helps: put the key or account right in Settings, or send the message again. */
export type FailureHelp = "settings" | "retry";
export interface RunFailureWords { text: string; help: FailureHelp }

const TOO_MANY: RunFailureWords = { text: "The AI service is getting too many requests from your account right now. Wait a minute, then try again.", help: "retry" };

/** In order: an account out of credit is often reported as a rate limit, so it is looked for first. */
const KNOWN: readonly [RegExp, RunFailureWords][] = [
  [/insufficient[_\s-]?(?:quota|credits?|funds|balance)|exceeded your current quota|credit balance is too low|out of credits?|billing (?:hard )?limit|payment required|\b402\b/i,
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
