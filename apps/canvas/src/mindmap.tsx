// Mind maps in the app: the keys, the commands, outlines in and out, and what a dragged node does when dropped. What
// each edit writes is mindOps.ts and which shapes are a map is mindTree.ts; this file only decides when to call them.
// App.tsx calls `useMindMap` once and hands its own key, text and drag events over at one line each.
//
// Keys, with one mind map node selected and nothing being typed:
//   Tab                 a child, and type into it
//   Enter / Shift+Enter a sibling below / above, and type into it
//   arrows              the node that way, as the map is drawn (instead of nudging: the layout places nodes)
//   Alt+Up / Alt+Down   earlier / later among its siblings (instead of Alt+arrow quick-add, which Tab replaces here)
//   Mod+.               fold the branch away, or bring it back
//   F2, or a character  type into the node (a character replaces its text)
//   Delete / Backspace  the node, its branch and their connectors, as one undo step
// While typing in a node, Enter is done (Shift+Enter is a line break) and Tab is done and a child.

import { formatShortcut } from "@mini/kit";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { commands, needsEditable, type CommandContext } from "./commands";
import { SENT_LATER, type EditReceipt } from "./edits";
import { insideFrame, lossWords } from "./graphBoard";
import { mermaidKind } from "./graph/mermaid";
import {
  addChildOps, addSiblingOps, arrowTarget, carried, detachOps, directionOps, dropTarget, foldOps, newMapOps, outlineOf, outlineOps,
  nodeLookOps, nodeTextSizeOps, removeNodeOps, reorderOps, reparentOps, textOps, type Arrow, type MindCtx, type MindEdit,
} from "./mindOps";
import { stayedWords } from "./layerFlags";
import { isMindNode, mindForest } from "./mindTree";
import { frameAt, toLocal, type BoxShape, type DocOp, type MindDir, type ParentId, type Rect, type ShapeId, type World } from "./model";
import { copyText, isTyping } from "./navigation";
import { measureFor } from "./textFit";
import type { TextSize } from "./textLayout";
import type { Pt, Viewport } from "./tools";

export interface MindMapHost {
  /** The board is loaded. */
  ready: boolean;
  readOnly: boolean;
  /** An outline has become a map: the text, and every shape made of it. */
  pasted?: (text: string, made: ShapeId[]) => void;
  /** Retain only the readable board that owned an outline copy. */
  copyTarget(): (() => boolean) | null;
  /** Retain only the destination that was open when an asynchronous clipboard read began. */
  pasteTarget(): (() => boolean) | null;
  selection: readonly ShapeId[];
  layout: () => World & { rectOf: (id: ShapeId) => Rect | undefined };
  stage: () => HTMLElement | null;
  viewport: () => Viewport;
  nextId: () => ShapeId;
  /** If shared, an optimistic start is not a confirmed paste. */
  shared: () => boolean;
  /** Retire confirmation notices if the board lost edit access, even if that access returned. */
  pasteNoticeTarget(): () => boolean;
  /** Starts one edit; false when it cannot start. An observer sees only that edit's numbered receipts. */
  commit: (ops: DocOp[], extend?: boolean, onSettled?: (receipt: EditReceipt | null) => void) => boolean;
  /** These changes are about to be written: the nodes they only move are drawn on their way to their new places. */
  makeRoom?: (ops: readonly DocOp[]) => void;
  /** Whether this many more shapes still fit on the board; says so when they do not. */
  fits: (more: number) => boolean;
  setSelection: (ids: ShapeId[]) => void;
  /** Start typing into a shape; `text`, when given, replaces what it says. `fresh` folds the typing into the step that made it. */
  edit: (id: ShapeId, opts?: { text?: string; fresh?: boolean }) => void;
  /** The font the canvas draws text in, or null before it has been read. */
  font: () => string | null;
  say: (text: string, ok: boolean) => void;
}

/** What a key press on a selected node asks for. Pure, so the table of keys is tested without a board. */
export type MindKey =
  | { do: "child" } | { do: "sibling"; where: "after" | "before" } | { do: "go"; arrow: Arrow } | { do: "reorder"; by: -1 | 1 }
  | { do: "fold" } | { do: "edit"; text?: string } | { do: "remove" };

