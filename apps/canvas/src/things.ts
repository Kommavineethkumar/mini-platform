// Things of other apps on a board (docs/design/canvas-things.md): a task, a note, an event or a file as a live card. The shape is an
// ordinary rectangle with one more field, `thing`: which thing it is, and its title as it was when it was put there. The shape's
// `text` holds the same title, so an older build draws a plain box with it.
//
// How the thing is now is never written to the board: thingReads.ts asks its app, useThings.tsx keeps the answer in memory and
// thingDraw.ts draws it. This file is the rest, and pure: the field and its strict reader, one table of the kinds, what may go on a
// board other people can open, and the words for each state.
import { parseSource } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import type { CopiedShapes } from "./boardClipboard";
import { between } from "./fractional";
import { isBox, type BoxShape, type DocOp, type Rect, type Shape, type ShapeId } from "./model";
import type { TaskMoves } from "./taskMove";

/** The workspace and project a thing was in when it was put on the board: the same id in another one is another thing, or none. */
export interface ThingPlace { workspace: string; project?: string }
interface Titled { title: string; /** Absent: the board's own place. */ place?: ThingPlace }
export interface TaskThing extends Titled { kind: "task"; id: string }
export interface NoteThing extends Titled { kind: "note"; id: string }
/** One time of an event: a repeating one has the same id on each of its days. */
export interface EventThing extends Titled { kind: "event"; id: string; /** `YYYY-MM-DD`, local. */ day: string }
export interface FileThing extends Titled { kind: "file"; path: string }
export type Thing = TaskThing | NoteThing | EventThing | FileThing;
export type ThingKind = Thing["kind"];

export const TITLE_MAX = 200;
const ID_MAX = 200;
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const line = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max && !!v.trim() && !CONTROL.test(v);
/** A title fit to keep: one line, cut to size, never ending in half a character. */
export const oneTitle = (s: string): string => s.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX).replace(/[\uD800-\uDBFF]$/, "") || "Untitled";
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(`${v}T00:00`).getTime());
/** A path in the workspace, by the rule sources have (sdk `parseSource`): no "..", no control characters, at most 1024. */
const isPath = (v: unknown): v is string => { const s = parseSource({ kind: "document", path: v }); return s?.kind === "document" && s.path === v; };

/** The view that shows a thing in its app, for `mini.ui.openView`. */
export interface ThingView { app: string; view: "main"; params: Record<string, unknown> }
/** The actions installed apps offer (thingReads.ts `offered`), or null when that is not known. */
export type Offered = ReadonlySet<string> | null;

interface KindRow<T extends Thing> {
  /** What one is called, and the app it is in, as people see it. */
  word: string; app: string; appName: string;
  /** The app's icon in the kit. */
  icon: string;
  /** Whether it may be on a board other people can open: only what everyone on the board can open themselves. */
  shared: boolean;
  /** The kind's own fields, read strictly: null for anything else. */
  read(raw: Record<string, unknown>): Omit<T, "kind" | keyof Titled> | null;
  /** Which one it is, among its kind. */
  ref(t: T): string;
  open(t: T, offered: Offered): ThingView;
  /** Said when it is certainly not there any more. */
  gone: string;
}

const byId = (raw: Record<string, unknown>) => (line(raw.id, ID_MAX) ? { id: raw.id } : null);
const main = (app: string, params: Record<string, unknown>): ThingView => ({ app, view: "main", params });
/** Files that open in an app of their own when it is installed, by the action that says it is. */
const OPENS: readonly { ends: RegExp; needs: string; app: string; name: string; icon: string }[] = [
  { ends: /\.(csv|tsv|xlsx)$/i, needs: "tables.open.v1", app: "dev.mini.tables", name: "Tables", icon: "grid" },
  { ends: /\.pdf$/i, needs: "reader.open.v1", app: "dev.mini.reader", name: "Reader", icon: "reader" },
];
const openerFor = (path: string) => OPENS.find((o) => o.ends.test(path));
const opener = (path: string, offered: Offered) => { const o = openerFor(path); return o && offered?.has(o.needs) ? o : undefined; };
/** The pictures Files knows (apps/files/src/core.ts `isImage`). */
const PICTURE = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;

