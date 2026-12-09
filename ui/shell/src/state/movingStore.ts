// Moving day's store: the move for the active workspace, kept on this device (`localStorage["mini.moving.v1." + workspace]`,
// counts, states and undo handles only), and the one box that really moves today: bookmarks from an exported file, through
// the Browser app's own import action (browser.bookmarks.import.v1, with a dry run first and an undo by batch id). The file
// is read here, has its embedded icons dropped to stay small, and is handed to the Browser, which parses it; it is never
// stored. Passwords and cookies are never read or kept here: those boxes wait for host readers (MOVING-BUILT.md).
import { signal } from "@preact/signals";
import { api } from "../api/client";
import { activeWorkspaceId, appById } from "./store";
import {
  boxOf, finishBox, fromStored, newMove, NO_READERS, pressMoveIn, setCount, sourceOf, toStored, undoBox, type BoxKind, type Move, type Readers, type SourceId,
} from "./moving";

export const BROWSER_APP = "dev.mini.browser";
export const IMPORT_ACTION = "browser.bookmarks.import.v1";
export const UNDO_ACTION = "browser.bookmarks.import.undo.v1";
/** The largest bookmarks file handed to the Browser, once its embedded icons are dropped. */
export const MAX_FILE = 1_200_000;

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

function save(m: Move) {
  move.value = m;
  stored = { current: m.source, moves: { ...stored.moves, [m.source]: toStored(m) } };
  try { local?.setItem(KEY + (ws ?? ""), JSON.stringify(stored)); } catch { /* full or blocked: the move still works this visit */ }
}

/** A picked file is not kept between visits, so a packed bookmarks box from a file starts uncounted again. */
const forgetPicked = (m: Move): Move => (m.source === "file" && boxOf(m, "bookmarks")?.state === "packed" && boxOf(m, "bookmarks")?.count !== null ? setCount(m, "bookmarks", null, "") : m);

function restore(id: SourceId): Move {
  return forgetPicked(fromStored(stored.moves[id], currentReaders()) ?? newMove(id, currentReaders()));
}