type Keys = Pick<KeyboardEvent, "key" | "altKey" | "shiftKey" | "ctrlKey" | "metaKey"> & { isComposing?: boolean };
const ARROWS: Record<string, Arrow> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

export function mindKey(e: Keys): MindKey | null {
  const mod = e.ctrlKey || e.metaKey, arrow = ARROWS[e.key];
  if (e.isComposing) return null;
  if (mod) return e.key === "." && !e.altKey && !e.shiftKey ? { do: "fold" } : null;
  if (e.altKey) return !e.shiftKey && (arrow === "up" || arrow === "down") ? { do: "reorder", by: arrow === "up" ? -1 : 1 } : null;
  if (e.key === "Enter") return { do: "sibling", where: e.shiftKey ? "before" : "after" };
  if (e.shiftKey && (arrow || e.key === "Tab")) return null;
  if (e.key === "Tab") return { do: "child" };
  if (arrow) return { do: "go", arrow };
  if (e.key === "F2") return { do: "edit" };
  if (e.key === "Delete" || e.key === "Backspace") return { do: "remove" };
  // A character starts the text over. Space stays the pan key.
  if ([...e.key].length === 1 && e.key !== " ") return { do: "edit", text: e.key };
  return null;
}

/**
 * Whether text pasted straight onto the board is an outline to turn into a map: a Markdown list, every line after an
 * optional title a bullet, a number or a heading. Indented plain text is not taken (it is as likely code, or a Mermaid
 * diagram of a kind the board does not read): "Paste as mind map" in the command menu takes any outline.
 */
export function looksLikeOutline(text: string): boolean {
  if (mermaidKind(text)) return false;
  const lines = text.split(/\r?\n/).filter((l) => l.trim()), mark = /^\s*([-*+•]|\d+[.)]|#{1,6})\s+\S/;
  return lines.length > 1 && lines.every((l, i) => mark.test(l) || (i === 0 && !/^\s/.test(l)));
}

/** The letters of FLAG_KEYS (layerFlags.ts). */
const FLAG_LETTER = /^[lh]$/i;

export type PasteStatus = "pending" | "unconfirmed" | EditReceipt;
interface PasteNotice {
  current(): boolean;
  status: PasteStatus;
}
export interface MindMap {
  /** A local cue about the currently owned shared paste. */
  pasteStatus: PasteStatus | undefined;
  dismissPasteStatus(): void;
  /** A key pressed on the canvas with nothing being typed. True when it was a mind map key and is spent. */
  key: (e: KeyboardEvent) => boolean;
  /** A key pressed while typing into `id`, whose field holds `text`. True when spent; `done` is the app's own "typing is over". */
  editKey: (e: KeyboardEvent, id: ShapeId, text: string, done: (id: ShapeId, text: string) => void) => boolean;
  /** The ops that put `text` in node `id` and make room for it; null when `id` is no node, so the app writes the text its own way. */
  text: (id: ShapeId, text: string, marks?: Pick<BoxShape, "textMarks">) => DocOp[] | null;
  /** The ops that draw the words of the nodes among `ids` at `size` (none: the usual one) and make room for them. */
  textSize: (ids: readonly ShapeId[], size: TextSize | undefined) => DocOp[];
  /** The ops that change how the words of the nodes among `ids` look (wordOps.ts) and make room for them. */
  textLook: (ids: readonly ShapeId[], change: (s: BoxShape) => Partial<BoxShape> | null) => DocOp[];
  /** What a drag of these shapes carries: a node takes its branch along. */
  carried: (ids: readonly ShapeId[]) => ShapeId[];
  /** The node the dragged shapes would hang from if let go at `at` (canvas coordinates). */
  over: (ids: readonly ShapeId[], at: Pt) => ShapeId | null;
  /** The drag is over and its move is written: hang the node where it was dropped, as part of the same undo step. */
  drop: (ids: readonly ShapeId[], at: Pt) => void;
  /** A new map: its root mid-view, ready to type into. */
  start: () => void;
}