/** Every kind there is. Another kind is a row here and a reader in thingReads.ts; a build without the row draws the plain box. */
export const THINGS: { readonly [K in ThingKind]: KindRow<Extract<Thing, { kind: K }>> } = {
  task: { word: "Task", app: "dev.mini.teamboard", appName: "Board", icon: "kanban", shared: true, read: byId, ref: (t) => t.id, open: (t) => main("dev.mini.teamboard", { task: t.id }), gone: "No longer in Board" },
  note: { word: "Note", app: "dev.mini.notes", appName: "Notes", icon: "note", shared: false, read: byId, ref: (t) => t.id, open: (t) => main("dev.mini.notes", { noteId: t.id }), gone: "No longer in Notes" },
  event: {
    word: "Event", app: "dev.mini.schedule", appName: "Schedule", icon: "cal", shared: false,
    read: (raw) => { const id = byId(raw); return id && isDay(raw.day) ? { ...id, day: raw.day } : null; },
    // Schedule is asked for a month round the day, so this says no more than that.
    ref: (t) => `${t.day}:${t.id}`, open: (t) => main("dev.mini.schedule", { eventId: t.id, day: t.day }), gone: "Not in Schedule near that day",
  },
  file: {
    word: "File", app: "dev.mini.files", appName: "Files", icon: "file", shared: false,
    read: (raw) => (isPath(raw.path) ? { path: raw.path } : null), ref: (t) => t.path,
    open: (t, offered) => main(opener(t.path, offered)?.app ?? "dev.mini.files", { path: t.path }), gone: "No longer in Files",
  },
};
export const THING_KINDS = Object.keys(THINGS) as readonly ThingKind[];
/** The kind's row, for a thing of any kind. */
const rowOf = (t: Thing) => THINGS[t.kind] as unknown as KindRow<Thing>;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A thing as it was stored, or null: a kind this build does not know, or any field that does not read. Unknown keys are left out. */
export function readThing(raw: unknown): Thing | null {
  if (!isObj(raw) || typeof raw.kind !== "string" || !Object.hasOwn(THINGS, raw.kind) || !line(raw.title, TITLE_MAX)) return null;
  const own = THINGS[raw.kind as ThingKind].read(raw), { place } = raw;
  if (!own || (place !== undefined && !(isObj(place) && line(place.workspace, ID_MAX) && (place.project === undefined || line(place.project, ID_MAX))))) return null;
  const at = place as ThingPlace | undefined;
  return { kind: raw.kind, title: raw.title, ...own, ...(at ? { place: { workspace: at.workspace, ...(at.project ? { project: at.project } : {}) } } : {}) } as Thing;
}

const seen = new WeakMap<object, Thing | null>();
/** The thing a shape is a card of, or null. On a board other people can open (`shared`) only a kind that may be there counts. */
export function thingOf(s: Shape | undefined, shared: boolean): Thing | null {
  if (!isBox(s) || s.kind !== "rect" || !isObj(s.thing)) return null;
  let t = seen.get(s.thing);
  if (t === undefined) { t = readThing(s.thing); seen.set(s.thing, t); }
  return t && (!shared || THINGS[t.kind].shared) ? t : null;
}
/** The same thing twice on a board is read once. */
export const thingKey = (t: Thing): string => JSON.stringify([t.kind, rowOf(t).ref(t), t.place?.workspace ?? "", t.place?.project ?? ""]);
export const openThing = (t: Thing, offered: Offered): ThingView => rowOf(t).open(t, offered);
/** The app it opens in, by name: its own, or Tables or Reader for a file they read. Null for such a file while it is not known what is installed. */
export const opensIn = (t: Thing, offered: Offered): string | null =>
  t.kind !== "file" ? THINGS[t.kind].appName : !offered && openerFor(t.path) ? null : opener(t.path, offered)?.name ?? THINGS.file.appName;
