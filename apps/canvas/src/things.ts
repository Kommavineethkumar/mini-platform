// Things of other apps on a board (docs/design/canvas-things.md): a task, a note, an event or a file as a live card, and anything else
// an app lists in Mini's sidebar (a chat, a board, a folder) as a card that only opens it. A record of an app the team made in Builder
// is a live card too, on a shared board as well: it is the workspace's own. The shape is an ordinary rectangle with one
// more field, `thing`: which thing it is, and its title as it was when it was put there. The shape's `text` holds the same title, so
// an older build draws a plain box with it.
//
// How the thing is now is never written to the board: thingReads.ts asks its app, useThings.tsx keeps the answer in memory and
// thingDraw.ts draws it. This file is the rest, and pure: the field and its strict reader, one table of the kinds, what may go on a
// board other people can open, and the words for each state.
// The one file, not the kit: the worker reads this module too (timelineDates.ts), and it can load no screen code.
import { sentAppIcon, sentAppName } from "@mini/kit/src/sentIn";
import { parseSource } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { appWords } from "@mini/types/itemDiscussion";
import { isAppId } from "@mini/types/pageDrop";
import type { RecordCard } from "@mini/types/recordCard";
import { recordOfKey } from "@mini/types/recordLinks";
import type { CopiedShapes } from "./boardClipboard";
import type { SetupRow, WorkRow } from "@mini/types/agentWork";
import { between } from "./fractional";
import { isBox, isOutlined, type BoxShape, type DocOp, type Rect, type Shape, type ShapeId } from "./model";
import type { TaskMoves } from "./taskMove";
import type { InsideWords } from "./thingInside";

/** The workspace and project a thing was in when it was put on the board: the same id in another one is another thing, or none. */
export interface ThingPlace { workspace: string; project?: string }
interface Titled { title: string; /** Absent: the board's own place. */ place?: ThingPlace }
export interface TaskThing extends Titled { kind: "task"; id: string }
export interface NoteThing extends Titled { kind: "note"; id: string }
/** One time of an event: a repeating one has the same id on each of its days. */
export interface EventThing extends Titled { kind: "event"; id: string; /** `YYYY-MM-DD`, local. */ day: string }
export interface FileThing extends Titled { kind: "file"; path: string }
/** The parts of a chat's work that can stand on a card of their own (workCards.ts). */
export const WORK_PARTS = ["ask", "targets", "watch", "choices", "found", "fill", "time", "result"] as const;
export type WorkPart = (typeof WORK_PARTS)[number];
/** The Agent's work in one of its chats, or one part of it. */
export interface WorkThing extends Titled { kind: "work"; /** The chat. */ id: string; part?: WorkPart }
/** One of the Agent's setups, or what it learned. */
export interface SetupThing extends Titled { kind: "setup"; id: string; part?: "learned" }
/** An app draft in Builder (personal boards only). */
export interface AppThing extends Titled { kind: "app"; id: string }
/** A personal session in Creative (personal boards only). */
export interface SessionThing extends Titled { kind: "session"; id: string }
/** A record that an app made in Builder shares with the workspace: that app, the record's key there, and what the app was called. */
export interface RecordThing extends Titled { kind: "record"; app: string; key: string; from?: string }
/** The kinds that are read again to say how they are now (thingReads.ts). */
export type LiveThing = TaskThing | NoteThing | EventThing | FileThing | WorkThing | SetupThing | AppThing | SessionThing | RecordThing;
export type ThingKind = LiveThing["kind"];
/** Anything else an app lists: a card with its title and its app that opens it. Nothing is asked about it. */
export interface ItemThing extends Titled {
  kind: "item"; /** The app's id. */ app: string;
  /** Its row's id in that app; with `shared`, the key the app gives a team's shared item (CONTRACT § 5, "Shared items"). */
  id: string; shared?: true;
}
export type Thing = LiveThing | ItemThing;
export const isLive = (t: Thing): t is LiveThing => t.kind !== "item";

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

