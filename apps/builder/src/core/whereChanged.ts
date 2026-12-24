// Show where it changed (Labs, Builder setting `labsWhereChanged`, off by default; design: docs/design/builder-where.md). When a
// change is kept and the new version of the app shows, Builder's own pointer, named "Builder", moves through the app to each
// part that is new or changed and rings it for a moment ("New", "Changed"), then fades. The person leads: the moment they move
// the pointer, press a key or scroll in the app, Builder's pointer steps back and fades. Under the change in the chat a quiet
// line says how many places changed, with Show me to walk through them again.
//
// How it knows what changed: every version, once it has settled, writes a short note about each visible part (its place in
// the page, and a fingerprint of its own words, a few attributes and the computed look). The note of the version before is sent
// back with the new one, and the frame compares: a fingerprint the old version also had is not new, wherever it moved to.
//
// Nothing here widens what the app may do: the script runs inside the same sandboxed preview frame (opaque origin, no network),
// it only reads the page and draws an overlay that takes no clicks, and it never presses anything in the app. Pure helpers
// below; `bootWhere` is serialised into the preview document by `buildAppDoc` when the lab is on.

/** The Builder setting that turns the lab on. */
export const WHERE_SETTING = "labsWhereChanged";

export function whereOn(settings: Record<string, unknown> | undefined | null): boolean {
  return settings?.[WHERE_SETTING] === true;
}

/** One visible part of a version: where it is (a CSS path from `body`) and its fingerprint. */
export type Mark = readonly [path: string, sig: string];

/** At most this many parts are noted per version, top to bottom; a page with more is noted as far as this. */
export const MAX_MARKS = 600;
/** Builder's pointer visits at most this many places; the rest are counted. */
export const MAX_STOPS = 5;

/** Reads a `marks` message from the frame; anything malformed is dropped. */
export function readMarks(data: Record<string, unknown>): Mark[] | null {
  const raw = data.marks;
  if (!Array.isArray(raw)) return null;
  const out: Mark[] = [];
  for (const m of raw.slice(0, MAX_MARKS)) {
    if (!Array.isArray(m) || m.length !== 2) continue;
    const [path, sig] = m;
    if (typeof path !== "string" || typeof sig !== "string" || !path || path.length > 600 || sig.length > 600) continue;
    out.push([path, sig]);
  }
  return out;
}

/** What the frame found and walked through. */
export interface Toured { added: number; changed: number; removed: number }

/** Reads a `toured` message from the frame; anything malformed is dropped. */
export function readToured(data: Record<string, unknown>): Toured | null {
  const n = (v: unknown) => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v < 100_000 ? v : null);
  const added = n(data.added), changed = n(data.changed), removed = n(data.removed);
  if (added === null || changed === null || removed === null) return null;
  return { added, changed, removed };
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The chat's quiet line for a change: "2 new parts and 1 changed in your app.", "1 part taken away from your app.". Null when
 * nothing that shows changed (a change to how it saves, say): there is nothing to point at. `where` ends the line in other words.
 */
export function whereWords(t: Toured, where = "in your app"): string | null {
  const bits: string[] = [];
  if (t.added) bits.push(count(t.added, "new part", "new parts"));
  if (t.changed) bits.push(t.added ? `${t.changed} changed` : count(t.changed, "part changed", "parts changed"));
  if (t.removed) bits.push(count(t.removed, "part taken away", "parts taken away"));
  if (!bits.length) return null;
  const said = bits.length === 1 ? bits.join("") : `${bits.slice(0, -1).join(", ")} and ${bits[bits.length - 1]}`;
  return `${said.charAt(0).toUpperCase()}${said.slice(1)} ${where}.`;
}

/** The parent of a mark's path ("body > div > p" → "body > div"); null at the top. */
export function parentPath(path: string): string | null {
  const i = path.lastIndexOf(" > ");
  if (i < 0) return null;
  const up = path.slice(0, i);
  return up === "body" ? null : up;
}

/**
 * What changed between two versions' marks, as the frame works it out (`bootWhere` holds its own copy, since it runs from its
 * source text). A part whose fingerprint the version before also had is not new, wherever it moved to; of the rest, a part at
 * a place the version before had is changed, and one at a new place is new. Only the outermost is kept: a new card is one
 * stop, not one per line in it. Removed parts are those of the version before whose fingerprint is gone, counted outermost.
 */
