// When the AI model does not answer. Mini itself asks a busy model again (crates/mini-caps model/retry.rs: up to four tries,
// about half a minute), and says how many it made only once it gives up. Builder waits in plain words meanwhile, and does not
// start a second round of tries behind the person's back. Pure.

/** How long a request may stay without a first word before Builder says so. */
export const QUIET_MS = 6000;

/** Said while nothing has come back. It names what Mini may be doing, not what it is seen doing: the tries are not reported as they happen. */
export const QUIET_LINE = "Your AI model hasn't answered yet. If it is busy, Mini asks it again by itself, up to 4 times in all. You can wait, or press Stop and keep your words.";

/** What the host tells about a request it gave up on. */
function detailOf(e: unknown): { attempts?: unknown; retryAfterMs?: unknown } {
  const d = (e as { detail?: unknown } | null)?.detail;
  return d && typeof d === "object" ? d : {};
}

/** How many times Mini asked before it gave up, when that was more than once. */
export function triesMade(e: unknown): number | undefined {
  const n = detailOf(e).attempts;
  return typeof n === "number" && Number.isInteger(n) && n > 1 ? n : undefined;
}

const MOST = 200;

/** Why the model gave no answer, for the person: how often it was asked, what it said, and what to do now. Any other error keeps its own words. */
export function noAnswerWords(e: unknown): string {
  const said = (e instanceof Error ? e.message : String(e)).trim();
  const tries = triesMade(e);
  if (!tries) return said || "Your AI model didn't answer. Try again in a moment.";
  const quote = said && said.length <= MOST ? ` It said: “${said}”${/[.!?…]$/.test(said) ? "" : "."}` : "";
  const ms = detailOf(e).retryAfterMs;
  const minutes = typeof ms === "number" && ms > 60_000 ? Math.ceil(ms / 60_000) : 1;
  const wait = minutes === 1 ? "a minute" : minutes < 120 ? `${minutes} minutes` : `about ${Math.round(minutes / 60)} hours`;
  return `Your AI model didn't answer. Mini asked it ${tries} times.${quote} Wait ${wait} and try again, or choose another model in Settings.`;
}
