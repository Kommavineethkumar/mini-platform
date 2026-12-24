// From a file or folder in Files to the app that works with it: the Editor, a terminal in the folder, the Agent. Each goes as
// one of Mini's intents (CONTRACT § 3.8), so Files names no app and the shell says itself when nobody here takes one. Files
// cannot ask which apps are installed: the host tells only apps that may run actions, and Files does not ask for that.
import { pathSafety, parentPath, WORKSPACE } from "../policy";
import { isImage, isPdf, type Preview } from "../core";

export interface Sent { intent: string; data: Record<string, unknown> }

/** A path in the workspace as an intent carries it. The workspace folder itself is "${workspace}/". */
export const sentPath = (path: string): string => `${WORKSPACE}/${path}`;

const ending = (path: string) => /\.([^./]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
/** Files that are no text by their name, for a row that was never read. Anything else is offered: the Editor says when it is not text. */
const NOT_TEXT = new Set("zip gz tgz bz2 xz 7z rar tar jar war dmg pkg iso exe dll so dylib a o class wasm bin dat db sqlite sqlite3 mp3 m4a wav flac ogg aac mp4 mov avi mkv webm woff woff2 ttf otf eot ico icns heic tif tiff psd ai sketch fig doc docx xls xlsx ppt pptx odt ods odp pages numbers key epub pyc".split(" "));

/** Whether the Editor is a place to go with this file. `preview` is what Files read of it, when it is the open file. */
export function opensAsText(path: string, preview?: Preview | null): boolean {
  if (!path || pathSafety(path).blocked) return false;
  if (preview && ending(path) !== "svg") return !["image", "pdf", "binary", "oversize"].includes(preview.kind);
  return ending(path) === "svg" || !(isImage(path) || isPdf(path) || NOT_TEXT.has(ending(path)));
}

/** Open the file in the Editor, at `line` when Files knows the line the person is looking at. */
export const editorSend = (path: string, line?: number): Sent => ({
  // Always as text, so a file with no ending (Makefile) finds its way too.
  intent: "open.file", data: { path: sentPath(path), mime: "text/plain", ...(line ? { page: { line } } : {}) },
});

/** A terminal at its prompt in the folder of a file, or in the folder itself. No command goes with it. */
export const terminalSend = (path: string, kind: string): Sent => ({ intent: "open.terminal", data: { cwd: sentPath(kind === "dir" ? path : parentPath(path)) } });

/** A file that is no words (a picture, a PDF) for an app the person picks: where it is and the way back to it, none of what is in it. */
export const fileSend = (path: string): Sent & { choose: true } => ({
  intent: "share.file", choose: true, data: { path: sentPath(path), back: { view: "main", params: { path } } },
});

/** The most a file may weigh when it goes with what is in it: 2 MB, the host's limit for `share.file`, as base64. */
export const MAX_SENT_BASE64 = Math.ceil((2 * 1024 * 1024) / 3) * 4;
const CONTACT_TYPES: Record<string, string> = { vcf: "text/vcard", vcard: "text/vcard", csv: "text/csv" };
/** The type of a contacts file or a table, or null for any other file and for one Files keeps closed. */
export const contactsType = (path: string): string | null => (pathSafety(path).blocked ? null : CONTACT_TYPES[ending(path)] ?? null);
/** The file itself, by name: where it is does not travel. */
export const contactsSend = (path: string, base64: string): Sent => ({
  intent: "share.file", data: { name: path.slice(path.lastIndexOf("/") + 1), mime: contactsType(path) ?? "application/octet-stream", base64 },
});

/** The most text the Agent takes with one attachment (its MAX_ATTACHMENT_TEXT), the fence around it included. */
export const MAX_ASK_TEXT = 40_000;
/** The Agent shows this much of an attachment's name. */
const MAX_TITLE = 60;

/** The first whole lines of `text` that fit in `max` letters, or part of the first when it alone is longer. */
function clipped(text: string, max: number): { text: string; lines?: [shown: number, all: number] } {
  if (text.length <= max) return { text };
  const cut = text.lastIndexOf("\n", max);
  const kept = cut > 0 ? text.slice(0, cut) : text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
  const count = (s: string) => s.split("\n").length;
  return { text: kept, lines: [count(kept), count(text.replace(/\n$/, ""))] };
}

/** In a fence longer than any run of backticks inside, so the text cannot close it early. */
export function fenced(text: string, lang: string): string {
  const fence = "`".repeat(Math.max(3, 1 + Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))));
  return `${fence}${lang}\n${text.replace(/\n+$/, "")}\n${fence}`;
}

/** Whether there is something to ask about: a key or an .env file is never handed on (policy.ts), and an empty one says nothing. */
export const canAsk = (path: string, text: string | undefined): text is string => !!path && !pathSafety(path).blocked && !!text && /\S/.test(text);

/**
 * A question about the file for the Agent, with its text attached. It waits in the Agent's message field for the person to change
 * and send. Null when it cannot be asked about (`canAsk`).
 */
export function askSend(path: string, text: string | undefined, unsaved = false): Sent | null {
  if (!canAsk(path, text)) return null;
  // The fence and its marks count too: cut to the limit, the Agent would drop the closing one.
  const part = clipped(text, MAX_ASK_TEXT - 200);
  const notes = [
    part.lines && (part.lines[1] === 1 ? "Only the start of the file is attached." : `Only the first ${part.lines[0].toLocaleString("en-US")} of ${part.lines[1].toLocaleString("en-US")} lines are attached.`),
    unsaved && "The attached text has edits that are not saved yet.",
  ].filter(Boolean).join(" ");
  const name = path.slice(path.lastIndexOf("/") + 1);
  return {
    intent: "ask.agent",
    data: {
      prompt: `Tell me about \`${path}\`: what it is for and what stands out.${notes ? ` (${notes})` : ""}`,
      attachments: [{ kind: "file", title: path.length <= MAX_TITLE ? path : name, text: fenced(part.text, ending(path)) }],
    },
  };
}
