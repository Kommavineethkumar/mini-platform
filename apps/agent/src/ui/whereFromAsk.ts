// The selected words of an answer, and asking where they come from: on the shell's card beside the selection (it offers the row
// when this app says it can answer, CONTRACT § 5 "Selection report"), or in the answer's own menu. Both open the same panel, in the
// answer's row (MessageMenu.tsx, WhereFrom.tsx). Nothing is worked out until the press, and nothing of it leaves this app.
import { SELECTION_WHERE, type Mini } from "@mini/sdk";
import { selectionIn } from "./notesFromChat";

/** Set on an answer's menu when there is something it read to look in. */
export const READABLE = "data-readable";
/** Sent to an answer's row to open the panel for the words selected in it; the menu there cancels it once it has. */
export const WHERE_EVENT = "ag-where-from";

/** Selected words and where they stand: on screen now, and in the page while the panel is open. */
export interface Picked { text: string; range: Range; at: { left: number; top: number; bottom: number; width: number } }

/** The words selected in an answer's row, or nothing when the selection is elsewhere. */
export function pickedIn(row: Element | null | undefined): Picked | undefined {
  const text = selectionIn(row);
  const range = text ? row?.ownerDocument.getSelection()?.getRangeAt(0).cloneRange() : undefined;
  if (!range) return undefined;
  const r = range.getBoundingClientRect?.();
  return { text, range, at: { left: r?.left ?? 0, top: r?.top ?? 0, bottom: r?.bottom ?? 0, width: r?.width ?? 0 } };
}

/** The row of the answer the selection is in: its own text, not the message box, a step's output or another page. */
export function rowOfSelection(doc: Document): HTMLElement | null {
  const sel = doc.getSelection?.();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const at = sel.getRangeAt(0).commonAncestorContainer, el = at.nodeType === 1 ? (at as Element) : at.parentElement;
  return el?.closest(".msg-agent") ? el.closest<HTMLElement>("[data-item]") : null;
}
/** That row, when the answer read something. */
function answerSelected(doc: Document): HTMLElement | null {
  const row = rowOfSelection(doc);
  return row?.querySelector(`[${READABLE}]`) ? row : null;
}

/** Say to the shell when selected words can be asked about, and answer its row. Returns the function that stops both. */
export function offerWhereFrom(m: Pick<Mini, "ui" | "handle">, doc: Document = document): () => void {
  const say = m.ui.selectionFrom?.(({ editable }) => (!editable && answerSelected(doc) ? { whereFrom: true } : null));
  const answer = m.handle(SELECTION_WHERE, () => {
    const row = answerSelected(doc);
    return { ok: !!row && !row.dispatchEvent(new CustomEvent(WHERE_EVENT, { cancelable: true })) };
  });
  return () => { say?.(); answer(); };
}
