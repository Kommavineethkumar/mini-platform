// Where a snippet or symbol picked in the palette goes (flow SRC-11): at the cursor when the person was typing in Mini when
// they opened the palette, else onto the clipboard as before, and the toast says which.
//
// The palette notes where the keyboard was before it took focus (`caretSpot`): a text field or editable region of the
// shell's own pages (with its caret, since the palette's field takes the selection away), or an app's pane. A shell field
// gets the text directly. An app's pane is a sandboxed frame the shell cannot reach into, so its app is asked
// (`command text.insert {text}`, sdk/types/textInsert.ts); it answers whether a field there took it. Nothing leaves the
// device: the text goes into Mini's own field, or the clipboard. The floating palette has no such place and copies.
import * as MINI from "@mini/types/appIds";
import { TEXT_INSERT, insertAtCaret, isEditableRegion, isTextBox, parseTextInsertAnswer, type SavedCaret, type TextInsertKeep } from "@mini/types/textInsert";
import { callFrame, frameById } from "../bridge";

/** Where the person was typing when the palette opened. */
export type CaretSpot =
  | { kind: "field"; el: HTMLElement; caret: SavedCaret }
  | { kind: "pane"; frame: HTMLIFrameElement; itemId: string };

/** How long an app may take to say whether it took the text. */
export const PANE_INSERT_MS = 1500;

/** The caret spot for what had focus (read before the palette takes it): a typing field, an app pane, or nothing. */
export function caretSpot(el: Element | null): CaretSpot | null {
  if (!el?.isConnected) return null;
  if (el.closest(".palette")) return null;
  if (isTextBox(el)) {
    const start = el.selectionStart ?? el.value.length;
    return { kind: "field", el, caret: { start, end: el.selectionEnd ?? start } };
  }
  if (isEditableRegion(el)) {
    let caret: Range | null = null;
    try {
      const sel = el.ownerDocument.getSelection();
      if (sel?.rangeCount && el.contains(sel.getRangeAt(0).commonAncestorContainer)) caret = sel.getRangeAt(0).cloneRange();
    } catch { caret = null; }
    return { kind: "field", el, caret };
  }
  if (el.tagName === "IFRAME") {
    const itemId = (el as HTMLIFrameElement).dataset.item;
    if (itemId) return { kind: "pane", frame: el as HTMLIFrameElement, itemId };
  }
  return null;
}

/** Apps where a line break typed at the caret runs the line. */
const RUNS_LINES: ReadonlySet<string> = new Set([MINI.terminal]);
/** Where text an app wrote may be typed: `spot`, but not several lines into a terminal, which would run them unread. Then it is copied. */
export function spotForAppText(spot: CaretSpot | null, text: string, appOf: (itemId: string) => string | undefined): CaretSpot | null {
  return spot?.kind === "pane" && /[\r\n]/.test(text) && RUNS_LINES.has(appOf(spot.itemId) ?? "") ? null : spot;
}

export interface PutDeps {
  /** Ask the pane's app to insert, over `was` alone when that is given; true when it says a field took it. */
  askPane: (itemId: string, frame: HTMLIFrameElement, text: string, keep?: TextInsertKeep, was?: string) => Promise<boolean>;
}

const defaultDeps: PutDeps = {
  askPane: async (itemId, frame, text, keep, was) => {
    const ctx = frameById(itemId);
    if (!ctx?.ready || !frame.isConnected) return false;
    // The keyboard goes back to the pane first, so the field there has focus again when its app types into it.
    frame.focus({ preventScroll: true });
    const reply = await callFrame(ctx, TEXT_INSERT, { text, ...(keep ? { keep } : {}), ...(was ? { was } : {}) }, PANE_INSERT_MS);
    return !reply.error && parseTextInsertAnswer(reply.output).inserted;
  },
};

/** Put `text` where the person was typing, only over the selected text `was` when that is given. True when it went in; false when there is nowhere to put it (copy instead). */
export async function putAtCaret(spot: CaretSpot | null, text: string, deps: PutDeps = defaultDeps, keep?: TextInsertKeep, was?: string): Promise<boolean> {
  if (!spot || !text) return false;
  if (spot.kind === "field") return insertAtCaret(spot.el, text, spot.caret, keep, was);
  try { return await (keep || was ? deps.askPane(spot.itemId, spot.frame, text, keep, was) : deps.askPane(spot.itemId, spot.frame, text)); } catch { return false; }
}

/** What the toast says, for a symbol or a snippet. */
export interface Said { inserted: string; copied: string; failed: string }

export const symbolSaid = (value: string): Said => ({
  inserted: `Inserted ${value} at the cursor.`,
  copied: `Copied ${value}`,
  failed: "Mini could not copy that. Select the result and copy it.",
});

export const snippetSaid = (title: string): Said => ({
  inserted: `Inserted “${title}” at the cursor.`,
  copied: `Copied “${title}”.`,
  failed: "Mini could not access the clipboard.",
});

export interface DeliverDeps extends Partial<PutDeps> {
  copy: (text: string) => Promise<void>;
  toast: (msg: string, opts: { icon: string; private?: boolean }) => void;
}

/**
 * Insert at the caret spot, or copy when there is none or it would not take the text; then one toast that says which
 * happened (`quiet`: no toast, for the floating palette, which has none). Answers what happened.
 */
export async function deliverText(spot: CaretSpot | null, text: string, said: Said, deps: DeliverDeps, quiet = false, keep?: TextInsertKeep, was?: string): Promise<"inserted" | "copied" | "failed"> {
  if (spot && await putAtCaret(spot, text, deps.askPane ? { askPane: deps.askPane } : defaultDeps, keep, was)) {
    if (!quiet) deps.toast(said.inserted, { icon: "check", private: true });
    return "inserted";
  }
  try {
    await deps.copy(text);
    if (!quiet) deps.toast(said.copied, { icon: "copy", private: true });
    return "copied";
  } catch {
    if (!quiet) deps.toast(said.failed, { icon: "warn" });
    return "failed";
  }
}
