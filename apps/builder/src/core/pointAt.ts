// Point at the part (Trail, Labs: Builder `labsTrail`, no switch of its own; docs/design/trail.md "Point at the part"). A note
// that came home from a board or a review session about one part of the app ("On “Save”: make it bigger") outlines that part
// in the live preview while the note is under the pointer or has the keyboard focus, so nobody has to hunt for Save.
//
// What it matches: the app's headings (h1 to h3), buttons and fields, named exactly as `partsOf` (core/app/changes.ts) names
// them, the same words a board's sketch and a session's card about a part were made from. A part is matched by its words only,
// exactly; every part with those words is outlined. Nothing matches, nothing shows.
//
// What crosses into the frame: one command, `point-at`, with the part's words as plain text (or null to clear), whether smooth
// scrolling is allowed, and Mini's accent as a checked colour. The words are only ever compared, never put into the page as
// markup or a selector. The frame's overlay takes no clicks and is gone when cleared; it never changes the app's own DOM.
//
// `partWords`, `readPointAt`, `accentOf` and `findParts` run in Builder and, from their source text, inside the frame
// (`buildAppDoc` with `pointAt`), so they must not close over anything.

/** The command's type on the preview channel. */
export const POINT_AT = "point-at";

/** At most this many characters of a part's words, as `partsOf` cuts them. A note's part longer than this names no part. */
export const POINT_AT_WORDS = 60;

/**
 * The words a part of the app goes by, by the same rules as `partsOf` in core/app/changes.ts: a heading's text, a button's
 * text (else its value, label or title), a field's label (its aria-label, a `label for`, the label around it, else its
 * placeholder or name), one line, cut to 60 with "…". Null for anything that is not a heading, button or field, or has no words.
 */
export function partWords(el: Element): string | null {
  const clean = (s: string | null | undefined): string => {
    const t = (s ?? "").replace(/\s+/g, " ").trim();
    return t.length > 60 ? `${t.slice(0, 59)}…` : t;
  };
  const tag = el.tagName.toLowerCase();
  const type = (el.getAttribute("type") ?? "").toLowerCase();
  if (/^h[1-3]$/.test(tag)) return clean(el.textContent) || null;
  if (tag === "button" || ((tag === "input" || tag === "textarea" || tag === "select") && (type === "button" || type === "submit"))) {
    return clean(el.textContent) || clean(el.getAttribute("value")) || clean(el.getAttribute("aria-label")) || clean(el.getAttribute("title")) || null;
  }
  if ((tag === "input" || tag === "textarea" || tag === "select") && type !== "hidden") {
    const id = el.getAttribute("id");
    let label: Element | null = null;
    if (id) { try { label = el.ownerDocument.querySelector(`label[for="${id.replace(/["\\]/g, "\\$&")}"]`); } catch { label = null; } }
    return clean(el.getAttribute("aria-label")) || clean(label?.textContent) || clean(el.closest("label")?.textContent)
      || clean(el.getAttribute("placeholder")) || clean(el.getAttribute("name")) || null;
  }
  return null;
}

/**
 * The app's parts named `words`, in page order, leaving out Mini's own marks (the overlays of Show where it changed, Watch it
 * work, Point at your app, Change the words, Quick style and this one). `wordsOf` is `partWords`, passed in so this also runs
 * from its source text inside the frame.
 */
export function findParts(doc: Document, words: string, wordsOf: (el: Element) => string | null): Element[] {
  if (!doc.body || !words) return [];
  const out: Element[] = [];
  for (const el of Array.from(doc.body.querySelectorAll("h1, h2, h3, button, input, textarea, select"))) {
    if (el.closest("[data-mini-pointat],[data-mini-watch],[data-mini-where],[data-mini-point],[data-mini-words],[data-mini-look]")) continue;
    if (wordsOf(el) === words) out.push(el);
  }
  return out;
}

