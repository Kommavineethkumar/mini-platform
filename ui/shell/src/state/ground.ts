// The stage's ground as `#rrggbb`: what `--ground` computes to on the root now (a theme pack's, in the current scheme).
// Read through a probe element, so any way a pack names a colour comes out as the browser's own `rgb()`. Null when the
// colour is not a plain opaque one (a mix, a gradient): the desktop app then keeps the last ground it was given.
export function groundHex(doc: Document = document): string | null {
  const probe = doc.createElement("div");
  probe.style.cssText = "position:fixed;width:0;height:0;visibility:hidden;background:var(--ground)";
  doc.body.appendChild(probe);
  const c = getComputedStyle(probe).backgroundColor;
  probe.remove();
  const m = /^rgb\((\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})\)$/.exec(c);
  if (!m) return null;
  return `#${[m[1], m[2], m[3]].map((n) => Math.min(255, Number(n)).toString(16).padStart(2, "0")).join("")}`;
}
