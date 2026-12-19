// Moving day's store: the move for the active workspace, kept on this device (`localStorage["mini.moving.v1." + workspace]`,
// counts, states and undo handles only), and the one box that really moves today: bookmarks from an exported file, through
// the Browser app's own import action (browser.bookmarks.import.v1, with a dry run first and an undo by batch id). The file
// is read here, has its embedded icons dropped to stay small, and is handed to the Browser, which parses it; it is never
// stored. Passwords and cookies are never read or kept here: those boxes wait for host readers (MOVING-BUILT.md).
import { signal } from "@preact/signals";
import { api } from "../api/client";
import { noteBookmarksMoved } from "./firstWeek";
import { activeWorkspaceId, appById } from "./store";
import {
  boxOf, finishBox, fromStored, newMove, NO_READERS, pressMoveIn, setCount, sourceOf, toStored, undoBox, unreadableFile, type BoxKind, type BoxResult, type Move, type Readers, type SourceId,
} from "./moving";

export const BROWSER_APP = "dev.mini.browser";
export const IMPORT_ACTION = "browser.bookmarks.import.v1";
export const UNDO_ACTION = "browser.bookmarks.import.undo.v1";
/** The largest bookmarks file handed to the Browser, once its embedded icons are dropped. */
export const MAX_FILE = 1_200_000;
/** The largest file read at all, icons included (they are most of a big export, and are dropped after reading). */
export const MAX_READ = 24_000_000;
const TOO_BIG = "That file is too big to move here. Use Import bookmarks in the Browser's Bookmarks page instead.";

const KEY = "mini.moving.v1.";
const local = typeof localStorage === "undefined" ? undefined : localStorage;

/** What this Mini can read now. No host reads another browser's profile yet, and Vault has no sealed box. */
export function currentReaders(): Readers {
  const app = appById.peek().get(BROWSER_APP);
  if (!app || app.enabled === false) return { ...NO_READERS, bookmarksWhy: "Needs the Browser app. Add it from the Library." };
  if (!app.manifest.actions?.some((a) => a.id === IMPORT_ACTION)) return { ...NO_READERS, bookmarksWhy: "Needs a newer Browser app. Update it from the Library." };
  return { ...NO_READERS, bookmarksFile: true };
}

interface Stored { current: SourceId; moves: Partial<Record<SourceId, unknown>> }

function readStored(ws: string): Stored {
  try {
    const raw = JSON.parse(local?.getItem(KEY + ws) ?? "null") as Partial<Stored> | null;
    if (raw && typeof raw === "object") return { current: sourceOf(raw.current as SourceId).id, moves: raw.moves && typeof raw.moves === "object" ? raw.moves : {} };
  } catch { /* unreadable: start fresh */ }
  return { current: "file", moves: {} };
}

/** The move on screen. */
export const move = signal<Move>(newMove("file"));
/** A box is waiting on the Browser (a dry run, a move or an undo). */
export const movingBusy = signal(false);

let stored: Stored = { current: "file", moves: {} };
let ws: string | null = null;
/** The file picked for the bookmarks box, held until the press and never stored. */
let pendingHtml: string | null = null;
let previewVisit: symbol | null = null;
let previewBusy: symbol | null = null;

function releasePreview(visit: symbol | null): void {
  if (!visit || previewBusy !== visit) return;
  previewBusy = null;
  movingBusy.value = false;
}

function persist(home: string, s: Stored) {
  try { local?.setItem(KEY + home, JSON.stringify(s)); } catch { /* full or blocked: the move still works this visit */ }
}

function save(m: Move) {
  move.value = m;
  stored = { current: m.source, moves: { ...stored.moves, [m.source]: toStored(m) } };
  persist(ws ?? "", stored);
}

/** A box put back to moving, for a result that arrives after the box was reloaded (a reload reads "moving" as packed). */
const asMoving = (m: Move, kind: BoxKind): Move => ({ ...m, boxes: m.boxes.map((b) => (b.kind === kind && b.state === "packed" ? { ...b, state: "moving" as const } : b)) });

