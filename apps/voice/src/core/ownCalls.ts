// Calls on `voice.session` that only Voice's own view may make. The link's shared calls (`VOICE_CALLS`) are for any presenter; these
// give back everything the person said, or send words as theirs, so the session answers them only when the shell says that the caller
// is Voice itself (session/provider.ts).
export const VOICE_APP = "dev.mini.voice";

/**
 * `words {id?}`: everything that was said and answered (`{text, reply}`), not the first part a presenter is sent. `ask {text}`: send these words like spoken ones.
 * `chats`: the Agent chat each recent request went to, by row. `more {id}`: listen, and go on in that request's chat.
 * `reading {id, on, at, of}`: a text is being read aloud in that view, or no longer (session/provider.ts `onReading`).
 * `earlier`: the requests of this session of Mini that are older than the ones every presenter is sent.
 * `dictate`: listen, and write down what is said for a box in that view; `dictated {n}` gives the words, once, when that session is over.
 * `rec {op, id?}`: record, pause and stop a recording for the library, and turn one into text (recordings/service.ts).
 * Both `dictated` and `made {id}` (one request) have what was made of the words heard: exactly as said, and what was changed (words/made.ts).
 * `forget {id, at}`: take a request out of Recent and out of what is kept; `putBack` undoes the last one.
 */
export const OWN_CALLS = ["words", "ask", "chats", "more", "forget", "putBack", "reading", "earlier", "dictate", "dictated", "made", "rec"] as const;
export type OwnCall = (typeof OWN_CALLS)[number];
export const isOwnCall = (name: string): name is OwnCall => (OWN_CALLS as readonly string[]).includes(name);

/** What `ask` answers. `busy`: Voice is listening, on a call or still working on something. */
export interface AskResult { sent: boolean; reason?: "busy" | "empty" }

/** What `dictate` answers: the number of the session that listens (`VoiceSessionState.n`), or that Voice is in the middle of something. */
export type DictateResult = { n: number } | { reason: "busy" };

/** What the person reads when Ask more did not start, or "" when it is listening. */
export function moreProblem(r: AskResult | undefined): string {
  if (!r) return "Voice did not answer. Try again.";
  return r.sent ? "" : r.reason === "busy" ? "Voice is in the middle of something. Ask more when it has finished." : "That chat is not known any more. Open Agent to find it.";
}

/** The most a link call carries is 4096 characters as JSON (`LINK_LIMITS.callArgsChars`); this leaves room for its wrapping. */
const ASK_JSON_MAX = 4000;
/** The words fit in one call. */
export const canAsk = (text: string): boolean => JSON.stringify({ text }).length <= ASK_JSON_MAX;

/** What the person reads when their words did not go out, or "" when they did. */
export function askProblem(r: AskResult | undefined): string {
  if (!r) return "Voice did not answer. Your words are still here, so try again.";
  if (r.sent) return "";
  return r.reason === "busy" ? "Voice is in the middle of something. Send this when it has finished." : "There is nothing to send.";
}
export const TOO_LONG = "That is too long to send from here. Copy it, and paste it into Agent.";
