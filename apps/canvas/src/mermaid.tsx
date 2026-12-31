// Mermaid in and out of the board, as the person meets it: a paste of a flowchart or a mind map onto the board becomes
// shapes where the pointer is, "Import Mermaid" opens a dialog for the same, and "Copy as Mermaid" writes the selection
// (or the whole board) to the clipboard. App.tsx calls `useMermaid` once and mounts what comes back; the reading and
// the shapes are in mermaidBoard.ts and graphBoard.ts.
//
// Paste. The board took no paste before this, so the only paste it takes is text that opens as a diagram read here
// (`mermaidKind`); anything else is left exactly as it was, and so is every paste into a field, a shape's words being
// edited, or a dialog. Someone who can only view the board can copy, and cannot paste or import.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { commands, needsEditable, type CommandContext } from "./commands";
import { isKept, SENT_LATER, type EditConfirmation } from "./edits";
import { canvasTextMeasure } from "./exportImage";
import { insideFrame, lossWords, type PlaceResult } from "./graphBoard";
import { mermaidKind } from "./graph/mermaid";
import { TEXT_SIZE, type Measure } from "./graph/measure";
import type { MermaidImportProps } from "./MermaidImport";
import { lateView } from "./late";
import { boardMermaid, copyWords, costWords, placeMermaid, readMermaid, type MermaidRead } from "./mermaidBoard";
import { clearSpot } from "./clearSpot";
import { frameAt, toLocal, type DocOp, type ParentId, type ShapeId, type World } from "./model";
import { copyText, isTyping } from "./navigation";
import type { Pt, Viewport } from "./tools";

const MermaidImport = lateView("Import Mermaid", () => import("./MermaidImport").then((m) => m.MermaidImport), (p: MermaidImportProps) => p.onClose());

export interface MermaidHost {
  /** The board is loaded. */
  ready: boolean;
  boardIdentity: () => string | null;
  /** The readable board opening and generation the person copied from. */
  copyTarget: () => (() => boolean) | null;
  readOnly: boolean;
  selection: readonly ShapeId[];
  layout: () => World;
  stage: () => HTMLElement | null;
  viewport: () => Viewport;
  nextId: () => ShapeId;
  /** Writes the ops as one undo step. False when nothing was written. */
  commit: (ops: DocOp[]) => boolean;
  /** Only the explicitly reviewed import waits for the board receipt. */
  commitConfirmed: (ops: DocOp[]) => Promise<EditConfirmation>;
  setSelection: (ids: ShapeId[]) => void;
  /** Bring these shapes into view when some of them are out of it. */
  show?: (ids: ShapeId[]) => void;
  /** The font the canvas draws text in, or null before it has been read. */
  font: () => string | null;
  /** Tell the person: `ok` for something done, otherwise something that could not be. */
  say: (text: string, ok: boolean) => void;
}

export interface Mermaid {
  /** The import dialog, when open. */
  overlay: ComponentChildren;
  /** Copy these shapes as a Mermaid flowchart; left out, the selection. None of either means the whole board. */
  copy: (ids?: readonly ShapeId[]) => void;
  /** Open the import dialog. */
  open: () => void;
  /** Put a diagram that was read mid-view, selected, as one undo step. `from` ends the words said: " from Mermaid". */
  place: (read: Extract<MermaidRead, { ok: true }>, from?: string) => boolean;
}

type Diagram = Extract<MermaidRead, { ok: true }>;

const inDialog = (t: HTMLElement | null): boolean => !!t?.closest?.('[role="dialog"], [role="alertdialog"]');