/** The words a note's part is matched by: one line, trimmed. Null when it has none or is too long to be a part's words. */
export function pointWords(part: string | null | undefined): string | null {
  if (typeof part !== "string") return null;
  const t = part.replace(/\s+/g, " ").trim();
  return t && t.length <= POINT_AT_WORDS ? t : null;
}

/** A colour Builder may draw the outline in: `#rgb`, `#rrggbb` or `rgb(r, g, b)`, else null (the frame uses its own accent). */
export function accentOf(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 32) return null;
  const s = v.trim().toLowerCase();
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(s)) return s;
  const m = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(s);
  if (!m?.slice(1).every((c) => Number(c) <= 255)) return null;
  // style-ok: rebuilds a colour Mini's theme gave, after checking each channel; not a hard-coded value.
  return `rgb(${m[1]}, ${m[2]}, ${m[3]})`;
}

/** The body of a `point-at` command: the words to outline (null clears), whether scrolling may be smooth, and the outline's colour. */
export interface PointAt { words: string | null; smooth: boolean; accent?: string }

/** The command for a note's part, or the one that clears. Words that cannot name a part clear too. */
export function pointAtMessage(part: string | null | undefined, o: { smooth: boolean; accent?: unknown }): PointAt {
  const words = pointWords(part);
  const accent = accentOf(o.accent);
  return { words, smooth: words !== null && o.smooth === true, ...(words !== null && accent ? { accent } : {}) };
}

/**
 * Reads a `point-at` command strictly: the envelope (`mini_preview_cmd`, `channel`, `type`) and exactly `words` (a part's
 * words, or null), `smooth` (a boolean) and an optional checked `accent`. Any other key, type or length is refused (null).
 */
export function readPointAt(d: unknown): PointAt | null {
  if (typeof d !== "object" || d === null || Array.isArray(d)) return null;
  const r = d as Record<string, unknown>;
  const allowed = ["mini_preview_cmd", "channel", "type", "words", "smooth", "accent"];
  if (Object.keys(r).some((k) => !allowed.includes(k))) return null;
  if (r.type !== "point-at" || typeof r.smooth !== "boolean") return null;
  const w = r.words;
  if (w !== null && (typeof w !== "string" || !w || w.length > 60 || /[\r\n\t]/.test(w) || w !== w.trim())) return null;
  let accent: string | undefined;
  if ("accent" in r) {
    const a = r.accent;
    if (typeof a !== "string" || !(/^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/.test(a) || /^rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)$/.test(a))) return null;
    accent = a;
  }
  return { words: w as string | null, smooth: r.smooth, ...(accent ? { accent } : {}) };
}

/**
 * Serialised into an html app's preview (`buildAppDoc` with `pointAt`). On `point-at` from the parent, on its own channel, it
 * outlines every shown part with those words, scrolls the first into view only when none is in view (smoothly only when the
 * command allows it and the system does not ask for less motion), and keeps the outlines on their parts: as the page scrolls
 * or resizes, and, while a part is pointed at, as the app changes (a MutationObserver on the body and a ResizeObserver on the
 * parts, at most one re-find and re-place per frame, changes inside Mini's own overlays ignored). A part that goes away fades
 * out and comes back with its words. Moving from one note to the next while an outline shows, or just after it went, the first
 * outline glides to the new part (transform only) when motion is allowed, else simply moves. A `point-at` with no words takes
 * the outlines away and disconnects the observers. It must not close over anything.
 */
