// The cover of a card: a colour, a pattern drawn in that colour, or a small picture. A board keeps them in one room of its own place,
// `board.covers`, one entry for each task, with that place's permissions; on a personal board the room is this device's.
//
// A room keeps no files, and at most 32 KB in an entry and 4 MB in all, so a picture is made small before it leaves this window
// (coverImage.ts) and kept as text inside its entry. The file somebody chose is not kept anywhere.
// Pure: useCovers.ts keeps them, CoverPicker.tsx sets them, CardCover.tsx draws them.

export const COVERS_ROOM = "board.covers";
const PREFIX = "cover.", ENTRY_ID = /^cover\.\S{1,200}$/;
export const coverId = (task: string): string => PREFIX + task;
export const taskOf = (id: string): string => id.slice(PREFIX.length);

/** The colours a board already gives to its fields' choices (core.ts), in the order of a rainbow. */
export const COVER_COLORS = [
  { id: "red", label: "Red" }, { id: "orange", label: "Orange" }, { id: "yellow", label: "Yellow" }, { id: "green", label: "Green" },
  { id: "teal", label: "Teal" }, { id: "blue", label: "Blue" }, { id: "purple", label: "Purple" }, { id: "pink", label: "Pink" },
] as const;
export type CoverColor = (typeof COVER_COLORS)[number]["id"];
/** The colour of a pattern that is picked before any colour. */
const FIRST: CoverColor = COVER_COLORS[5].id;
/** Drawn in covers.css. */
export const COVER_PATTERNS = [
  { id: "plain", label: "Plain" }, { id: "dots", label: "Dots" }, { id: "stripes", label: "Stripes" }, { id: "grid", label: "Grid" },
  { id: "checks", label: "Checks" }, { id: "waves", label: "Waves" }, { id: "hills", label: "Hills" }, { id: "rays", label: "Rays" },
] as const;
export type CoverPattern = (typeof COVER_PATTERNS)[number]["id"];
/** Which part of a picture stays in sight where a card shows only a band of it. */
export const COVER_PARTS = [{ value: "top", label: "Top" }, { value: "middle", label: "Middle" }, { value: "bottom", label: "Bottom" }] as const;
export type CoverPart = (typeof COVER_PARTS)[number]["value"];

export interface PaintCover { kind: "paint"; color: CoverColor; pattern: CoverPattern }
/** `words` say what is on it, for somebody who cannot see it; "" when nobody wrote any. */
export interface PictureCover { kind: "picture"; src: string; words: string; part: CoverPart }
export type Cover = PaintCover | PictureCover;
/** `at`: when it was set (ms). */
export type CoverEntry = { v: 1; at: number } & Cover;

export const WORDS_MAX = 120;
/** Characters of a picture as text: with its words it stays under the 32 KB of an entry. */
export const PICTURE_MAX = 24_000;
/** What the room may hold in all: a little under the portal's 4 MB, and the same on this device. */
export const ROOM_MAX = 4 * 1024 * 1024 - 64 * 1024;
const PICTURE = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
export const isPicture = (v: unknown): v is string => typeof v === "string" && v.length <= PICTURE_MAX && PICTURE.test(v);
export const cleanWords = (t: string): string => t.replace(/\s+/g, " ").trim().slice(0, WORDS_MAX).replace(/[\uD800-\uDBFF]$/, "").trim();

const has = (list: readonly { id: string }[], v: unknown): boolean => list.some((x) => x.id === v);
/** Why this is not an entry of the room, or null. Asked of what is written and of what is read. */
export function coverProblem(id: string, value: unknown): string | null {
  if (!ENTRY_ID.test(id)) return "a cover's id is cover.<task>";
  if (!value || typeof value !== "object" || Array.isArray(value)) return "a cover is an object";
  const c = value as Record<string, unknown>;
  if (c.v !== 1) return "a cover has v: 1";
  if (typeof c.at !== "number" || !Number.isFinite(c.at) || c.at < 0) return "at is a time in milliseconds";
  if (c.kind === "paint") return !has(COVER_COLORS, c.color) ? "color is one of the cover colours" : !has(COVER_PATTERNS, c.pattern) ? "pattern is one of the cover patterns" : null;
  if (c.kind !== "picture") return "kind is paint or picture";
  if (!isPicture(c.src)) return `src is a JPEG as a data address of up to ${PICTURE_MAX} characters`;
  if (typeof c.words !== "string" || c.words.length > WORDS_MAX || cleanWords(c.words) !== c.words) return `words are up to ${WORDS_MAX} characters on one line`;
  return COVER_PARTS.some((p) => p.value === c.part) ? null : "part is top, middle or bottom";
}
/** The covers of a room by task. */
export const readCovers = (entries: Iterable<{ id: string; value: unknown }>): ReadonlyMap<string, CoverEntry> =>
  new Map([...entries].flatMap(({ id, value }) => (coverProblem(id, value) ? [] : [[taskOf(id), value as CoverEntry] as const])));

export const entryOf = (c: Cover, at: number): CoverEntry =>
  c.kind === "paint" ? { v: 1, at, kind: "paint", color: c.color, pattern: c.pattern } : { v: 1, at, kind: "picture", src: c.src, words: cleanWords(c.words), part: c.part };
/** The same text for two covers that look and read the same, whenever they were set; "" for none. */
export const coverKey = (c: Cover | null | undefined): string => (!c ? "" : JSON.stringify(c.kind === "paint" ? [c.color, c.pattern] : [c.src, c.words, c.part]));

/** What a cover is, in words: "Green cover with dots", "Cover picture: the team on the roof". */
export function coverWords(c: Cover): string {
  if (c.kind === "picture") return c.words ? `Cover picture: ${c.words}` : "Cover picture";
  const color = COVER_COLORS.find((x) => x.id === c.color)?.label ?? "Plain", pattern = COVER_PATTERNS.find((x) => x.id === c.pattern);
  return `${color} cover${pattern && pattern.id !== "plain" ? ` with ${pattern.label.toLowerCase()}` : ""}`;
}
/** A colour picked over a cover keeps its pattern, and a pattern its colour. */
export const withColor = (now: Cover | null | undefined, color: CoverColor): PaintCover => ({ kind: "paint", color, pattern: now?.kind === "paint" ? now.pattern : "plain" });
export const withPattern = (now: Cover | null | undefined, pattern: CoverPattern): PaintCover => ({ kind: "paint", color: now?.kind === "paint" ? now.color : FIRST, pattern });

/** Whether a room that holds these entries has space for one more, or for a larger one in place of its own. */
export function fits(entries: Iterable<{ id: string; value: unknown }>, id: string, next: CoverEntry): boolean {
  let size = JSON.stringify(next).length;
  for (const e of entries) if (e.id !== id) size += JSON.stringify(e.value).length;
  return size <= ROOM_MAX;
}

export const COVERS_OFFLINE = "You are offline. Covers can be changed when you are back online.";
export const COVERS_FULL = "This board has as many cover pictures as it can keep. Remove one first, or use a colour.";
export const COVER_CHANGED = "Somebody changed this cover meanwhile, so theirs stays.";
export const COVER_FAILED = "The cover was not changed. Check your connection and try again.";
export const COVERS_CLOSED = "You can no longer change covers on this board.";

/** What was done to a cover between `was` and `now`, or "" when it is as it was. */
export const coverDone = (was: Cover | null, now: Cover | null): string => (coverKey(was) === coverKey(now) ? "" : !was ? "Cover added" : !now ? "Cover removed" : "Cover changed");