const AGENT = "dev.mini.agent";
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
  /** Where the picker has more than one kind of an app: which of its things these are. */
  many?: string;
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

/** Every live kind there is. Another kind is a row here and a reader in thingReads.ts; a build without the row draws the plain box. */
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
  // A chat of the person's own, so never on a board other people can open.
  work: {
    word: "Chat", app: AGENT, appName: "Agent", icon: "agent", shared: false,
    read: (raw) => { const id = byId(raw), part = WORK_PARTS.find((p) => p === raw.part); return id && (raw.part === undefined || part) ? { ...id, ...(part ? { part } : {}) } : null; },
    ref: (t) => `${t.part ?? ""}:${t.id}`, open: (t) => main(AGENT, { conversationId: t.id }), gone: "No longer in the Agent", many: "Agent: chats",
  },
  setup: {
    word: "Setup", app: AGENT, appName: "Agent", icon: "sliders", shared: false,
    read: (raw) => { const id = byId(raw); return id && (raw.part === undefined || raw.part === "learned") ? { ...id, ...(raw.part ? { part: "learned" as const } : {}) } : null; },
    ref: (t) => `${t.part ?? ""}:${t.id}`, open: () => main(AGENT, {}), gone: "No longer in the Agent", many: "Agent: setups",
  },
  // Personal Builder drafts and Creative sessions stay on personal boards only.
  app: {
    word: "App", app: "dev.mini.builder", appName: "Builder", icon: "puzzle", shared: false,
    read: byId, ref: (t) => t.id, open: (t) => main("dev.mini.builder", { project: t.id }), gone: "No longer in Builder",
  },
  session: {
    word: "Session", app: "dev.mini.creative", appName: "Creative", icon: "users", shared: false,
    read: byId, ref: (t) => t.id, open: (t) => main("dev.mini.creative", { session: t.id }), gone: "No longer in Creative",
  },
  // Which app it is in differs from one record to the next, so `rowOf` says that. The workspace's own, so a shared board may have it.
  record: {
    word: "Record", app: "", appName: "This record", icon: "grid", shared: true,
    read: (raw) => (isAppId(raw.app) && line(raw.key, ID_MAX) && recordOfKey(raw.key) ? { app: raw.app, key: raw.key, ...(line(raw.from, 60) ? { from: raw.from } : {}) } : null),
    ref: (t) => JSON.stringify([t.app, t.key]), open: (t) => main(t.app, { sharedItem: t.key }), gone: "No longer in the app", many: "From apps your team made",
  },
};
export const THING_KINDS = Object.keys(THINGS) as readonly ThingKind[];

/** What an app calls the things it lists, and the params its first view opens one with, by the id of its row; null: only the app opens. */
interface AppRows { word: string; icon?: string; params(id: string): { word?: string; icon?: string; params: Record<string, unknown> } | null }
const after = (id: string, prefix: string): string | null => (id.startsWith(prefix) && id.length > prefix.length ? id.slice(prefix.length) : null);
const named = (word: string, param: string, prefix = ""): AppRows => ({ word, params: (id) => { const of = after(id, prefix); return of ? { params: { [param]: of } } : null; } });
/**
 * The rows of Mini's own apps that are no live kind, by how each app writes and reads them (`thingRows.test.ts` holds them to the apps'
 * own code). An app that is not here, or a row it does not know, opens the app.
 */
