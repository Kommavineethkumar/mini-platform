// A press that may become a drag picks out no words. The browser starts picking out a card's words before it knows the press for a
// drag, and what it picked opens Mini's menu for selected text over the board, in the middle of the drag. A double-click picks out a
// word as ever, and what was picked out before goes with the press, as it does on any other press.

/** For a mouse press on a card that can be dragged: its words are left alone until the button is let go or the drag ends. */
export function pressWithoutWords(card: HTMLElement, clicks: number): void {
  if (clicks > 1) return;
  const doc = card.ownerDocument;
  doc.getSelection()?.removeAllRanges();
  card.dataset.pressed = "";
  const over = () => { delete card.dataset.pressed; for (const type of ENDS) doc.removeEventListener(type, over, true); };
  for (const type of ENDS) doc.addEventListener(type, over, true);
}
const ENDS = ["mouseup", "dragend", "mousedown"] as const;
