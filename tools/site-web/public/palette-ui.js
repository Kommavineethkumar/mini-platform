import { PALETTE_VARS, parsePalette, randomPalette } from "./palette.js";

/** The sessionStorage key shared with palette-boot.js, which applies the stored palette before first paint. */
export const STORAGE_KEY = "mini-site-palette";

/**
 * Wires the "Surprise me" and "Reset colors" buttons. The environment is passed in so tests can supply stubs:
 * `doc` is the document, `reducedMotion()` says whether the visitor asked for less motion, and `storage()` returns
 * sessionStorage (it may throw when storage is blocked, and then the choice is simply not kept).
 */
export function setupSurprise({ doc, reducedMotion, storage, random = randomPalette }) {
  const surprise = doc.getElementById("surprise");
  const reset = doc.getElementById("surprise-reset");
  const status = doc.getElementById("surprise-status");
  if (!surprise || !reset || !status) return;
  const style = doc.documentElement.style;

  // The browser cross-fades the change; with reduced motion, or no support, it is applied at once.
  const apply = (change) => {
    if (doc.startViewTransition && !reducedMotion()) doc.startViewTransition(change);
    else change();
  };
  const remember = (value) => {
    try { if (value) storage().setItem(STORAGE_KEY, JSON.stringify(value)); else storage().removeItem(STORAGE_KEY); } catch { /* storage blocked */ }
  };
  const paint = (palette) => { for (const name of PALETTE_VARS) style.setProperty(name, palette[name]); };
  const clear = () => { for (const name of PALETTE_VARS) style.removeProperty(name); };

  // palette-boot.js painted whatever looked like a palette; keep it only when it is whole and readable.
  let raw = null;
  try { raw = storage().getItem(STORAGE_KEY); } catch { /* storage blocked */ }
  const saved = parsePalette(raw);
  if (saved) paint(saved);
  else if (raw !== null) { clear(); remember(null); }

  surprise.hidden = false;
  reset.hidden = !saved;
  surprise.addEventListener("click", () => {
    const palette = random();
    apply(() => paint(palette));
    remember(palette);
    reset.hidden = false;
    status.textContent = "New colors applied.";
  });
  reset.addEventListener("click", () => {
    apply(clear);
    remember(null);
    reset.hidden = true;
    surprise.focus();
    status.textContent = "Original colors restored.";
  });
}