/** Load the move for the active workspace, against what Mini can read now. Call when the page opens. */
export function openMoving(): void {
  ws = activeWorkspaceId.peek();
  stored = readStored(ws);
  pendingHtml = null;
  move.value = restore(stored.current);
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

type ImportOut = { recognized?: boolean; found?: unknown; removed?: number; foldersRemoved?: number; added?: number; duplicates?: number; overCap?: number; newFolders?: number; foldersAdded?: number; batch?: string | null };
const n = (k: number, w: string) => `${k.toLocaleString("en-US")} ${w}${k === 1 ? "" : "s"}`;

/** The preview line after a dry run. */
export function previewNote(o: ImportOut): string {
  if (!o.recognized) return "No bookmarks found in that file. Choose the HTML file your old browser exported.";
  const added = o.added ?? 0;
  if (!added) return (o.duplicates ?? 0) ? "Every bookmark in that file is already here." : "No new bookmarks in that file.";
  const bits = [`${n(added, "new bookmark")}`];
  if (o.newFolders) bits.push(`${n(o.newFolders, "new folder")}`);
  if (o.duplicates) bits.push(`${o.duplicates.toLocaleString("en-US")} already here`);
  let s = bits.join(", ");
  if (o.overCap) s += `. ${o.overCap.toLocaleString("en-US")} more are over the limit and stay behind`;
  return `${s}. Nothing has moved yet.`;
}

async function invoke(action: string, input: Record<string, unknown>): Promise<{ ok: true; out: ImportOut } | { ok: false; note: string }> {
  try {
    const r = await api.invoke({ action, input });
    if (r.status === "ok") return { ok: true, out: (r.output ?? {}) as ImportOut };
    if (r.status === "pending") return { ok: false, note: "The Browser is waiting for your approval in Requests." };
    return { ok: false, note: r.error?.message || "The Browser said no." };
  } catch (e) {
    return { ok: false, note: e instanceof Error && e.message ? `Couldn't reach the Browser: ${e.message}` : "Couldn't reach the Browser." };
  }
}

/** The person picked a bookmarks file: read it here, ask the Browser what would move, and count the box. Nothing moves. */
export async function pickBookmarksFile(file: File): Promise<void> {
  if (movingBusy.peek()) return;
  const m = move.peek();
  const b = boxOf(m, "bookmarks");
  if (!b || b.state !== "packed" || !b.available) return;
  movingBusy.value = true;
  try {
    let html: string;
    try { html = stripIcons(await file.text()); } catch { save(setCount(move.peek(), "bookmarks", null, "Couldn't read that file.")); return; }
    if (html.length > MAX_FILE) { pendingHtml = null; save(setCount(move.peek(), "bookmarks", null, "That file is too big to move here. Use Import bookmarks in the Browser's Bookmarks page instead.")); return; }
    const r = await invoke(IMPORT_ACTION, { html, dryRun: true, source: sourceOf(m.source).name });
    if (!r.ok) { pendingHtml = null; save(setCount(move.peek(), "bookmarks", null, r.note)); return; }
    const added = r.out.recognized ? (r.out.added ?? 0) : null;
    pendingHtml = added ? html : null;
    save(setCount(move.peek(), "bookmarks", added, previewNote(r.out)));
  } finally {
    movingBusy.value = false;
  }
}

/** The press: start every chosen box moving, then move the ones that can move today. */
export async function moveIn(): Promise<void> {
  if (movingBusy.peek()) return;
  const started = pressMoveIn(move.peek());
  if (started === move.peek()) return;
  save(started);
  movingBusy.value = true;
  try {
    for (const b of started.boxes.filter((x) => x.state === "moving")) {
      if (b.kind === "bookmarks" && started.source === "file" && pendingHtml) {
        const r = await invoke(IMPORT_ACTION, { html: pendingHtml, source: sourceOf(started.source).name });
        if (!r.ok) { save(finishBox(move.peek(), "bookmarks", { ok: false, note: r.note })); continue; }
        const added = r.out.added ?? 0;
        if (!added) { save(finishBox(move.peek(), "bookmarks", { ok: false, note: previewNote({ ...r.out, recognized: true }) })); continue; }
        pendingHtml = null;
        const into = r.out.foldersAdded ? ` into ${n(r.out.foldersAdded, "new folder")}` : "";
        save(finishBox(move.peek(), "bookmarks", { ok: true, count: added, ...(r.out.batch ? { batch: r.out.batch } : {}), note: `Moved ${n(added, "bookmark")}${into}. They are in the Browser's Bookmarks page.` }));
        continue;
      }
      // Nothing else can move from the shell today: a box with no mover goes back to packed with the reason.
      save(finishBox(move.peek(), b.kind, { ok: false, note: b.kind === "bookmarks" ? "Choose the file again: Mini doesn't keep it between visits." : `${b.label} can't move yet.` }));
    }
  } finally {
    movingBusy.value = false;
  }
}

/** Undo a box that moved, or pack a box that was left behind. */
export async function undoMoved(kind: BoxKind): Promise<void> {
  if (movingBusy.peek()) return;
  const b = boxOf(move.peek(), kind);
  if (!b) return;
  if (b.state === "left") { save(undoBox(move.peek(), kind)); return; }
  if (b.state !== "unpacked" && b.state !== "sealed") return;
  if (kind !== "bookmarks" || !b.batch) { save(undoBox(move.peek(), kind)); return; }
  movingBusy.value = true;
  try {
    const r = await invoke(UNDO_ACTION, { batch: b.batch });
    if (!r.ok) { save({ ...move.peek(), boxes: move.peek().boxes.map((x) => (x.kind === kind ? { ...x, note: r.note } : x)) }); return; }
    const note = r.out.found === false ? "That move was already taken back, or happened in another workspace." : `Took back ${n(r.out.removed ?? 0, "bookmark")}. Choose the file again to move them.`;
    pendingHtml = null;
    save(setCount(undoBox(move.peek(), kind, note), kind, null));
  } finally {
    movingBusy.value = false;
  }
}

/** Test hook. */
export function __resetMovingForTests(): void {
  ws = null; stored = { current: "file", moves: {} }; pendingHtml = null; movingBusy.value = false; move.value = newMove("file");
}
