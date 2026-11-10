// Pure note logic shared by the worker (headless actions) and the UI. No imports: it is bundled into worker.js.

export interface Note {
  id: string;
  text: string;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

/** A note as returned by the actions: the stored fields plus derived `title`. */
export interface NoteView extends Note { title: string }
export interface SearchHit extends NoteView { snippet: string }

export const KEY_PREFIX = "note:";
export const MAX_TEXT = 200_000;

export type NotesActions = {
  "notes.create.v1": { input: { text: string; pinned?: boolean; expectedWorkspace?: string }; output: { id: string; note: NoteView } };
  "notes.list.v1": { input: { pinned?: boolean; limit?: number } | undefined; output: { notes: NoteView[] } };
  "notes.search.v1": { input: { query: string; limit?: number }; output: { notes: SearchHit[] } };
  "notes.update.v1": { input: { id: string; text?: string; pinned?: boolean; expectedWorkspace?: string }; output: { note: NoteView } };
  "notes.delete.v1": { input: { id: string; expectedWorkspace?: string }; output: { deleted: boolean } };
  "notes.widget.pinned.v1": { input: { limit?: number } | undefined; output: PinnedWidget };
  "notes.widget.recent.v1": { input: { limit?: number } | undefined; output: PinnedWidget };
};

/** `WidgetData` (CONTRACT § 3.7) of the "Pinned notes" widget. Structural: no imports in this file. */
export interface PinnedWidget {
  kind: "list" | "empty"; title: string; updatedAt: number;
  items?: { id: string; title: string; subtitle?: string; time: number; icon: string; open: { app: string; view: string; params: { noteId: string } } }[];
  footer?: { text: string; open: { app: string; view: string } };
  empty?: { text: string };
}

export const APP_ID = "dev.mini.notes";

/** The pinned notes as a widget list, most recently edited first. */
export function pinnedWidget(notes: Note[], limit = 5, now = Date.now()): PinnedWidget {
  const pinned = notes.filter((n) => n.pinned).sort((a, b) => b.updatedAt - a.updatedAt);
  if (!pinned.length) return { kind: "empty", title: "Pinned notes", updatedAt: now, empty: { text: "No pinned notes yet. Pin a note to keep it here." } };
  const items = pinned.slice(0, limit).map((n) => {
    const sub = previewOf(n.text, 80);
    return { id: n.id, title: titleOf(n.text), ...(sub ? { subtitle: sub } : {}), time: n.updatedAt, icon: "pin", open: { app: APP_ID, view: "main", params: { noteId: n.id } } };
  });
  const rest = pinned.length - items.length;
  return { kind: "list", title: "Pinned notes", updatedAt: now, items, footer: { text: rest > 0 ? `${rest} more pinned` : "All notes", open: { app: APP_ID, view: "main" } } };
}

/** The most recently edited notes (pinned or not) as a widget list: what a sidebar glance needs (AK8). */
export function recentWidget(notes: Note[], limit = 5, now = Date.now()): PinnedWidget {
  const recent = [...notes].sort((a, b) => b.updatedAt - a.updatedAt);
  if (!recent.length) return { kind: "empty", title: "Recent notes", updatedAt: now, empty: { text: "No notes yet. Write one and it shows up here." } };
  const items = recent.slice(0, limit).map((n) => {
    const sub = previewOf(n.text, 80);
    return { id: n.id, title: titleOf(n.text), ...(sub ? { subtitle: sub } : {}), time: n.updatedAt, icon: n.pinned ? "pin" : "note", open: { app: APP_ID, view: "main", params: { noteId: n.id } } };
  });
  const rest = recent.length - items.length;
  return { kind: "list", title: "Recent notes", updatedAt: now, items, footer: { text: rest > 0 ? `${rest} more` : "All notes", open: { app: APP_ID, view: "main" } } };
}

/** First non-empty line, minus markdown heading/list markers. */
export function titleOf(text: string): string {
  for (const raw of text.split("\n")) {
    const line = raw.replace(/^\s*(#{1,6}\s+|[-*+]\s+|>\s+|\d+\.\s+)/, "").trim();
    if (line) return line.length > 80 ? `${line.slice(0, 79)}…` : line;
  }
  return "Untitled";
}

/** Text after the title line, flattened, for list previews. */
export function previewOf(text: string, max = 110): string {
  const lines = text.split("\n");
  const i = lines.findIndex((l) => l.trim() !== "");
  const rest = (i < 0 ? [] : lines.slice(i + 1)).join(" ").replace(/\s+/g, " ").trim();
  return rest.length > max ? `${rest.slice(0, max - 1)}…` : rest;
}

export const view = (n: Note): NoteView => ({ ...n, title: titleOf(n.text) });

/** Pinned first; then by `recent` (updatedAt desc) or `title` (A–Z). */
export function sortNotes<T extends Note>(notes: T[], by: "recent" | "title" = "recent"): T[] {
  return [...notes].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (by === "title") return titleOf(a.text).localeCompare(titleOf(b.text), undefined, { sensitivity: "base" }) || b.updatedAt - a.updatedAt;
    return b.updatedAt - a.updatedAt || a.id.localeCompare(b.id);
  });
}

export const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);

