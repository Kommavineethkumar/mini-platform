// A file, an event on Schedule or a download as what starts a routine (Labs, `labsWhen`; docs/design/recipes-when.md): what it
// waits for, in words, and why a run started. What an answer can take from each is in events.ts, beside the events that apps
// send. Pure: the host watches the folder, Schedule knows the events, the Browser tells of a download.
import { DOWNLOAD_EVENT, type EventRef, FILE_EVENT, MEETING_EVENT, PAGE_EVENT, RECORD, eventPast, eventWhen } from "./events";
import { type RecordStart, readRecordStart, recordEvent } from "./recordStart";

export type When =
  /** A file arrives in a folder of the workspace. `folder` is relative to it ("" is the workspace folder itself). */
  | { on: "file"; folder: string; match?: string }
  /** A download finishes in the Browser (never a private tab's). */
  | { on: "download"; match?: string }
  /** An event on the person's Schedule starts in `before` minutes. `match` is part of its title. */
  | { on: "meeting"; before: number; match?: string };

const EVENT_OF: Record<When["on"], string> = { file: FILE_EVENT, meeting: MEETING_EVENT, download: DOWNLOAD_EVENT };
/** The name of what a routine waits for, whichever way it is kept: the one key to its words and its answers (events.ts). */
export const eventOf = (r: { when?: Pick<When, "on">; triggerOnEvent?: string }): string | undefined => (r.when ? EVENT_OF[r.when.on] : r.triggerOnEvent);
/** The same for what words and answers are taken from: something in an app the person made says itself what it is (recordStart.ts). */
export function waitsOn(r: { when?: Pick<When, "on">; triggerOnEvent?: string; record?: RecordStart }): EventRef | undefined {
  const start = r.triggerOnEvent === RECORD ? readRecordStart(r.record) : null;
  return start ? recordEvent(start) : eventOf(r);
}
export const BEFORE_CHOICES = [0, 5, 10, 15, 30, 60] as const;
/** More starts than this inside `FLOOD_MS` switches a routine off: it may be starting itself. */
export const FLOOD_STARTS = 12;
export const FLOOD_MS = 10 * 60_000;
export const FLOOD_REASON = `It started ${FLOOD_STARTS} times in 10 minutes, so Mini paused it. It may be starting itself.`;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** A clean `When`, or what is wrong with it in plain words. */
export function cleanWhen(raw: unknown): When | string {
  if (!isObj(raw)) return "Choose what starts it.";
  const match = text(raw.match, 200);
  const only = match ? { match } : {};
  switch (raw.on) {
    case "file": {
      if (typeof raw.folder !== "string") return "Choose a folder.";
      const folder = raw.folder.trim().replace(/^\$\{workspace\}/, "").replace(/^\/+|\/+$/g, "");
      if (folder.includes("\0") || folder.split(/[\\/]/).includes("..") || /^[a-z]:|^~/i.test(folder) || folder.length > 500) return "Choose a folder inside this workspace.";
      return { on: "file", folder, ...only };
    }
    case "download": return { on: "download", ...only };
    case "meeting": {
      const before = Number(raw.before);
      if (!Number.isInteger(before) || before < 0 || before > 1440) return "Choose how long before the event.";
      return { on: "meeting", before, ...only };
    }
    default: return "Choose what starts it.";
  }
}

/** `*` is any run of characters, `?` one. Walked by hand: a name somebody else chose never meets a regular expression that can stall. */
function wild(pattern: string, name: string): boolean {
  let p = 0, n = 0, star = -1, from = 0;
  while (n < name.length) {
    if (pattern[p] === "*") { star = p++; from = n; }
    else if (p < pattern.length && (pattern[p] === "?" || pattern[p] === name[n])) { p++; n++; }
    else if (star >= 0) { p = star + 1; n = ++from; }
    else return false;
  }
  while (pattern[p] === "*") p++;
  return p === pattern.length;
}

/** Does a name fit "*.pdf, report*"? No pattern fits everything. A pattern without `*` or `?` may be anywhere in the name. */
export function fits(match: string | undefined, name: string): boolean {
  const list = (match ?? "").split(",").map((p) => p.trim().toLowerCase()).filter(Boolean);
  const n = name.toLowerCase();
  return !list.length || list.some((p) => (/[*?]/.test(p) ? wild(p, n) : n.includes(p)));
}

