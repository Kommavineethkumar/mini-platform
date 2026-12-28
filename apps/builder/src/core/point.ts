// Point at your app (Labs, Builder setting `labsPointAt`, off by default; design: docs/design/builder-point.md). On the working
// screen a Point button turns the live app into something you can point at: what is under the pointer gets a soft outline and
// its name in plain words ("Button: Add habit"), a click pins it with a number (up to three, Shift adds), and the chat box then
// asks "What should change about it?" with a few one-press changes that fit the kind of thing pinned. The ask the model gets
// carries each pin's place in the page, so "make it bigger" lands on the right element, and when the new version shows, the
// pinned places glow once so the person sees where it changed.
//
// Nothing here widens what the app may do: the pointer runs inside the same sandboxed preview frame (opaque origin, no network),
// it only reads the page and draws an overlay, and while Point is on it swallows clicks so pointing never presses the app's own
// buttons. Pure helpers below; `bootPointer` is serialised into the preview document by `buildAppDoc` when the lab is on.

import type { HandHere } from "./handFrame";

/** The Builder setting that turns the lab on. */
export const POINT_SETTING = "labsPointAt";

export function pointOn(settings: Record<string, unknown> | undefined | null): boolean {
  return settings?.[POINT_SETTING] === true;
}

/** How many things can be pinned at once under the same words. More than three stops being "this" and becomes a redesign. */
export const MAX_PINS = 3;
/** How many parts can wait in the list with words of their own: each says what it wants, so a few more stay clear. */
export const MAX_NOTED = 8;

/** One thing the person pointed at, as the frame describes it. */
export interface Pointed {
  /** Plain kind: "button", "heading", "list", "text box"… */
  kind: string;
  /** The words it shows (or its label), at most 40 characters; may be empty. */
  text: string;
  /** Where it is: a CSS path from `body`, so the frame can find it again after a reload. */
  path: string;
  /** The start of its markup, so the model can find it in the file. */
  html: string;
  /** All of the words in it, where it has one piece of text and no more. */
  words?: string;
  /** What should change about this part, in the person's words: it waits in the list with the others and goes as one change. */
  said?: string;
  /** The teammate whose comment it is. */
  by?: string;
  /** From a comment, and not found yet in the version on screen: its words go along, its place does not. */
  seek?: true;
}

const MAX_TEXT = 40;
const MAX_HTML = 160;

