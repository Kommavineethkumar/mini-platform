// Copy, cut and paste on the board (boardClipboard.ts): Mod+C, Mod+X and Mod+V while the board or the Layers list has the
// focus, the same three as commands, and the calls the menus make. The browser's own clipboard events do the work, since a
// sandboxed frame may be refused the Clipboard API; a copy is also remembered here, so shapes come back whole on this
// Canvas (another board included) even where the clipboard keeps only their words.
//
// Shapes, and then web addresses (linkCards.ts), are looked for before Mermaid, outlines and lists get their turn at a paste, and
// words only after them: what none of those reads becomes a text box.
// A paste into a field, a shape's words being edited or a dialog is left alone, and a view-only board can be copied from.
import { useEffect, useRef } from "preact/hooks";
import type { SourceRef } from "@mini/sdk";
import { hintText } from "./CommandMenu";
import { copiedWords, countWords, pasteOps, pastePoint, readShapes, sameWords, SHAPES_TYPE, takeShapes, wordsBox, wordsOf, writeShapes, type CopiedShapes } from "./boardClipboard";
import { commands, needsEditable, needsEditableSelection, needsSelection, type CommandContext } from "./commands";
import { MAX_TEXT, type DocOp, type ShapeId } from "./model";
import { copyText, isTyping } from "./navigation";
import { pictureFiles } from "./pictures";
import { withHeld } from "./shapeSource";
import type { Layout } from "./spatial";
import type { Measure } from "./textFit";
import type { Pt, Viewport } from "./tools";

export interface BoardClipboardHost {
  /** The board is open and on screen: not loading, being presented or showing its history. */
  ready: boolean;
  readOnly: boolean;
  /** No drag, drawing or text edit is under way. */
  idle: () => boolean;
  selection: () => readonly ShapeId[];
  layout: () => Layout;
  stage: () => HTMLElement | null;
  /** Whether a key press or clipboard event on this element is the board's (the canvas, the page itself, the Layers list). */
  owns: (target: HTMLElement | null) => boolean;
  viewport: () => Viewport;
  nextId: () => ShapeId;
  /** Whether `more` shapes still fit on the board; says so when they do not. */
  fits: (more: number) => boolean;
  commit: (ops: DocOp[]) => boolean;
  setSelection: (ids: ShapeId[]) => void;
  /** Puts a text box holding `words` on the board with its middle at `at`; says so itself when the board is full. */
  addWords: (words: string, size: { w: number; h: number }, at: Pt) => void;
  /** The width of a piece of text on the board. */
  measure: Measure;
  /** Takes the selection off the board, with the notice that offers Undo. */
  remove: () => void;
  /** Where a clipboard read or write may still land when it settles; null when there is no board. */
  copyTarget: () => (() => boolean) | null;
  pasteTarget: () => (() => boolean) | null;
  /** Where shapes came from, for what this device keeps off a shared board (shapeSource.ts): a copy takes it along. */
  held?: () => ReadonlyMap<ShapeId, SourceRef>;
  /**
   * Puts down a paste that is only web addresses as cards (linkCards.ts), its middle at `at`; false for any other paste.
   * `aimed`: a menu was opened at that very point.
   */
  addLinks?: (data: DataTransfer, at: Pt, aimed: boolean) => boolean;
  /** Puts down pasted rows and columns as a table of the board's own (tablePaste.ts), its middle at `at`; false for any other paste. */
  addTable?: (data: DataTransfer, at: Pt) => boolean;
  /** Puts down a pasted checklist as one sticky note, its middle at `at`; false for any other paste. */
  addChecklist?: (text: string, at: Pt) => boolean;
  /** Puts down the pictures a paste carries (pictures.ts), the first one's middle at `at`. */
  addPictures?: (files: readonly File[], at: Pt) => void;
  /** Copied shapes are on the board now. */
  pasted?: (shapes: CopiedShapes) => void;
  /** Tells screen readers. */
  tell: (text: string) => void;
  say: (text: string, ok: boolean) => void;
}

export interface BoardClipboard {
  copy(): void;
  cut(): void;
  /** Paste what is on the clipboard with its middle at `at` (a board point), else in the middle of the view. */
  paste(at?: Pt): void;
  /** How many shapes were last copied on this Canvas ("3 shapes"), or null when none were. */
  copied(): string | null;
  /** Put those down in the middle of the view, whatever is on the clipboard now. */
  pasteCopied(): void;
}

