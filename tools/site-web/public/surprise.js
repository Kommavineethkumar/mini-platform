// "Surprise me": swaps the page palette for a random one with guaranteed text contrast. Runs as a module so
// it can share palette.js; the page works without it and the button stays hidden until this has loaded.
import { setupSurprise } from "./palette-ui.js";

const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
setupSurprise({ doc: document, reducedMotion: () => reduced.matches, storage: () => sessionStorage });