/** The thing's icon in the kit: its app's, and for a file one by its ending: a table, a PDF, a picture or a plain file. */
export const thingIcon = (t: Thing): string => (t.kind !== "file" ? THINGS[t.kind].icon : openerFor(t.path)?.icon ?? (PICTURE.test(t.path) ? "image" : THINGS.file.icon));

// ------------------------------------------------------------------ where a thing may be

/** The place of a board other people can open; null for the person's own boards, which take every kind. */
export const sharedPlace = (scope: CollabScope | undefined): ThingPlace | null =>
  !scope || scope.kind === "personal" ? null : { workspace: scope.workspaceId, ...(scope.projectId ? { project: scope.projectId } : {}) };
export type Where = "here" | "project" | "workspace";
/** Whether a thing is from this place, or from another project or workspace. One that does not say is from here. */
export const whereFrom = (t: Thing, here: ThingPlace): Where =>
  !t.place || (t.place.workspace === here.workspace && t.place.project === here.project) ? "here" : t.place.workspace === here.workspace ? "project" : "workspace";

/**
 * The ops as they may be written: a `thing` that does not read is taken off, and so is, on a board other people can open (`shared`,
 * its place), one that is about this device or from another place's Board. What is left is a plain box with its words. The same list
 * comes back when there was nothing to change.
 */
export function splitThings(ops: DocOp[], shared: ThingPlace | null): DocOp[] {
  const stays = (raw: unknown): boolean => { const t = readThing(raw); return !!t && (!shared || (THINGS[t.kind].shared && whereFrom(t, shared) === "here")); };
  let touched = false;
  const out = ops.flatMap((op): DocOp[] => {
    const fields = (op.op === "delete" ? {} : op.op === "create" ? op.shape : op.patch) as Partial<BoxShape>;
    if (op.op === "delete" || fields.thing === undefined || (op.op === "create" && !isBox(op.shape)) || stays(fields.thing)) return [op];
    touched = true;
    const { thing: _, ...rest } = fields;
    if (op.op === "create") return [{ op: "create", id: op.id, shape: rest as Shape }];
    return Object.keys(rest).length ? [{ op: "update", id: op.id, patch: rest as Partial<Shape> }] : [];
  });
  return touched ? out : ops;
}

// ------------------------------------------------------------------ on the board

/** Why cards that were pasted on a board other people can open went down as plain boxes, or null when none did. */
export function wentPlain(shapes: Iterable<Shape>, shared: ThingPlace | null): string | null {
  const lost = !shared ? [] : [...shapes].flatMap((s) => { const t = thingOf(s, false); return t && !(THINGS[t.kind].shared && whereFrom(t, shared) === "here") ? [t] : []; });
  if (!lost.length) return null;
  const why = lost.some((t) => !THINGS[t.kind].shared) ? "Only tasks can stay live on a shared board" : "Only tasks from this board's own Board can stay live here";
  return `${why}, so ${lost.length === 1 ? "this was added as a plain box" : "these were added as plain boxes"}.`;
}

/** The size of a new card, and the space between several: the button under one fits in it. */
export const THING_CARD = { w: 240, h: 112, apart: 32 } as const;
/** A file whose picture Files reads for another app (`files.picture.read.v1`): SVG, AVIF and BMP it does not. */
export const isPicture = (t: Thing): boolean => t.kind === "file" && /\.(png|jpe?g|gif|webp)$/i.test(t.path);
/** The size a card starts at. A picture is two rows of cards high, so it stands in the rows the others are in. */
export const startSize = (t: Thing): { w: number; h: number } => ({ w: THING_CARD.w, h: isPicture(t) ? THING_CARD.h * 2 + THING_CARD.apart : THING_CARD.h });
const COLUMNS = 4;

