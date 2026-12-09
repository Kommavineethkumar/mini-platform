// Stream's entries are the workspace's Notes notes, read with `notes.list.v1`. This turns that action's output into entries:
// the body as written, the capture's citation (the footer the Notes app writes from `url`, `sourceTitle` and `app`, see
// `provenanceLine` in apps/notes/src/core.ts) set apart, its #tags, and its link cards. Oldest first, as a stream reads.
import { linkCards, safeHttpUrl, type LinkCard } from "./links";
import { tagsOf } from "./tags";

/** What Stream passes as `app` when it posts, so its own notes are told apart from captures sent by other apps. */
export const STREAM_APP = "dev.mini.agent";
/** The most notes `notes.list.v1` returns in one call (its manifest's limit). */
export const NOTES_LIST_LIMIT = 500;

export interface Citation {
  url?: string;
  title?: string;
  app?: string;
}

export interface StreamEntry {
  id: string;
  /** The note's text without its citation footer. */
  body: string;
  createdAt: number;
  updatedAt: number;
  pinned: boolean;
  citation?: Citation;
  tags: string[];
  links: LinkCard[];
}

/** `> — Source: what · via App`, as the Notes app writes it (a plain hyphen is read too). */
const CITE = /^\s*>\s*[—–-]{1,2}\s*Source:\s*(.+?)\s*$/;
const MD = /^\[(.*)\]\((\S+)\)$/;

/** The citation in one footer line, or null when the line is not one. */
export function parseCitation(line: string): Citation | null {
  const m = line.match(CITE);
  if (!m) return null;
  const parts = (m[1] ?? "").split(" · ");
  let app: string | undefined;
  const last = parts[parts.length - 1] ?? "";
  if (parts.length > 1 && last.startsWith("via ")) {
    app = last.slice(4).trim() || undefined;
    parts.pop();
  }
  const what = parts.join(" · ").trim();
  const link = what.match(MD);
  const out: Citation = {};
  if (link) {
    const url = safeHttpUrl((link[2] ?? "").replace(/%28/g, "(").replace(/%29/g, ")"));
    const title = (link[1] ?? "").trim();
    if (url) out.url = url;
    if (title) out.title = title;
  } else if (what) {
    // With no address and no "via", the Notes app wrote the app alone or a title alone; it reads the same either way.
    if (!app && parts.length === 1) out.app = what;
    else out.title = what;
  }
  if (app) out.app = app;
  return out.url || out.title || out.app ? out : null;
}

/** The body and citation of a note's text: the last citation line (and the blank lines before it) come off the end. */
export function splitCitation(text: string): { body: string; citation?: Citation } {
  const lines = text.replace(/\s+$/, "").split(/\r?\n/);
  const last = lines[lines.length - 1] ?? "";
  const citation = parseCitation(last);
  if (!citation) return { body: text.replace(/\s+$/, "") };
  return { body: lines.slice(0, -1).join("\n").replace(/\s+$/, ""), citation };
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const time = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);

/** One note from `notes.list.v1` as an entry, or null when its shape is not a note's. */
export function toEntry(raw: unknown): StreamEntry | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id || typeof raw.text !== "string") return null;
  if (time(raw.trashedAt)) return null;
  const createdAt = time(raw.createdAt) ?? time(raw.updatedAt);
  if (!createdAt) return null;
  const { body, citation } = splitCitation(raw.text);
  return {
    id: raw.id,
    body,
    createdAt,
    updatedAt: time(raw.updatedAt) ?? createdAt,
    pinned: raw.pinned === true,
    ...(citation ? { citation } : {}),
    tags: tagsOf(raw.text),
    links: linkCards(body, citation),
  };
}

/** The entries in `notes.list.v1` output, oldest first (ties by id, so the order is stable between reads). */
export function entriesFrom(output: unknown): StreamEntry[] {
  const notes = isRecord(output) && Array.isArray(output.notes) ? output.notes : [];
  const out: StreamEntry[] = [];
  for (const n of notes) {
    const e = toEntry(n);
    if (e) out.push(e);
  }
  return out.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

/** Whether the entry was posted from Stream itself (its citation names only this app): such a citation is not shown. */
export const postedHere = (e: Pick<StreamEntry, "citation">): boolean => !!e.citation && e.citation.app === STREAM_APP && !e.citation.url && !e.citation.title;

/**
 * The line under an entry that says where a capture came from, when its card does not already say it: the source's title
 * when it has no address, and the app that sent it. Nothing for an entry posted from Stream itself.
 */
export function sourceLine(e: Pick<StreamEntry, "citation">): string | undefined {
  const c = e.citation;
  if (!c || postedHere(e)) return undefined;
  const app = c.app && c.app !== STREAM_APP ? c.app : undefined;
  if (c.url) return app ? `Sent from ${app}` : undefined;
  if (c.title) return app ? `From ${c.title}, sent from ${app}` : `From ${c.title}`;
  return app ? `Sent from ${app}` : undefined;
}

/** The text to post, or null when there is nothing to post. Leading and trailing blank lines go; the rest is kept as typed. */
export function postText(draft: string): string | null {
  const t = draft.replace(/^\s*\n/, "").replace(/\s+$/, "");
  return t.trim() ? t : null;
}
