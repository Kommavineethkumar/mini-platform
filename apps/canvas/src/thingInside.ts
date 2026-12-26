// What is inside a thing on a board (things.ts), for a card made large enough to show it: a note's words with its to-dos, the first
// rows of a table, a picture, the first lines of a text file, who is invited to an event, a task's notes and labels.
//
// It is read only for a card that is in sight and large enough (useThings.tsx), through each app's own read-only action, with small
// limits, and never put in Files' Recent. What comes back is cut down here to what a card can hold. It is kept in memory while such
// a card is there, and never on the board, nor in what the Agent is given. thingBody.ts draws it.
import { AGENT_OVERVIEW } from "@mini/types/agentWork";
import type { Tone } from "@mini/types/agentSetup";
import type { Ask } from "./thingReads";
import { isPicture, type KnownThing, type Offered, type Thing } from "./things";

/** One line of words. `code` is kept as it was typed and never wrapped. */
export interface InsideLine { as: "text" | "head" | "item" | "todo" | "code" | "people"; text: string; done?: boolean; /** Something stood between it and the line before: a little space. */ gap?: true;
  /** A muted line; a word at its right end with how good that is; and how far along it is, 0 to 1, as a bar under it (workCards.ts). */ quiet?: true; right?: string; tone?: Tone; way?: number }
export interface InsideWords { is: "words"; labels?: readonly string[]; lines: readonly InsideLine[]; /** There is more than was kept. */ cut?: true }
export interface InsideTable { is: "table"; head: readonly string[]; rows: readonly (readonly string[])[]; /** How many rows there are under the header, when the whole table was read. */ total?: number; /** How many columns there are. */ wide: number }
export interface InsidePicture { is: "picture"; image: CanvasImageSource; w: number; h: number; /** The picture for an exported one, as a data address. */ url: () => string; free: () => void }
/** `coming`: a picture on its way, whose place is kept. What could not be shown says why; nothing is said of a thing that holds nothing. */
export type Inside = InsideWords | InsideTable | InsidePicture | { is: "coming" } | { is: "none"; why?: string };

/** The most of one text or table file, and of one picture, that is read for a card. */
export const TEXT_MAX = 256 * 1024, PICTURE_MAX = 5 * 1024 * 1024;
/** Kept of what was read: more than the largest card shows. */
const LINES_MAX = 80, LINE_MAX = 400, ROWS_MAX = 60, COLUMNS_MAX = 16, CELL_MAX = 80, PEOPLE_MAX = 12, LABELS_MAX = 8;
/** A kept picture is drawn again no larger than this on its longer side, so a photo does not hold tens of megabytes. */
const PICTURE_SIDE = 1024;
/** At most this many pictures are held at once; the ones in sight come first (useThings.tsx). */
export const PICTURES_HELD = 24;

const NOTE_GET = "notes.get.v1", TASK_GET = "teamboard.task.get.v1", EVENT_GET = "schedule.event.get.v1", FILE_READ = "files.read.v1", PICTURE_READ = "files.picture.read.v1";
const TABLE = /\.(csv|tsv)$/i, TEXT = /\.(txt|text|log|md|markdown|json|jsonc|js|jsx|ts|tsx|rs|py|go|c|h|cpp|java|css|sh|toml|ya?ml)$/i;
/** The action this thing's inside is read with, or null for one that has none to show: a PDF, an Excel file, a film. */
export const insideAction = (t: Thing): string | null =>
  t.kind === "task" ? TASK_GET : t.kind === "note" ? NOTE_GET : t.kind === "event" ? EVENT_GET
    : t.kind === "work" || t.kind === "setup" ? AGENT_OVERVIEW
    : t.kind === "file" ? (isPicture(t) ? PICTURE_READ : TABLE.test(t.path) || TEXT.test(t.path) ? FILE_READ : null) : null;

/** Whether there is more to show of this thing than a card of the usual size does. */
export const hasMore = (t: Thing, state: KnownThing, offered: Offered): boolean => {
  const action = insideAction(t);
  return !!action && state.more === true && offered?.has(action) === true && (state.size ?? 0) <= (action === PICTURE_READ ? PICTURE_MAX : TEXT_MAX);
};

/** From this size a card shows what is inside: two lines more than the usual card has. */
const ROOM = { w: 180, h: 156 } as const;
export const largeEnough = (s: { w: number; h: number }): boolean => s.w >= ROOM.w && s.h >= ROOM.h;