/** The shape of one thing: a neutral box with its title, and the thing. */
export const thingShape = (t: Thing, at: { x: number; y: number }, pos: string): BoxShape => ({
  kind: "rect", parent: { id: "root", pos }, x: at.x, y: at.y, ...startSize(t), rot: 0, fill: "neutral", stroke: "neutral", text: t.title, thing: t,
});

/** A card per thing, in rows of up to four, as shapes a paste puts down (boardClipboard.ts `pasteOps`), in the order given. */
export function thingCards(things: readonly Thing[], columns = COLUMNS): CopiedShapes {
  const doc = new Map<ShapeId, BoxShape>(), top: ShapeId[] = [];
  let pos: string | null = null, y = 0;
  things.forEach((t, i) => {
    const id: ShapeId = `c:${i + 1}`;
    pos = between(pos, null);
    doc.set(id, thingShape(t, { x: (i % columns) * (THING_CARD.w + THING_CARD.apart), y }, pos));
    top.push(id);
    if (i % columns === columns - 1) y += Math.max(...things.slice(i - columns + 1, i + 1).map((r) => startSize(r).h)) + THING_CARD.apart;
  });
  return { doc, top };
}

/** The space left free at the sides of the view when the columns are counted. */
const EDGE = 16;
/** Where new cards go: in one to three columns, as many as the view is wide enough for, from the top left. */
export interface CardGrid { x: number; y: number; columns: number }
/** The grid for a view (its rectangle on the board): two rows of cards would stand in its middle. */
export function cardGrid(view: Rect): CardGrid {
  const { w, h, apart } = THING_CARD, columns = Math.min(3, Math.max(1, Math.floor((view.w - EDGE * 2 + apart) / (w + apart))));
  return { x: Math.round(view.x + (view.w - columns * (w + apart) + apart) / 2), y: Math.round(view.y + Math.max(EDGE, (view.h - 2 * h - apart) / 2)), columns };
}
/** Looked through for a free place before one is taken anyway. */
const PLACES_MAX = 3000;
/** The first free place at or after the `n`th, left to right and then down. `taken` says whether something is already in a rectangle. */
export function nextPlace(grid: CardGrid, n: number, taken: (r: Rect) => boolean, size: { w: number; h: number } = THING_CARD): { n: number; at: Rect } {
  const { w, h, apart } = THING_CARD, place = (i: number): Rect => ({ x: grid.x + (i % grid.columns) * (w + apart), y: grid.y + Math.floor(i / grid.columns) * (h + apart), w: size.w, h: size.h });
  for (let i = n; i < n + PLACES_MAX; i++) if (!taken(place(i))) return { n: i, at: place(i) };
  return { n, at: place(n) };
}
/**
 * Whether a card at `r` would lie on a shape, or too close to one for the button under it. A frame it would stand inside is what
 * holds it, and a line may pass under it.
 */
export function placeTaken(r: Rect, shapes: Iterable<{ shape: Shape | undefined; box: Rect | undefined }>): boolean {
  const near = THING_CARD.apart / 2;
  for (const { shape, box } of shapes) {
    if (!isBox(shape) || !box || box.x >= r.x + r.w + near || box.x + box.w <= r.x - near || box.y >= r.y + r.h + near || box.y + box.h <= r.y - near) continue;
    if (shape.kind === "frame" && box.x <= r.x && box.y <= r.y && box.x + box.w >= r.x + r.w && box.y + box.h >= r.y + r.h) continue;
    return true;
  }
  return false;
}

// ------------------------------------------------------------------ how it is now

export interface KnownThing {
  is: "known"; title: string;
  /** The muted words under the title, or "" for none. */
  line: string;
  /** What `line` starts with when it is late: said in the danger ink. */
  late?: string;
  /** The words of the pill at its foot, and whether they say it is done. */
  state?: string; done?: true;
  /** When it was edited: plain muted words at its foot, since that is no state. */
  when?: string;
  /** The day an event is on now, when it was moved: where it opens. */
  day?: string;
  /** Which version of what is inside this is (thingInside.ts), so it is read again only when it changed; and whether there is more of it than a small card shows. */
  mark?: string; more?: true;
  /** How large a file is, in bytes. */
  size?: number;
  /** Where a task can be moved to from its card (taskMove.ts). */
  moves?: TaskMoves;
}
/**
 * `waiting`: not asked yet, or the answer is on its way. `gone`: its app answered and it is certainly not there. `unread`: anything
 * else, with why in words, and `off` when its app is not here to open it either. `was` is what was known before.
 */
