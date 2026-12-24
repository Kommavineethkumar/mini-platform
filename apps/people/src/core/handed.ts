// What another app handed to People ("Send to…", CONTRACT § 3.8): some text about someone, or a contacts file. All of it is
// another app's word, so its shape and length are checked here, and nothing is kept: the text goes into the Add box and the
// file to the look before an import. Pure: the hand-off in, what to show out.
import { type FileRead, LIMITS } from "../types";
import { readContactsFile } from "./file";
import { LIST_TEXT, readList } from "./list";
import { nothingRead } from "./vcard";

/** The most text that can be about one person, which is what the store keeps of "About". Longer is a page, or a list of people. */
export const HANDED_TEXT = LIMITS.about;
/** The largest file an app can hand over (the host's own limit for `share.file`). */
export const HANDED_BYTES = 2 * 1024 * 1024;

export type Handed =
  | { kind: "text"; text: string }
  | { kind: "file"; name: string; read: FileRead }
  /** Nothing to open: the sentence says why. */
  | { kind: "no"; why: string };

const CONTACTS_FILE = /\.(?:vcf|vcard|csv)$/i;
const CONTACTS_TYPE = /^text\/(?:x-)?(?:vcard|csv)$/i;

// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const tidy = (s: string): string => s.replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
/** The last part of a name or path, on any system, as one line. */
const lastPart = (v: unknown): string => (typeof v === "string" ? tidy(v.slice(-1000).split(/[\\/]/).pop() ?? "").replace(/\s+/g, " ").slice(-300) : "");

const refusedFile = (name: string, problem: string): Handed => ({ kind: "file", name, read: nothingRead(problem) });
const ONLY_PLACE = "Mini said where this file is, but not what is in it. Choose the file here to look it over.";
const OTHER_KIND = "This is not a contacts file, so there is no one in it to add.";

function bytesOf(base64: string): Uint8Array | null {
  try {
    const raw = atob(base64), out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  } catch { return null; }
}

const TOO_LONG = "That text is too long to be about one person. Select only the part with their details and send it again.";
const LONG_LIST = `That text is too long to read here. A list of people can have up to ${LIST_TEXT.toLocaleString("en-US")} characters, so send it in parts.`;

function readText(data: Record<string, unknown>, today: string): Handed {
  if (typeof data.text !== "string") return { kind: "no", why: "What was sent to People is not text, so there is nothing to add." };
  const text = tidy(data.text), title = lastPart(data.title);
  if (!text) return { kind: "no", why: "The text sent to People was empty, so there is nothing to add." };
  // Cards as text: a contacts file opened as text, or one shown on a page.
  if (/^BEGIN:VCARD/i.test(text)) return { kind: "file", name: title || "Contacts sent as text", read: readContactsFile(new TextEncoder().encode(text), title) };
  if (CONTACTS_FILE.test(title)) {
    // Mini's "Send to…" on a file sends its text, or only its path when it is a table or too long.
    if (!text.includes("\n") && lastPart(text) === title) return refusedFile(title, ONLY_PLACE);
    // A part selected in the file names its source as well; that is text like any other.
    if (text.includes("\n") && data.sourceTitle === undefined) {
      const read = readContactsFile(new TextEncoder().encode(text), title);
      if (read.drafts.length) return { kind: "file", name: title, read };
    }
  }
  if (text.length > LIST_TEXT) return { kind: "no", why: LONG_LIST };
  if (text.length > HANDED_TEXT && !readList(text, today)) return { kind: "no", why: TOO_LONG };
  return { kind: "text", text };
}

function readFile(data: Record<string, unknown>): Handed {
  const name = lastPart(data.name) || lastPart(data.path) || "A file";
  const type = typeof data.mime === "string" ? data.mime.split(";")[0].trim() : "";
  if (!CONTACTS_FILE.test(name) && !CONTACTS_TYPE.test(type)) return refusedFile(name, OTHER_KIND);
  if (typeof data.base64 !== "string") return refusedFile(name, typeof data.path === "string" ? ONLY_PLACE : "The file arrived empty. Choose it here to look it over.");
  if (data.base64.length > Math.ceil(HANDED_BYTES / 3) * 4) return refusedFile(name, "This file is too large to be sent from another app. Choose it here to look it over.");
  const bytes = bytesOf(data.base64);
  return bytes ? { kind: "file", name, read: readContactsFile(bytes, name) } : refusedFile(name, "The file was damaged on the way. Choose it here to look it over.");
}

/** What arrived, checked. Null when it is not something People takes. `today` is for the birthdays in a list. Never throws. */
export function readHanded(intent: unknown, data: unknown, today = ""): Handed | null {
  if (intent !== "share.text" && intent !== "share.file") return null;
  const given = typeof data === "object" && data !== null && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  return intent === "share.text" ? readText(given, today) : readFile(given);
}