export function diffMarks(before: readonly Mark[], now: readonly Mark[]): { added: string[]; changed: string[]; removed: number } {
  const left = new Map<string, number>();
  for (const [, s] of before) left.set(s, (left.get(s) ?? 0) + 1);
  const beforePaths = new Set(before.map(([p]) => p));
  const nowPaths = new Set(now.map(([p]) => p));
  const fresh: [string, boolean][] = [];
  for (const [p, s] of now) {
    const k = left.get(s) ?? 0;
    if (k > 0) { left.set(s, k - 1); continue; }
    fresh.push([p, beforePaths.has(p)]);
  }
  const picked = new Set(fresh.map(([p]) => p));
  const outer = (p: string, set: Set<string>) => {
    for (let up = parentPath(p); up; up = parentPath(up)) if (set.has(up)) return false;
    return true;
  };
  const added: string[] = [];
  const changed: string[] = [];
  for (const [p, was] of fresh) if (outer(p, picked)) (was ? changed : added).push(p);
  const gone = new Set<string>();
  for (const [p, s] of before) {
    const k = left.get(s) ?? 0;
    if (k > 0 && !nowPaths.has(p)) { left.set(s, k - 1); gone.add(p); }
  }
  let removed = 0;
  for (const p of gone) if (outer(p, gone)) removed++;
  return { added, changed, removed };
}

/**
 * Serialised into an html app's preview (`buildAppDoc` with `where`). Once the page has been still for a moment after loading,
 * it posts `marks` (its parts). On `tour` (the version before's marks) it works out what changed, posts `toured` with the counts
 * and walks Builder's pointer through it; `tour` again walks it again. It must not close over anything: it runs from its source
 * text inside the frame.
 */
