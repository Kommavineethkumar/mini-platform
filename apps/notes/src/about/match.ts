// "Kept about this": what Notes already holds about the thing in front of the person (a web page, an Agent chat, a
// document), as sections of rows. Pure: no SDK, no DOM and no `URL` (the worker's runtime has none), so the worker
// action (`notes.about.v1`), the panel and the tests all run the same rules.
//
// Where a kept thing's address lives (core.ts, worker.ts `captureSource`):
//  - `source.page`: the page a Browser tab showed when it was saved, as origin and path (never a query or fragment);
//  - the citation footer `captureText` writes from `url`/`sourceTitle`: `> — Source: [Title](url) · via App`;
//  - a line that is only the address near the top (what the Browser's clip and the older capture template write);
//  - any other address the person wrote in the text.
// The first three are a note's source addresses (where it was kept from); all four are what it cites.
import { kindOf, titleOf, type Note, type NoteKind } from "../core";

// ---------------------------------------------------------------- addresses

/** A web address taken apart for comparing. `query` is null when it is not known (`source.page` never carries one). */
export interface Address {
  /** `scheme://host[:port]`, lower case, default port dropped. */
  origin: string;
  /** The path, `/` when empty, no trailing slash otherwise, percent escapes in upper case. Case is kept. */
  path: string;
  /** `origin + path`: what `source.page` holds, normalised. Two addresses are the same page when this is equal. */
  key: string;
  /** The query with tracking parameters dropped and the rest sorted; "" for none; null when unknown. */
  query: string | null;
  /** The host alone, for the context card ("github.com"). */
  host: string;
}

export const MAX_ADDRESS = 2048;
const TRACKING = /^(utm_[a-z0-9_]*|fbclid|gclid|msclkid|mc_cid|mc_eid)$/i;
const DEFAULT_PORT: Readonly<Record<string, string>> = { http: "80", https: "443" };

function normalQuery(raw: string): string {
  return raw.split("&").filter((p) => p && !TRACKING.test(p.split("=")[0] ?? "")).sort().join("&");
}

/**
 * An http(s) address, normalised: scheme and host in lower case, a default port (80, 443) and a trailing dot on the
 * host dropped, an empty path read as `/`, trailing slashes dropped, percent escapes upper-cased (and `%28`, `%29`
 * read as the parentheses Notes' own citation escapes), the fragment dropped. Nothing else is decoded or resolved. Null for anything that is not a plain http(s) address: another scheme, user info (`user@host`), white
 * space or control characters, no host, a port that is not a number, or more than `MAX_ADDRESS` characters.
 * `www.` is a different host and http is a different origin from https: they are not folded together.
 */