/** The last shapes copied on this Canvas, with the words that went on the clipboard beside them. */
let kept: { words: string; shapes: CopiedShapes } | null = null;

const inDialog = (t: HTMLElement | null): boolean => !!t?.closest?.('[role="dialog"], [role="alertdialog"]');
/** Words picked with the pointer somewhere on the page: a copy is then of those. */
const wordsPicked = (): boolean => { try { return !!String(document.getSelection() ?? ""); } catch { return false; } };

export function useBoardClipboard(host: BoardClipboardHost): BoardClipboard {
  const live = useRef(host);
  live.current = host;
  const pointer = useRef<Pt | null>(null);
  const seq = useRef(0);
  /** Where the paste a menu asked for goes, while it is handed round (`paste` below). */
  const aimed = useRef<Pt | null>(null);

  const take = (): { words: string; shapes: CopiedShapes } | null => {
    const h = live.current;
    if (!h.ready || !h.selection().length) return null;
    const shapes = takeShapes(withHeld(h.layout().doc, h.held?.() ?? new Map()), h.selection());
    if (!shapes) { h.say("Select the shapes a line joins to copy it with them.", false); return null; }
    kept = { words: wordsOf(shapes), shapes };
    return kept;
  };
  const place = (shapes: CopiedShapes, at: Pt): void => {
    const h = live.current;
    if (!h.fits(shapes.doc.size)) return;
    const { ops, ids } = pasteOps(h.layout(), shapes, at, h.nextId);
    if (!ops.length || !h.commit(ops)) { h.say("The shapes could not be added to this board.", false); return; }
    h.setSelection(ids);
    h.pasted?.(shapes);
  };
  const spot = (underPointer: boolean): Pt => pastePoint(live.current.stage(), live.current.viewport(), underPointer ? pointer.current : null);

  const api = useRef<BoardClipboard>();
  api.current ??= {
    copy() {
      const target = live.current.copyTarget(), taken = target?.() ? take() : null;
      if (!target || !taken) return;
      void copyText(taken.words, target).then((ok) => {
        if (target()) live.current.say(ok ? copiedWords(taken.shapes) : "Could not copy here: the clipboard was refused.", ok);
      });
    },
    cut() {
      const h = live.current, target = h.copyTarget(), taken = !h.readOnly && target?.() ? take() : null;
      if (!target || !taken) return;
      const picked = h.selection();
      void copyText(taken.words, target).then((ok) => {
        // Something else was picked while the clipboard was written: that is not what was cut.
        if (!target() || live.current.selection() !== picked) return;
        if (ok) live.current.remove(); else live.current.say("Could not cut here: the clipboard was refused.", false);
      });
    },
    copied: () => (kept ? countWords(kept.shapes) : null),
    pasteCopied() {
      const h = live.current;
      if (!kept || !h.ready || h.readOnly || !h.idle() || !h.pasteTarget()?.()) return;
      seq.current++;
      place(kept.shapes, spot(false));
    },
    paste(at) {
      const h = live.current, target = h.pasteTarget();
      if (!h.ready || h.readOnly || !target?.()) return;
      const attempt = ++seq.current, to = at ?? spot(false), current = () => attempt === seq.current && target();
      const refused = () => {
        if (!current()) return;
        // The clipboard cannot be read here; what was copied on this Canvas can still be put down.
        if (kept) place(kept.shapes, to);
        else live.current.say(`Could not read the clipboard here. Click the board and paste with ${hintText("Mod+V")} instead.`, false);
      };
      if (!navigator.clipboard?.readText) { refused(); return; }
      navigator.clipboard.readText().then((text) => {
        if (!current()) return;
        if (kept && sameWords(text, kept.words)) { place(kept.shapes, to); return; }
        // Anything else goes the way of Mod+V, so Mermaid, an outline or a list is still read as one.
        const data = new DataTransfer();
        data.setData("text/plain", text);
        const e = new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true });
        aimed.current = to;
        document.body.dispatchEvent(e);
        aimed.current = null;
        if (!e.defaultPrevented) live.current.say("There is nothing on the clipboard that can go on the board.", false);
      }, refused);
    },
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => { pointer.current = { x: e.clientX, y: e.clientY }; };
    const onCopy = (e: ClipboardEvent) => {
      const h = live.current, t = e.target as HTMLElement | null;
      if (e.defaultPrevented || !e.clipboardData || !h.ready || !h.idle() || !h.owns(t) || !h.selection().length || wordsPicked()) return;
      const cut = e.type === "cut";
      if (cut && h.readOnly) return;
      const taken = take();
      if (!taken) return;
      e.preventDefault();
      e.clipboardData.setData("text/plain", taken.words);
      try { e.clipboardData.setData(SHAPES_TYPE, writeShapes(taken.shapes)); } catch { /* a clipboard that keeps only text: the shapes are remembered here */ }
      // A cut says what it took off the board; a copy changes nothing to see, so it is told.
      if (cut) h.remove(); else h.tell(copiedWords(taken.shapes));
    };
    const onPaste = (e: ClipboardEvent) => {
      const h = live.current, t = e.target as HTMLElement | null;
      if (e.defaultPrevented || !h.ready || h.readOnly || !h.idle() || isTyping(t) || inDialog(t)) return;
      const text = e.clipboardData?.getData("text/plain") ?? "";
      const shapes = readShapes(e.clipboardData?.getData(SHAPES_TYPE) ?? "") ?? (kept && text && sameWords(text, kept.words) ? kept.shapes : null);
      if (!shapes) {
        // A picture copied from a page or a screenshot. Words beside it (a table copied from a sheet carries both) are pasted as words.
        const pics = text.trim() ? [] : pictureFiles(e.clipboardData);
        if (pics.length && h.addPictures) { e.preventDefault(); seq.current++; h.addPictures(pics, spot(true)); return; }
        // Before an outline or a list is looked for: several addresses, one to a line, would read as one.
        if (e.clipboardData && h.addLinks?.(e.clipboardData, aimed.current ?? spot(true), aimed.current !== null)) { e.preventDefault(); seq.current++; }
        // Cells of a spreadsheet, or a table of a page or a note, before their words are read as an outline or a list.
        else if (e.clipboardData && h.addTable?.(e.clipboardData, aimed.current ?? spot(true))) { e.preventDefault(); seq.current++; }
        // A list with boxes too: its marks would read as an outline.
        else if (h.addChecklist?.(text, aimed.current ?? spot(true))) { e.preventDefault(); seq.current++; }
        return;
      }
      e.preventDefault();
      seq.current++;
      place(shapes, spot(true));
    };
    // The last to be asked (App.tsx calls this hook after the ones that read Mermaid, outlines and lists).
    const onWords = (e: ClipboardEvent) => {
      const h = live.current, t = e.target as HTMLElement | null;
      if (e.defaultPrevented || !h.ready || h.readOnly || !h.idle() || isTyping(t) || inDialog(t)) return;
      const box = wordsBox(e.clipboardData?.getData("text/plain") ?? "", h.measure);
      if (!box) return;
      e.preventDefault();
      if (box === "long") h.say(`Text is at most ${MAX_TEXT} characters. Paste it in parts.`, false);
      else h.addWords(box.words, box, aimed.current ?? spot(true));
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("copy", onCopy);
    window.addEventListener("cut", onCopy);
    // In the capture phase: the words beside the shapes may read as an outline, which has a paste of its own.
    window.addEventListener("paste", onPaste, true);
    window.addEventListener("paste", onWords);
    return () => {
      seq.current++;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("cut", onCopy);
      window.removeEventListener("paste", onPaste, true);
      window.removeEventListener("paste", onWords);
    };
  }, []);

  useEffect(() => {
    const idle = (c: CommandContext) => !c.presenting;
    const undo = [
      commands.register({ id: "edit.copy", label: "Copy selection", shortcut: "Mod+C", keywords: ["clipboard", "shapes"], enabled: (c) => idle(c) && needsSelection(c), run: () => api.current?.copy() }),
      commands.register({ id: "edit.cut", label: "Cut selection", shortcut: "Mod+X", keywords: ["clipboard", "move", "take"], enabled: (c) => idle(c) && needsEditableSelection(c), run: () => api.current?.cut() }),
      commands.register({ id: "edit.paste", label: "Paste", shortcut: "Mod+V", keywords: ["clipboard", "insert", "shapes"], enabled: (c) => idle(c) && needsEditable(c), run: () => api.current?.paste() }),
    ];
    return () => { for (const u of undo) u(); };
  }, []);

  return api.current;
}
