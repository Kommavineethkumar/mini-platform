// Change the words (Labs, Builder setting `labsWords`, off by default; design: docs/design/builder-words.md). On the working
// screen a Words button lets you click any piece of text in your app and type over it, the way you would fix a typo in a
// document. The new words show at once, and the change is saved as its own step in the chat: no model run, no wait, and Undo
// and Before and now treat it like any other change. Only when the words are not written plainly once in the app's page (the
// app builds them with its script, or the same words appear in several places) does Builder ask the model instead, pointing at
// the exact place that was clicked.
//
// Nothing here widens what the app may do: the editor runs inside the same sandboxed preview frame (opaque origin, no network),
// it only reads the page and lays a text box over it, and while Words is on it swallows clicks so editing never presses the
// app's own buttons. Pure helpers below; `bootWords` is serialised into the preview document by `buildAppDoc` when the lab is on.

import type { Pointed } from "./point";

/** The Builder setting that turns the lab on. */
export const WORDS_SETTING = "labsWords";

export function wordsOn(settings: Record<string, unknown> | undefined | null): boolean {
  return settings?.[WORDS_SETTING] === true;
}

/** The longest piece of text that can be typed over in place. Longer text is a rewrite, which is the chat's job. */
export const MAX_WORDS = 300;

/** A change of words as the frame reports it. */
export interface Retext {
  before: string;
  after: string;
  /** Where the words are, so the model can find them when they cannot be changed in place. */
  path: string;
  /** Plain kind of the element: "button", "heading", "text"… */
  kind: string;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** Reads a `retext` message from the frame; anything malformed, empty, too long or unchanged is dropped. */
export function readRetext(data: Record<string, unknown>): Retext | null {
  const { before, after, path, kind } = data;
  if (typeof before !== "string" || typeof after !== "string" || typeof path !== "string") return null;
  const b = squash(before);
  const a = squash(after);
  if (!b || !a || a === b || b.length > MAX_WORDS || a.length > MAX_WORDS || path.length > 600) return null;
  return { before: b, after: a, path, kind: typeof kind === "string" && kind.length <= 20 && kind ? kind : "text" };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name: string) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    return ENTITIES[name.toLowerCase()] ?? all;
  });
}

const escapeText = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Elements whose content is not text a person reads on the page. */
const RAW = new Set(["script", "style", "textarea", "title", "template", "noscript"]);

const quoted = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Whether the app's own script puts these words on the page as it draws, so that changing them in the page would not last: it sets
 *  the text of the element by its id, or writes these very words into one. */