const APP_ROWS: Readonly<Record<string, AppRows>> = {
  "dev.mini.builder": named("App", "project", "app:"),
  // The place's own board is named by its scope, and is the one Canvas opens with no board asked for.
  "dev.mini.canvas": { word: "Board", params: (id) => ({ params: id.startsWith("canvas.") ? { board: id } : {} }) },
  "dev.mini.creative": named("Session", "session"),
  "dev.mini.files": { word: "Folder", params: (id) => { const path = after(id, "open:")?.replace(/\/+$/, ""); return path && isPath(path) ? { params: { folder: path } } : null; } },
  "dev.mini.moldable": { word: "Page", icon: "code", params: (id) => {
    const page = after(id, "page:"), file = after(id, "file:");
    return page ? { params: { page } } : file ? { word: "File", params: { file } } : id === "play" ? { word: "Playground", params: { play: true } } : null;
  } },
  "dev.mini.recipes": { word: "Recipe", params: (id) => { const recipeId = after(id, "recipe:"), draft = after(id, "draft:"); return recipeId ? { params: { recipeId } } : draft ? { word: "Draft", params: { draft } } : null; } },
  "dev.mini.terminal": named("Session", "sessionId"),
};
const rowIn = (t: ItemThing) => {
  const rows = Object.hasOwn(APP_ROWS, t.app) ? APP_ROWS[t.app] : undefined, live = THING_KINDS.find((k) => THINGS[k].app === t.app);
  return { word: rows?.word ?? (live ? THINGS[live].word : "Item"), icon: rows?.icon, ...(t.shared ? null : rows?.params(t.id)) };
};
/** What the app of a record is called: as it was when the card was made, else by its id. */
export const recordApp = (t: RecordThing): string => t.from ?? appWords(t.app);
/** Any kind's row, for one thing: an item's is made from the app it is in. */
function rowOf(t: Thing): KindRow<Thing> {
  if (t.kind === "record") { const appName = recordApp(t); return { ...(THINGS.record as unknown as KindRow<Thing>), app: t.app, appName, gone: `No longer in ${appName}` }; }
  if (isLive(t)) return THINGS[t.kind] as unknown as KindRow<Thing>;
  const { word, icon, params } = { params: undefined, ...rowIn(t) }, appName = sentAppName(t.app) ?? appWords(t.app);
  return {
    word, app: t.app, appName, icon: icon ?? (sentAppName(t.app) ? sentAppIcon(t.app) : "grid"), shared: false, read: () => null, ref: () => JSON.stringify([t.app, t.id, t.shared === true]),
    open: () => main(t.app, t.shared ? { sharedItem: t.id } : params ?? {}), gone: `No longer in ${appName}`,
  };
}
/** What a thing is called and the app it is in, as people see them, and that app's id. */
export const thingWords = (t: Thing): Pick<KindRow<Thing>, "word" | "app" | "appName"> => rowOf(t);
const readItem = (raw: Record<string, unknown>): Pick<ItemThing, "app" | "id" | "shared"> | null =>
  (isAppId(raw.app) && line(raw.id, ID_MAX) && (raw.shared === undefined || raw.shared === true) ? { app: raw.app, id: raw.id, ...(raw.shared ? { shared: true as const } : {}) } : null);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A thing as it was stored, or null: a kind this build does not know, or any field that does not read. Unknown keys are left out. */
export function readThing(given: unknown): Thing | null {
  // A chat, Builder app, or Creative session was a card that only opened it, before live status cards existed.
  let raw = given;
  if (isObj(given) && given.kind === "item" && given.shared === undefined) {
    if (given.app === AGENT) raw = { ...given, kind: "work" };
    else if (given.app === THINGS.session.app) raw = { ...given, kind: "session" };
    else if (given.app === THINGS.app.app && typeof given.id === "string") {
      const appId = after(given.id, "app:");
      if (appId) raw = { ...given, kind: "app", id: appId };
    }
  }
  // So was a record of an app the team made.
  if (isObj(given) && given.kind === "item" && given.shared === true && recordOfKey(given.id)) raw = { ...given, kind: "record", key: given.id };
  if (!isObj(raw) || typeof raw.kind !== "string" || (raw.kind !== "item" && !Object.hasOwn(THINGS, raw.kind)) || !line(raw.title, TITLE_MAX)) return null;
  const own = raw.kind === "item" ? readItem(raw) : THINGS[raw.kind as ThingKind].read(raw), { place } = raw;
  if (!own || (place !== undefined && !(isObj(place) && line(place.workspace, ID_MAX) && (place.project === undefined || line(place.project, ID_MAX))))) return null;
  const at = place as ThingPlace | undefined;
  return { kind: raw.kind, title: raw.title, ...own, ...(at ? { place: { workspace: at.workspace, ...(at.project ? { project: at.project } : {}) } } : {}) } as Thing;
}

