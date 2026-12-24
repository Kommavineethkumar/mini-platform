// "Add as a task": text or a page another app sent to Board (`share.text`, `share.url`, CONTRACT § 3.8), read into the form a
// person checks before anything is made. Pure. All of it is untrusted: only `text`, `title`, `url`, `excerpt` and `back` are read,
// each is cut to a length, control characters are dropped and anything malformed is left out. Which app sent it is `from`, as
// Mini says, never the data.
import { parseIntentBack } from "@mini/sdk";
import { parseList, putBack, stripMarks, LIST_NOTES_MAX, LIST_TITLE_MAX } from "./listTasks";
import type { ListRow } from "./listTasks";

/** As much of the text as is read at all. */
const READ_MAX = 100_000;
const URL_MAX = 4096;
const EXCERPT_MAX = 2000;

const APPS: Record<string, string> = {
  "dev.mini.agent": "Agent", "dev.mini.browser": "Browser", "dev.mini.builder": "Builder", "dev.mini.canvas": "Canvas", "dev.mini.capital": "Capital",
  "dev.mini.checkin": "Check-ins", "dev.mini.creative": "Creative", "dev.mini.dashboard": "Dashboard", "dev.mini.editor": "Editor", "dev.mini.files": "Files",
  "dev.mini.focus": "Focus", "dev.mini.moldable": "Moldable", "dev.mini.notes": "Notes", "dev.mini.portal": "Portal", "dev.mini.reader": "Reader",
  "dev.mini.recipes": "Recipes", "dev.mini.remote": "Remote", "dev.mini.schedule": "Schedule", "dev.mini.terminal": "Terminal", "dev.mini.voice": "Voice",
};

/** Where something came from, and how to open it there again. `app` is empty when Mini named none (the person's own words, sent from
 *  the launcher), `title` may be. */
export interface Origin { app: string; title: string; back?: { view: string; params: Record<string, unknown> } }

