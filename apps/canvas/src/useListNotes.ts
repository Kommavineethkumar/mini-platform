// Notes from a list (Labs, `labsListNotes`), as the person meets it: a plain list pasted onto the board becomes sticky
// notes under the pointer (listNotes.ts lays them out), `Paste as sticky notes` in the command menu does the same from
// the clipboard for any text, lists with bullets included, and `Copy notes as a list` writes the selected notes out.
//
// The board's paste goes to Mermaid first and to an outline (a mind map) next; this takes only what neither of them
// takes, and nothing at all while the switch is off, so a paste behaves as before. A paste into a field, a shape's words
// being edited or a dialog is left alone, and so is one on a board the person can only view.
import { formatShortcut } from "@mini/kit";
import { useEffect, useRef } from "preact/hooks";
import { isApplePlatform } from "@mini/kit";
import { commands, needsEditable, type CommandContext } from "./commands";
import { mermaidKind } from "./graph/mermaid";
import { copyListWords, listNotesOps, listNotesWords, listText, readList } from "./listNotes";
import { looksLikeOutline } from "./mindmap";
import { frameAt, toLocal, type DocOp, type ShapeId } from "./model";
import { copyText, isTyping } from "./navigation";
import type { Layout } from "./spatial";
import type { Pt, Viewport } from "./tools";

export interface ListNotesHost {
  /** The Labs switch. */
  on: boolean;
  ready: boolean;
  readOnly: boolean;
  selection: () => readonly ShapeId[];
  layout: () => Layout;
  stage: () => HTMLElement | null;
  viewport: () => Viewport;
  nextId: () => ShapeId;
  /** Whether `more` shapes still fit on the board; says so when they do not. */
  fits: (more: number) => boolean;
  commit: (ops: DocOp[]) => boolean;
  setSelection: (ids: ShapeId[]) => void;
  /** Where a clipboard read or write may still land when it settles; null when there is no board. */
  copyTarget: () => (() => boolean) | null;
  pasteTarget: () => (() => boolean) | null;
  say: (text: string, ok: boolean) => void;
}

const inDialog = (t: HTMLElement | null): boolean => !!t?.closest?.('[role="dialog"], [role="alertdialog"]');

/** True when the board's own paste (Mermaid, then an outline) takes this text. */
export const takenElsewhere = (text: string): boolean => !!mermaidKind(text) || looksLikeOutline(text);

export function useListNotes(host: ListNotesHost): void {
  const live = useRef(host);
  live.current = host;
  const pointer = useRef<Pt | null>(null);

  /** The canvas point notes are centred on: under the pointer while it is over the board, else mid-view. */
  const spot = (underPointer: boolean): Pt => {
    const h = live.current, stage = h.stage(), v = h.viewport();
    const r = stage?.getBoundingClientRect(), p = pointer.current;
    const w = r?.width || stage?.clientWidth || 0, hgt = r?.height || stage?.clientHeight || 0;
    const over = underPointer && r && p && p.x >= r.left && p.x <= r.left + w && p.y >= r.top && p.y <= r.top + hgt;
    const at = over ? { x: p.x - r.left, y: p.y - r.top } : { x: w / 2, y: hgt / 2 };
    return { x: v.x + at.x / v.zoom, y: v.y + at.y / v.zoom };
  };

  /** Put the notes `text` makes at `at`; false when it makes none or they could not be added. */
  const place = (text: string, at: Pt): boolean => {
    const h = live.current;
    if (!h.ready || h.readOnly) return false;
    const read = readList(text);
    if (!read) { h.say("Nothing to paste as sticky notes: the clipboard holds no words.", false); return false; }
    const world = h.layout();
    const shapes = read.notes + read.groups.filter((g) => g.title).length;
    if (!h.fits(shapes)) return false;
    const parent = frameAt(world, at);
    const placed = listNotesOps(read, { doc: world.doc, tree: world.tree, parent, anchor: toLocal(world, parent, at), nextId: h.nextId });
    if (!h.commit(placed.ops)) { h.say("The sticky notes could not be added to this board.", false); return false; }
    h.setSelection(placed.top);
    h.say(listNotesWords(read), true);
    return true;
  };

  // The board's paste, and where the pointer is.
  useEffect(() => {
    const onMove = (e: PointerEvent) => { pointer.current = { x: e.clientX, y: e.clientY }; };
    const onPaste = (e: ClipboardEvent) => {
      const h = live.current, t = e.target as HTMLElement | null;
      if (!h.on || e.defaultPrevented || !h.ready || h.readOnly || isTyping(t) || inDialog(t)) return;
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!text.trim() || takenElsewhere(text) || !readList(text)) return;
      e.preventDefault();
      place(text, spot(true));
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("paste", onPaste);
    return () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("paste", onPaste); };
  }, []);

  // The two commands, while the switch is on.
  const on = host.on;
  useEffect(() => {
    if (!on) return;
    const idle = (c: CommandContext) => !c.presenting;
    const seq = { n: 0 };
    const pasteNotes = () => {
      const h = live.current, target = h.pasteTarget();
      if (!h.ready || h.readOnly || !target?.()) return;
      const attempt = ++seq.n, at = spot(false), view = { ...h.viewport() };
      const current = () => attempt === seq.n && target();
      const fail = () => { if (current()) live.current.say(`Could not read the clipboard here. Click the board and paste with ${formatShortcut("Mod+V")} instead.`, false); };
      if (!navigator.clipboard?.readText) { fail(); return; }
      navigator.clipboard.readText().then((text) => {
        if (!current()) return;
        const v = live.current.viewport();
        if (v.x !== view.x || v.y !== view.y || v.zoom !== view.zoom) { live.current.say("The view moved while the clipboard was read. Paste again where you want the notes.", false); return; }
        place(text, at);
      }, fail);
    };
    const copyList = () => {
      const h = live.current, target = h.copyTarget();
      if (!h.ready || !target?.()) return;
      const attempt = ++seq.n, current = () => attempt === seq.n && target();
      const out = listText(h.layout(), h.selection());
      if (!out) { h.say("Nothing to copy: select sticky notes, shapes with words or frames first.", false); return; }
      void copyText(out.text, current).then((ok) => {
        if (current()) h.say(ok ? copyListWords(out.notes, out.groups) : "Could not copy the list here: the clipboard was refused.", ok);
      });
    };
    const undo = [
      commands.register({ id: "listnotes.paste", label: "Paste as sticky notes", keywords: ["list", "lines", "clipboard", "sticky", "notes", "spreadsheet", "cells", "import"], enabled: (c) => idle(c) && needsEditable(c), run: pasteNotes }),
      commands.register({ id: "listnotes.copy", label: "Copy notes as a list", keywords: ["list", "lines", "clipboard", "sticky", "notes", "export", "text"], enabled: (c) => idle(c) && c.selection.length > 0, run: copyList }),
    ];
    return () => { seq.n++; for (const u of undo) u(); };
  }, [on]);
}