/** A row of Mini's sidebar, or a thing of a project, in the words both have for it. */
export interface RowLike { appId: string; id: string; kind: string; title: string; /** A page's address: such a row is a link card, not a thing. */ url?: string }
/** Rows that only repeat something else: a run is its chat's, and these stand for a link, a shell Mini found, or a tab that was closed. */
const REPEATS = /^(?:found|pty|closed|run):/;
/**
 * The card a row becomes, for a row of any app: a live kind where its id names one, else an item that opens it, or the app when that
 * is all another app may open. Null for a row that is no thing: a Browser tab (linkCards.ts makes its card), a run, one that repeats
 * another. What it gives has no `place`: whoever puts it down says where it is from.
 */
export function thingOfRow({ appId, id, kind, title, url }: RowLike): Thing | null {
  if (url !== undefined || kind === "tab" || kind === "run" || REPEATS.test(id)) return null;
  const words = oneTitle(title), open = after(id, "open:"), appRow = after(id, "app:"), file = (path: string | null) => (isPath(path) && !path.endsWith("/") ? readThing({ kind: "file", path, title: words }) : null);
  const live = appId === THINGS.task.app ? readThing({ kind: "task", id: open ?? id, title: words })
    // "All notes", the last row, is no note.
    : appId === THINGS.note.app && id !== "all-notes" ? readThing({ kind: "note", id, title: words })
    : appId === THINGS.file.app || appId === "dev.mini.tables" ? file(open)
    : appId === "dev.mini.reader" ? file(open ?? id)
    : appId === "dev.mini.editor" ? file(id)
    : appId === AGENT ? readThing({ kind: "work", id, title: words })
    : appId === THINGS.app.app && appRow ? readThing({ kind: "app", id: appRow, title: words })
    : appId === THINGS.session.app ? readThing({ kind: "session", id, title: words }) : null;
  return live ?? readThing({ kind: "item", app: appId, id, title: words });
}

const seen = new WeakMap<object, Thing | null>();
/** The thing a shape is a card of, or null. On a board other people can open (`shared`) only a kind that may be there counts. */
export function thingOf(s: Shape | undefined, shared: boolean): Thing | null {
  if (!isOutlined(s) || !isObj(s.thing)) return null;
  let t = seen.get(s.thing);
  if (t === undefined) { t = readThing(s.thing); seen.set(s.thing, t); }
  return t && (!shared || rowOf(t).shared) ? t : null;
}
/** The same thing twice on a board is read once. */
export const thingKey = (t: Thing): string => JSON.stringify([t.kind, rowOf(t).ref(t), t.place?.workspace ?? "", t.place?.project ?? ""]);
export const openThing = (t: Thing, offered: Offered): ThingView => rowOf(t).open(t, offered);
/** The app it opens in, by name: its own, or Tables or Reader for a file they read. Null for such a file while it is not known what is installed. */
export const opensIn = (t: Thing, offered: Offered): string | null =>
  t.kind !== "file" ? rowOf(t).appName : !offered && openerFor(t.path) ? null : opener(t.path, offered)?.name ?? THINGS.file.appName;
/** The thing's icon in the kit: its app's, and for a file one by its ending: a table, a PDF, a picture or a plain file. */
export const thingIcon = (t: Thing): string => (t.kind !== "file" ? rowOf(t).icon : openerFor(t.path)?.icon ?? (PICTURE.test(t.path) ? "image" : THINGS.file.icon));

// ------------------------------------------------------------------ where a thing may be

