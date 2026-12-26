// Words another app sent here with "Send to…" (the standard intent `share.text`, CONTRACT § 3.8), on their way to the team's shared
// files (Labs, `labsShelf`): what they are, what the file is called, and what is seen of them first. Pure: no SDK, no page.
// The kit's `readSent` is made for boards and tasks: it cuts long words and takes a lone address for a page. A file keeps them whole.
import { sentAppName, sentId } from "@mini/kit/src/sentIn";
import type { Bytes } from "./jobs";
import { cleanLine, isRecord } from "./shelf";

const SHARE_TEXT = "share.text";
/**
 * Whether Files may open another app's view: the way back to what was sent. That needs `shell.views` in the manifest, which is a
 * new permission for everyone who has Files, so it waits for that decision. test/sent.test.ts holds the two together.
 */
export const CAN_OPEN_APPS: boolean = false;

/** View params that open the thing again in the app that sent it. */
export interface Back { view: string; params: Record<string, unknown> }
export interface SentWords {
  /** The same words from the same app into the same view give the same id. */
  id: string;
  /** The sending app, as the host named it, and its name when it is one of Mini's own. */
  from?: string; app?: string;
  /** What the file is called until the person says otherwise. */
  name: string;
  text: string;
  back?: Back;
}

export const isShareText = (params: unknown): boolean => isRecord(params) && params.intent === SHARE_TEXT;

/** Line ends as \n, and none of the control characters that make a file look like something other than text. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: these are exactly the characters to leave out
const tidy = (text: string): string => text.replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f\ufeff]/g, "").replace(/^(?:[ \t]*\n)+/, "").trimEnd();

/** What was sent. "empty": it is from "Send to…", with no words in it. `pane` is the view it came to; `readBack` is the SDK's `parseIntentBack`. */
export function readWords(params: unknown, pane: string, readBack: (v: unknown) => Back | null): SentWords | { empty: true; app?: string } | null {
  if (!isRecord(params) || !isShareText(params)) return null;
  const from = typeof params.from === "string" && params.from.length <= 128 ? params.from : undefined, app = sentAppName(from) ?? undefined;
  const data = isRecord(params.data) ? params.data : {}, text = typeof data.text === "string" ? tidy(data.text) : "";
  if (!text.trim()) return { empty: true, ...(app ? { app } : {}) };
  const back = from ? readBack(data.back) : null, title = typeof data.title === "string" ? data.title.slice(0, 2000) : "";
  return { id: sentId(pane, params), ...(from ? { from } : {}), ...(app ? { app } : {}), name: nameFor(title) || nameFor(firstLine(text)) || "Shared words.md", text, ...(back ? { back } : {}) };
}

// ------------------------------------------------------------------ the file's name

const STEM_MAX = 80;
/** Kinds the words may be when the person says so. Everything else in a title is part of the name: "Notes for v1.2". */
const KINDS = /\.(?:md|markdown|txt|csv|tsv|json|log)$/i;

/** A name every computer can hold, made from what was typed or sent: "10:30 a/b?" becomes "10-30 a-b.md". Empty when nothing is left of it. */
export function nameFor(typed: string): string {
  const line = cleanLine(typed, 1000).replace(/[\\/:<>"|?*]+/g, "-").replace(/^[\s.-]+/, ""), kind = KINDS.exec(line)?.[0];
  const stem = cleanLine(kind ? line.slice(0, -kind.length) : line, STEM_MAX).replace(/[\s.-]+$/, "");
  return stem ? `${stem}${kind ?? ".md"}` : "";
}

/** The first line with words in it, without the marks Markdown puts before them, cut at a word. */
function firstLine(text: string): string {
  const line = (text.slice(0, 4000).split("\n").find((l) => /[\p{L}\p{N}]/u.test(l)) ?? "").replace(/^[\s#>*+-]*(?:\[[ xX]\]\s*)?/, "").replace(/\*{1,3}|`{1,3}|~~|__/g, "").trim();
  if (line.length <= 60) return line;
  const cut = line.slice(0, 60), at = cut.lastIndexOf(" ");
  return at > 20 ? cut.slice(0, at) : cut;
}

/** The words as the file they become. No path: there is none on this disk. */
export const fileOf = (name: string, bytes: Uint8Array<ArrayBuffer>): Bytes => ({ path: "", name, bytes, mtime: null });
export const bytesOf = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(`${text}\n`);

// ------------------------------------------------------------------ the first look

export const FIRST_LINES = 12;
/** So much is drawn after "Show all". Longer words go whole all the same, and the dialog says so. */
const LOOK_LINES = 2000, LOOK_CHARS = 100_000;
export interface Look { text: string; lines: number; /** More can be shown. */ more: boolean; /** Even now some is left out. */ cut: boolean }
export function lookAtWords(text: string, all: boolean): Look {
  const rows = text.split("\n"), lines = rows.length;
  // One line can be as long as a page.
  const shown = rows.slice(0, all ? LOOK_LINES : FIRST_LINES).join("\n").slice(0, all ? LOOK_CHARS : 1200);
  return { text: shown.replace(/[\ud800-\udbff]$/, ""), lines, more: !all && shown.length < text.length, cut: all && shown.length < text.length };
}

// ------------------------------------------------------------------ once is enough

/** Which ones the person has dealt with, by id, on this device. A restored layout brings the same view params back. */
export const DONE_KEY = "shelf:sent";
const DONE_MOST = 30;
export const readDone = (kept: unknown): string[] => Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string" && id.length <= 40).slice(-DONE_MOST) : [];
export const withDone = (kept: unknown, id: string): string[] => [...readDone(kept).filter((x) => x !== id), id].slice(-DONE_MOST);