const KINDS: Record<string, string> = { pdf: "a PDF", csv: "a CSV file", xlsx: "a spreadsheet", docx: "a Word document", zip: "a ZIP file", png: "a PNG picture", jpg: "a JPG picture", md: "a Markdown file", txt: "a text file" };
/** "a PDF" for "*.pdf"; "a file named invoice*" for anything else asked for; "a file" for none. */
export function kindWords(match: string | undefined, noun = "file"): string {
  const m = (match ?? "").trim();
  if (!m) return `a ${noun}`;
  const one = /^\*\.([a-z0-9]+)$/i.exec(m)?.[1]?.toLowerCase();
  if (one) return KINDS[one] ?? `a .${one} file`;
  const many = m.split(",").map((p) => /^\s*\*(\.[a-z0-9]+)\s*$/i.exec(p)?.[1]?.toLowerCase());
  if (many.every(Boolean)) return `a ${many.slice(0, -1).join(", ")} or ${many[many.length - 1]} file`;
  return `a ${noun} named “${m}”`;
}

export const folderWords = (folder: string): string => (folder ? folder.split("/").pop() || folder : "the workspace folder");
const beforeWords = (m: number): string => (m === 0 ? "starts" : m === 60 ? "starts in an hour" : m % 60 === 0 ? `starts in ${m / 60} hours` : `starts in ${m} minutes`);

/** After "When": "a PDF arrives in Invoices". */
export function whenTail(w: When): string {
  switch (w.on) {
    case "file": return `${kindWords(w.match)} arrives in ${folderWords(w.folder)}`;
    case "download": return w.match ? `${kindWords(w.match)} finishes downloading` : "a download finishes";
    case "meeting": return `an event ${w.match ? `named “${w.match}” ` : ""}${beforeWords(w.before)}`;
  }
}
export const whenWords = (w: When): string => `When ${whenTail(w)}`;
/** After "when", for either kind: "a PDF arrives in Invoices", "a page is bookmarked". Empty for a routine with only a time. */
export const waitWords = (r: { when?: When; triggerOnEvent?: string; watch?: { title: string }; record?: RecordStart }): string => {
  const e = waitsOn(r);
  return r.when ? whenTail(r.when) : r.triggerOnEvent === PAGE_EVENT && r.watch ? `“${shown(r.watch.title, "a page you watch")}” changes` : e ? eventWhen(e) : "";
};

export interface EventFile { name: string; path: string; size?: number }
/** What a step can use as `{{event.…}}`. Every value is text somebody else may have written. */
export interface EventFacts { type: When["on"] | "app"; at: number; name?: string; path?: string; files?: EventFile[]; count?: number; kind?: string; site?: string; title?: string; start?: string; end?: string; /** Its day and times in words. */ time?: string; people?: string; link?: string; [more: string]: unknown }

/** A name somebody else chose, for a line on screen: one line, without characters that are invisible or turn the text around. */
export const shown = (name: unknown, fallback: string): string => {
  const t = (typeof name === "string" ? name : "").replace(/\p{Cf}/gu, "").replace(/[\p{Cc}\s]+/gu, " ").trim();
  const chars = [...t];
  return !t ? fallback : chars.length > 80 ? `${chars.slice(0, 79).join("")}…` : t;
};

/** "Because invoice-88.pdf arrived in Invoices" (and 2 more), "Because a page was bookmarked: Mini". */
export function whyWords(w: When | undefined, event: string, e: EventFacts): string {
  if (!w) { const about = shown(e.title, ""); return `Because ${eventPast(event)}${about ? `: ${about}` : ""}`; }
  const more = (e.count ?? 1) - 1;
  switch (w.on) {
    case "file": return `Because ${shown(e.name, "a file")}${more > 0 ? ` and ${more} more` : ""} arrived in ${folderWords(w.folder)}`;
    case "download": return `Because ${shown(e.name, "a file")} finished downloading`;
    case "meeting": return `Because “${shown(e.title, "An event")}” ${beforeWords(w.before)}`;
  }
}