/**
 * Put the result of a call where the call started. In that workspace it shows on screen; if the person has gone to another
 * workspace meanwhile it is written straight into the one it started in, so its undo is kept there and nothing leaks across.
 */
function landIn(home: string | null, fn: (m: Move) => Move, moving?: BoxKind): void {
  const prep = (m: Move) => (moving ? asMoving(m, moving) : m);
  if (ws === home) { save(fn(prep(move.peek()))); return; }
  const s = readStored(home ?? "");
  const readers = currentReaders();
  const next = fn(prep(fromStored(s.moves[s.current], readers) ?? newMove(s.current, readers)));
  persist(home ?? "", { current: next.source, moves: { ...s.moves, [next.source]: toStored(next) } });
}

/** A picked file is not kept between visits, so a packed bookmarks box that reads a file starts uncounted again. */
const forgetPicked = (m: Move): Move => (boxOf(m, "bookmarks")?.viaFile && boxOf(m, "bookmarks")?.state === "packed" && boxOf(m, "bookmarks")?.count !== null ? setCount(m, "bookmarks", null, "") : m);

function restore(id: SourceId): Move {
  return forgetPicked(fromStored(stored.moves[id], currentReaders()) ?? newMove(id, currentReaders()));
}

/** Load the move for the active workspace and return the cleanup for this visit’s file preview. */
export function openMoving(): () => void {
  const oldPreview = previewBusy;
  const visit = Symbol();
  previewVisit = visit;
  ws = activeWorkspaceId.peek();
  stored = readStored(ws);
  pendingHtml = null;
  move.value = restore(stored.current);
  releasePreview(oldPreview);
  return () => {
    if (previewVisit !== visit) return;
    previewVisit = null;
    pendingHtml = null;
    releasePreview(visit);
  };
}

/** Switch the old browser. Each source keeps its own boxes; nothing switches while a box is moving. */
export function chooseSource(id: SourceId): void {
  if (movingBusy.peek() || move.peek().source === id) return;
  pendingHtml = null;
  save(restore(id));
}

/** Change the move through a pure rule (toggle a box, pick a cookie site). */
export function updateMove(fn: (m: Move) => Move): void {
  const next = fn(move.peek());
  if (next !== move.peek()) save(next);
}

/** Drop the icons a bookmarks export embeds (Chrome and Firefox add one per bookmark), which are most of a big file. */
export const stripIcons = (html: string): string => html.replace(/\s(?:ICON|ICON_URI|LAST_CHARSET)\s*=\s*("[^"]*"|'[^']*')/gi, "");

/** The keys of a Chrome `Bookmarks` file or a Firefox backup that hold bookmarks; the rest (icons, tags, sync data) is dropped. */
const KEEP = new Set(["roots", "children", "root", "type", "name", "title", "url", "uri", "date_added", "dateAdded"]);
const slim = (v: unknown, depth: number): unknown => {
  if (Array.isArray(v)) return depth > 70 ? [] : v.map((x) => slim(x, depth + 1));
  if (typeof v !== "object" || v === null) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (!KEEP.has(k)) continue;
    // Chrome names its top folders (bookmark_bar, other, synced) as the keys of `roots`: keep every one of them.
    out[k] = k === "roots" && typeof x === "object" && x !== null && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).map(([name, node]) => [name, slim(node, depth + 2)]))
      : slim(x, depth + 1);
  }
  return out;
};
/**
 * Make a chosen file small enough to hand to the Browser. A JSON file (Chrome's `Bookmarks`, a Firefox backup) keeps only
 * its bookmark keys; an HTML export drops its embedded icons. JSON that cannot be read is passed on as it is.
 */
