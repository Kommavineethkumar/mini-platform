// "When this happens, do that" (Labs, `labsWhen`; docs/design/recipes-when.md): what a routine waits for, in words, and what an
// event gives a run. Pure: the host watches the folder, Schedule knows the events, the Browser tells of a download.

export type When =
  /** A file arrives in a folder of the workspace. `folder` is relative to it ("" is the workspace folder itself). */
  | { on: "file"; folder: string; match?: string }
  /** A download finishes in the Browser (never a private tab's). */
  | { on: "download"; match?: string }
  /** An event on the person's Schedule starts in `before` minutes. `match` is part of its title. */
  | { on: "meeting"; before: number; match?: string }
  /** An app says something happened (`recipes.trigger.event.v1`). */
  | { on: "app"; event: string };

/** The event the Browser sends when a download finishes. */
export const DOWNLOAD_EVENT = "browser.download.finished";
export const MEETING_EVENT = "schedule.event.soon";
export const FILE_EVENT = "files.arrived";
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
    case "app": {
      const event = text(raw.event, 120);
      if (event === DOWNLOAD_EVENT) return { on: "download", ...only }; // the same thing, under its own name
      return event ? { on: "app", event } : "Choose what happens.";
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

/** The routine's line: "When a PDF arrives in Invoices". `eventLabel` puts an app's own event in words. */
export function whenWords(w: When, eventLabel: (event: string) => string = (e) => e): string {
  switch (w.on) {
    case "file": return `When ${kindWords(w.match)} arrives in ${folderWords(w.folder)}`;
    case "download": return w.match ? `When ${kindWords(w.match)} finishes downloading` : "When a download finishes";
    case "meeting": return w.match ? `When an event named “${w.match}” ${beforeWords(w.before)}` : `When an event ${beforeWords(w.before)}`;
    case "app": { const l = eventLabel(w.event); return l === w.event ? `When “${l}” happens` : `When ${l.charAt(0).toLowerCase()}${l.slice(1)}`; }
  }
}

export interface EventFile { name: string; path: string; size?: number }
/** What a step can use as `{{event.…}}`. Every value is text somebody else may have written. */
export interface EventFacts { type: When["on"]; at: number; name?: string; path?: string; files?: EventFile[]; count?: number; kind?: string; site?: string; title?: string; start?: string; end?: string; /** Its day and times in words. */ time?: string; people?: string[]; link?: string; [more: string]: unknown }

export interface EventFill { field: string; label: string }
/** What an input can be filled with, by what the routine waits for. The first one that suits the input's type is offered first. */
export function eventFills(w: Pick<When, "on">): EventFill[] {
  switch (w.on) {
    case "file": return [{ field: "path", label: "The file that arrived" }, { field: "name", label: "Its name" }, { field: "folder", label: "The folder it arrived in" }];
    case "download": return [{ field: "name", label: "The file’s name" }, { field: "site", label: "The site it came from" }];
    case "meeting": return [{ field: "title", label: "The event’s title" }, { field: "start", label: "When it starts" }, { field: "people", label: "Who is coming" }, { field: "link", label: "The link to join" }, { field: "time", label: "Its day and time" }];
    case "app": return [{ field: "title", label: "Its title" }];
  }
}
export const fillValue = (field: string): string => `{{event.${field}}}`;
export const filledBy = (value: string | undefined): string | undefined => /^\{\{\s*event\.([a-zA-Z]+)\s*\}\}$/.exec(value ?? "")?.[1];

/** The parts of an event that suit an input: a path only takes a file in the workspace, a folder the one it arrived in, an address only a link. A choice takes none. */
export const fillsFor = (on: When["on"], type: string): EventFill[] =>
  eventFills({ on }).filter((f) => (type === "path" ? on === "file" && f.field === "path" : f.field === "folder" ? type === "folder" : type === "url" ? f.field === "link" : type === "text"));

/** Why a run started, kept with it. */
export interface RunWhy { kind: "event" | "schedule" | "you" | "agent" | "app"; text: string; /** What the event was about, to open it again. */ path?: string }

/** A name somebody else chose, for a line on screen: one line, without characters that are invisible or turn the text around. */
export const shown = (name: unknown, fallback: string): string => {
  const t = (typeof name === "string" ? name : "").replace(/\p{Cf}/gu, "").replace(/[\p{Cc}\s]+/gu, " ").trim();
  const chars = [...t];
  return !t ? fallback : chars.length > 80 ? `${chars.slice(0, 79).join("")}…` : t;
};

/** "Because invoice-88.pdf arrived in Invoices" (and 2 more). `eventLabel` says what happened, as it is said afterwards. */
export function whyWords(w: When, e: EventFacts, eventLabel: (event: string) => string = (x) => x): string {
  const more = (e.count ?? 1) - 1;
  const and = more > 0 ? ` and ${more} more` : "";
  switch (w.on) {
    case "file": return `Because ${shown(e.name, "a file")}${and} arrived in ${folderWords(w.folder)}`;
    case "download": return `Because ${shown(e.name, "a file")} finished downloading`;
    case "meeting": return `Because “${shown(e.title, "An event")}” ${beforeWords(w.before)}`;
    case "app": {
      const l = eventLabel(w.event), about = shown(e.title, "");
      return `Because ${l === w.event ? `“${l}” happened` : `${l.charAt(0).toLowerCase()}${l.slice(1)}`}${about ? `: ${about}` : ""}`;
    }
  }
}
