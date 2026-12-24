// Two quiet confirmations around the selection: a notice after a delete that offers Undo, and the Layers row of a shape
// picked on the board coming into view with a short highlight. Neither touches the board, hit-testing or exports.

import { stayedWords } from "./layerFlags";

/** How long the "Deleted … · Undo" notice stays before it leaves by itself. */
export const DELETE_NOTICE_MS = 5000;

/** What a person just deleted, in plain words, and how many locked shapes were left where they are. */
export function deletedText(n: number, stayed = 0): string {
  const went = n === 1 ? "Deleted 1 shape" : `Deleted ${n} shapes`;
  return stayed ? `${went}. ${stayedWords(stayed)}` : went;
}

/** The same for shapes hidden from the board's menu, with where they are now. */
export function hiddenText(n: number): string {
  return n === 1 ? "Hid 1 shape. It is still in Layers." : `Hid ${n} shapes. They are still in Layers.`;
}

/** The class a Layers row wears for its short highlight; the stylesheet fades it out. */
export const LAYER_FLASH = "layer-flash";

/**
 * Brings the Layers row of `id` into view and gives it a short highlight. Nothing happens when the row is not drawn yet
 * (a long list shows its rows in chunks) or when the person picked it in the list, where it already is in view.
 * `flash: false` only scrolls, as when the panel opens on a selection made earlier. Returns the row it revealed.
 */
export function revealLayerRow(list: HTMLElement | null, id: string | undefined, reduceMotion: boolean, flash = true): HTMLElement | null {
  if (!list || !id) return null;
  let row: HTMLElement | null = null;
  for (const el of list.querySelectorAll<HTMLElement>("[data-layer-id]")) if (el.dataset.layerId === id) { row = el; break; }
  if (!row) return null;
  try { row.scrollIntoView?.({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" }); } catch { /* an older engine without options */ }
  const done = row;
  if (!flash) return done;
  done.classList.remove(LAYER_FLASH);
  void done.offsetWidth; // start the highlight again when the same row is picked twice in a row
  done.classList.add(LAYER_FLASH);
  done.addEventListener("animationend", () => done.classList.remove(LAYER_FLASH), { once: true });
  return done;
}