export function parseAddress(raw: unknown): Address | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
  if (!s || s.length > MAX_ADDRESS || /[\s\u0000-\u001f\u007f-\u009f\\]/.test(s)) return null;
  const m = /^(https?):\/\/([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#.*)?$/i.exec(s);
  if (!m) return null;
  const scheme = (m[1] ?? "").toLowerCase();
  const authority = m[2] ?? "";
  if (!authority || authority.includes("@")) return null;
  let host = authority;
  let port = "";
  const v6 = authority.startsWith("[");
  const colon = v6 ? authority.indexOf("]:") + 1 : authority.lastIndexOf(":");
  if (v6 && !authority.includes("]")) return null;
  if (colon > 0) { host = authority.slice(0, colon); port = authority.slice(colon + 1); }
  if (!/^\d{0,5}$/.test(port)) return null;
  host = host.toLowerCase().replace(/\.$/, "");
  if (!host || (!v6 && !/^[^\s:/?#[\]@]+$/.test(host))) return null;
  port = port.replace(/^0+(?=\d)/, "");
  const origin = `${scheme}://${host}${port && port !== DEFAULT_PORT[scheme] ? `:${port}` : ""}`;
  const path = (m[3] || "/").replace(/\/+$/, "").replace(/%[0-9a-f]{2}/gi, (e) => (/^%2[89]$/.test(e) ? (e === "%28" ? "(" : ")") : e.toUpperCase())) || "/";
  return { origin, path, key: origin + path, query: normalQuery(m[4] ?? ""), host };
}

/** `source.page` as an address: the same rules, with the query unknown (a page kept there never has one). */
function parsePage(raw: unknown): Address | null {
  const a = parseAddress(raw);
  return a ? { ...a, query: null } : null;
}

/** Addresses read from one note at most: a note is up to 200k characters and could be a list of links. */
export const MAX_ADDRESSES = 200;

/**
 * An address in running text starts a word: at the start of a line, after white space or after an opening bracket,
 * quote or Markdown mark. So `https://b.example/x` inside `a.example/go/https://b.example/x` or after `?u=` is part of
 * that other address, never one of its own.
 */
const IN_TEXT = /(^|[\s([<>{"'`*_~|“‘«])(https?:\/\/[^\s<>"'`\\]+)/gi;

/** Cut what follows an address in a sentence or a Markdown link: closing punctuation, and a `)` it did not open. */
function trimTail(url: string): string {
  let u = url;
  for (;;) {
    const last = u[u.length - 1];
    if (last === undefined) return u;
    if (".,;:!?'\"*_~]}”’»".includes(last)) { u = u.slice(0, -1); continue; }
    if (last === ")" && u.split(")").length > u.split("(").length) { u = u.slice(0, -1); continue; }
    return u;
  }
}

/** Every http(s) address written in `text`, in order, at most `MAX_ADDRESSES`. */
export function addressesIn(text: string): Address[] {
  const out: Address[] = [];
  for (const m of text.matchAll(IN_TEXT)) {
    const a = parseAddress(trimTail(m[2] ?? ""));
    if (a) out.push(a);
    if (out.length >= MAX_ADDRESSES) break;
  }
  return out;
}

const CITATION = /^\s*>\s*—\s*Source:/;
/** How far down a line that is only an address still counts as where the note came from (title, title again, address). */
const HEAD_LINES = 4;

/** Where a note was kept from: `source.page`, its citation footers, and an address alone on a line near the top. */
export function sourceAddresses(note: Pick<Note, "text" | "source">): Address[] {
  const out: Address[] = [];
  const page = parsePage(note.source?.page);
  if (page) out.push(page);
  let head = 0;
  for (const line of String(note.text ?? "").split("\n")) {
    if (out.length >= MAX_ADDRESSES) break;
    const t = line.trim();
    if (!t) continue;
    if (CITATION.test(t)) out.push(...addressesIn(t));
    else if (head < HEAD_LINES) { const a = parseAddress(t); if (a) out.push(a); }
    head++;
  }
  return out;
}

/** Every address a note names: where it was kept from, then whatever its text links to. */
export function citedAddresses(note: Pick<Note, "text" | "source">): Address[] {
  const page = parsePage(note.source?.page);
  return [...(page ? [page] : []), ...addressesIn(String(note.text ?? ""))];
}

/**
 * Whether `among` names the page `page`. The page is origin and path, as `source.page` keeps it; the fragment never
 * counts. The query counts only to tell pages apart that differ in nothing else (`/watch?v=a` and `/watch?v=b`): when
 * the page asked about has one, and the addresses here with the same origin and path have queries, one of them must be
 * equal (tracking parameters aside, in any order). An address whose query is unknown or absent matches on origin and
 * path alone.
 */
export function namesPage(among: readonly Address[], page: Address): boolean {
  const same = among.filter((a) => a.key === page.key);
  if (!same.length) return false;
  if (!page.query) return true;
  const known = same.filter((a) => a.query);
  return !known.length || known.some((a) => a.query === page.query);
}

// ---------------------------------------------------------------- the subject

/** The Agent's app id: whose chat a bare `chatId` in the action's input names. */
export const ABOUT_AGENT_APP = "dev.mini.agent";

export const MAX_TITLE = 200;
export const MAX_CHAT_ID = 200;
export const MAX_PATH = 1024;

/** What the panel is about. Built only by `aboutSubject`, from text nobody vouched for. */
export type AboutSubject =
  | { kind: "page"; url: string; address: Address; title: string }
  | { kind: "chat"; chatId: string; appId: string; title: string }
  | { kind: "document"; path: string; page?: number; title: string };

/** The action's input and the view's params: the same fields, every one optional and untrusted. */
export interface AboutInput { url?: unknown; title?: unknown; chatId?: unknown; path?: unknown; page?: unknown }

// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const line = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const baseName = (path: string): string => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;

const entryId = (v: unknown): string | null => {
  const id = typeof v === "string" ? v.trim() : "";
  return id && id.length <= MAX_CHAT_ID && !/\s/.test(id) && !CONTROL.test(id) ? id : null;
};

/**
 * The subject named by view params or an action's input, or null when they name none. Only the known fields are read
 * and each is cut to size: `url` must be an http(s) address (`parseAddress`; its fragment is dropped), `chatId` at
 * most 200 characters with no white space or control characters, `path` at most 1024 characters with no control
 * characters, `page` a whole number from 1, `title` one line of at most 200 characters. The first of `url`, `chatId`,
 * `path` that is usable wins; a field that is not usable is as if it were not given.
 *
 * `chat` says whose chat it is. Left out (the action): `chatId` names a chat of Mini's Agent. Given (the panel,
 * about/source.ts): the entry Mini's shell vouched for, or null for none, and `chatId` in the data is not read.
 */
export function aboutSubject(input: unknown, chat?: { id: string; appId: string } | null): AboutSubject | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const p = input as AboutInput;
  const title = line(p.title, MAX_TITLE);
  const address = parseAddress(p.url);
  if (address) {
    const url = (p.url as string).trim().replace(/#.*$/, "");
    return { kind: "page", url, address, title: title || address.host };
  }
  const chatId = entryId(chat === undefined ? p.chatId : chat?.id);
  const appId = chat === undefined ? ABOUT_AGENT_APP : entryId(chat?.appId);
  if (chatId && appId) return { kind: "chat", chatId, appId, title: title || "Agent chat" };
  if (typeof p.path === "string") {
    const path = p.path.trim();
    if (path && path.length <= MAX_PATH && !CONTROL.test(path)) {
      const page = typeof p.page === "number" && Number.isSafeInteger(p.page) && p.page >= 1 ? p.page : undefined;
      return { kind: "document", path, ...(page ? { page } : {}), title: title || baseName(path) };
    }
  }
  return null;
}

/** The second line of the context card: the site, "Agent chat", or the document's path and page. */
export function subjectDetail(s: AboutSubject): string {
  if (s.kind === "page") return s.address.host;
  if (s.kind === "chat") return "Agent chat";
  return s.page ? `${s.path}, page ${s.page}` : s.path;
}

/** What the subject is called in a sentence: "page", "chat" or "document". */
export const subjectNoun = (s: AboutSubject): string => s.kind;

// ---------------------------------------------------------------- documents

const PATH_BEFORE = /[\s([<>{"'`*_~|“‘«]$/;
const PATH_AFTER = /^(?:[\s)\]>}"'`*_~|,;:#?”’»]|\.(?:\s|$)|$)/;

/**
 * Whether `text` names the document at `path`: the whole path, letter for letter, standing as a word of its own (or
 * after `file://`). A longer path that ends with it, or one it is the start of, is another document.
 */
export function citesPath(text: string, path: string): boolean {
  if (!path) return false;
  for (let at = text.indexOf(path); at >= 0; at = text.indexOf(path, at + 1)) {
    const before = text.slice(0, at);
    const after = text.slice(at + path.length);
    if ((at === 0 || PATH_BEFORE.test(before) || /file:\/\/$/i.test(before)) && PATH_AFTER.test(after)) return true;
  }
  return false;
}

// ---------------------------------------------------------------- sections

export type AboutSectionId = "clips" | "cites" | "site" | "made";

/** A row of a section: what the list row shows, never the note's whole text. */
export interface AboutRow { id: string; title: string; kind: NoteKind; pinned: boolean; createdAt: number; updatedAt: number; snippet: string }

export interface AboutSection {
  id: AboutSectionId;
  title: string;
  /** How many notes belong here; `notes` holds the most recently edited of them. */
  total: number;
  notes: AboutRow[];
}

/** The answer of `notes.about.v1`: the subject as it was understood (null: nothing usable was named) and its sections. */
export interface AboutAnswer {
  subject: { kind: AboutSubject["kind"]; title: string; detail: string; url?: string; chatId?: string; path?: string; page?: number } | null;
  /** Only the sections that hold something, in the order they are shown. */
  sections: AboutSection[];
}

/** Rows a section shows at most; "From this site" is a glance and shows fewer. */
export const SECTION_LIMIT = 50;
export const SITE_LIMIT = 5;

const SECTION_TITLE: Readonly<Record<AboutSubject["kind"], Partial<Record<AboutSectionId, string>>>> = {
  page: { clips: "Clips from this page", cites: "Notes that cite it", site: "From this site" },
  chat: { made: "Notes this chat made", cites: "Notes that cite it" },
  document: { cites: "Notes that cite it" },
};
const SECTION_ORDER: readonly AboutSectionId[] = ["clips", "made", "cites", "site"];

/** The one muted line of a row: the note's text after its title, without the repeated title, a bare address or the citation. */
export function aboutSnippet(text: string, max = 110): string {
  const title = titleOf(text);
  const words: string[] = [];
  let first = true;
  let size = 0;
  for (const raw of text.split("\n")) {
    const t = raw.trim();
    if (!t) continue;
    if (first) { first = false; continue; }
    if (CITATION.test(t) || parseAddress(t) || titleOf(t) === title) continue;
    words.push(t.replace(/\s+/g, " "));
    size += t.length + 1;
    if (size > max) break;
  }
  const flat = words.join(" ");
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

const rowOf = (n: Note): AboutRow => ({ id: n.id, title: titleOf(n.text), kind: kindOf(n), pinned: n.pinned === true, createdAt: n.createdAt, updatedAt: n.updatedAt, snippet: aboutSnippet(n.text) });

/** Which section of `subject` a note belongs in, or null for none. A note is in one section only, the first that fits. */
export function sectionOf(note: Note, subject: AboutSubject): AboutSectionId | null {
  if (!note || typeof note.text !== "string" || typeof note.trashedAt === "number") return null;
  if (subject.kind === "chat") {
    if (note.madeBy?.appId === subject.appId && note.madeBy.id === subject.chatId) return "made";
    return note.source?.appId === subject.appId && note.source.id === subject.chatId ? "cites" : null;
  }
  if (subject.kind === "document") return citesPath(note.text, subject.path) ? "cites" : null;
  const kind = kindOf(note);
  if ((kind === "clip" || kind === "bookmark") && namesPage(sourceAddresses(note), subject.address)) return "clips";
  const cited = citedAddresses(note);
  if (namesPage(cited, subject.address)) return "cites";
  return cited.some((a) => a.origin === subject.address.origin) ? "site" : null;
}

/**
 * Sorts notes into the sections of `subject` as they are offered, in any order and any number of batches, holding only
 * the rows that will be shown: the newest `SECTION_LIMIT` of each section (`SITE_LIMIT` of "From this site") and a
 * count of the rest. Notes in Trash are left out.
 */
export function aboutCollector(subject: AboutSubject) {
  const found = new Map<AboutSectionId, { total: number; notes: Note[] }>();
  const newest = (a: Note, b: Note) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id);
  return {
    offer(values: readonly unknown[]): void {
      for (const v of values) {
        const note = v as Note | null | undefined;
        if (!note || typeof note !== "object" || typeof note.id !== "string") continue;
        const id = sectionOf(note, subject);
        if (!id) continue;
        const s = found.get(id) ?? { total: 0, notes: [] };
        s.total++;
        s.notes = [...s.notes, note].sort(newest).slice(0, id === "site" ? SITE_LIMIT : SECTION_LIMIT);
        found.set(id, s);
      }
    },
    sections(): AboutSection[] {
      return SECTION_ORDER.flatMap((id) => {
        const s = found.get(id);
        const title = SECTION_TITLE[subject.kind][id];
        return s && title ? [{ id, title, total: s.total, notes: s.notes.map(rowOf) }] : [];
      });
    },
  };
}

/** The sections of `subject` over notes already in hand (the tests, a small library). */
export function aboutSections(notes: readonly Note[], subject: AboutSubject): AboutSection[] {
  const c = aboutCollector(subject);
  c.offer(notes);
  return c.sections();
}

/** The subject as the action answers it: what was understood, in plain fields. */
export function subjectView(s: AboutSubject): NonNullable<AboutAnswer["subject"]> {
  const base = { kind: s.kind, title: s.title, detail: subjectDetail(s) };
  if (s.kind === "page") return { ...base, url: s.url };
  if (s.kind === "chat") return { ...base, chatId: s.chatId };
  return { ...base, path: s.path, ...(s.page ? { page: s.page } : {}) };
}

/**
 * Words every note in a section of `subject` has in its text, for Notes' search index (`storage.docs`, which finds the
 * notes whose text holds a word, any case): the index's candidates are then every note that could belong, and the
 * sections are made from them alone. Null when a note can belong without its text naming the subject, and the library
 * is read whole instead.
 *
 * - A document: a note cites it only by writing its whole path (`citesPath`), so every piece of the path is in the text.
 * - A web page: no. A clip kept from a Browser tab names its page in `source.page`, which is not part of the text (the
 *   citation under it can be edited away), so text alone would miss it.
 * - A chat: no. A note it made or that cites it says so in `madeBy` and `source`, never in the text.
 */
export function aboutTerms(subject: AboutSubject): string[] | null {
  if (subject.kind !== "document") return null;
  const pieces = subject.path.toLowerCase().split(/[^!-~]+/).filter(Boolean);
  return pieces.length ? pieces : null;
}

/**
 * `notes.about.v1`: the sections for whatever `input` names, reading the library through `scan`, which hands over the
 * stored notes a batch at a time (only the notes that could belong, when it can tell: `aboutTerms`). Nothing named, or
 * nothing usable: no subject and no sections, and nothing is read.
 */
export async function aboutLookup(input: unknown, scan: (each: (values: unknown[]) => void, subject: AboutSubject) => Promise<void>): Promise<AboutAnswer> {
  const subject = aboutSubject(input);
  if (!subject) return { subject: null, sections: [] };
  const collector = aboutCollector(subject);
  await scan((values) => collector.offer(values), subject);
  return { subject: subjectView(subject), sections: collector.sections() };
}

// ---------------------------------------------------------------- jotting a note about the subject

/** What the panel says once a jotted note is saved. */
export const jotSaved = (s: AboutSubject): string => `Saved with a link back to this ${subjectNoun(s)}.`;

/**
 * The `notes.create.v1` input for a note jotted about the subject: a plain note (never a clip) that carries the
 * subject. A page goes as `url` and `sourceTitle`, which Notes keeps as the citation under the note. A document has no
 * web address, so its citation is written here, path included, in the same form. A chat is named by ids in
 * `aboutChat`, which the worker keeps as the note's `source` only from Notes' own view (about/source.ts); its title is
 * the citation.
 */
export function jotInput(subject: AboutSubject, text: string): Record<string, unknown> {
  const body = text.trim();
  if (subject.kind === "page") return { text: body, kind: "note", url: subject.url, sourceTitle: subject.title };
  const label = subject.title.replace(/\[/g, "(").replace(/\]/g, ")");
  if (subject.kind === "chat") return { text: `${body}\n\n> — Source: ${label} · via Agent`, kind: "note", aboutChat: { id: subject.chatId, appId: subject.appId } };
  const where = subject.page ? `${subject.path}, page ${subject.page}` : subject.path;
  return { text: `${body}\n\n> — Source: ${label === subject.path ? where : `${label} · ${where}`}`, kind: "note" };
}