export type ThingState = { is: "waiting" } | KnownThing | { is: "gone"; was?: KnownThing } | { is: "unread"; why: string; off?: true; was?: KnownThing };
export const WAITING: ThingState = { is: "waiting" };
export const cannotRead = (kind: ThingKind): ThingState => ({ is: "unread", why: `${THINGS[kind].appName} can't be read now` });
/** Mini lists only the actions of apps that are on, so an app that is off and one that is not there look the same. */
export const notOffered = (kind: ThingKind): ThingState => ({ is: "unread", why: `${THINGS[kind].appName} is off or not installed`, off: true });
export const fromElsewhere = (where: Where): ThingState => ({ is: "unread", why: `From another ${where === "project" ? "project" : "workspace"}` });

/** What came of a new look, beside what was known: an answer that did not come keeps the last one. */
export const nextState = (was: ThingState | undefined, now: ThingState): ThingState => {
  const known = was?.is === "known" ? was : was?.is === "unread" || was?.is === "gone" ? was.was : undefined;
  return (now.is === "unread" || now.is === "gone") && known ? { ...now, was: known } : now;
};

/** What a card shows: its title, the muted words under it, and at its foot the app it opens in with its icon, and a pill or when it was edited. */
export interface ThingFace { title: string; line: string; /** What `line` starts with that is late. */ late?: string; icon: string; app: string; pill?: { text: string; done: boolean }; when?: string; gone: boolean }
export function thingFace(t: Thing, state: ThingState = WAITING, offered: Offered = null): ThingFace {
  const known = state.is === "known" ? state : state.is === "waiting" ? undefined : state.was, base = { title: known?.title || t.title, icon: thingIcon(t), app: opensIn(t, offered) ?? THINGS[t.kind].word };
  // What is gone, or whose app is off, opens nowhere else: the foot names the app the words are about.
  if (state.is === "gone") return { ...base, app: THINGS[t.kind].appName, line: THINGS[t.kind].gone, gone: true };
  if (state.is === "unread") return { ...base, ...(state.off ? { app: THINGS[t.kind].appName } : {}), line: state.why, gone: false };
  return {
    ...base, line: known?.line ?? "", ...(known?.late ? { late: known.late } : {}),
    ...(known?.state ? { pill: { text: known.state, done: known.done === true } } : {}), ...(known?.when ? { when: known.when } : {}), gone: false,
  };
}

/**
 * What a card is called where it cannot be seen: "Task: Fix login, Doing, in Board". Without a state it says only what is stored on
 * the board, which is all that ever goes to the Agent or into a copy.
 */
export function thingName(t: Thing, state: ThingState = WAITING, most = TITLE_MAX): string {
  const row = THINGS[t.kind], face = thingFace(t, state), chars = [...face.title];
  const title = chars.length > most ? `${chars.slice(0, most).join("").trimEnd()}…` : face.title;
  const small = (s: string) => s.charAt(0).toLowerCase() + s.slice(1), inApp = `in ${row.appName}`, said = face.line.startsWith(row.appName) ? face.line : small(face.line);
  return `${row.word}: ${[title, ...(state.is === "gone" || state.is === "unread" ? [said] : [...(face.pill ? [face.pill.text] : []), ...(face.late ? [small(face.late)] : []), ...(face.when ? [small(face.when)] : []), inApp])].join(", ")}`;
}

/** Why a shared board is offered tasks only. */
export const SHARED_WHY = "Other people can open this board, so only tasks from its own Board can go on it. Notes, events and files stay on your own boards.";
