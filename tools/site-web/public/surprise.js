// "Surprise me": swaps the page palette for a random one with guaranteed text contrast. Runs as a module so
// it can share palette.js; the page works without it and the button stays hidden until this has loaded.
import { PALETTE_VARS, randomPalette } from "/palette.js";

const surprise = document.getElementById("surprise");
const reset = document.getElementById("surprise-reset");
const status = document.getElementById("surprise-status");
const root = document.documentElement;

if (surprise && reset && status) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");

  // The browser cross-fades the change; with reduced motion, or no support, it is applied at once.
  const apply = (change) => {
    if (document.startViewTransition && !reduced.matches) document.startViewTransition(change);
    else change();
  };

  surprise.hidden = false;
  surprise.addEventListener("click", () => {
    const palette = randomPalette();
    apply(() => { for (const name of PALETTE_VARS) root.style.setProperty(name, palette[name]); });
    reset.hidden = false;
    status.textContent = "New colors applied.";
  });
  reset.addEventListener("click", () => {
    apply(() => { for (const name of PALETTE_VARS) root.style.removeProperty(name); });
    reset.hidden = true;
    surprise.focus();
    status.textContent = "Original colors restored.";
  });
}