export function useMermaid(host: MermaidHost): Mermaid {
  const [review, setReview] = useState<{ board: string } | null>(null);
  const activeReview = useRef<typeof review>(null);
  const close = (attempt: NonNullable<typeof review>) => {
    if (activeReview.current === attempt) { activeReview.current = null; setReview(null); }
  };
  useEffect(() => () => { activeReview.current = null; }, []);
  const live = useRef(host);
  live.current = host;
  const open = useCallback(() => {
    const h = live.current;
    const board = h.ready && !h.readOnly ? h.boardIdentity() : null;
    if (board && !activeReview.current) {
      const next = { board };
      activeReview.current = next;
      setReview(next);
    }
  }, []);
  /** Where the pointer last was, in the window. */
  const pointer = useRef<Pt | null>(null);

  /** The canvas point a pasted diagram is centred on: under the pointer while it is over the board, else mid-view. */
  const spot = (underPointer: boolean): Pt => {
    const h = live.current, stage = h.stage(), v = h.viewport();
    const r = stage?.getBoundingClientRect(), p = pointer.current;
    const w = r?.width || stage?.clientWidth || 0, hgt = r?.height || stage?.clientHeight || 0;
    const over = underPointer && r && p && p.x >= r.left && p.x <= r.left + w && p.y >= r.top && p.y <= r.top + hgt;
    const at = over ? { x: p.x - r.left, y: p.y - r.top } : { x: w / 2, y: hgt / 2 };
    return { x: v.x + at.x / v.zoom, y: v.y + at.y / v.zoom };
  };

  const prepare = (read: Diagram, aim: Pt) => {
    const h = live.current;
    if (!h.ready || h.readOnly) return;
    let at = aim;
    const world = h.layout(), parent = frameAt(world, at), font = h.font();
    let measure: Measure | undefined;
    if (font) { const m = canvasTextMeasure(font); measure = (text) => m.width(text, TEXT_SIZE); }
    const placeIn = (parent: ParentId) => placeMermaid(read, { doc: world.doc, tree: world.tree, parent, anchor: toLocal(world, parent, at), nextId: h.nextId, ...(measure ? { measure } : {}) });
    const inFrame = placeIn(parent), placed = inFrame.ok && !insideFrame(world.doc, parent, inFrame.bounds) ? placeIn("root") : inFrame;
    if (!placed.ok) { h.say(placed.message, false); return; }
    // Beside what stands there already, never over it.
    at = clearSpot(world, aim, placed.bounds);
    if (at !== aim) { const clear = placeIn("root"); if (clear.ok) return clear; }
    return placed;
  };
  const tellAdded = (h: MermaidHost, read: Diagram, placed: Extract<PlaceResult, { ok: true }>, from = " from Mermaid", later = false) => {
    const lost = lossWords(placed.losses);
    h.say(`Added ${costWords(read.cost)}${from}.${lost ? ` Not drawn as written: ${lost}.` : ""}${later ? ` ${SENT_LATER}` : ""}`, true);
  };
  /** Direct paste and diagram placement keep their existing synchronous path. */
  const insert = useCallback((read: Diagram, at: Pt, from = " from Mermaid"): boolean => {
    const h = live.current, placed = prepare(read, at);
    if (!placed) return false;
    if (!h.commit(placed.ops)) { h.say("The diagram could not be added to this board.", false); return false; }
    h.setSelection(placed.top);
    h.show?.(placed.top);
    tellAdded(h, read, placed, from);
    return true;
  }, []);

  const copySeq = useRef(0);
  const copy = useCallback((ids?: readonly ShapeId[]) => {
    const h = live.current, target = h.copyTarget();
    if (!h.ready || !target?.()) return;
    const attempt = ++copySeq.current;
    // Only the newest copy may fall back to a second clipboard write or report its result.
    const current = () => attempt === copySeq.current && target();
    const world = h.layout(), from = ids ?? h.selection;
    const out = boardMermaid(world.doc, world.tree, from);
    if (out.text === null) { h.say(from.length ? "Nothing in the selection can be written as Mermaid." : "Nothing to copy: the board has no shapes.", false); return; }
    void copyText(out.text, current).then((ok) => {
      if (current()) h.say(ok ? copyWords(out) : "Could not copy the Mermaid text here: the clipboard was refused.", ok);
    });
  }, []);

  // The two commands. `enabled` reads the menu's own context, so they follow the board as it changes.
  useEffect(() => {
    const idle = (ctx: CommandContext) => !ctx.presenting;
    const undo = [
      commands.register({
        id: "mermaid.import", label: "Import Mermaid", keywords: ["flowchart", "mind map", "diagram", "paste", "graph"],
        enabled: (ctx) => idle(ctx) && needsEditable(ctx), run: open,
      }),
      commands.register({
        id: "mermaid.copy", label: "Copy as Mermaid", keywords: ["flowchart", "export", "diagram", "text"],
        enabled: (ctx) => ctx.doc.size > 0, run: () => copy(),
      }),
    ];
    return () => { for (const u of undo) u(); };
  }, [copy, open]);

  // Paste and the pointer. These are the window's own events, not the host's: App.tsx keeps one listener per host event.
  useEffect(() => {
    const onMove = (e: PointerEvent) => { pointer.current = { x: e.clientX, y: e.clientY }; };
    const onPaste = (e: ClipboardEvent) => {
      const h = live.current, t = e.target as HTMLElement | null;
      if (e.defaultPrevented || !h.ready || h.readOnly || isTyping(t) || inDialog(t)) return;
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!text || !mermaidKind(text)) return;
      e.preventDefault();
      const read = readMermaid(text);
      if (!read.ok) { h.say(`The pasted Mermaid could not be read. ${read.line > 0 ? `Line ${read.line}: ` : ""}${read.error}`, false); return; }
      insert(read, spot(true));
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("paste", onPaste);
    return () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("paste", onPaste); };
  }, [insert]);

  // Access taken away while the dialog is open: there is nothing left to insert into. A board that is only being opened
  // again (the host settled who the person is) is not that: the dialog stays, with the pasted text, and waits.
  const gone = host.ready && host.readOnly;
  useEffect(() => { if (gone && activeReview.current) close(activeReview.current); }, [gone]);

  const board = host.boardIdentity();
  const changed = !!board && board !== review?.board;
  const overlay = review && !gone
    ? <MermaidImport paused={!host.ready || !board || changed}
        pausedReason={changed ? "This diagram was prepared for another board. Return to it to insert the diagram." : undefined}
        shapes={host.layout().doc.size} onClose={() => close(review)} onInsert={async (read) => {
          const h = live.current, boardCurrent = h.copyTarget();
          if (activeReview.current !== review || h.boardIdentity() !== review.board || !boardCurrent?.()) return "not-started";
          const placed = prepare(read, spot(false));
          if (!placed) return "not-started";
          const receipt = await h.commitConfirmed(placed.ops);
          if (activeReview.current !== review || !boardCurrent()) return "unconfirmed";
          if (isKept(receipt)) {
            const now = live.current;
            const here = placed.top.filter(id => now.layout().doc.has(id));
            now.setSelection(here);
            now.show?.(here);
            tellAdded(now, read, placed, undefined, receipt === "waiting");
            close(review);
          }
          else if (receipt === "not-started") h.say("The diagram could not be added to this board.", false);
          return receipt;
        }} />
    : null;
  return { overlay, copy, open, place: (read, from) => insert(read, spot(false), from) };
}