// ------------------------------------------------------------------ reading what came back

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
/** One line fit to draw, cut to size, never in the middle of a character. */
const one = (s: string, most: number): string => { const l = s.replace(/\s+/g, " ").trim(); return l.length > most ? `${l.slice(0, most).replace(/[\uD800-\uDBFF]$/, "").trimEnd()}…` : l; };
const names = (v: unknown, most: number): string[] => (Array.isArray(v) ? v.flatMap((x) => (typeof x === "string" && x.trim() ? [one(x, 60)] : [])).slice(0, most) : []);

/** The marks Markdown puts round words, so a card shows the words. */
export const unmarked = (l: string): string =>
  l.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]+)\]\([^)\s]*\)/g, "$1").replace(/\*\*|__|~~|`/g, "").replace(/(^|\W)[*_](\S(?:[^*_]*\S)?)[*_](?=\W|$)/g, "$1$2").replace(/\s+/g, " ").trim();
/** Markdown as lines a card shows: headings, to-dos with their boxes, lists and plain words. `title`: a first line that only repeats it is left out. */
export function markdownLines(text: string, title = ""): InsideWords {
  const lines: InsideLine[] = [];
  let gap = false, code = false, cut = false, first = true;
  for (const raw of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(raw)) { code = !code; gap = true; continue; }
    if (!raw.trim() || (!code && /^\s*([-*_])(\s*\1){2,}\s*$/.test(raw)) || (!code && /^\s*\|?[\s:|-]*-{2,}[\s:|-]*$/.test(raw))) { gap = true; continue; }
    if (lines.length >= LINES_MAX) { cut = true; break; }
    const put = (as: InsideLine["as"], words: string, done?: boolean) => {
      const line = as === "code" ? words.replace(/\t/g, "  ").trimEnd().slice(0, LINE_MAX) : one(unmarked(words), LINE_MAX), repeats = first && line === title;
      first = false;
      if (line && !repeats) lines.push({ as, text: line, ...(done === undefined ? {} : { done }), ...(gap && lines.length ? { gap: true as const } : {}) });
      if (!repeats) gap = false;
    };
    if (code) { put("code", raw); continue; }
    const head = /^\s{0,3}#{1,6}\s+(.*?)\s*#*$/.exec(raw), todo = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s*(.*)$/.exec(raw), item = /^\s*[-*+]\s+(.*)$/.exec(raw);
    if (head) put("head", head[1] as string);
    else if (todo) put("todo", todo[2] as string, todo[1] !== " ");
    else if (item) put("item", item[1] as string);
    else put("text", /^\s*\|.*\|\s*$/.test(raw) ? raw.trim().slice(1, -1).split("|").map((c) => c.trim()).filter(Boolean).join(" · ") : raw.replace(/^\s*(>\s?)+/, ""));
  }
  return { is: "words", lines, ...(cut ? { cut: true as const } : {}) };
}
/** Text as it was typed: plain words wrap, and code is kept to its own lines. */
export function plainLines(text: string, code: boolean): InsideWords {
  const all = text.split(/\r?\n/), lines: InsideLine[] = [];
  let gap = false, i = 0;
  for (; i < all.length && lines.length < LINES_MAX; i++) {
    const raw = (all[i] as string).replace(/\t/g, "  ").trimEnd();
    if (!raw.trim()) { gap = true; continue; }
    lines.push({ as: code ? "code" : "text", text: code ? raw.slice(0, LINE_MAX) : one(raw, LINE_MAX), ...(gap && lines.length ? { gap: true as const } : {}) });
    gap = false;
  }
  return { is: "words", lines, ...(all.slice(i).some((l) => l.trim()) ? { cut: true as const } : {}) };
}

/** A table as Files answers it: its first row is its header. `whole`: these are all the rows it has. */
export function readTable(raw: unknown, whole: boolean): Inside {
  const all = (Array.isArray(raw) ? raw : []).flatMap((r) => (Array.isArray(r) ? [r.slice(0, 1000).map(str)] : [])).filter((r) => r.some((c) => c.trim()));
  const [head, ...rows] = all, cells = (r: readonly string[]) => r.slice(0, COLUMNS_MAX).map((c) => one(c, CELL_MAX));
  if (!head) return { is: "none", why: "This table is empty" };
  return { is: "table", head: cells(head), rows: rows.slice(0, ROWS_MAX).map(cells), wide: all.reduce((n, r) => Math.max(n, r.length), 0), ...(whole ? { total: rows.length } : {}) };
}

const TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
/** The picture, drawn once at the size a card can use; what was read is let go. A moving one is still. */
async function pictureOf(answer: unknown): Promise<Inside> {
  const r = rec(answer), type = str(r?.mediaType), data = str(r?.data);
  if (!data || !TYPES.has(type) || typeof createImageBitmap !== "function") return { is: "none", why: "This picture can't be shown here" };
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), full = await createImageBitmap(new Blob([bytes], { type }));
  const scale = Math.min(1, PICTURE_SIDE / Math.max(full.width, full.height, 1)), canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(full.width * scale)); canvas.height = Math.max(1, Math.round(full.height * scale));
  const g = canvas.getContext("2d");
  if (g) { g.imageSmoothingQuality = "high"; g.drawImage(full, 0, 0, canvas.width, canvas.height); }
  full.close();
  if (!g) return { is: "none", why: "This picture can't be shown here" };
  return { is: "picture", image: canvas, w: canvas.width, h: canvas.height, url: () => canvas.toDataURL(type === "image/jpeg" ? type : "image/png", 0.9), free: () => { canvas.width = 0; canvas.height = 0; } };
}
/** Lets go of what a picture holds. */
export const letGo = (i: Inside | undefined): void => { if (i?.is === "picture") i.free(); };

const TOO_LARGE = "Too large to show here";
/**
 * What is inside a thing, asked of its app. Rejects when the app did not answer, which says nothing about the thing; what cannot be
 * shown is `none`, with why in words.
 */
export async function readInside(t: Thing, state: KnownThing, ask: Ask): Promise<Inside> {
  // It came with how the thing is now.
  if (t.kind === "work" || t.kind === "setup") return state.inside ?? { is: "none" };
  if (t.kind === "note") {
    const n = rec(rec(await ask(NOTE_GET, { id: t.id }))?.note);
    if (!n || typeof n.text !== "string") throw new Error("Notes gave no note.");
    return markdownLines(n.text.slice(0, TEXT_MAX), state.title);
  }
  if (t.kind === "task") {
    const r = rec(await ask(TASK_GET, { id: t.id }));
    if (!r || typeof r.title !== "string") throw new Error("The Board gave no task.");
    const words = markdownLines(str(r.notes).slice(0, TEXT_MAX)), labels = names(r.labels, LABELS_MAX);
    return { ...words, ...(labels.length ? { labels } : {}) };
  }
  if (t.kind === "event") {
    const r = rec(await ask(EVENT_GET, { id: `${t.id}@${state.day ?? t.day}` }));
    // Marked private since the list was read: as if it had not been asked.
    if (!r || typeof r.title !== "string" || r.private === true) throw new Error("Schedule gave no event.");
    const people = names(r.people, PEOPLE_MAX), words = markdownLines(str(r.notes).slice(0, TEXT_MAX)), [first, ...rest] = words.lines;
    return { ...words, lines: [...(people.length ? [{ as: "people" as const, text: people.join(", ") }] : []), ...(first ? [people.length ? { ...first, gap: true as const } : first, ...rest] : [])] };
  }
  if (t.kind !== "file") return { is: "none" };
  if (isPicture(t)) return (state.size ?? 0) > PICTURE_MAX ? { is: "none", why: TOO_LARGE } : pictureOf(await ask(PICTURE_READ, { path: t.path }));
  if ((state.size ?? 0) > TEXT_MAX) return { is: "none", why: TOO_LARGE };
  const p = rec(rec(await ask(FILE_READ, { path: t.path, maxBytes: TEXT_MAX, trackRecent: false }))?.preview), kind = str(p?.kind);
  if (!p) throw new Error("Files gave no file.");
  if (kind === "csv") return readTable(p.rows, !p.summary);
  if (kind === "oversize") return { is: "none", why: TOO_LARGE };
  if (kind === "markdown") return markdownLines(str(p.content));
  if (kind === "text" || kind === "code" || kind === "json") return plainLines(str(p.source ?? p.content), kind !== "text");
  return { is: "none", why: "This file can't be shown here" };
}