export function useMindMap(host: MindMapHost): MindMap {
  const live = useRef(host);
  live.current = host;
  const pasteNotice = useRef(0);
  const [noticeState, setNoticeState] = useState<PasteNotice | null>(null);
  const nextNotice = useCallback(() => {
    setNoticeState(null);
    return ++pasteNotice.current;
  }, []);

  const ctx = (): MindCtx => {
    const h = live.current, world = h.layout(), font = h.font();
    const measure = font ? measureFor(font) : undefined;
    return { doc: world.doc, tree: world.tree, nextId: h.nextId, ...(measure ? { measure } : {}) };
  };
  /** The one selected shape when it is a mind map node. A board that is only read still walks its maps with the arrows. */
  const node = (): ShapeId | null => {
    const h = live.current, id = h.selection.length === 1 ? h.selection[0] : undefined;
    return id && h.ready && isMindNode(h.layout().doc.get(id)) ? id : null;
  };
  /** Writes an edit; then selects and starts typing where it says. */
  const run = (edit: MindEdit | null, extend = false): boolean => {
    const h = live.current;
    if (!edit || h.readOnly) return false;
    const makes = edit.ops.filter((o) => o.op === "create").length;
    if (makes && !h.fits(makes)) return false;
    if (edit.ops.length && !h.commit(edit.ops, extend)) return false;
    if (edit.select) h.setSelection([edit.select]);
    if (edit.edit) h.edit(edit.edit, { fresh: true });
    return true;
  };
  const midView = (): Pt => {
    const h = live.current, stage = h.stage(), v = h.viewport();
    return { x: v.x + (stage?.clientWidth ?? 0) / 2 / v.zoom, y: v.y + (stage?.clientHeight ?? 0) / 2 / v.zoom };
  };
  /** The one node among dragged shapes that the drag is about: null when several nodes that are not one branch are held. */
  const dragged = (ids: readonly ShapeId[]): ShapeId | null => {
    const forest = mindForest(live.current.layout().doc);
    const tops = ids.filter((id) => { const n = forest.nodes.get(id); return n && !(n.parent && ids.includes(n.parent)); });
    return tops.length === 1 && tops[0] ? tops[0] : null;
  };

  const start = useCallback(() => {
    const h = live.current;
    if (!h.ready || h.readOnly) return;
    const world = h.layout(), at = midView(), parent = frameAt(world, at);
    run(newMapOps(ctx(), parent, toLocal(world, parent, at)));
  }, []);

  const pasteOutline = useCallback((text: string, at: Pt, notice: number): boolean => {
    const h = live.current;
    if (!h.ready || h.readOnly) return false;
    const world = h.layout(), parent = frameAt(world, at), c = ctx();
    const placeIn = (parent: ParentId) => outlineOps(text, { doc: world.doc, tree: world.tree, parent, anchor: toLocal(world, parent, at), nextId: h.nextId, ...(c.measure ? { measure: c.measure } : {}) });
    const inFrame = placeIn(parent), out = inFrame?.placed.ok && !insideFrame(world.doc, parent, inFrame.placed.bounds) ? placeIn("root") : inFrame;
    if (!out) { h.say("Nothing to paste as a mind map: the clipboard holds no lines of text.", false); return false; }
    const { placed, left } = out;
    if (!placed.ok) { h.say(placed.message, false); return false; }
    const lost = [left ? `${left} line${left === 1 ? "" : "s"} past what a mind map holds` : "", lossWords(placed.losses)].filter(Boolean).join("; ");
    const count = placed.nodes.size;
    const added = `Added a mind map of ${count} node${count === 1 ? "" : "s"}.${lost ? ` Left out: ${lost}.` : ""}`;
    const shared = h.shared(), target = shared ? h.pasteNoticeTarget() : null;
    const current = () => pasteNotice.current === notice && target?.() === true;
    const onSettled = shared ? (receipt: EditReceipt | null) => {
      if (!current()) return;
      const waiting = receipt?.waiting ?? 0;
      if (receipt && receipt.total > 0 && receipt.confirmed + waiting === receipt.total) {
        setNoticeState(null);
        live.current.say(waiting ? `${added} ${SENT_LATER}` : added, true);
      } else setNoticeState({ current, status: receipt?.confirmed ? receipt : "unconfirmed" });
    } : undefined;
    if (!h.commit(placed.ops, false, onSettled)) { h.say("The mind map could not be added to this board.", false); return false; }
    if (shared && current()) setNoticeState({ current, status: "pending" });
    h.setSelection(placed.top);
    if (!shared) h.say(added, true);
    h.pasted?.(text, placed.ops.flatMap((op) => (op.op === "create" ? [op.id] : [])));
    return true;
  }, []);

  const outlineCopy = useRef(0);
  const copyOutline = useCallback(() => {
    const h = live.current, target = h.copyTarget(), id = h.selection.length === 1 ? h.selection[0] : undefined;
    if (!h.ready || !target?.()) return;
    const text = id ? outlineOf(h.layout().doc, id) : null;
    if (text === null) { h.say("Select one mind map node to copy its branch as an outline.", false); return; }
    const attempt = ++outlineCopy.current;
    const current = () => outlineCopy.current === attempt && target();
    // An already-started clipboard write is outside our control; only guard the fallback and its notice.
    void copyText(text, current).then((ok) => {
      if (current()) h.say(ok ? "Copied the branch as an outline." : "Could not copy the outline here: the clipboard was refused.", ok);
    });
  }, []);

  const turn = useCallback((dir: MindDir) => { const id = node(); if (id) run(directionOps(ctx(), id, dir)); }, []);

  useEffect(() => {
    const idle = (c: CommandContext) => !c.presenting;
    const onNode = (c: CommandContext) => c.selection.length === 1 && isMindNode(c.doc.get(c.selection[0] as ShapeId));
    const can = (c: CommandContext) => idle(c) && needsEditable(c);
    const read = () => {
      const h = live.current, target = h.pasteTarget();
      if (!h.ready || h.readOnly || !target?.()) return;
      const notice = nextNotice();
      const at = midView(), parent = frameAt(h.layout(), at), viewport = { ...h.viewport() };
      // A direct outline paste supersedes a pending command read as well as its old notice.
      const current = () => pasteNotice.current === notice && target();
      const fail = () => {
        if (current()) live.current.say(`Could not read the clipboard here. Click the board and paste with ${formatShortcut("Mod+V")} instead.`, false);
      };
      if (!navigator.clipboard?.readText) { fail(); return; }
      navigator.clipboard.readText().then((text) => {
        if (!current()) return;
        const h = live.current, point = midView(), view = h.viewport();
        // A teammate can move another frame under the same point while the clipboard read is pending.
        if (point.x !== at.x || point.y !== at.y || view.x !== viewport.x || view.y !== viewport.y ||
            view.zoom !== viewport.zoom || frameAt(h.layout(), at) !== parent) {
          h.say("The paste location changed. Choose where to paste and try again.", false);
          return;
        }
        pasteOutline(text, at, notice);
      }, fail);
    };
    const dirs: [MindDir, string][] = [["both", "both sides"], ["right", "to the right"], ["left", "to the left"], ["down", "downward"], ["up", "upward"]];
    const undo = [
      commands.register({ id: "mindmap.new", label: "New mind map", keywords: ["mind map", "tree", "brainstorm", "outline", "root"], enabled: can, run: start }),
      commands.register({ id: "mindmap.paste", label: "Paste as mind map", keywords: ["outline", "bullets", "markdown", "clipboard", "import"], enabled: can, run: read }),
      commands.register({ id: "mindmap.copy", label: "Copy as outline", keywords: ["mind map", "bullets", "markdown", "export", "text"], enabled: (c) => idle(c) && onNode(c), run: copyOutline }),
      ...dirs.map(([dir, words]) => commands.register({
        id: `mindmap.grow.${dir}`, label: `Mind map: grow ${words}`, keywords: ["direction", "layout", "orientation", "tree"],
        enabled: (c) => can(c) && onNode(c), run: () => turn(dir),
      })),
    ];
    return () => { pasteNotice.current++; for (const u of undo) u(); };
  }, [start, pasteOutline, copyOutline, turn, nextNotice]);

  // An outline pasted onto the board. The window's own event, as Mermaid's paste is; that one takes Mermaid text first.
  useEffect(() => {
    const pointer: { at: Pt | null } = { at: null };
    const onMove = (e: PointerEvent) => { pointer.at = { x: e.clientX, y: e.clientY }; };
    const onPaste = (e: ClipboardEvent) => {
      const h = live.current, t = e.target as HTMLElement | null;
      if (e.defaultPrevented || !h.ready || h.readOnly || isTyping(t) || t?.closest?.('[role="dialog"], [role="alertdialog"]')) return;
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!looksLikeOutline(text)) return;
      e.preventDefault();
      const r = h.stage()?.getBoundingClientRect(), p = pointer.at, v = h.viewport();
      const over = r && p && r.width > 0 && p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
      pasteOutline(text, over ? { x: v.x + (p.x - r.left) / v.zoom, y: v.y + (p.y - r.top) / v.zoom } : midView(), nextNotice());
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("paste", onPaste);
    return () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("paste", onPaste); };
  }, [pasteOutline, nextNotice]);

  return {
    pasteStatus: noticeState?.current() ? noticeState.status : undefined,
    dismissPasteStatus: () => setNoticeState(null),
    start,
    key: (e) => {
      const h = live.current, id = node();
      // Delete takes every selected node's branch, so several selected nodes go as one step too.
      const all = !id && h.ready && !h.readOnly && h.selection.length > 1 && h.selection.every((s) => isMindNode(h.layout().doc.get(s)));
      // Shift+L and Shift+H lock and hide a node as they do any shape (keymap.ts). A map typed with any other letter starts with it.
      if (id && FLAG_LETTER.test(e.key) && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) return false;
      const k = id || all ? mindKey(e) : null;
      if (!k || (!id && k.do !== "remove")) return false;
      // Read only: the arrows still walk the map, and every other key is left to do what it does on any shape.
      if (h.readOnly && k.do !== "go") return false;
      e.preventDefault();
      const c = ctx();
      if (k.do === "remove") {
        const edit = removeNodeOps(c, h.selection), stay = edit?.kept.length ?? 0, none = !edit?.ops.length;
        if ((stay && none) || (run(edit) && stay)) h.say(stayedWords(stay, none), true);
      }
      else if (!id) return true;
      else if (k.do === "child") run(addChildOps(c, id));
      else if (k.do === "sibling") run(addSiblingOps(c, id, k.where));
      else if (k.do === "reorder") run(reorderOps(c, id, k.by));
      else if (k.do === "fold") run(foldOps(c, id));
      else if (k.do === "edit") h.edit(id, k.text === undefined ? {} : { text: k.text });
      else { const to = arrowTarget(c.doc, id, k.arrow); if (to) h.setSelection([to]); }
      return true;
    },
    editKey: (e, id, text, done) => {
      const h = live.current;
      if (e.isComposing || e.keyCode === 229 || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || (e.key !== "Enter" && e.key !== "Tab")) return false;
      if (!isMindNode(h.layout().doc.get(id))) return false;
      e.preventDefault();
      done(id, text);
      h.setSelection([id]);
      if (e.key === "Tab" && isMindNode(h.layout().doc.get(id))) run(addChildOps(ctx(), id));
      return true;
    },
    text: (id, text, marks) => {
      const ops = textOps(ctx(), id, text, marks)?.ops ?? null;
      if (ops) live.current.makeRoom?.(ops);
      return ops;
    },
    textSize: (ids, size) => nodeTextSizeOps(ctx(), ids, size),
    textLook: (ids, change) => nodeLookOps(ctx(), ids, change),
    carried: (ids) => carried(live.current.layout().doc, ids),
    over: (ids, at) => { const id = dragged(ids), h = live.current.layout(); return id ? dropTarget(h.doc, id, at, (i) => h.rectOf(i)) : null; },
    drop: (ids, at) => {
      const id = dragged(ids), h = live.current.layout();
      if (!id) return;
      const c = ctx(), target = dropTarget(h.doc, id, at, (i) => h.rectOf(i)), n = mindForest(h.doc).nodes.get(id);
      // Onto a node: its child. Onto nothing: a branch becomes a map of its own there, and a root has simply moved.
      run(target ? reparentOps(c, id, target, at) : n?.parent ? detachOps(c, id) : null, true);
    },
  };
}
