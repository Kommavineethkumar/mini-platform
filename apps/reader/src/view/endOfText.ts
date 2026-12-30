// Dragging over the words of a page past the end of a line: the pages are words set one by one over a picture, so in the empty
// space beside them the browser looks for the nearest words after or before in the file, and the selection jumped to the next line,
// or to everything above it. While the button is down an unseen block lies under the words, put right beside the last word
// selected, so there the selection stays where it was. The way pdf.js's own viewer does it.

const CLASS = "endOfContent";

export function keepDragToLine(stage: HTMLElement): () => void {
  const doc = stage.ownerDocument, ends = new Map<HTMLElement, HTMLElement>();
  let before: Range | null = null, down = false;
  const endOf = (layer: HTMLElement): HTMLElement => {
    const known = ends.get(layer);
    if (known) return known;
    const end = doc.createElement("div");
    end.className = `${CLASS} active`;
    layer.append(end);
    ends.set(layer, end);
    return end;
  };
  const letGo = () => { down = false; before = null; for (const end of ends.values()) end.remove(); ends.clear(); };
  const press = (e: PointerEvent) => {
    letGo();
    const layer = e.button === 0 && e.target instanceof Element ? e.target.closest<HTMLElement>(".textLayer") : null;
    if (!layer || !stage.contains(layer)) return;
    down = true;
    endOf(layer);
  };
  const moved = () => {
    const sel = down ? doc.getSelection() : null;
    if (!sel?.rangeCount) return;
    const r = sel.getRangeAt(0);
    if (before && r.compareBoundaryPoints(Range.START_TO_START, before) === 0 && r.compareBoundaryPoints(Range.END_TO_END, before) === 0) return;
    // Which end the pointer has: the one that is not where it was.
    const atStart = !!before && (r.compareBoundaryPoints(Range.END_TO_END, before) === 0 || r.compareBoundaryPoints(Range.START_TO_END, before) === 0);
    before = r.cloneRange();
    let at: Node | null = atStart ? r.startContainer : r.endContainer;
    if (at.nodeType === 3) at = at.parentNode;
    // An end before the first letter of something belongs to the words before it.
    if (!atStart && r.endOffset === 0) {
      do { while (at && at !== stage && !at.previousSibling) at = at.parentNode; at = at?.previousSibling ?? null; } while (at && !at.childNodes.length);
    }
    const layer = at?.parentElement?.closest<HTMLElement>(".textLayer");
    if (!at?.parentElement || !layer || !stage.contains(layer)) return;
    const end = endOf(layer);
    if (at === end || at.contains(end)) return;
    // Only a block words can be selected to holds the end of a selection.
    end.style.userSelect = "text";
    at.parentElement.insertBefore(end, atStart ? at : at.nextSibling);
  };
  const win = doc.defaultView;
  doc.addEventListener("pointerdown", press, true);
  doc.addEventListener("selectionchange", moved);
  for (const t of ["pointerup", "pointercancel"] as const) doc.addEventListener(t, letGo, true);
  win?.addEventListener("blur", letGo);
  return () => {
    letGo();
    doc.removeEventListener("pointerdown", press, true);
    doc.removeEventListener("selectionchange", moved);
    for (const t of ["pointerup", "pointercancel"] as const) doc.removeEventListener(t, letGo, true);
    win?.removeEventListener("blur", letGo);
  };
}