/** A short excerpt around the first matching word. */
export function snippetFor(text: string, ws: string[], radius = 48): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const low = flat.toLowerCase();
  let at = -1;
  for (const w of ws) { const i = low.indexOf(w); if (i >= 0 && (at < 0 || i < at)) at = i; }
  if (at < 0) return flat.slice(0, radius * 2);
  const from = Math.max(0, at - radius);
  const to = Math.min(flat.length, at + radius + (ws[0]?.length ?? 0));
  return `${from > 0 ? "…" : ""}${flat.slice(from, to)}${to < flat.length ? "…" : ""}`;
}

/** Notes containing every word of the query (title or text); title matches rank first, then pinned, then recency. */
export function searchNotes(notes: Note[], query: string, limit = 50): SearchHit[] {
  const ws = words(query);
  if (!ws.length) return [];
  const scored: { n: Note; score: number }[] = [];
  for (const n of notes) {
    const title = titleOf(n.text).toLowerCase();
    const body = n.text.toLowerCase();
    if (!ws.every((w) => body.includes(w))) continue;
    let score = 0;
    for (const w of ws) { if (title.includes(w)) score += 10; if (title.startsWith(w)) score += 3; score += Math.min(5, body.split(w).length - 1); }
    if (n.pinned) score += 2;
    scored.push({ n, score });
  }
  scored.sort((a, b) => b.score - a.score || b.n.updatedAt - a.n.updatedAt);
  return scored.slice(0, limit).map(({ n }) => ({ ...view(n), snippet: snippetFor(n.text, ws) }));
}

export function newId(now = Date.now(), rnd = Math.random): string {
  return `n_${now.toString(36)}${Math.floor(rnd() * 36 ** 4).toString(36).padStart(4, "0")}`;
}

/** Validation helpers: throw plain Errors with messages a person (or an agent) can act on. */
export function requireText(v: unknown): string {
  if (typeof v !== "string") throw new Error('"text" must be a string');
  if (v.length > MAX_TEXT) throw new Error(`"text" is too long (max ${MAX_TEXT} characters)`);
  return v;
}
export function requireId(v: unknown): string {
  if (typeof v !== "string" || !/^n_[a-z0-9]+$/.test(v)) throw new Error('"id" must be a note id like "n_abc123"');
  return v;
}
export function clampLimit(v: unknown, def: number, max: number): number {
  if (v === undefined || v === null) return def;
  if (typeof v !== "number" || !Number.isFinite(v) || v < 1) throw new Error('"limit" must be a positive number');
  return Math.min(max, Math.floor(v));
}

/** A pinned note as an entry in Mini's sidebar (`shell.sidebar`, kind `item`). Structural type: no imports here. */
export interface NoteEntry { id: string; kind: "item"; title: string; subtitle?: string; lastActiveAt: number; actions: { id: string; label: string }[] }

/** Pinned notes, most recently edited first, at most 50, for the sidebar's "Notes" section. */
export function sidebarEntries(notes: Note[]): NoteEntry[] {
  return notes
    .filter((n) => n.pinned)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 50)
    .map((n) => {
      const sub = previewOf(n.text, 80);
      return { id: n.id, kind: "item" as const, title: titleOf(n.text), ...(sub ? { subtitle: sub } : {}), lastActiveAt: n.updatedAt, actions: [{ id: "unpin", label: "Unpin" }] };
    });
}