export interface Arrival {
  /** Names this hand-off without holding its words, so a view that is restored does not offer it twice. */
  key: string;
  from: Origin;
  title: string;
  notes: string;
  /** The text was longer than a task's notes can be. */
  cut: boolean;
  /** A due date the first line ends with, and the words it was read from. */
  due: { day: string; words: string } | null;
  /** The text's list lines, when it has two or more. */
  list: string | null;
  /** The web page that was sent, when it was one. */
  page?: string;
  /** The list is what was sent, not a part of it: to-dos with boxes, or nothing but points under a heading. */
  listFirst: boolean;
}

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const clean = (v: unknown, max: number): string =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  typeof v === "string" ? cutTo(v.slice(0, max * 2).replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ""), max) : "";
/** Never ends in half a character. */
const cutTo = (text: string, n: number): string => (text.length > n ? text.slice(0, n).replace(/[\uD800-\uDBFF]$/, "") : text);
const oneLine = (v: unknown, max: number): string => cutTo(clean(v, max * 4).replace(/\s+/g, " ").trim(), max);
/** A line as a title: no heading marks, bullets or checkboxes. */
const plain = (line: string): string => stripMarks(line.replace(/^\s*#{1,6}\s+/, "")).text.replace(/\s+/g, " ").trim();
const hasWords = (line: string): boolean => /[\p{L}\p{N}]/u.test(line);

export function originOf(from: unknown, title: unknown, back: unknown): Origin {
  const app = typeof from === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(from) ? from : "";
  const way = app ? parseIntentBack(back) : null;
  return { app, title: oneLine(title, 160), ...(way ? { back: { view: way.view, params: way.params } } : {}) };
}

/** The icon of an app, as Mini serves it. */
export const appIconAt = (host: string, app: string): string => `${host.replace(/\/+$/, "")}/api/v1/apps/${encodeURIComponent(app)}/icon`;

/** "From Notes: Launch plan", "From Notes", "From another app", or nothing for the person's own words. */
export function originWords(o: Origin): string {
  if (!o.app) return "";
  const app = Object.hasOwn(APPS, o.app) ? APPS[o.app] : "another app";
  return `From ${app}${o.title ? `: ${o.title}` : ""}`;
}

/** Two numbers from the words (cyrb53), enough to tell one hand-off from the next. */
function digest(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677);
  }
  return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}`;
}

const TICK = /^\s*(?:(?:[-*+•]|\(?\d{1,3}[.)])\s+)?\[[ xX]?\]\s*\S/;
const HEADING = /^\s*#{1,6}\s/;
const POINT = /^\s*(?:[-*+•]|\(?\d{1,3}[.)])\s+\S/;
/** The lines that are things to do: the checkboxes when there are two or more, else the bullets and numbers. */
function listOf(lines: readonly string[]): { list: string | null; listFirst: boolean } {
  const words = lines.filter(hasWords), ticks = words.filter((l) => TICK.test(l));
  const found = ticks.length > 1 ? ticks : words.filter((l) => POINT.test(l));
  if (found.length < 2) return { list: null, listFirst: false };
  // The first line may name the list; headings may part it.
  return { list: found.join("\n"), listFirst: found === ticks || words.slice(1).every((l) => POINT.test(l) || HEADING.test(l)) };
}

/** A web page's address without a name or password in it, and its site; null for anything else. */
function pageAt(value: unknown): { url: string; site: string } | null {
  if (typeof value !== "string" || value.length > URL_MAX) return null;
  try {
    const u = new URL(value.trim());
    if ((u.protocol !== "https:" && u.protocol !== "http:") || !u.hostname) return null;
    u.username = ""; u.password = "";
    return { url: u.href, site: u.hostname.replace(/^www\./, "") };
  } catch { return null; }
}

/** A page as a task: its title (its site when it has none), and its address and the part that was sent as notes. */
function readPage(d: Record<string, unknown>, data: Record<string, unknown>): Arrival | null {
  const at = pageAt(data.url);
  if (!at) return null;
  const named = oneLine(data.title, READ_MAX), name = !named || named === at.url || named === data.url ? at.site : named;
  const excerpt = clean(data.excerpt, EXCERPT_MAX).trim();
  // The title is the task's own: "From Browser" says the rest.
  return {
    key: digest(JSON.stringify([d.from, at.url, data.title, excerpt])), from: originOf(d.from, "", data.back),
    title: titled(name), notes: [at.url, excerpt].filter(Boolean).join("\n\n"), cut: false, due: null, list: null, listFirst: false, page: at.url,
  };
}

/** One task written out by the app it is from (`task.draft`): a line of code with its TODO, or the error on it. `where` says what it is about. */
export const DRAFT_INTENT = "task.draft";
function readDraft(d: Record<string, unknown>, data: Record<string, unknown>): Arrival | null {
  const title = titled(oneLine(data.title, READ_MAX)), notes = clean(data.notes, READ_MAX).trim();
  if (!hasWords(title)) return null;
  return {
    key: digest(JSON.stringify([d.from, data.title, notes])), from: originOf(d.from, data.where, data.back),
    title, notes: cutTo(notes, LIST_NOTES_MAX), cut: notes.length > LIST_NOTES_MAX, due: null, list: null, listFirst: false,
  };
}

/** A title within the board's limit, cut between words. */
const titled = (words: string): string => (words.length > LIST_TITLE_MAX ? `${cutTo(words, LIST_TITLE_MAX - 1).replace(/\s+\S*$/, "")}…` : words);

/** Read a hand-off, or null when there is no text or web page in it. Never throws. */
export function readArrival(delivery: unknown, today: string): Arrival | null {
  const d = rec(delivery), data = rec(d?.data);
  if (!d || !data) return null;
  if (d.intent === "share.url") return readPage(d, data);
  if (d.intent === DRAFT_INTENT) return readDraft(d, data);
  if (d.intent !== "share.text") return null;
  const text = clean(data.text, READ_MAX).trim();
  if (!hasWords(text)) return null;
  const from = originOf(d.from, data.title, data.back);
  const lines = text.split("\n"), first = lines.findIndex(hasWords), only = lines.filter(hasWords).length === 1;
  const line = plain(lines[first] ?? ""), rest = lines.slice(first + 1).join("\n").trim();
  // One line is the task itself; where it came from is said beside it. Longer text goes under the name it was sent with.
  const own = only && line.length <= LIST_TITLE_MAX;
  let title = own || !from.title ? line : from.title;
  let body = own ? "" : line === title ? rest : text;
  if (title.length > LIST_TITLE_MAX) { title = titled(title); body = text; }
  // A date is read only at the end of a line of the text, never in the name of a note or a page.
  const row = title === line ? parseList(title, { today, people: [], meId: "" }).rows[0] : undefined;
  const dated = row?.due && row.title ? row : undefined;
  return {
    key: digest(JSON.stringify([from.app, data.title, text])),
    from, title: dated ? dated.title : title, notes: cutTo(body, LIST_NOTES_MAX), cut: body.length > LIST_NOTES_MAX,
    due: dated?.due ?? null, ...listOf(lines),
  };
}

/** The title with the words its date was read from put back. */
export const undated = (a: Arrival): string => (a.due ? putBack({ title: a.title, due: a.due } as ListRow, "due").title : a.title);