/** Reads a `pointed` message from the frame; anything malformed is dropped. */
export function readPointed(data: Record<string, unknown>): Pointed | null {
  const { kind, text, path, html, words } = data;
  if (typeof kind !== "string" || typeof path !== "string" || !kind || !path) return null;
  if (path.length > 600 || kind.length > 20) return null;
  return {
    kind,
    text: typeof text === "string" ? clip(text.replace(/\s+/g, " ").trim(), MAX_TEXT) : "",
    path,
    html: typeof html === "string" ? clip(html.replace(/\s+/g, " ").trim(), MAX_HTML) : "",
    ...(typeof words === "string" && words && words.length <= 300 ? { words } : {}),
  };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** "the button “Add habit”", or "the list" when it shows no words. */
export function pointedName(p: Pick<Pointed, "kind" | "text">): string {
  return p.text ? `the ${p.kind} “${p.text}”` : `the ${p.kind}`;
}

/** The chip's words: "Button: Add habit". */
export function pinLabel(p: Pick<Pointed, "kind" | "text">): string {
  const kind = p.kind.charAt(0).toUpperCase() + p.kind.slice(1);
  return p.text ? `${kind}: ${p.text}` : kind;
}

const noted = (pins: readonly Pointed[]) => pins.filter((x) => x.said);
const bare = (pins: readonly Pointed[]) => pins.filter((x) => !x.said);

/** Adds a pin, or replaces the pins: Shift (add) keeps the others, up to MAX_PINS; the same place twice takes it off. The parts that
 *  have words of their own stay in the list, whatever is pointed at next. */
export function pinNext(pins: readonly Pointed[], p: Pointed, add: boolean): Pointed[] {
  if (pins.some((x) => x.path === p.path && !x.said)) return pins.filter((x) => x.path !== p.path);
  if (pins.some((x) => x.path === p.path)) return [...pins];
  return [...noted(pins), ...(add ? bare(pins).slice(1 - MAX_PINS) : []), p];
}

export const listFull = (pins: readonly Pointed[]): boolean => noted(pins).length >= MAX_NOTED;

/** Puts a part in the list with what should change about it. Said again about the same part, the new words take the place of the old;
 *  with `also` (another comment on it) they stand under them. A full list stays as it is. */
export function notePin(pins: readonly Pointed[], p: Pointed, said: string, also = false): Pointed[] {
  const words = said.replace(/[^\S\n]+/g, " ").trim(), had = pins.find((x) => x.path === p.path);
  if (!words) return pins.filter((x) => x !== had || !x.said);
  if (had?.said) return pins.map((x) => (x === had ? { ...x, ...p, said: also && !x.said?.split("\n").includes(words) ? `${x.said}\n${words}` : also ? x.said as string : words } : x));
  if (listFull(pins)) return [...pins];
  return [...noted(pins), { ...p, said: words }, ...bare(pins).filter((x) => x !== had)];
}

/** The part that a name like "Button: Add habit" is of (`pinLabel`, read back). */
export function ofLabel(label: string): Pick<Pointed, "kind" | "text"> {
  const at = label.indexOf(": "), kind = at < 0 ? label : label.slice(0, at);
  return { kind: kind.charAt(0).toLowerCase() + kind.slice(1), text: at < 0 ? "" : label.slice(at + 2) };
}

/** A teammate's comment on a part, in the list: found again in the version on screen before its place goes along. */
export function pinOfComment(c: { text: string; by: string; part: { label: string; path: string } }): Pointed {
  return { ...ofLabel(c.part.label), path: c.part.path, html: "", said: c.text.replace(/\s+/g, " ").trim(), by: c.by, seek: true };
}

/** What the frame found of the parts it was asked for: `i` is the part's place in that list. */
export interface Located { i: number; at: Pointed }
export function readLocated(data: Record<string, unknown>): Located[] {
  return (Array.isArray(data.found) ? data.found.slice(0, MAX_NOTED + MAX_PINS) : []).flatMap((f: unknown) => {
    const o = (typeof f === "object" && f !== null ? f : {}) as Record<string, unknown>, at = readPointed(o);
    return at && typeof o.i === "number" ? [{ i: o.i, at }] : [];
  });
}

/** The pins where they are now. `asked` is what the frame was sent; a part it did not find keeps what was known of it (it may be on
 *  another screen of the app). The same array when nothing moved. */
export function relocate(pins: readonly Pointed[], asked: readonly Pointed[], found: readonly Located[]): readonly Pointed[] {
  const got = new Map(found.filter((f) => asked[f.i]?.kind === f.at.kind && asked[f.i]?.text === f.at.text).map((f) => [asked[f.i]?.path, f.at]));
  let moved = false;
  const next = pins.map((p) => {
    const at = got.get(p.path);
    if (!at || (!p.seek && at.path === p.path && at.html === p.html)) return p;
    moved = true;
    const { seek: _s, ...rest } = p;
    return { ...rest, path: at.path, html: at.html };
  });
  return moved ? next.filter((p, i) => next.findIndex((x) => x.path === p.path) === i || p.said) : pins;
}

/** The line that starts the part of an ask that says what was pointed at. `splitPointed` looks for it. */
export const POINTED_HEAD = "About what I pointed at:";

/** The line over several changes that each say which part they are about. */
export const EACH_HEAD = "Make these changes:";

/** What was said about each part and what stands in the box, as one text, and the parts as places alone. One part and nothing more is
 *  its words; otherwise each change is a line of its own that names its part. */
export function foldPointed(ask: string, pins: readonly Pointed[]): { said: string; pins: Pointed[] } {
  const free = ask.trim(), own = noted(pins), rest = bare(pins);
  if (own.length === 0) return { said: free, pins: [...pins] };
  const places = pins.filter((p) => !p.seek).map(({ said: _s, by: _b, ...p }) => p);
  const lines = own.flatMap((p) => (p.said ?? "").split("\n").map((l) => `On ${pointedName(p)}: ${l}`));
  const only = own.length === 1 && lines.length === 1 && !own[0]?.seek && !own[0]?.by;
  if (only && !free && rest.length === 0) return { said: own[0]?.said ?? "", pins: places };
  if (lines.length === 1 && !free) return { said: lines[0] as string, pins: places };
  const more = !free ? [] : rest.length ? [`On ${rest.map(pointedName).join(" and ")}: ${free}`] : [free];
  return { said: [EACH_HEAD, ...[...lines, ...more].map((l) => (l.includes("\n") ? l : `- ${l}`))].join("\n"), pins: places };
}

/** What was asked for on one line, for a list of versions: several changes without the line over them. */
export const onOneLine = (said: string): string =>
  (said.startsWith(`${EACH_HEAD}\n`) ? said.slice(EACH_HEAD.length + 1).split("\n").map((l) => l.replace(/^- /, "").trim()).filter(Boolean).join("; ") : said).replace(/\s+/g, " ").trim();

/**
 * The ask the engine gets: the person's words, then one line per pin with its place and the start of its markup, so the model
 * edits that element and nothing else. With no pins it is the words alone.
 */
export function withPointed(ask: string, list: readonly Pointed[]): string {
  const { said, pins } = foldPointed(ask, list);
  if (pins.length === 0) return said;
  // Words in the box with no part of their own, beside a list of parts, may be about the whole app.
  const wider = ask.trim() !== "" && noted(list).length > 0 && bare(list).length === 0;
  const lines = pins.map((p, i) => `${i + 1}. ${pointedName(p)}, at ${p.path}${p.html ? `: ${p.html}` : ""}`);
  return `${said}\n\n${POINTED_HEAD}\n${lines.join("\n")}${wider ? "" : "\nChange only what I pointed at, unless the change needs more."}`;
}

/** One pin line: its name (quoted words may hold commas), then its path, then the start of its markup. */
const LINE = /^\d+\. (the [^“,]*?(?: “[^”]*”)?), at (.+?)(?:: <.*)?$/;

/** The person's words and the names of what they pointed at, for the chat (it shows names, not paths or markup). */
export function splitPointed(ask: string): { said: string; pointed: string[] } {
  const at = ask.indexOf(`\n\n${POINTED_HEAD}\n`);
  if (at < 0) return { said: ask, pointed: [] };
  const said = ask.slice(0, at);
  const rest = ask.slice(at + POINTED_HEAD.length + 3).split("\n");
  const pointed = rest
    .map((l) => LINE.exec(l)?.[1])
    .filter((x): x is string => Boolean(x));
  return { said, pointed };
}

/** The paths an ask pointed at, so the frame can glow them once the new version shows. */
export function pointedPaths(ask: string): string[] {
  const at = ask.indexOf(`\n\n${POINTED_HEAD}\n`);
  if (at < 0) return [];
  return ask.slice(at).split("\n")
    .map((l) => LINE.exec(l)?.[2])
    .filter((x): x is string => Boolean(x));
}

/** A one-press change for what is pinned: the chip's words and the ask it sends. */
export interface Tweak { label: string; ask: string }

const COMMON: Tweak[] = [
  { label: "Bigger", ask: "Make it bigger." },
  { label: "More room", ask: "Give it more space around it." },
  { label: "Remove", ask: "Remove it." },
];

/** A few changes that fit the kind of thing pinned, most likely first. Three or four, so they fit one row. */
export function tweaksFor(kind: string): Tweak[] {
  switch (kind) {
    case "button":
    case "link":
      return [
        { label: "Stand out more", ask: "Make it stand out more, as the main thing to press." },
        { label: "Quieter", ask: "Make it quieter, so it does not compete with the main action." },
        { label: "Clearer words", ask: "Give it clearer, shorter words." },
        { label: "Remove", ask: "Remove it." },
      ];
    case "heading":
    case "text":
    case "label":
      return [
        { label: "Bigger", ask: "Make it bigger." },
        { label: "Friendlier words", ask: "Rewrite the words to sound friendlier and plainer." },
        { label: "Shorter", ask: "Make the words shorter." },
        { label: "Remove", ask: "Remove it." },
      ];
    case "list":
    case "row":
    case "table":
      return [
        { label: "Roomier", ask: "Make the rows roomier and easier to scan." },
        { label: "Add sorting", ask: "Add a way to sort it." },
        { label: "Add a search", ask: "Add a search box that filters it." },
        { label: "Empty state", ask: "Show a friendly message when it is empty." },
      ];
    case "text box":
    case "choice":
    case "form":
      return [
        { label: "Clearer label", ask: "Give it a clearer label and a helpful example." },
        { label: "Check what's typed", ask: "Check what is typed and say plainly when it is not right." },
        { label: "Remember it", ask: "Remember what was entered the next time the app opens." },
      ];
    case "picture":
    case "drawing":
      return [
        { label: "Bigger", ask: "Make it bigger." },
        { label: "Rounder corners", ask: "Give it rounder corners and a soft shadow." },
        { label: "Remove", ask: "Remove it." },
      ];
    default:
      return COMMON;
  }
}

/**
 * Serialised into an html app's preview (`buildAppDoc` with `point`): listens for `point` (on/off), `pins` (paths to number; `plain` leaves the number out; `own` is one more, ringed without a number), `locate` (parts to find again by place and name, answered with `located`) and
 * `glow` (paths to light once), and posts `pointed` (what was clicked, and whether Shift was held) and `point-off` (Escape). It
 * must not close over anything: it runs from its source text inside the frame. `hand` (handFrame.ts) adds what the part is made of, for
 * the panel that changes it there; `step` moves from the part that was picked to the one around it, inside it or beside it.
 */
export function bootPointer(win: Window, cfg: { channel: string }, hand?: HandHere) {
  const doc = win.document;
  const post = (m: Record<string, unknown>) => {
    try { win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: JSON.stringify(m) }, "*"); } catch { /* detached */ }
  };
  const KIND: Record<string, string> = {
    button: "button", a: "link", input: "text box", textarea: "text box", select: "choice", img: "picture", svg: "picture",
    canvas: "drawing", h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading", p: "text",
    span: "text", label: "label", li: "row", tr: "row", ul: "list", ol: "list", table: "table", form: "form", nav: "menu",
    header: "header", footer: "footer", dialog: "dialog",
  };
  const kindOf = (el: Element): string => {
    const role = el.getAttribute("role");
    if (role === "button") return "button";
    const tag = el.tagName.toLowerCase();
    if (tag === "input") {
      const t = (el as HTMLInputElement).type;
      if (t === "checkbox") return "tick box";
      if (t === "range") return "slider";
      if (t === "button" || t === "submit") return "button";
    }
    return KIND[tag] ?? "area";
  };
  const wordsOf = (el: Element): string => {
    const aria = el.getAttribute("aria-label") || el.getAttribute("alt") || el.getAttribute("title");
    if (aria) return aria;
    const tag = el.tagName.toLowerCase();
    if (tag === "input" || tag === "textarea") {
      const i = el as HTMLInputElement;
      return i.placeholder || (i.type === "submit" || i.type === "button" ? i.value : "");
    }
    // Words of two blocks are two words, also where the page has no space between them.
    const walk = doc.createTreeWalker(el, 4);
    let t = "", was: Element | null = null;
    for (let n = walk.nextNode(); n && t.length < 200; n = walk.nextNode()) {
      const at = n.parentElement?.closest("address,article,aside,button,dd,div,dt,fieldset,footer,form,h1,h2,h3,h4,h5,h6,header,label,li,main,nav,ol,option,p,script,section,style,summary,table,td,th,tr,ul") ?? el;
      if (at.matches("script,style")) continue;
      if (was && at !== was) t += " ";
      was = at;
      t += n.nodeValue || "";
    }
    return cut(t);
  };
  const cut = (words: string) => { const t = words.replace(/\s+/g, " ").trim(); return t.length > 40 ? `${t.slice(0, 39)}…` : t; };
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
  const find = (path: string): Element | null => { try { return doc.querySelector(path); } catch { return null; } };
  const pick = (t: EventTarget | null): Element | null => {
    if (!(t instanceof Element)) return null;
    const own = t.closest("button,a,input,select,textarea,[role=button],label,li,h1,h2,h3,h4,h5,h6,img,svg");
    const el = own ?? t;
    if (el === doc.body || el === doc.documentElement || el.closest("[data-mini-point]")) return null;
    return el;
  };

  let on = false;
  let layer: HTMLElement | null = null;
  let hover: HTMLElement | null = null;
  let tag: HTMLElement | null = null;
  let pins: string[] = [];
  // Only one part at a time, and no number to tell it from others.
  let plain = false;
  let own = "";
  const box = (style: string) => {
    const d = doc.createElement("div");
    d.setAttribute("data-mini-point", "");
    d.setAttribute("aria-hidden", "true");
    d.style.cssText = style;
    return d;
  };
  const ensure = () => {
    if (layer?.isConnected) return layer;
    layer = box("position:fixed;inset:0;pointer-events:none;z-index:2147483647;"); // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    hover = box("position:fixed;display:none;border:2px solid var(--accent,#4f6bed);border-radius:6px;background:color-mix(in srgb,var(--accent,#4f6bed) 8%,transparent);transition:left .12s,top .12s,width .12s,height .12s;"); // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    tag = box("position:fixed;display:none;font:600 11px/1.6 system-ui,sans-serif;padding:0 7px;border-radius:999px;background:var(--accent,#4f6bed);color:var(--on-accent,#fff);white-space:nowrap;max-width:240px;overflow:hidden;text-overflow:ellipsis;"); // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    layer.append(hover, tag);
    doc.documentElement.append(layer);
    return layer;
  };
  const place = (d: HTMLElement, r: DOMRect, pad = 3) => {
    d.style.left = `${r.left - pad}px`; d.style.top = `${r.top - pad}px`;
    d.style.width = `${r.width + pad * 2}px`; d.style.height = `${r.height + pad * 2}px`;
  };
  const drawPins = () => {
    const l = ensure();
    for (const old of Array.from(l.querySelectorAll("[data-pin]"))) old.remove();
    [...pins, ...(own ? [own] : [])].forEach((p, i) => {
      const el = find(p);
      if (!el) return;
      const r = el.getBoundingClientRect();
      // On another screen of the app: there is nothing to put a ring around.
      if (el.getClientRects().length === 0) return;
      const ring = box("position:fixed;border:2px solid var(--accent,#4f6bed);border-radius:6px;"); // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
      ring.setAttribute("data-pin", "");
      place(ring, r);
      if (plain || i >= pins.length) { l.append(ring); return; }
      const n = box(`position:fixed;left:${r.left - 10}px;top:${r.top - 10}px;width:18px;height:18px;border-radius:50%;background:var(--accent,#4f6bed);color:var(--on-accent,#fff);font:700 11px/18px system-ui,sans-serif;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,.25);`); // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
      n.setAttribute("data-pin", "");
      n.textContent = String(i + 1);
      l.append(ring, n);
    });
  };
  const still = () => win.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const glow = (paths: string[]) => {
    const l = ensure();
    for (const p of paths) {
      const el = find(p);
      if (!el) continue;
      const g = box("position:fixed;border-radius:8px;box-shadow:0 0 0 3px var(--accent,#4f6bed),0 0 18px 4px color-mix(in srgb,var(--accent,#4f6bed) 45%,transparent);opacity:1;transition:opacity 1.4s ease-out;"); // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
      place(g, el.getBoundingClientRect(), 4);
      l.append(g);
      win.setTimeout(() => { g.style.opacity = "0"; }, still() ? 900 : 200);
      win.setTimeout(() => g.remove(), still() ? 1000 : 1700);
    }
  };

  // With the keyboard: while Point is on, the parts it can name that take no focus of their own are Tab stops too, and Enter picks.
  // The odd "00" (a zero to the browser) tells these from the app's own.
  const NAMED = "h1,h2,h3,h4,h5,h6,p,li,label,img,svg,[role=button]";
  const reach = () => { for (const el of Array.from(doc.body.querySelectorAll<HTMLElement | SVGElement>(NAMED))) if (!el.hasAttribute("tabindex") && el.tabIndex < 0) el.setAttribute("tabindex", "00"); };
  const unreach = () => { for (const el of Array.from(doc.querySelectorAll('[tabindex="00"]'))) el.removeAttribute("tabindex"); };
  // An app draws its rows again as it is used.
  const redrawn = new MutationObserver(reach);
  /** The part the keyboard is on: its outline stays with it as the page scrolls to it. */
  let held: EventTarget | null = null;

  const outline = (target: EventTarget | null) => {
    if (!on) return;
    const el = pick(target);
    ensure();
    if (!el || !hover || !tag) { if (hover) hover.style.display = "none"; if (tag) tag.style.display = "none"; return; }
    const r = el.getBoundingClientRect();
    place(hover, r);
    hover.style.display = "block";
    const k = kindOf(el);
    const w = wordsOf(el);
    tag.textContent = `${k.charAt(0).toUpperCase()}${k.slice(1)}${w ? `: ${w}` : ""}`;
    tag.style.left = `${Math.max(4, r.left - 3)}px`;
    tag.style.top = `${r.top > 26 ? r.top - 24 : r.bottom + 6}px`;
    tag.style.display = "block";
  };
  const move = (e: PointerEvent) => { held = null; outline(e.target); };
  const swallow = (e: Event) => { if (on) { e.preventDefault(); e.stopPropagation(); } };
  /** Finds parts again: the one at its old place when it is still called the same, else the only one in the page that is. */
  const locate = (parts: { path?: unknown; kind?: unknown; text?: unknown }[], again: boolean) => {
    const found: Record<string, unknown>[] = [];
    let all: Element[] | undefined;
    parts.slice(0, 11).forEach((p, i) => {
      if (typeof p?.path !== "string") return;
      // What was pointed at in an earlier version of Builder has the words of its blocks run together.
      const same = (el: Element) => kindOf(el) === p.kind && (wordsOf(el) === p.text || cut(el.textContent || "") === p.text);
      let el = find(p.path);
      if (!el || !same(el)) {
        if (!all) all = Array.from(doc.body.querySelectorAll("*")).filter((x) => pick(x) === x);
        const named = p.text ? all.filter(same) : [];
        el = named.length === 1 ? named[0] : null;
      }
      if (el) found.push({ i, kind: p.kind, text: p.text, path: pathOf(el), html: el.outerHTML.split(' tabindex="00"').join("").slice(0, 200) });
    });
    if (found.length) post({ type: "located", found });
    // An app may draw its rows a moment after it opens.
    if (again && found.length < parts.length) win.setTimeout(() => locate(parts, false), 500);
  };
  /** The part picked last, for the steps from it. */
  let last: Element | null = null;
  const can = (el: Element) => pick(el) === el;
  const point = (target: EventTarget | null, add: boolean, how: { key: boolean; typing: boolean } = { key: false, typing: false }) => {
    const el = pick(target);
    if (!el) return;
    last = el;
    const part = hand?.part(el, (x) => ({ kind: kindOf(x), text: wordsOf(x) }), how, can);
    const html = el.outerHTML.split(' tabindex="00"').join("").slice(0, 200);
    // Its one piece of text; in a row with several, the one that was pressed.
    const texts = (n: Element) => { const w = doc.createTreeWalker(n, 4), all: string[] = []; for (let t = w.nextNode(); t; t = w.nextNode()) { const s = (t.nodeValue || "").replace(/\s+/g, " ").trim(); if (s) all.push(s); } return all; };
    const inEl = texts(el), inAt = inEl.length > 1 && target instanceof Element ? texts(target) : inEl;
    post({ type: "pointed", kind: kindOf(el), text: wordsOf(el), path: pathOf(el), html, add, ...(part ? { part: { ...part, path: pathOf(el) } } : {}), ...(inAt.length === 1 ? { words: inAt[0] } : {}) });
  };
  const click = (e: MouseEvent) => {
    if (!on) return;
    e.preventDefault(); e.stopPropagation();
    // Pressed twice: its words are typed over at once. The first press picked it.
    if (e.detail === 2 && hand) { if (last?.isConnected) point(last, false, { key: false, typing: true }); return; }
    point(e.target, e.shiftKey);
  };
  const key = (e: KeyboardEvent) => {
    if (!on) return;
    if (e.key === "Escape") { e.preventDefault(); post({ type: "point-off" }); return; }
    // The picked part is arranged from the keyboard here too: Builder's panel does it.
    const move = hand && last?.isConnected && e.target === last ? (e.altKey && !e.ctrlKey && !e.metaKey ? ({ ArrowUp: "up", ArrowLeft: "up", ArrowDown: "down", ArrowRight: "down" } as Record<string, string>)[e.key] : e.key === "Delete" || e.key === "Backspace" ? "remove" : undefined) : undefined;
    if (move) { e.preventDefault(); e.stopPropagation(); post({ type: "hand-key", way: move }); return; }
    // The arrows go from a part to the one around it, the first inside it and those beside it.
    const way = hand && !e.ctrlKey && !e.metaKey && !e.altKey ? ({ ArrowUp: "up", ArrowDown: "down", ArrowLeft: "prev", ArrowRight: "next" } as Record<string, string>)[e.key] : undefined;
    if (hand && way) {
      e.preventDefault(); e.stopPropagation();
      const from = (e.target instanceof Element ? pick(e.target) : null) ?? (last?.isConnected ? last : null);
      const to = from ? hand.step(from, way, can) : Array.from(doc.body.querySelectorAll("*")).find(can);
      if (to instanceof HTMLElement || to instanceof SVGElement) { if (to.tabIndex < 0 && !to.hasAttribute("tabindex")) to.setAttribute("tabindex", "00"); to.focus(); }
      return;
    }
    const ours = e.target instanceof Element && e.target.getAttribute("tabindex") === "00";
    if (e.ctrlKey || e.metaKey || e.altKey || !(e.key === "Enter" || (e.key === " " && ours)) || !pick(e.target)) return;
    e.preventDefault(); e.stopPropagation();
    if (!e.repeat) point(e.target, e.shiftKey, { key: true, typing: false });
  };
  win.addEventListener("pointermove", move, true);
  for (const t of ["pointerdown", "pointerup", "mousedown", "mouseup", "submit", "dblclick", "contextmenu"]) win.addEventListener(t, swallow, true);
  win.addEventListener("click", click, true);
  win.addEventListener("keydown", key, true);
  const hide = () => { if (hover) hover.style.display = "none"; if (tag) tag.style.display = "none"; };
  win.addEventListener("focusin", (e) => { if (on) { held = e.target; outline(held); } }, true);
  win.addEventListener("focusout", () => { if (held) { held = null; hide(); } }, true);
  win.addEventListener("scroll", () => { if (pins.length || own) drawPins(); if (held) outline(held); else hide(); }, true);
  win.addEventListener("resize", () => { if (pins.length || own) drawPins(); });
  win.addEventListener("message", (e: MessageEvent) => {
    const d = e.data;
    if (e.source !== win.parent || !d || d.mini_preview_cmd !== 1 || d.channel !== cfg.channel) return;
    if (d.type === "point") {
      on = d.on === true;
      doc.documentElement.style.cursor = on ? "crosshair" : "";
      redrawn.disconnect();
      if (on) { if (doc.body) { reach(); redrawn.observe(doc.body, { childList: true, subtree: true }); } } else { held = null; hide(); unreach(); }
    } else if (d.type === "pins" && Array.isArray(d.paths)) {
      pins = d.paths.filter((p: unknown): p is string => typeof p === "string").slice(0, 11);
      own = typeof d.own === "string" ? d.own : "";
      plain = d.plain === true;
      if (plain) hide();
      drawPins();
    } else if (d.type === "step" && hand && last?.isConnected && typeof d.way === "string") {
      const to = hand.step(last, d.way, can);
      if (to) { to.scrollIntoView({ block: "nearest" }); point(to, false); }
    } else if (d.type === "pick" && (typeof d.path === "string" || typeof d.src === "number")) {
      const el = typeof d.src === "number" ? hand?.at(d.src) ?? null : find(d.path);
      if (el && (typeof d.src === "number" || d.key === true)) el.scrollIntoView({ block: "nearest" });
      if (el) point(el, false, { key: d.key === true, typing: d.typing === true });
    } else if (d.type === "lift" && typeof d.room === "number") {
      // A panel stands over the foot of the page: there is room under it to scroll, and the part comes above the panel.
      doc.body.style.paddingBottom = d.room > 0 ? `${Math.min(900, d.room)}px` : "";
      const r = last?.isConnected ? last.getBoundingClientRect() : null, free = win.innerHeight - d.room;
      if (d.room > 0 && r && r.bottom > free - 16) win.scrollBy(0, Math.min(r.bottom - free + 24, r.top - 16));
      if (pins.length || own) drawPins();
    } else if (d.type === "held") {
      if (last instanceof HTMLElement || last instanceof SVGElement) last.focus({ preventScroll: true });
    } else if (d.type === "hand") {
      // The changed part may have another size now.
      win.setTimeout(() => { if (pins.length || own) drawPins(); }, 0);
    } else if (d.type === "locate" && Array.isArray(d.parts)) {
      if (doc.readyState === "complete") locate(d.parts, true);
      else win.addEventListener("load", () => locate(d.parts, true), { once: true });
    } else if (d.type === "glow" && Array.isArray(d.paths)) {
      const paths = d.paths.filter((p: unknown): p is string => typeof p === "string").slice(0, 11);
      if (doc.readyState === "complete") glow(paths);
      else win.addEventListener("load", () => glow(paths), { once: true });
    }
  });
}
