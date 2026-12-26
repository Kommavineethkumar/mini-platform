// Where a shape came from (docs/design/sources.md): a sticky made from a page, a PDF, a note or a chat remembers the place, so one
// press opens it again at the passage. The shape keeps it in one optional field, `source` (model.ts), a `SourceRef` from the SDK,
// read with `parseSource` and nothing else: a malformed one is no source and the rest of the shape stands.
//
// Two rules decide where a source is kept:
//
// - On your own board it lives on the shape, whatever its kind.
// - On a board other people can open, only a page's address goes on the shape. A PDF's path, a note's id and a chat's id are about
//   this computer: they are taken off every edit before it is written (`splitSources`, called by edits.ts through App.tsx) and kept on
//   this device, against the shape's id, as Study keeps the passages of its map (studyArrival.ts). The same rule is applied on
//   reading (`sourceOf`), so a path another build wrote on a shared board is never offered here.
//
// Pure; useShapeSources.tsx reads and writes the storage and draws the button.
import { parseSource, sourceLabel, sourceOpenLabel, type SourceRef } from "@mini/sdk";
import { isBox, type BoxShape, type Doc, type DocOp, type Shape, type ShapeId } from "./model";
import { Layout } from "./spatial";

/** The source a shape carries on this board, or null. On a shared board only a page counts. */
export function sourceOf(s: Shape | undefined, shared: boolean): SourceRef | null {
  if (!isBox(s) || s.source === undefined) return null;
  const from = parseSource(s.source);
  return from && (!shared || from.kind === "page") ? from : null;
}

/** A source taken off an edit, to be kept on this device against the shape it was for. */
export interface HeldSource { shape: ShapeId; source: SourceRef }

/**
 * The ops as they may be written: every `source` checked, and on a shared board those that are about this computer taken off and
 * handed back in `held`. The same list comes back when there was nothing to change.
 */
export function splitSources(ops: DocOp[], shared: boolean): { ops: DocOp[]; held: HeldSource[] } {
  const held: HeldSource[] = [];
  let touched = false;
  const out = ops.flatMap((op): DocOp[] => {
    if (op.op === "delete") return [op];
    const fields = (op.op === "create" ? op.shape : op.patch) as Partial<BoxShape>;
    if (fields.source === undefined || (op.op === "create" && !isBox(op.shape))) return [op];
    touched = true;
    const from = parseSource(fields.source), { source: _, ...rest } = fields;
    const stays = from && (!shared || from.kind === "page");
    if (from && !stays) held.push({ shape: op.id, source: from });
    const next = stays ? { ...rest, source: from } : rest;
    if (op.op === "create") return [{ op: "create", id: op.id, shape: next as Shape }];
    return Object.keys(next).length ? [{ op: "update", id: op.id, patch: next as Partial<Shape> }] : [];
  });
  return touched ? { ops: out, held } : { ops, held };
}

/** The board with the sources this device holds put on their shapes, for a copy to take along. The same board when it holds none. */
export function withHeld(doc: Doc, held: ReadonlyMap<ShapeId, SourceRef>): Doc {
  if (!held.size) return doc;
  let next: Map<ShapeId, Shape> | null = null;
  for (const [id, source] of held) {
    const s = doc.get(id);
    if (!isBox(s) || s.source !== undefined) continue;
    next ??= new Map(doc);
    next.set(id, { ...s, source });
  }
  return next ?? doc;
}

/** The same for what Duplicate reads (copyStep.ts): the board laid out again with them, only when there are any. */
export function layoutWithHeld(l: Layout, held: ReadonlyMap<ShapeId, SourceRef>): Layout {
  const doc = withHeld(l.doc, held);
  return doc === l.doc ? l : new Layout(doc);
}

// ------------------------------------------------------------------ kept on this device

/** Device storage: where shapes on shared boards came from, for what may not go on the board itself. */
export const HELD_SOURCES_KEY = "mini.canvas.sources.v1";
export const HELD_SOURCES_MAX = 500;
/** One shape's source: the board (its room and copy, as one key), the shape and when it was kept. */
export interface HeldRow extends HeldSource { board: string; at: number }

export function readHeld(stored: unknown): HeldRow[] {
  const s = stored as { v?: unknown; rows?: unknown } | null | undefined;
  if (!s || typeof s !== "object" || s.v !== 1 || !Array.isArray(s.rows)) return [];
  const out: HeldRow[] = [];
  for (const raw of s.rows.slice(-HELD_SOURCES_MAX) as unknown[]) {
    const r = raw as Partial<HeldRow> | null, source = parseSource(r?.source);
    if (!r || !source || typeof r.board !== "string" || r.board.length > 400 || typeof r.shape !== "string" || r.shape.length > 64 || typeof r.at !== "number") continue;
    out.push({ board: r.board, shape: r.shape, source, at: r.at });
  }
  return out;
}

/** The book with these added (each shape's newest wins), the oldest dropped past the limit. */
export function keepHeld(rows: readonly HeldRow[], board: string, add: readonly HeldSource[], at: number): { v: 1; rows: HeldRow[] } {
  const ids = new Set(add.map((h) => h.shape));
  return { v: 1, rows: [...rows.filter((r) => r.board !== board || !ids.has(r.shape)), ...add.map((h) => ({ board, ...h, at }))].slice(-HELD_SOURCES_MAX) };
}

export function dropHeld(rows: readonly HeldRow[], board: string, shape: ShapeId): { v: 1; rows: HeldRow[] } {
  return { v: 1, rows: rows.filter((r) => r.board !== board || r.shape !== shape) };
}

export const heldOn = (rows: readonly HeldRow[], board: string): Map<ShapeId, SourceRef> =>
  new Map(rows.flatMap((r) => (r.board === board ? [[r.shape, r.source] as const] : [])));

// ------------------------------------------------------------------ in words

/** What the button is called: its own words first, then which place, so two of them are told apart. */
export function sourceButtonName(s: SourceRef): string {
  const open = sourceOpenLabel(s), label = sourceLabel(s);
  return open.endsWith(label) ? open : `${open}, ${label}`;
}
export const SOURCE_ICON: Record<SourceRef["kind"], string> = { page: "globe", document: "book", note: "note", chat: "agent", task: "kanban", event: "cal", file: "image", board: "grid", session: "users", app: "box" };