export function bootPointAt(win: Window, cfg: { channel: string }, wordsOf: (el: Element) => string | null,
  read: (d: unknown) => { words: string | null; smooth: boolean; accent?: string } | null,
  find: (doc: Document, words: string, wordsOf: (el: Element) => string | null) => Element[]) {
  const doc = win.document;
  // Mini's own overlays, as findParts leaves them out: changes inside them never re-place the outline.
  const MINE = "[data-mini-pointat],[data-mini-watch],[data-mini-where],[data-mini-point],[data-mini-words],[data-mini-look]";
  const FADE = "opacity .15s ease-out"; // style-ok: the kit's 150 ms, inside the sandboxed app, which has no kit tokens
  const GLIDE = "transform .15s ease-out,opacity .15s ease-out"; // style-ok: the kit's 150 ms, inside the sandboxed app
  const GLIDE_AFTER = 300; // ms after a clear within which the next note's outline still glides from the last one
  type Box = [number, number, number, number];
  type Ring = { g: HTMLElement; el: Element | null; b: Box | null };
  const obs = win as unknown as { MutationObserver?: typeof MutationObserver; ResizeObserver?: typeof ResizeObserver };
  const frame = (f: () => void) => { if (win.requestAnimationFrame) win.requestAnimationFrame(f); else setTimeout(f, 16); };
  let layer: HTMLElement | null = null;
  let rings: Ring[] = [];
  let on: { words: string; fade: boolean } | null = null;
  let gen = 0;
  let queued = false;
  let mo: MutationObserver | null = null;
  let ro: ResizeObserver | null = null;
  let watched: Element[] = [];
  let leaving: { l: HTMLElement; t: ReturnType<typeof setTimeout> } | null = null;
  let last: { b: Box; at: number } | null = null;
  const boxOf = (el: Element): Box => {
    const r = el.getBoundingClientRect();
    return [Math.round(r.left - 4), Math.round(r.top - 4), Math.round(r.width + 8), Math.round(r.height + 8)];
  };
  const put = (g: HTMLElement, b: Box) => {
    g.style.transform = `translate(${b[0]}px,${b[1]}px)`;
    g.style.width = `${b[2]}px`;
    g.style.height = `${b[3]}px`;
  };
  const shown = (): Ring | undefined => rings.find((r) => r.b && r.el && r.g.style.opacity !== "0");
  const unwatch = () => {
    mo?.disconnect();
    ro?.disconnect();
    mo = null;
    ro = null;
    watched = [];
  };
  const drop = () => {
    gen++;
    queued = false;
    unwatch();
    if (leaving) { clearTimeout(leaving.t); leaving.l.remove(); leaving = null; }
  };
  const clear = () => {
    const was = shown();
    last = was?.b ? { b: was.b, at: Date.now() } : null;
    const l = layer;
    const fade = on?.fade === true;
    drop();
    if (l && fade) {
      // It fades rather than blinks, so a next note's outline can glide out of it.
      l.style.transition = FADE;
      l.style.opacity = "0";
      leaving = { l, t: setTimeout(() => { l.remove(); if (leaving?.l === l) leaving = null; }, 160) };
    } else l?.remove();
    layer = null;
    rings = [];
    on = null;
  };
  // Re-finds the parts and puts an outline on each; `from` is the box the first outline glides from.
  const sync = (from: Box | null, accent?: string): Element[] => {
    if (!on) return [];
    const fade = on.fade;
    const els = find(doc, on.words, wordsOf).filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    const same = els.length === watched.length && els.every((el, i) => el === watched[i]);
    if (!same) {
      watched = els;
      if (ro) { ro.disconnect(); for (const el of els) ro.observe(el); }
    }
    if (!els.length) {
      // The part went away: its outline fades out, and comes back with it.
      for (const r of rings) { r.el = null; r.g.style.opacity = "0"; }
      return els;
    }
    if (!layer) {
      const l = doc.createElement("div");
      l.setAttribute("data-mini-pointat", "");
      l.setAttribute("aria-hidden", "true");
      l.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483645;"; // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
      // A colour Builder checked, set as a value, never as text in a style sheet.
      l.style.setProperty("--mp", accent ?? "var(--accent,#4f6bed)"); // style-ok: the app's own accent, else a plain blue, inside the sandboxed app
      doc.documentElement.append(l);
      layer = l;
    }
    const next: Ring[] = [];
    els.forEach((el, i) => {
      const b = boxOf(el);
      const had = rings[i];
      if (had) {
        put(had.g, b);
        if (had.g.style.opacity === "0") had.g.style.opacity = fade ? "1" : "";
        next.push({ g: had.g, el, b });
        return;
      }
      const g = doc.createElement("div");
      g.setAttribute("data-mini-pointat", "");
      g.style.cssText = `position:fixed;left:0;top:0;transform-origin:0 0;border-radius:8px;box-shadow:0 0 0 2px var(--mp),0 0 0 6px color-mix(in srgb,var(--mp) 22%,transparent);${fade ? `opacity:0;transition:${FADE};` : ""}`; // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
      (layer as HTMLElement).append(g);
      next.push({ g, el, b });
      if (i === 0 && from && fade) {
        // Glide: start on the last part's box (the new size, scaled to the old), then move to the new one.
        put(g, b);
        g.style.transform = `translate(${from[0]}px,${from[1]}px) scale(${from[2] / b[2]},${from[3] / b[3]})`;
        g.style.opacity = "1";
        void g.offsetWidth;
        g.style.transition = GLIDE;
        put(g, b);
        const k = gen;
        setTimeout(() => { if (k === gen) g.style.transition = FADE; }, 160);
        return;
      }
      put(g, b);
      if (fade) frame(() => { g.style.opacity = "1"; });
    });
    for (const r of rings.slice(els.length)) r.g.remove();
    rings = next;
    return els;
  };
  const schedule = () => {
    if (!on || queued) return;
    queued = true;
    const k = gen;
    frame(() => { if (k !== gen) return; queued = false; sync(null); });
  };
  const ours = (n: Node | null): boolean => {
    const e = n ? (n.nodeType === 1 ? (n as Element) : n.parentElement) : null;
    return !!e?.closest?.(MINE);
  };
  const mine = (r: MutationRecord): boolean => {
    if (ours(r.target)) return true;
    if (r.type !== "childList") return false;
    const ns = [...Array.from(r.addedNodes), ...Array.from(r.removedNodes)];
    return ns.length > 0 && ns.every(ours);
  };
  const watch = () => {
    if (obs.MutationObserver && doc.body) {
      mo = new obs.MutationObserver((recs) => { if (recs.some((r) => !mine(r))) schedule(); });
      mo.observe(doc.body, { subtree: true, childList: true, attributes: true, characterData: true });
    }
    if (obs.ResizeObserver) {
      ro = new obs.ResizeObserver(() => schedule());
      for (const el of watched) ro.observe(el);
    }
  };
  const follow = () => {
    for (const r of rings) if (r.el) { r.b = boxOf(r.el); put(r.g, r.b); }
  };
  win.addEventListener("scroll", follow, { capture: true, passive: true });
  win.addEventListener("resize", follow, { passive: true });
  const show = (words: string, smooth: boolean, accent?: string) => {
    const reduce = win.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    const fade = smooth && !reduce;
    const was = shown();
    const from: Box | null = was?.b ?? (last && Date.now() - last.at <= GLIDE_AFTER ? last.b : null);
    drop();
    layer?.remove();
    layer = null;
    rings = [];
    last = null;
    on = { words, fade };
    const els = sync(from, accent);
    watch();
    if (!els.length) return;
    const H = win.innerHeight || doc.documentElement.clientHeight;
    const W = win.innerWidth || doc.documentElement.clientWidth;
    const inView = els.some((el) => { const r = el.getBoundingClientRect(); return r.bottom > 0 && r.top < H && r.right > 0 && r.left < W; });
    if (!inView) {
      try { els[0]?.scrollIntoView({ block: "center", inline: "nearest", behavior: fade ? "smooth" : "auto" }); } catch { /* old engine */ }
      follow();
    }
  };
  win.addEventListener("message", (e: MessageEvent) => {
    const d = e.data;
    if (e.source !== win.parent || !d || d.mini_preview_cmd !== 1 || d.channel !== cfg.channel || d.type !== "point-at") return;
    const m = read(d);
    if (!m) return;
    if (m.words === null) clear();
    else show(m.words, m.smooth, m.accent);
  });
}
