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
import { isBox, type BoxShape, type DocOp, type Shape, type ShapeId } from "./model";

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
const OPENS: readonly { ends: RegExp; needs: string; app: string; name: string }[] = [
  { ends: /\.(csv|tsv|xlsx)$/i, needs: "tables.open.v1", app: "dev.mini.tables", name: "Tables" },
  { ends: /\.pdf$/i, needs: "reader.open.v1", app: "dev.mini.reader", name: "Reader" },
];
const opener = (path: string, offered: Offered) => OPENS.find((o) => o.ends.test(path) && offered?.has(o.needs));

/** Every kind there is. Another kind is a row here and a reader in thingReads.ts; a build without the row draws the plain box. */
export const THINGS: { readonly [K in ThingKind]: KindRow<Extract<Thing, { kind: K }>> } = {
  task: { word: "Task", app: "dev.mini.teamboard", appName: "Board", icon: "kanban", shared: true, read: byId, ref: (t) => t.id, open: (t) => main("dev.mini.teamboard", { task: t.id }), gone: "No longer in Board" },
  note: { word: "Note", app: "dev.mini.notes", appName: "Notes", icon: "note", shared: false, read: byId, ref: (t) => t.id, open: (t) => main("dev.mini.notes", { noteId: t.id }), gone: "No longer in Notes" },
  event: {
    word: "Event", app: "dev.mini.schedule", appName: "Schedule", icon: "cal", shared: false,
    read: (raw) => { const id = byId(raw); return id && isDay(raw.day) ? { ...id, day: raw.day } : null; },
    // Schedule is asked for a month round the day, so this says no more than that.
    ref: (t) => `${t.day}:${t.id}`, open: (t) => main("dev.mini.schedule", { eventId: t.id, day: t.day }), gone: "Not in Schedule around this day",
  },
  file: {
    word: "File", app: "dev.mini.files", appName: "Files", icon: "folder", shared: false,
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
/** The app it opens in, by name: its own, or Tables or Reader for a file they read. */
export const opensIn = (t: Thing, offered: Offered): string => (t.kind === "file" && opener(t.path, offered)?.name) || THINGS[t.kind].appName;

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

/** The size of a new card, and the space between several. */
export const THING_CARD = { w: 240, h: 112, apart: 24 } as const;
const COLUMNS = 4;

/** The shape of one thing: a neutral box with its title, and the thing. */
export const thingShape = (t: Thing, at: { x: number; y: number }, pos: string): BoxShape => ({
  kind: "rect", parent: { id: "root", pos }, x: at.x, y: at.y, w: THING_CARD.w, h: THING_CARD.h, rot: 0, fill: "neutral", stroke: "neutral", text: t.title, thing: t,
});

/** A card per thing, in rows of up to four, as shapes a paste puts down (boardClipboard.ts `pasteOps`), in the order given. */
export function thingCards(things: readonly Thing[], columns = COLUMNS): CopiedShapes {
  const doc = new Map<ShapeId, BoxShape>(), top: ShapeId[] = [];
  let pos: string | null = null;
  things.forEach((t, i) => {
    const id: ShapeId = `c:${i + 1}`;
    pos = between(pos, null);
    doc.set(id, thingShape(t, { x: (i % columns) * (THING_CARD.w + THING_CARD.apart), y: Math.floor(i / columns) * (THING_CARD.h + THING_CARD.apart) }, pos));
    top.push(id);
  });
  return { doc, top };
}

// ------------------------------------------------------------------ how it is now

export interface KnownThing {
  is: "known"; title: string;
  /** The one muted line, or "" for none. */
  line: string;
  /** The words of the pill at its foot, and whether they say it is done. */
  state?: string; done?: true;
  /** The day an event is on now, when it was moved: where it opens. */
  day?: string;
}
/**
 * `waiting`: not asked yet, or the answer is on its way. `gone`: its app answered and it is certainly not there. `unread`: anything
 * else, with why in words; `was` is what was known before.
 */
export type ThingState = { is: "waiting" } | KnownThing | { is: "gone" } | { is: "unread"; why: string; was?: KnownThing };
export const WAITING: ThingState = { is: "waiting" };
export const cannotRead = (kind: ThingKind): ThingState => ({ is: "unread", why: `${THINGS[kind].appName} can't be read now` });
export const notInstalled = (kind: ThingKind): ThingState => ({ is: "unread", why: `${THINGS[kind].appName} is not installed` });
export const fromElsewhere = (where: Where): ThingState => ({ is: "unread", why: `From another ${where === "project" ? "project" : "workspace"}` });

/** What came of a new look, beside what was known: an answer that did not come keeps the last one. */
export const nextState = (was: ThingState | undefined, now: ThingState): ThingState => {
  const known = was?.is === "known" ? was : was?.is === "unread" ? was.was : undefined;
  return now.is === "unread" && known ? { ...now, was: known } : now;
};

/** What a card shows: its title, one muted line and the pill at its foot. */
export interface ThingFace { kind: ThingKind; title: string; line: string; pill?: { text: string; done: boolean }; gone: boolean }
export function thingFace(t: Thing, state: ThingState = WAITING): ThingFace {
  const known = state.is === "known" ? state : state.is === "unread" ? state.was : undefined, title = known?.title || t.title;
  if (state.is === "gone") return { kind: t.kind, title, line: THINGS[t.kind].gone, gone: true };
  if (state.is === "unread") return { kind: t.kind, title, line: state.why, gone: false };
  return { kind: t.kind, title, line: known?.line ?? "", ...(known?.state ? { pill: { text: known.state, done: known.done === true } } : {}), gone: false };
}

/**
 * What a card is called where it cannot be seen: "Task: Fix login, Doing, in Board". Without a state it says only what is stored on
 * the board, which is all that ever goes to the Agent or into a copy.
 */
export function thingName(t: Thing, state: ThingState = WAITING, most = TITLE_MAX): string {
  const row = THINGS[t.kind], face = thingFace(t, state), chars = [...face.title];
  const title = chars.length > most ? `${chars.slice(0, most).join("").trimEnd()}…` : face.title;
  const inApp = `in ${row.appName}`, said = face.line.startsWith(row.appName) ? face.line : face.line.charAt(0).toLowerCase() + face.line.slice(1);
  return `${row.word}: ${[title, ...(state.is === "gone" || state.is === "unread" ? [said] : [...(face.pill ? [face.pill.text] : []), inApp])].join(", ")}`;
}

/** Why a shared board is offered tasks only. */
export const SHARED_WHY = "Other people can open this board, so only tasks from its own Board can go on it. Notes, events and files stay on your own boards.";
