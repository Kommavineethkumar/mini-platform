// The stage's ground as `#rrggbb`: what `--ground` computes to on the root now (a theme pack's, in the current scheme).
// Read through a probe element, so any way a pack names a colour comes out as the browser's own `rgb()`. Null when the
// colour is not a plain opaque one (a mix, a gradient): the desktop app then keeps the last ground it was given.
export function groundHex(doc: Document = document): string | null {
  return probe("--ground", doc);
}

/**
 * The colour along the shell's top edge as `#rrggbb`: the frame's own background where it is a plain opaque colour, else the
 * sidebar's. A title bar the desktop draws above the page (Linux) takes it, so the two read as one surface.
 */
export function edgeHex(doc: Document = document): string | null {
  const shell = doc.querySelector(".shell");
  return (shell && hexOf(getComputedStyle(shell).backgroundColor)) || probe("--side", doc);
}

function probe(token: "--ground" | "--side", doc: Document): string | null {
  const el = doc.createElement("div");
  el.style.cssText = `position:fixed;width:0;height:0;visibility:hidden;background:var(${token})`;
  doc.body.appendChild(el);
  const c = getComputedStyle(el).backgroundColor;
  el.remove();
  return hexOf(c);
}

function hexOf(c: string): string | null {
  const m = /^rgb\((\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})\)$/.exec(c);
  if (!m) return null;
  return `#${[m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0")).join("")}`;
}