/** The place of a board other people can open; null for the person's own boards, which take every kind. */
export const sharedPlace = (scope: CollabScope | undefined): ThingPlace | null =>
  !scope || scope.kind === "personal" ? null : { workspace: scope.workspaceId, ...(scope.projectId ? { project: scope.projectId } : {}) };
export type Where = "here" | "project" | "workspace";
const bare = (id: string): string => id.slice(id.lastIndexOf("/") + 1);
/** Whether a thing is from this place, or from another project or workspace. One that does not say is from here. A record is all of its workspace's. */
export const whereFrom = (t: Thing, here: ThingPlace): Where =>
  t.kind === "record" ? (!t.place || bare(t.place.workspace) === bare(here.workspace) ? "here" : "workspace") : !t.place || (t.place.workspace === here.workspace && t.place.project === here.project) ? "here" : t.place.workspace === here.workspace ? "project" : "workspace";

/**
 * The ops as they may be written: a `thing` that does not read is taken off, and so is, on a board other people can open (`shared`,
 * its place), one that is about this device or from another place's Board. What is left is a plain box with its words. The same list
 * comes back when there was nothing to change.
 */
export function splitThings(ops: DocOp[], shared: ThingPlace | null): DocOp[] {
  const stays = (raw: unknown): boolean => { const t = readThing(raw); return !!t && (!shared || (rowOf(t).shared && whereFrom(t, shared) === "here")); };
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
  const lost = !shared ? [] : [...shapes].flatMap((s) => { const t = thingOf(s, false); return t && !(rowOf(t).shared && whereFrom(t, shared) === "here") ? [t] : []; });
  if (!lost.length) return null;
  const why = lost.some((t) => !rowOf(t).shared) ? "Only tasks and records from your team's apps can stay live on a shared board"
    : lost.some((t) => t.kind !== "record") ? "Only tasks from this board's own Board can stay live here" : "Only records from this workspace can stay live here";
  return `${why}, so ${lost.length === 1 ? "this was added as a plain box" : "these were added as plain boxes"}.`;
}

/**
 * A thing as it is kept on a board. Everyone who can open a project's board sees the words that are kept on it, and somebody may be in the
 * project and not in the workspace, so there a record is kept by its app alone, and its card says the rest to whoever may read it.
 */
export const keptOn = (t: Thing, shared: ThingPlace | null): Thing => (t.kind === "record" && shared?.project ? { ...t, title: oneTitle(`A record in ${recordApp(t)}`) } : t);

/** The size of a new card, and the space between several: the button under one fits in it. */
export const THING_CARD = { w: 240, h: 112, apart: 32 } as const;
/** A file whose picture Files reads for another app (`files.picture.read.v1`): SVG, AVIF and BMP it does not. */
export const isPicture = (t: Thing): boolean => t.kind === "file" && /\.(png|jpe?g|gif|webp)$/i.test(t.path);
/** The size a card starts at. A picture is two rows of cards high, so it stands in the rows the others are in. */
export const startSize = (t: Thing): { w: number; h: number } => ({ w: THING_CARD.w, h: isPicture(t) || t.kind === "setup" || (t.kind === "work" && t.part && t.part !== "time") ? THING_CARD.h * 2 + THING_CARD.apart : THING_CARD.h });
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
  /** Those words while what is inside shows too, where it says some of them already. */
  brief?: string;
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
  /** It waits for the person: its pill stands out. */
  calls?: true;
  /** The Agent's work or setup behind the card, and what a large card says of it: both came with the answer, so nothing more is asked (workCards.ts). */
  work?: WorkRow; setup?: SetupRow; inside?: InsideWords;
  /** The record behind the card, as Mini reads it for this person (recordMove.ts). */
  record?: RecordCard;
}
/**
 * `waiting`: not asked yet, or the answer is on its way. `gone`: its app answered and it is certainly not there. `unread`: anything
 * else, with why in words, and `off` when its app is not here to open it either. `shut`: it is not this person's to read any more, so what was
 * known of it goes too. `was` is what was known before.
 */
