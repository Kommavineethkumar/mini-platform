// The way back from a shape (shapeSource.ts): with one shape selected that came from somewhere, one quiet button under it opens the
// page, PDF, note or chat, at the passage when its words are known. It looks like Study's "Open in Reader" (StudyWays.tsx) and is
// placed by the board's draw loop the same way (useDrawLoop.ts `placePins`). It changes nothing on the board, so it is there on a
// view-only board too, and "Open where this came from" in the command menu does the same from the keyboard.
//
// This is also where the sources that may not go on a shared board are kept on this device: what an edit had taken off it
// (`hold`) is known here at once and written after, one write at a time.
import type { ComponentChildren, RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { sourceOpenLabel, type Kv, type SourceRef } from "@mini/sdk";
import { commands, needsEditable, type CommandContext } from "./commands";
import { isBox, type Doc, type DocOp, type ShapeId } from "./model";
import { MarkRoom } from "./MarkRoom";
import { dropHeld, heldOn, HELD_SOURCES_KEY, keepHeld, readHeld, SOURCE_ICON, sourceButtonName, sourceOf, splitSources, type HeldRow } from "./shapeSource";
import "./madeMark.css";

export interface ShapeSourcesHost {
  kv: Kv | undefined;
  /** The board open here, as one key (its room and copy), or null. */
  board: string | null;
  /** Other people can open this board. */
  shared: boolean;
  doc: Doc;
  selection: readonly ShapeId[];
  /** Shapes that already show a way back of their own (Study's). */
  taken: ReadonlySet<ShapeId>;
  /** The board's furniture is off: presenting, or an earlier version is up. */
  hidden: boolean;
  layer: RefObject<HTMLDivElement>;
  place: () => void;
  /** How many rows of marks already stand under a shape (PlanTime.tsx): the button goes below them. */
  under?: (id: ShapeId) => number;
  open: (source: SourceRef) => void;
  commit: (ops: DocOp[]) => boolean;
  say: (text: string, ok: boolean) => void;
}

export interface ShapeSources {
  /** Where a shape on the open board came from. */
  of(id: ShapeId): SourceRef | null;
  /** What this device holds for the open board. */
  held: ReadonlyMap<ShapeId, SourceRef>;
  /** The ops as they may be written on the open board; what may not go on it is kept here. */
  prepare(ops: DocOp[]): DocOp[];
  /** The button under the one selected shape. */
  node: ComponentChildren;
}

/** One write after another: two edits in a row must not each write the book they read before the other. */
let writing: Promise<unknown> = Promise.resolve();
const change = (kv: Kv | undefined, next: (rows: HeldRow[]) => unknown) => {
  if (!kv) return;
  writing = writing.then(async () => { await kv.set(HELD_SOURCES_KEY, next(readHeld(await kv.get(HELD_SOURCES_KEY)))); }).catch(() => { /* this pane still knows it until it closes */ });
};
const NONE: ReadonlyMap<ShapeId, SourceRef> = new Map();

export function useShapeSources(host: ShapeSourcesHost): ShapeSources {
  const live = useRef(host);
  live.current = host;
  const { kv, board, shared } = host;
  const held = useRef<{ board: string | null; of: ReadonlyMap<ShapeId, SourceRef> }>({ board: null, of: NONE });
  const [, shown] = useState(0);
  const heldNow = () => (held.current.board === live.current.board ? held.current.of : NONE);
  useEffect(() => {
    if (!kv || !board || !shared) return;
    let here = true;
    kv.get(HELD_SOURCES_KEY).then((stored) => {
      if (!here) return;
      // What this pane kept while the book was being read is newer than the book.
      held.current = { board, of: new Map([...heldOn(readHeld(stored), board), ...heldNow()]) };
      shown((n) => n + 1);
    }, () => { /* the shapes are on the board; only the way back is missing */ });
    return () => { here = false; };
  }, [kv, board, shared]);

  const of = (id: ShapeId): SourceRef | null => sourceOf(live.current.doc.get(id), live.current.shared) ?? (live.current.shared ? heldNow().get(id) ?? null : null);
  const api = useRef<Omit<ShapeSources, "node" | "held">>({
    of,
    prepare(ops) {
      const h = live.current, split = splitSources(ops, h.shared);
      if (split.held.length && h.board) {
        const { board: at } = h;
        held.current = { board: at, of: new Map([...heldNow(), ...split.held.map((x) => [x.shape, x.source] as const)]) };
        change(h.kv, (rows) => keepHeld(rows, at, split.held, Date.now()));
        shown((n) => n + 1);
      }
      return split.ops;
    },
  }).current;

  const forget = (id: ShapeId) => {
    const h = live.current, s = h.doc.get(id);
    if (isBox(s) && s.source !== undefined) { if (!h.commit([{ op: "update", id, patch: { source: undefined } }])) return; }
    if (h.board && heldNow().has(id)) {
      const { board: at } = h, rest = new Map(heldNow());
      rest.delete(id);
      held.current = { board: at, of: rest };
      change(h.kv, (rows) => dropHeld(rows, at, id));
      shown((n) => n + 1);
    }
    h.say("This shape no longer says where it came from.", true);
  };
  const acts = useRef({ of, forget });
  acts.current = { of, forget };
  useEffect(() => {
    const one = (c: CommandContext) => (!c.presenting && c.selection.length === 1 ? c.selection[0] : undefined);
    const has = (c: CommandContext) => { const id = one(c); return !!id && !!acts.current.of(id); };
    const undo = [
      commands.register({ id: "source.open", label: "Open where this came from", keywords: ["source", "page", "pdf", "link", "passage", "quote", "original"], enabled: has,
        run: (c) => { const id = one(c), from = id && acts.current.of(id); if (from) live.current.open(from); } }),
      commands.register({ id: "source.remove", label: "Forget where this came from", keywords: ["source", "link", "remove", "unlink"], enabled: (c) => needsEditable(c) && has(c),
        run: (c) => { const id = one(c); if (id) acts.current.forget(id); } }),
    ];
    return () => { for (const u of undo) u(); };
  }, []);

  const only = host.selection.length === 1 && !host.hidden ? host.selection[0] : undefined;
  const from = only && !host.taken.has(only) ? of(only) : null;
  return { of: api.of, prepare: api.prepare, held: heldNow(), node: only && from ? <SourceWay shape={only} source={from} layer={host.layer} place={host.place} open={host.open} under={host.under} /> : null };
}

function SourceWay({ shape, source, layer, place, open, under }: { shape: ShapeId; source: SourceRef } & Pick<ShapeSourcesHost, "layer" | "place" | "open" | "under">) {
  useLayoutEffect(() => { place(); }, [shape]);
  return (
    <div ref={layer} class="fb-pins made-pins source-way">
      <div key={shape} class="pin-at" data-shape={shape}>
        <MarkRoom rows={under?.(shape) ?? 0} />
        <button type="button" class="made-mark" title={source.quote ? "Open it at these words" : "Open where this came from"} aria-label={sourceButtonName(source)} onClick={() => open(source)}>
          <Icon name={SOURCE_ICON[source.kind]} size={12} /><span>{sourceOpenLabel(source)}</span>
        </button>
      </div>
    </div>
  );
}
