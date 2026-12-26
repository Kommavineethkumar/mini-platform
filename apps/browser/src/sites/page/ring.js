// The page side of "your save changed this": a soft ring round the part, for a moment. Drawn in a layer of its own over the page, which
// ignores the pointer and is taken out again; the page's own things are not changed. When the part is not in sight, a small button
// at that edge goes there. `ask`: { x, y, w, h } in parts of the page's width, from its top; { words } on the button.
//
// Loaded as text (`?raw`) and evaluated: one expression, a function of the ask.
((ask) => {
  const KEY = "__miniRing", HOLD = 1500, WAIT = 7000;
  window[KEY]?.();
  const doc = document.documentElement, by = Math.max(doc.clientWidth, 1), calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const host = document.createElement("mini-ring"), root = host.attachShadow({ mode: "closed" });
  host.style.cssText = "all:initial;position:absolute;left:0;top:0;width:0;height:0;z-index:2147483646;pointer-events:none";
  const end = () => { host.remove(); if (window[KEY] === end) delete window[KEY]; };
  window[KEY] = end;
  const color = ask.color || "Highlight", pad = 6, x = Math.max(2, ask.x * by - pad), y = Math.max(2, ask.y * by - pad), w = Math.min(by - x - 2, ask.w * by + 2 * pad), h = ask.h * by + 2 * pad;
  const ring = () => {
    const r = document.createElement("div");
    r.style.cssText = `position:absolute;box-sizing:border-box;left:${x}px;top:${y}px;width:${w}px;height:${h}px;border-radius:10px;border:2px solid ${color};box-shadow:0 0 0 4px color-mix(in srgb, ${color} 22%, transparent)`;
    root.replaceChildren(r);
    if (calm) { setTimeout(end, HOLD); return; }
    r.animate([{ opacity: 0, transform: "scale(1.02)" }, { opacity: 1, transform: "none", offset: 0.15 }, { opacity: 1, offset: 0.65 }, { opacity: 0 }], { duration: HOLD, easing: "ease-out" }).onfinish = end;
  };
  document.body.append(host);
  const top = scrollY, low = top + innerHeight, below = y > low - 24, above = y + h < top + 24;
  if (!below && !above) { ring(); return true; }
  const go = document.createElement("button");
  go.type = "button";
  go.textContent = `${ask.words} ${below ? "↓" : "↑"}`;
  go.style.cssText = `all:initial;position:fixed;left:50%;transform:translateX(-50%);${below ? "bottom" : "top"}:14px;pointer-events:auto;cursor:pointer;padding:7px 13px;border-radius:999px;background:#1f1f22;color:#fff;font:500 13px/1.3 system-ui,sans-serif;box-shadow:0 4px 18px rgb(0 0 0 / .25)`;
  const gone = setTimeout(end, WAIT);
  go.addEventListener("click", () => { clearTimeout(gone); scrollTo({ top: Math.max(0, y - innerHeight / 3), behavior: calm ? "auto" : "smooth" }); go.remove(); setTimeout(ring, calm ? 0 : 450); });
  root.append(go);
  return true;
})