function scriptWrites(html: string, before: string, id: string | undefined): boolean {
  const set = "\\.(?:textContent|innerText|innerHTML)\\s*=(?!=)";
  const ways = [`${set}[^;\\n]*(["'\`])${quoted(before)}\\1`, ...(id ? [`["'\`#]${quoted(id)}["'\`]\\s*\\)[?!]?${set}`] : [])].map((w) => new RegExp(w));
  return [...html.matchAll(/<script\b(?![^>]*\btype\s*=\s*["']?application\/json)[^>]*>([\s\S]*?)<\/script/gi)].some((m) => ways.some((w) => w.test(m[1])));
}

export type RetextResult = { html: string } | { miss: "none" | "many" };

/**
 * Changes `before` to `after` in the app's page when the words stand once, on their own, between two tags of the page itself
 * (not inside a script, a style or a comment). Their spacing and line breaks around them are kept, and the new words are escaped,
 * so nothing but those words changes. Otherwise says why not: `none` (the script writes them) or `many` (they appear more than once).
 */
export function retext(html: string, before: string, after: string): RetextResult {
  const want = squash(before);
  const hits: { start: number; end: number }[] = [];
  const tag = /<!--[\s\S]*?-->|<\/?([a-zA-Z][\w-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/g;
  let at = 0;
  let raw: string | null = null;
  const text = (start: number, end: number) => {
    if (raw || end <= start) return;
    const seg = html.slice(start, end);
    if (squash(decode(seg)) === want) hits.push({ start, end });
  };
  for (let m = tag.exec(html); m; m = tag.exec(html)) {
    text(at, m.index);
    at = m.index + m[0].length;
    const name = m[1]?.toLowerCase();
    if (!name) continue;
    if (raw) { if (m[0][1] === "/" && name === raw) raw = null; continue; }
    if (m[0][1] !== "/" && RAW.has(name) && !m[0].endsWith("/>")) raw = name;
  }
  text(at, html.length);
  if (hits.length === 0) return { miss: "none" };
  if (hits.length > 1) return { miss: "many" };
  const { start, end } = hits[0];
  const id = /<[a-zA-Z][^<]*\sid\s*=\s*["']?([\w-]+)[^<]*>$/.exec(html.slice(0, start))?.[1];
  if (scriptWrites(html, want, id)) return { miss: "none" };
  const seg = html.slice(start, end);
  const lead = /^\s*/.exec(seg)?.[0] ?? "";
  const trail = /\s*$/.exec(seg)?.[0] ?? "";
  return { html: `${html.slice(0, start)}${lead}${escapeText(squash(after))}${trail}${html.slice(end)}` };
}

/** The step's words in the chat, and the ask the model gets when the words cannot be changed in place. */
export function retextAsk(r: Pick<Retext, "before" | "after">): string {
  return `Change “${r.before}” to “${r.after}”`;
}

/** What the model is pointed at when it has to make the change: the place that was clicked, as Point at your app would. */
export function retextPointed(r: Retext): Pointed {
  const text = r.before.length > 40 ? `${r.before.slice(0, 39).trimEnd()}…` : r.before;
  return { kind: r.kind, text, path: r.path, html: "" };
}

/** What Builder says under a change made in place, so it is clear no model ran. */
export const RETEXT_SAY = "Changed the words in place.";

/**
 * Serialised into an html app's preview (`buildAppDoc` with `words`): listens for `words` (on/off, and `wait` while a change
 * runs, when nothing can be typed over) and posts `retext` (the old
 * and new words, where they are) and `words-off` (Escape with no text box open). It must not close over anything: it runs from
 * its source text inside the frame.
 */
export function bootWords(win: Window, cfg: { channel: string; max: number }) {
  const doc = win.document;
  const post = (m: Record<string, unknown>) => {
    try { win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: JSON.stringify(m) }, "*"); } catch { /* detached */ }
  };
  const SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA", "INPUT", "SELECT", "OPTION", "TITLE", "SVG", "CANVAS", "IMG", "IFRAME", "BODY", "HTML"]);
  const KIND: Record<string, string> = {
    BUTTON: "button", A: "link", H1: "heading", H2: "heading", H3: "heading", H4: "heading", H5: "heading", H6: "heading",
    LABEL: "label", LI: "row", TD: "cell", TH: "cell", LEGEND: "label", SUMMARY: "label",
  };
  const words = (el: Element) => (el.textContent || "").replace(/\s+/g, " ").trim();
  const editable = (t: EventTarget | null): HTMLElement | null => {
    if (!(t instanceof HTMLElement) || t.closest("[data-mini-words]") || t.closest("[data-mini-point]")) return null;
    if (SKIP.has(t.tagName) || t.children.length > 0 || t.isContentEditable) return null;
    const w = words(t);
    return w && w.length <= cfg.max ? t : null;
  };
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
  const paintOf = (el: Element): string => {
    for (let n: Element | null = el; n; n = n.parentElement) {
      const bg = win.getComputedStyle(n).backgroundColor;
      if (bg && bg !== "transparent" && !/rgba\(.*,\s*0\)$/.test(bg)) return bg;
    }
    return "Canvas";
  };

  let on = false;
  let wait = false;
  let hover: HTMLElement | null = null;
  let editing: { el: HTMLElement; box: HTMLInputElement | HTMLTextAreaElement; before: string; byKey: boolean } | null = null;
  const ring = () => {
    if (hover?.isConnected) return hover;
    hover = doc.createElement("div");
    hover.setAttribute("data-mini-words", "");
    hover.setAttribute("aria-hidden", "true");
    hover.style.cssText = "position:fixed;display:none;pointer-events:none;z-index:2147483646;border:1px dashed var(--accent,#4f6bed);border-radius:4px;"; // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    doc.documentElement.append(hover);
    return hover;
  };
  const hide = () => { if (hover) hover.style.display = "none"; };
  // With the keyboard: while Edit text is on, words that take no focus of their own are Tab stops too, and Enter opens them.
  // The odd "00" (a zero to the browser) tells these from the app's own.
  const reach = () => { for (const el of Array.from(doc.body.querySelectorAll<HTMLElement>("*"))) if (!el.hasAttribute("tabindex") && editable(el) && el.tabIndex < 0) el.setAttribute("tabindex", "00"); };
  const unreach = () => { for (const el of Array.from(doc.querySelectorAll('[tabindex="00"]'))) el.removeAttribute("tabindex"); };
  // An app draws its rows again as it is used.
  const redrawn = new MutationObserver(reach);
  /** The words the keyboard is on: their outline stays with them as the page scrolls to them. */
  let held: EventTarget | null = null;

  const close = (keep: boolean, back = false) => {
    const e = editing;
    if (!e) return;
    editing = null;
    const after = e.box.value.replace(/\s+/g, " ").trim();
    e.box.remove();
    e.el.style.visibility = "";
    if (keep && after && after !== e.before) {
      e.el.textContent = after;
      post({ type: "retext", before: e.before, after, path: pathOf(e.el), kind: KIND[e.el.tagName] ?? "text" });
    }
    if (back && e.byKey) e.el.focus({ preventScroll: true });
  };
  const open = (el: HTMLElement, byKey = false) => {
    close(true);
    hide();
    const before = words(el);
    const r = el.getBoundingClientRect();
    const cs = win.getComputedStyle(el);
    const long = before.length > 48 || r.height > Number.parseFloat(cs.lineHeight || "0") * 1.6;
    const box = doc.createElement(long ? "textarea" : "input") as HTMLInputElement | HTMLTextAreaElement;
    box.setAttribute("data-mini-words", "");
    box.setAttribute("aria-label", "New words");
    box.value = before;
    const s = box.style;
    s.cssText = "position:fixed;z-index:2147483647;margin:0;box-sizing:border-box;resize:none;outline:2px solid var(--accent,#4f6bed);outline-offset:2px;border:0;border-radius:3px;padding:0;"; // style-ok: drawn inside the sandboxed app, which has no kit tokens but --accent
    s.left = `${r.left}px`; s.top = `${r.top}px`;
    s.width = `${Math.max(r.width, 60)}px`; s.height = `${Math.max(r.height, 18)}px`;
    // One by one: the `font` shorthand reads as "" in WebKit when a part has no short form, and the words would shrink to plain text.
    s.fontFamily = cs.fontFamily; s.fontSize = cs.fontSize; s.fontWeight = cs.fontWeight; s.fontStyle = cs.fontStyle;
    s.letterSpacing = cs.letterSpacing; s.textAlign = cs.textAlign; s.textTransform = cs.textTransform;
    s.color = cs.color; s.background = paintOf(el); s.lineHeight = cs.lineHeight;
    box.addEventListener("keydown", (e) => {
      const k = e as KeyboardEvent;
      k.stopPropagation();
      if (k.key === "Escape") { k.preventDefault(); close(false, true); }
      else if (k.key === "Enter" && !k.shiftKey) { k.preventDefault(); close(true, true); }
    });
    box.addEventListener("blur", () => close(true));
    el.style.visibility = "hidden";
    editing = { el, box, before, byKey };
    doc.documentElement.append(box);
    box.focus();
    box.select();
  };

  const outline = (target: EventTarget | null) => {
    if (!on || wait || editing) return;
    const el = editable(target);
    const h = ring();
    if (!el) { h.style.display = "none"; return; }
    const r = el.getBoundingClientRect();
    h.style.left = `${r.left - 3}px`; h.style.top = `${r.top - 2}px`;
    h.style.width = `${r.width + 6}px`; h.style.height = `${r.height + 4}px`;
    h.style.display = "block";
  };
  const move = (e: PointerEvent) => { held = null; outline(e.target); };
  const ours = (e: Event) => e.target instanceof Element && e.target.closest("[data-mini-words]") !== null;
  const swallow = (e: Event) => { if (on && !ours(e)) { e.preventDefault(); e.stopPropagation(); } };
  const click = (e: MouseEvent) => {
    if (!on || ours(e)) return;
    e.preventDefault(); e.stopPropagation();
    if (wait) return;
    const el = editable(e.target);
    if (el) open(el); else close(true);
  };
  const key = (e: KeyboardEvent) => {
    if (!on || editing) return;
    if (e.key === "Escape") { e.preventDefault(); post({ type: "words-off" }); return; }
    const el = editable(e.target);
    if (!el || e.ctrlKey || e.metaKey || e.altKey || !(e.key === "Enter" || (e.key === " " && el.getAttribute("tabindex") === "00"))) return;
    e.preventDefault(); e.stopPropagation();
    if (!wait && !e.repeat) open(el, true);
  };
  win.addEventListener("pointermove", move, true);
  for (const t of ["pointerdown", "pointerup", "mousedown", "mouseup", "submit", "dblclick", "contextmenu"]) win.addEventListener(t, swallow, true);
  win.addEventListener("click", click, true);
  win.addEventListener("keydown", key, true);
  win.addEventListener("focusin", (e) => { if (on && !ours(e)) { held = e.target; outline(held); } }, true);
  win.addEventListener("focusout", () => { if (held) { held = null; hide(); } }, true);
  win.addEventListener("scroll", () => { if (held) outline(held); else hide(); close(true); }, true);
  win.addEventListener("message", (e: MessageEvent) => {
    const d = e.data;
    if (e.source !== win.parent || !d || d.mini_preview_cmd !== 1 || d.channel !== cfg.channel || d.type !== "words") return;
    on = d.on === true;
    wait = on && d.wait === true;
    doc.documentElement.style.cursor = on && !wait ? "text" : "";
    redrawn.disconnect();
    if (on) { if (doc.body) { reach(); redrawn.observe(doc.body, { childList: true, subtree: true }); } } else { held = null; unreach(); }
    if (!on || wait) { hide(); close(!wait); }
  });
}

/** "Vault", "Vault and Files", "Vault, Files and Git". */
export const andList = (xs: readonly string[]): string => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
