// What the pointer carries while files are dragged: a small sheet of paper, tilted as if it had just been picked up, or up to
// three of them fanned out with how many there are. The browser takes a picture of it once, so it lives for a moment only.
import type { CarriedFile } from "@mini/sdk/fileDrop";
import "./sheet.css";

export const SHEETS = 3;
/** "PDF" for a name that has an ending people know it by. */
const endingOf = (name: string): string => /[^.]\.([A-Za-z0-9]{1,5})$/.exec(name)?.[1]?.toUpperCase() ?? "";

export function sheetOf(files: readonly CarriedFile[], doc: Document): HTMLElement {
  const make = (tag: string, cls: string, words = "") => { const el = doc.createElement(tag); el.className = cls; el.textContent = words; return el; };
  const [first] = files, box = make("div", "carry"), n = Math.min(files.length, SHEETS);
  box.setAttribute("aria-hidden", "true");
  for (let i = n - 1; i >= 0; i--) {
    const sheet = make("div", `carry-sheet at-${i}`);
    // The one on top has its name; the ones under it only show an edge.
    if (i === 0 && first) sheet.append(make("span", "carry-ending", first.kind === "folder" ? "Folder" : endingOf(first.name)), make("span", "carry-name", first.name));
    box.append(sheet);
  }
  if (files.length > 1) box.append(make("span", "carry-count", String(files.length)));
  return box;
}

export function carryImage(data: DataTransfer, files: readonly CarriedFile[], doc: Document): void {
  if (typeof data.setDragImage !== "function") return;
  const box = sheetOf(files, doc);
  // It must be drawn to have its picture taken, so it stands outside the view until then. In `.files`, for its colours.
  (doc.querySelector(".files") ?? doc.body).append(box);
  data.setDragImage(box, 28, 20);
  setTimeout(() => box.remove(), 0);
}
