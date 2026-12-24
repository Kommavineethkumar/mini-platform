// "Send to…": the one row that hands words from an app to another app the person picks (CONTRACT § 3.8, `share.text` with
// `choose: true`). Every sender uses this, so the row reads the same, sends the same shape and ends the same way everywhere:
// nothing said when the person cancels, one plain line when it failed and Mini has not said so already.
//
//   const req = sendTextRequest({ text, title: "Launch plan", back: { view: "main", params: { noteId } } });
//   if (req) void sendTo(mini, req, () => button.focus());
import type { IntentRequest } from "./intents";
import type { IntentResult } from "@mini/types";
import { SELECTION_WORDS, type SelectionWords } from "./selection";

export { selectedMarkdown } from "./selectedMarkdown";

/** The words on the row, with the kit's `send` icon. */
export const SEND_TO = "Send to…";
/** The most text one send carries, in characters (the host takes 1 MiB in bytes). */
export const SEND_TEXT_MAX = 200_000;
export const SEND_TITLE_MAX = 120;
/** What `back` may weigh as JSON, in bytes: ids, never content. The host refuses a whole send with a heavier one. */
const BACK_BYTES = 4096;

/** Where the thing opens again in the app that sends it: its own view and params. Never names an app: the host says who sent it. */
export interface SendBack { view: string; params: Record<string, unknown> }
export interface SendTextData { text: string; title: string; back?: SendBack }

/** One line for a title: no line breaks or control characters, cut at a word when it can be. The first that says anything. */
export function sendTitle(...from: (string | null | undefined)[]): string {
  for (const s of from) {
    const line = (s ?? "").replace(/[\s\p{Cc}]+/gu, " ").trim();
    if (!line) continue;
    const chars = [...line];
    if (chars.length <= SEND_TITLE_MAX) return line;
    const head = chars.slice(0, SEND_TITLE_MAX - 1).join("");
    const word = head.lastIndexOf(" ");
    return `${(word > SEND_TITLE_MAX * 0.6 ? head.slice(0, word) : head).trimEnd()}…`;
  }
  return "Untitled";
}

/** Code or output as a Markdown block. The fence is longer than any run of backticks inside, so what is in it cannot end it early. */
export function sendBlock(code: string, lang = ""): string {
  const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map((r) => r.length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${lang}\n${code.replace(/\n+$/, "")}\n${fence}`;
}

/** Files whose text reads as it is: prose, and tables another app can read. Everything else is code. */
const PLAIN = new Set(["", "md", "mdx", "markdown", "txt", "text", "rst", "org", "log", "csv", "tsv"]);
/** A file's text for `share.text`: prose and tables as written, code as a block that names its language. `ext` without the dot. */
export function sendFileText(text: string, ext: string): string {
  const kind = ext.toLowerCase();
  return PLAIN.has(kind) || !text.trim() ? text : sendBlock(text, /^[a-z0-9+#-]{1,20}$/.test(kind) ? kind : "");
}

/** `{ back }` to spread into a send's data, or nothing when there is none or it is too heavy: the send then goes without. */
export function sendBack(back: SendBack | null | undefined): { back?: SendBack } {
  if (!back) return {};
  const own = { view: back.view, params: back.params };
  return new TextEncoder().encode(JSON.stringify(own)).length <= BACK_BYTES ? { back: own } : {};
}

/** The request for these words, exactly `{text, title, back?}`; null when there are none. Longer text is cut and says so. */
export function sendTextRequest(o: { text: string; title: string; back?: SendBack | null }): IntentRequest<"share.text"> & { data: SendTextData } | null {
  let text = o.text.replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd();
  if (!text.trim()) return null;
  if (text.length > SEND_TEXT_MAX) text = `${text.slice(0, SEND_TEXT_MAX).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}\n\n(The rest was too long to send.)`;
  return { intent: "share.text", choose: true, data: { text, title: sendTitle(o.title), ...sendBack(o.back) } };
}

/**
 * What the app still has to say about a send, or null. The shell says the rest itself: who took it, what waits in Requests,
 * that no app takes it, and why the chosen app refused (`handler` is set then).
 */
export function sendProblem(r: IntentResult | null | undefined): string | null {
  if (r && (r.ok || r.handler || r.status === "cancelled" || r.status === "none" || r.status === "pending")) return null;
  return "Could not send this. Try again.";
}

/** The part of `mini` a send needs. */
export interface SendHost {
  intents: { send(req: IntentRequest): Promise<IntentResult> };
  ui: { toastError(message: string): void };
}

/**
 * Send it, and say so only when it failed. `stay` runs when nothing was handed over (cancelled, refused, failed): put the
 * focus back where it was. Never throws; answers whether another app got it.
 */
export async function sendTo(mini: SendHost, req: IntentRequest, stay?: () => void): Promise<boolean> {
  const r = await Promise.resolve().then(() => mini.intents.send(req)).catch(() => null);
  if (r?.ok) return true;
  const problem = sendProblem(r);
  if (problem) mini.ui.toastError(problem);
  stay?.();
  return false;
}

/** What an app's own row sends, and for the card's rows that quote and cite by themselves the words alone and where they are. */
export type AnsweredWords = SendTextData & Pick<SelectionWords, "plain" | "source">;

/**
 * Answer "Send to…" on the shell's card beside words selected in this view with what the app's own row would send: `words` gives that
 * request, or null to let the plain words go (CONTRACT § 5, `selection.words`). Asked only on the person's press. Returns what stops it.
 */
export function answerSelection(mini: { handle?(name: string, fn: () => unknown): () => void }, words: () => { data: AnsweredWords } | null | Promise<{ data: AnsweredWords } | null>): () => void {
  return mini.handle?.(SELECTION_WORDS, async () => (await words())?.data ?? null) ?? (() => {});
}
