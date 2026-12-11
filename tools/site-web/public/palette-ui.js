import { PALETTE_VARS, parsePalette, randomPalette } from "./palette.js";

/** The sessionStorage key shared with palette-boot.js, which applies the stored palette before first paint. */
export const STORAGE_KEY = "mini-site-palette";

/**
 * Wires the "Surprise me" and "Reset colors" buttons. The environment is passed in so tests can supply stubs:
 * `doc` is the document, `reducedMotion()` says whether the visitor asked for less motion, and `storage()` returns
 * sessionStorage (it may throw when storage is blocked, and then the choice is simply not kept). `loadPacks()`
 * resolves to Mini's real theme packs as `{ id, name, palette }`; the "Mini themes" button cycles through them and
 * stays hidden when there are none. A pack is stored like a random palette, so reload and Reset treat both alike.
 */
export function setupSurprise({ doc, reducedMotion, storage, random = randomPalette, loadPacks = async () => [] }) {
  const surprise = doc.getElementById("surprise");
  const themes = doc.getElementById("surprise-pack");
  const reset = doc.getElementById("surprise-reset");
  const status = doc.getElementById("surprise-status");
  if (!surprise || !themes || !reset || !status) return;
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
  let current = saved; // the palette on the page now, whichever way it got there
  if (saved) paint(saved);
  else if (raw !== null) { clear(); remember(null); }

  surprise.hidden = false;
  reset.hidden = !saved;
  const show = (palette, message) => {
    apply(() => paint(palette));
    current = palette;
    remember(palette);
    reset.hidden = false;
    status.textContent = message;
  };
  surprise.addEventListener("click", () => show(random(), "New colors applied."));

  // Only packs that still read well are offered, however the file was produced.
  let packs = [];
  let next = 0;
  loadPacks().then((list) => {
    packs = list.map((pack) => ({ name: pack.name, palette: parsePalette(JSON.stringify(pack.palette)) })).filter((pack) => pack.palette);
    themes.hidden = packs.length === 0;
    // After a reload the cycle carries on from the stored pack instead of starting over at the first.
    // `current` is read now, so a click that landed before the packs did is respected.
    const at = current ? packs.findIndex((pack) => PALETTE_VARS.every((name) => pack.palette[name] === current[name])) : -1;
    if (at >= 0) next = at + 1;
  }, () => {});
  themes.addEventListener("click", () => {
    const pack = packs[next % packs.length];
    next += 1;
    show(pack.palette, `${pack.name} theme colors applied.`);
  });
  reset.addEventListener("click", () => {
    apply(clear);
    current = null;
    remember(null);
    reset.hidden = true;
    surprise.focus();
    status.textContent = "Original colors restored.";
  });
}