export type ThingState = { is: "waiting" } | KnownThing | { is: "gone"; was?: KnownThing } | { is: "unread"; why: string; off?: true; shut?: true; was?: KnownThing };
export const WAITING: ThingState = { is: "waiting" };
export const cannotRead = (kind: ThingKind): ThingState => ({ is: "unread", why: `${THINGS[kind].appName} can't be read now` });
/** Mini lists only the actions of apps that are on, so an app that is off and one that is not there look the same. */
export const notOffered = (kind: ThingKind): ThingState => ({ is: "unread", why: `${THINGS[kind].appName} is off or not installed`, off: true });
export const fromElsewhere = (where: Where): ThingState => ({ is: "unread", why: `From another ${where === "project" ? "project" : "workspace"}` });

/** What came of a new look, beside what was known: an answer that did not come keeps the last one. */
export const nextState = (was: ThingState | undefined, now: ThingState): ThingState => {
  if (now.is === "unread" && now.shut) return now;
  const known = was?.is === "known" ? was : was?.is === "unread" || was?.is === "gone" ? was.was : undefined;
  return (now.is === "unread" || now.is === "gone") && known ? { ...now, was: now.was ?? known } : now;
};

/** What a card shows: its title, the muted words under it, and at its foot the app it opens in with its icon, and a pill or when it was edited. */
export interface ThingFace { title: string; line: string; /** What `line` starts with that is late. */ late?: string; icon: string; app: string; pill?: { text: string; done: boolean; calls?: boolean }; when?: string; gone: boolean; /** The pill is there from further away too. */ far?: true }
export function thingFace(t: Thing, state: ThingState = WAITING, offered: Offered = null): ThingFace {
  const known = state.is === "known" ? state : state.is === "waiting" ? undefined : state.was, base = { title: known?.title || t.title, icon: thingIcon(t), app: opensIn(t, offered) ?? rowOf(t).word };
  // Nothing is asked about an item, so its muted words say what it is.
  if (!isLive(t)) return { ...base, line: rowOf(t).word, gone: false };
  // What is gone, or whose app is off, opens nowhere else: the foot names the app the words are about.
  if (state.is === "gone") return { ...base, app: rowOf(t).appName, line: rowOf(t).gone, gone: true };
  if (state.is === "unread") return { ...base, ...(state.off ? { app: rowOf(t).appName } : {}), line: state.why, gone: false };
  return {
    ...base, line: known?.line ?? "", ...(known?.late ? { late: known.late } : {}),
    ...(known?.state ? { pill: { text: known.state, done: known.done === true, ...(known.calls ? { calls: true } : {}) } } : {}), ...(known?.when ? { when: known.when } : {}), gone: false, ...(known?.work ? { far: true as const } : {}),
  };
}

/**
 * What a card is called where it cannot be seen: "Task: Fix login, Doing, in Board". Without a state it says only what is stored on
 * the board, which is all that ever goes to the Agent or into a copy.
 */
export function thingName(t: Thing, state: ThingState = WAITING, most = TITLE_MAX): string {
  const row = rowOf(t), face = isLive(t) ? thingFace(t, state) : { ...thingFace(t), line: "" }, chars = [...face.title];
  const title = chars.length > most ? `${chars.slice(0, most).join("").trimEnd()}…` : face.title;
  const small = (s: string) => s.charAt(0).toLowerCase() + s.slice(1), inApp = `in ${row.appName}`, said = face.line.startsWith(row.appName) ? face.line : small(face.line);
  const word = (state.is === "known" && state.record?.kind) || row.word;
  return `${word}: ${[title, ...(state.is === "gone" || state.is === "unread" ? [said] : [...(face.pill ? [face.pill.text] : []), ...(face.late ? [small(face.late)] : []), ...(face.when ? [small(face.when)] : []), inApp])].join(", ")}`;
}

/** Why a shared board is offered these only. */
export const SHARED_WHY = "Other people can open this board, so only tasks from its own Board and records from your team's apps can go on it. Notes, events and files stay on your own boards.";