export function bootWhere(win: Window, cfg: { channel: string; max: number; stops: number }) {
  const doc = win.document;
  const post = (m: Record<string, unknown>) => {
    try { win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: JSON.stringify(m) }, "*"); } catch { /* detached */ }
  };
  const SKIP = new Set(["SCRIPT", "STYLE", "TEMPLATE", "NOSCRIPT", "META", "LINK", "BR", "HEAD", "TITLE"]);
  const pathOf = (el: Element): string => {
    const parts: string[] = [];
    let node: Element | null = el;
    while (node && node !== doc.body && node !== doc.documentElement && parts.length < 14) {
      const tag = node.tagName.toLowerCase();
      if (node.id && /^[A-Za-z][\w-]*$/.test(node.id)) { parts.unshift(`#${node.id}`); return parts.join(" > "); }
      const parent: Element | null = node.parentElement;
      const same = parent ? Array.from(parent.children).filter((c) => c.tagName === node?.tagName) : [];
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(node) + 1})` : tag);
      node = parent;
    }
    return `body > ${parts.join(" > ")}`;
  };
  const LOOK = ["color", "background-color", "font-size", "font-weight", "font-family", "border-radius", "padding", "border-top-color", "border-top-width", "box-shadow", "text-align", "display"];
  const sigOf = (el: Element): string => {
    let own = "";
    for (const n of Array.from(el.childNodes)) if (n.nodeType === 3) own += n.textContent ?? "";
    own = own.replace(/\s+/g, " ").trim().slice(0, 80);
    const attrs = ["class", "src", "href", "placeholder", "type", "aria-label", "title", "alt", "role"]
      .map((a) => el.getAttribute(a) ?? "").join("|").slice(0, 200);
    let look = "";
    try {
      const cs = win.getComputedStyle(el);
      look = LOOK.map((p) => cs.getPropertyValue(p)).join("|").slice(0, 260);
    } catch { /* detached */ }
    return `${el.tagName}|${own}|${attrs}|${look}`;
  };
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const mine = (el: Element) => el.closest("[data-mini-watch],[data-mini-where],[data-mini-point],[data-mini-words],[data-mini-look],[data-mini-pointat]") !== null;
  let marks: [string, string][] | null = null;
  // A walk asked for before the page had settled: it starts once the page is noted.
  let asked: [string, string][] | null = null;
  const note = () => {
    const out: [string, string][] = [];
    const all = doc.body ? doc.body.getElementsByTagName("*") : [];
    for (let i = 0; i < all.length && out.length < cfg.max; i++) {
      const el = all[i];
      if (!el || SKIP.has(el.tagName) || mine(el) || !shown(el)) continue;
      out.push([pathOf(el), sigOf(el)]);
    }
    marks = out;
    post({ type: "marks", marks: out });
    if (asked) { const b = asked; asked = null; walk(b); }
  };
  // Settled: no change to the page for a moment, or a little while after load at the latest.
  let quiet = 0;
  let latest = 0;
  const settle = () => {
    win.clearTimeout(quiet);
    quiet = win.setTimeout(() => { win.clearTimeout(latest); note(); obs.disconnect(); }, 350);
  };
  const obs = new MutationObserver((list) => {
    if (list.some((m) => !(m.target instanceof Element) || !mine(m.target))) settle();
  });
  const start = () => {
    if (doc.body) obs.observe(doc.body, { childList: true, subtree: true, characterData: true, attributes: true });
    settle();
    latest = win.setTimeout(() => { win.clearTimeout(quiet); obs.disconnect(); note(); }, 2500);
  };
  if (doc.readyState === "complete") start(); else win.addEventListener("load", start, { once: true });

  // The overlay: Builder's pointer and the rings. Drawn inside the sandboxed app, which has no kit tokens but --accent.
  const still = () => win.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
  let layer: HTMLElement | null = null;
  let run = 0;
  const box = (style: string) => {
    const d = doc.createElement("div");
    d.setAttribute("data-mini-where", "");
    d.setAttribute("aria-hidden", "true");
    d.style.cssText = style;
    return d;
  };
  const clear = (fast: boolean) => {
    const l = layer;
    layer = null;
    if (!l) return;
    l.style.transition = `opacity ${fast ? 160 : 600}ms ease-out`;
    l.style.opacity = "0";
    win.setTimeout(() => l.remove(), fast ? 200 : 650);
  };
  // The person leads: their own move, key or scroll ends the walk.
  const yieldTo = (e: Event) => { if (e.isTrusted && layer) { run++; clear(true); } };
  for (const t of ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"]) win.addEventListener(t, yieldTo, { capture: true, passive: true });
  const find = (p: string): Element | null => { try { return doc.querySelector(p); } catch { return null; } };
  // Rings follow their part when the page scrolls under them.
  let lit: [HTMLElement, Element][] = [];
  win.addEventListener("scroll", () => {
    if (!layer) return;
    for (const [g, el] of lit) {
      const r = el.getBoundingClientRect();
      g.style.left = `${r.left - 4}px`; g.style.top = `${r.top - 4}px`;
    }
  }, { capture: true, passive: true });
  const ring = (el: Element, label: string) => {
    const r = el.getBoundingClientRect();
    const g = box(`position:fixed;left:${r.left - 4}px;top:${r.top - 4}px;width:${r.width + 8}px;height:${r.height + 8}px;border-radius:8px;box-shadow:0 0 0 2px var(--accent,#4f6bed),0 0 16px 2px color-mix(in srgb,var(--accent,#4f6bed) 35%,transparent);opacity:0;transition:opacity .2s ease-out;`); // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    const t = box(`position:absolute;left:-2px;${r.top > 30 ? "top:-24px" : "bottom:-24px"};font:600 11px/1.7 system-ui,sans-serif;padding:0 7px;border-radius:999px;background:var(--accent,#4f6bed);color:var(--on-accent,#fff);white-space:nowrap;`); // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    t.textContent = label;
    g.append(t);
    lit.push([g, el]);
    return g;
  };
  const walk = (before: [string, string][]) => {
    if (!marks) { asked = before; return; }
    // The same comparison as diffMarks in whereChanged.ts, which is what the tests check.
    const left = new Map<string, number>();
    for (const [, s] of before) left.set(s, (left.get(s) ?? 0) + 1);
    const beforePaths = new Set(before.map(([p]) => p));
    const nowPaths = new Set(marks.map(([p]) => p));
    const fresh: [string, boolean][] = [];
    for (const [p, s] of marks) {
      const k = left.get(s) ?? 0;
      if (k > 0) { left.set(s, k - 1); continue; }
      fresh.push([p, beforePaths.has(p)]);
    }
    const up = (p: string): string | null => { const i = p.lastIndexOf(" > "); if (i < 0) return null; const u = p.slice(0, i); return u === "body" ? null : u; };
    const outer = (p: string, set: Set<string>) => { for (let u = up(p); u; u = up(u)) if (set.has(u)) return false; return true; };
    const picked = new Set(fresh.map(([p]) => p));
    const stops: [string, boolean][] = fresh.filter(([p]) => outer(p, picked));
    const gone = new Set<string>();
    for (const [p, s] of before) {
      const k = left.get(s) ?? 0;
      if (k > 0 && !nowPaths.has(p)) { left.set(s, k - 1); gone.add(p); }
    }
    let removed = 0;
    for (const p of gone) if (outer(p, gone)) removed++;
    const changed = stops.filter(([, was]) => was).length;
    post({ type: "toured", added: stops.length - changed, changed, removed });
    show(stops);
  };
  const show = (stops: [string, boolean][]) => {
    const id = ++run;
    if (layer) { layer.remove(); layer = null; }
    lit = [];
    const els = stops.map(([p, was]) => [find(p), was] as const).filter((x): x is readonly [Element, boolean] => x[0] !== null);
    if (!els.length) return;
    const l = box("position:fixed;inset:0;pointer-events:none;z-index:2147483646;opacity:1;"); // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    layer = l;
    doc.documentElement.append(l);
    const visit = els.slice(0, cfg.stops);
    const more = els.length - visit.length;
    const label = (i: number, was: boolean) => `${was ? "Changed" : "New"}${i === visit.length - 1 && more > 0 ? ` · ${more} more` : ""}`;
    if (still()) {
      // No travel: the places ring together, then fade.
      visit.forEach(([el, was], i) => { const g = ring(el, label(i, was)); l.append(g); g.style.opacity = "1"; });
      win.setTimeout(() => { if (run === id) clear(false); }, 2200);
      return;
    }
    const W = win.innerWidth;
    const me = box(`position:fixed;left:0;top:0;transform:translate(${W - 60}px,16px);transition:transform .52s cubic-bezier(.2,.7,.2,1);display:flex;align-items:flex-start;gap:2px;`); // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    me.innerHTML = `<svg width="16" height="18" viewBox="0 0 16 18" style="display:block;filter:drop-shadow(0 1px 2px rgba(0,0,0,.3))"><path d="M1 1l13 7-6 1.6L5 16z" fill="var(--accent,#4f6bed)" stroke="#fff" stroke-width="1.2" stroke-linejoin="round"/></svg><span style="margin-top:12px;font:600 11px/1.7 system-ui,sans-serif;padding:0 7px;border-radius:999px;background:var(--accent,#4f6bed);color:var(--on-accent,#fff)">Builder</span>`; // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    l.append(me);
    let i = 0;
    const next = () => {
      if (run !== id) return;
      const step = visit[i];
      if (!step) { win.setTimeout(() => { if (run === id) clear(false); }, 700); return; }
      const [el, was] = step;
      try { el.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch { /* old engine */ }
      const r = el.getBoundingClientRect();
      me.style.transform = `translate(${Math.round(r.left + Math.min(r.width - 6, 18))}px,${Math.round(r.top + Math.min(r.height - 6, 12))}px)`;
      const g = ring(el, label(i, was));
      const at = i++;
      win.setTimeout(() => {
        if (run !== id) return;
        l.insertBefore(g, me);
        g.style.opacity = "1";
        // The last place stays lit until the walk ends; earlier ones dim as Builder moves on.
        win.setTimeout(() => { if (run === id && at < visit.length - 1) g.style.opacity = "0.35"; next(); }, 750);
      }, 520);
    };
    win.setTimeout(next, 120);
  };
  win.addEventListener("message", (e: MessageEvent) => {
    const d = e.data;
    if (e.source !== win.parent || !d || d.mini_preview_cmd !== 1 || d.channel !== cfg.channel) return;
    if (d.type === "tour" && Array.isArray(d.before)) {
      const before = (d.before as unknown[]).filter((m): m is [string, string] => Array.isArray(m) && m.length === 2 && typeof m[0] === "string" && typeof m[1] === "string").slice(0, cfg.max);
      walk(before);
    }
  });
}