export function slimFile(text: string): string {
  if (/^\uFEFF?\s*\{/.test(text.slice(0, 16))) {
    try { return JSON.stringify(slim(JSON.parse(text.replace(/^\uFEFF/, "")), 0)); } catch { return text; }
  }
  return stripIcons(text);
}

type ImportOut = { recognized?: boolean; found?: unknown; removed?: number; foldersRemoved?: number; added?: number; duplicates?: number; overCap?: number; newFolders?: number; foldersAdded?: number; batch?: string | null };
const n = (k: number, w: string) => `${k.toLocaleString("en-US")} ${w}${k === 1 ? "" : "s"}`;

/** The preview line after a dry run. */
export function previewNote(o: ImportOut): string {
  if (!o.recognized) return "No bookmarks found in that file. Choose the bookmarks file your old browser exported.";
  const added = o.added ?? 0;
  if (!added) return (o.duplicates ?? 0) ? "Every bookmark in that file is already here." : "No new bookmarks in that file.";
  const bits = [`${n(added, "new bookmark")}`];
  if (o.newFolders) bits.push(`${n(o.newFolders, "new folder")}`);
  if (o.duplicates) bits.push(`${o.duplicates.toLocaleString("en-US")} already here`);
  let s = bits.join(", ");
  if (o.overCap) s += `. ${o.overCap.toLocaleString("en-US")} more are over the limit and stay behind`;
  return `${s}. Nothing has moved yet.`;
}

async function invoke(action: string, input: Record<string, unknown>): Promise<{ ok: true; out: ImportOut } | { ok: false; note: string; pending?: true }> {
  try {
    const r = await api.invoke({ action, input });
    if (r.status === "ok") return { ok: true, out: (r.output ?? {}) as ImportOut };
    if (r.status === "pending") return { ok: false, note: "The Browser is waiting for your approval in Requests.", pending: true };
    return { ok: false, note: r.error?.message || "The Browser said no." };
  } catch (e) {
    return { ok: false, note: e instanceof Error && e.message ? `Couldn't reach the Browser: ${e.message}` : "Couldn't reach the Browser." };
  }
}

/** The person picked a bookmarks file: read it here, ask the Browser what would move, and count the box. Nothing moves. */
export async function pickBookmarksFile(file: File): Promise<void> {
  const visit = previewVisit;
  if (!visit || movingBusy.peek()) return;
  const m = move.peek();
  const b = boxOf(m, "bookmarks");
  if (!b || b.state !== "packed" || !b.available) return;
  const home = ws;
  // The same workspace can be reopened while a read or dry run waits. Drop results from the previous visit.
  const here = () => previewVisit === visit && activeWorkspaceId.peek() === home;
  previewBusy = visit;
  movingBusy.value = true;
  try {
    // Size is checked before the file is read, so a huge file is never loaded into memory.
    if (file.size > MAX_READ) { pendingHtml = null; save(setCount(move.peek(), "bookmarks", null, TOO_BIG)); return; }
    const bad = unreadableFile(await file.slice(0, 8).text().catch(() => ""));
    if (!here()) return;
    if (bad) { pendingHtml = null; save(setCount(move.peek(), "bookmarks", null, bad)); return; }
    let html: string;
    try { html = slimFile(await file.text()); } catch { if (here()) save(setCount(move.peek(), "bookmarks", null, "Couldn't read that file.")); return; }
    if (!here()) return;
    if (html.length > MAX_FILE) { pendingHtml = null; save(setCount(move.peek(), "bookmarks", null, TOO_BIG)); return; }
    const r = await invoke(IMPORT_ACTION, { html, dryRun: true, source: sourceOf(m.source).name });
    if (!here()) return;
    if (!r.ok) { pendingHtml = null; save(setCount(move.peek(), "bookmarks", null, r.note)); return; }
    const added = r.out.recognized ? (r.out.added ?? 0) : null;
    pendingHtml = added ? html : null;
    save(setCount(move.peek(), "bookmarks", added, previewNote(r.out)));
  } finally {
    releasePreview(visit);
  }
}

/** The press: start every chosen box moving, then move the ones that can move today. */
export async function moveIn(): Promise<void> {
  if (movingBusy.peek()) return;
  const started = pressMoveIn(move.peek());
  if (started === move.peek()) return;
  save(started);
  const home = ws;
  const html = pendingHtml;
  movingBusy.value = true;
  try {
    for (const b of started.boxes.filter((x) => x.state === "moving")) {
      // Every result lands in the workspace the press was made in, even if the person has moved on to another.
      const land = (r: BoxResult, clearCount = false) => landIn(home, (m) => {
        const next = finishBox(m, b.kind, r);
        return clearCount ? setCount(next, b.kind, null) : next;
      }, b.kind);
      if (b.kind === "bookmarks" && b.viaFile && html) {
        const r = await invoke(IMPORT_ACTION, { html, source: sourceOf(started.source).name });
        if (!r.ok) {
          // A retired preview cannot be retried. Drop its count before saving the actual move outcome.
          const clearCount = r.pending || ws !== home || pendingHtml === null;
          if (r.pending && ws === home) pendingHtml = null;
          land({ ok: false, note: r.pending ? "The Browser sent this move to Requests for approval. If it moves after approval, Mini can't offer an undo. Choose the file again to check." : r.note }, clearCount);
          continue;
        }
        const added = r.out.added ?? 0;
        if (!added) { land({ ok: false, note: previewNote({ ...r.out, recognized: true }) }); continue; }
        if (ws === home) pendingHtml = null;
        const into = r.out.foldersAdded ? ` into ${n(r.out.foldersAdded, "new folder")}` : "";
        land({ ok: true, count: added, ...(r.out.batch ? { batch: r.out.batch } : {}), note: `Moved ${n(added, "bookmark")}${into}. They are in the Browser's Bookmarks page.` });
        noteBookmarksMoved();
        continue;
      }
      // Nothing else can move from the shell today: a box with no mover goes back to packed with the reason.
      land({ ok: false, note: b.kind === "bookmarks" ? "Choose the file again: Mini doesn't keep it between visits." : `${b.label} can't move yet.` });
    }
  } finally {
    movingBusy.value = false;
  }
}

const NO_UNDO = "Undo isn't available for this move any more. The bookmarks are still in the Browser's Bookmarks page: remove them there if you don't want them.";
const withNote = (m: Move, kind: BoxKind, note: string): Move => ({ ...m, boxes: m.boxes.map((x) => (x.kind === kind ? { ...x, note } : x)) });
const dropBatch = (m: Move, kind: BoxKind): Move => ({ ...m, boxes: m.boxes.map((x) => { if (x.kind !== kind) return x; const { batch: _b, ...rest } = x; return rest; }) });

/** Undo a box that moved, or pack a box that was left behind. */
export async function undoMoved(kind: BoxKind): Promise<void> {
  if (movingBusy.peek()) return;
  const b = boxOf(move.peek(), kind);
  if (!b) return;
  if (b.state === "left") { save(undoBox(move.peek(), kind)); return; }
  if (b.state !== "unpacked" && b.state !== "sealed") return;
  if (kind !== "bookmarks") { save(undoBox(move.peek(), kind)); return; }
  if (!b.batch) { save(withNote(move.peek(), kind, NO_UNDO)); return; }
  const home = ws;
  const batch = b.batch;
  movingBusy.value = true;
  try {
    const r = await invoke(UNDO_ACTION, { batch });
    if (!r.ok) { landIn(home, (m) => withNote(m, kind, r.note)); return; }
    // The Browser no longer has this move's record (it keeps the latest twenty): the bookmarks were not taken back.
    if (r.out.found === false) { landIn(home, (m) => withNote(dropBatch(m, kind), kind, NO_UNDO)); return; }
    const note = `Took back ${n(r.out.removed ?? 0, "bookmark")}. Choose the file again to move them.`;
    if (ws === home) pendingHtml = null;
    landIn(home, (m) => setCount(undoBox(m, kind, note), kind, null));
  } finally {
    movingBusy.value = false;
  }
}

/** Test hook. */
export function __resetMovingForTests(): void {
  previewVisit = null; previewBusy = null; ws = null; stored = { current: "file", moves: {} }; pendingHtml = null; movingBusy.value = false; move.value = newMove("file");
}
