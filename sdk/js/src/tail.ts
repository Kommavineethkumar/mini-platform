// Pointer tail (the shell's lab `labs.pointertail`; @mini/types/tail, CONTRACT § 5 "Pointer tail"): while the shell says the
// lab is on (`tail.watch {on: true}`), this frame tells the shell where the pointer is in it and, while the person types in a
// text field here, where the caret is, so the shell's tail can follow across panes and keep off the text being typed. Only
// positions in the frame's viewport, at most one of each every TAIL_POINT_MS: never a key, a character, the page or the
// element under them. Shift+Escape (the tail's unfurl key) is passed on as `unfurl` unless the app took it first. A
// password field's caret is never reported. Touch is never looked at (the island is the surface for touch).
//
// While nothing runs the shell says so (`quiet: true`): there is no tail to place, so nothing is measured or sent for a letter or a
// move of the pointer, and only Shift+Escape is passed on. Where the pointer rests is told once when something starts.
//
// With the lab off, or in a shell that never sends `tail.watch`, nothing here listens.
import type { TailRect } from "@mini/types/tail";

export interface TailTransport { post(type: string, payload: Record<string, unknown>): void }

/** At most one pointer position and one caret box per this many milliseconds. */
export const TAIL_POINT_MS = 32;

const r1 = (n: number) => Math.round(n * 10) / 10;
/** Input types whose text is typed on one line, where a caret means something. */
const TEXT_INPUTS = new Set(["", "text", "search", "url", "email", "tel", "number"]);
/** What the mirror copies so its text wraps and measures like the field's. */
const MIRROR = ["boxSizing", "width", "height", "overflowX", "overflowY", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
  "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "fontStyle", "fontVariant", "fontWeight", "fontStretch", "fontSize", "lineHeight",
  "fontFamily", "textAlign", "textTransform", "textIndent", "letterSpacing", "wordSpacing", "tabSize", "wordBreak"] as const;

type Field = HTMLInputElement | HTMLTextAreaElement;
function fieldOf(el: Element | null): Field | null {
  if (!el) return null;
  if (el.tagName === "TEXTAREA") return el as HTMLTextAreaElement;
  if (el.tagName === "INPUT" && TEXT_INPUTS.has(((el as HTMLInputElement).getAttribute("type") ?? "").toLowerCase())) return el as HTMLInputElement;
  return null;
}
const isPassword = (el: Element | null) => !!el && el.tagName === "INPUT" && (el as HTMLInputElement).type === "password";
const px = (v: string | undefined) => { const n = Number.parseFloat(v ?? ""); return Number.isFinite(n) ? n : 0; };
const lineOf = (cs: CSSStyleDeclaration) => px(cs.lineHeight) || px(cs.fontSize) * 1.25 || 16;

/** The hidden copies stand in a tree of their own under one box that stays, so a page whose rules ask what it holds (`:has()`)
 *  is not styled again from its root each time one comes and goes. */
const rooms = new WeakMap<Document, { box: HTMLElement; room: ShadowRoot }>();
function roomIn(doc: Document): ShadowRoot {
  const had = rooms.get(doc);
  if (had?.box.isConnected) return had.room;
  const box = doc.createElement("div");
  box.setAttribute("aria-hidden", "true");
  box.style.cssText = "position:absolute;top:0;left:-9999px;width:0;height:0;overflow:hidden;visibility:hidden;contain:strict";
  const room = box.attachShadow({ mode: "closed" });
  doc.body.appendChild(box);
  rooms.set(doc, { box, room });
  return room;
}
/** Take the hidden box away again, when nobody asks for the caret any more. */
export function dropCaretRoom(doc: Document): void { rooms.get(doc)?.box.remove(); rooms.delete(doc); }

/** The place of the first character of `after` in a hidden copy of the field that holds `before` and then it. */
function placeIn(f: Field, doc: Document, cs: CSSStyleDeclaration, before: string, after: string, firstLine: boolean): { left: number; top: number } {
  const div = doc.createElement("div");
  const st = div.style as unknown as Record<string, string>;
  for (const p of MIRROR) st[p] = (cs as unknown as Record<string, string>)[p] ?? "";
  if (!firstLine) st.textIndent = "0";
  st.position = "absolute"; st.visibility = "hidden"; st.top = "0"; st.left = "0"; st.overflow = "hidden";
  st.whiteSpace = f.tagName === "INPUT" ? "pre" : "pre-wrap";
  if (f.tagName !== "INPUT") st.overflowWrap = "break-word";
  div.textContent = before;
  const mark = doc.createElement("span");
  mark.textContent = after || ".";
  div.appendChild(mark);
  roomIn(doc).appendChild(div);
  const at = { left: mark.offsetLeft, top: mark.offsetTop };
  div.remove();
  return at;
}

/** What was measured last in a field. The paragraphs above the caret's stay as they are while one is typed in, so a long note is
 *  not laid out again for each letter: only the caret's own paragraph is. */
interface Measured { look: string; above: string; high: number; text: string; at: number; left: number; top: number }
const measured = new WeakMap<Field, Measured>();

/**
 * The caret of a text field, measured with a hidden copy of the field's text in this document (the text never leaves it):
 * the box of the character after the caret is where the caret is.
 */
function fieldCaret(f: Field, doc: Document): TailRect | null {
  const win = doc.defaultView;
  if (!win || !doc.body) return null;
  const cs = win.getComputedStyle(f), text = f.value;
  const at = typeof f.selectionEnd === "number" ? f.selectionEnd : text.length;
  const look = MIRROR.map((p) => (p === "height" ? "" : cs[p])).join("|");
  const old = measured.get(f), last = old?.look === look ? old : undefined;
  let now = last;
  if (!now || now.at !== at || now.text !== text) { // the key that comes up after a letter finds nothing new
    const line = f.tagName === "INPUT" || at === 0 ? -1 : text.lastIndexOf("\n", at - 1), above = text.slice(0, line + 1);
    const high = !above ? 0 : last?.above === above ? last.high : placeIn(f, doc, cs, above, ".", true).top - placeIn(f, doc, cs, "", ".", true).top;
    const p = placeIn(f, doc, cs, text.slice(line + 1, at), text.slice(at, at + 1), !above);
    now = { look, above, high, text, at, left: p.left, top: high + p.top };
    measured.set(f, now);
  }
  const left = now.left + px(cs.borderLeftWidth), top = now.top + px(cs.borderTopWidth);
  const r = f.getBoundingClientRect(), h = lineOf(cs);
  const x = Math.min(Math.max(r.left + left - f.scrollLeft, r.left), r.right);
  const y = Math.min(Math.max(r.top + top - f.scrollTop, r.top), Math.max(r.top, r.bottom - h));
  return { x: r1(x), y: r1(y), w: 1, h: r1(h) };
}

/** The caret in editable content (a note, a rich editor): the collapsed selection's box. */
function editableCaret(doc: Document): TailRect | null {
  const sel = doc.getSelection?.();
  if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return null;
  const node = sel.anchorNode;
  const el = node && node.nodeType === 1 ? (node as Element) : node?.parentElement ?? null;
  if (!el || !(el as HTMLElement).isContentEditable) return null;
  const range = sel.getRangeAt(0);
  const box = range.getClientRects?.()[0] ?? range.getBoundingClientRect();
  if (box && (box.height > 0 || box.width > 0)) return { x: r1(box.left), y: r1(box.top), w: r1(Math.max(1, box.width)), h: r1(box.height) };
  // An empty line has no box: the start of the element it is in, one line high.
  const r = el.getBoundingClientRect(), win = doc.defaultView;
  const h = win ? lineOf(win.getComputedStyle(el)) : 16;
  return { x: r1(r.left), y: r1(r.top), w: 1, h: r1(h) };
}

/** Where the caret is now, if the person is in a text field or editable content here (never a password field's). */
export function readCaret(doc: Document): TailRect | null {
  const active = doc.activeElement;
  if (isPassword(active)) return null;
  const f = fieldOf(active);
  if (f) return fieldCaret(f, doc);
  return editableCaret(doc);
}

export interface TailWatch {
  stop(): void;
  /** Nothing runs, so there is no tail to place: only Shift+Escape is passed on until this is false again. */
  quiet(on: boolean): void;
}

/** Tell the shell where the pointer and the caret are in `doc`, until it is stopped. */
export function installTail(t: TailTransport, doc: Document): TailWatch {
  const win = doc.defaultView;
  if (!win) return { stop: () => {}, quiet: () => {} };
  let quiet = false;
  let point: { x: number; y: number } | null = null;
  let pointTimer: ReturnType<typeof setTimeout> | null = null;
  let caretTimer: ReturnType<typeof setTimeout> | null = null;

  const flushPoint = () => { pointTimer = null; if (point) { t.post("tail.at", point); point = null; } };
  const flushCaret = () => {
    caretTimer = null;
    try { const c = readCaret(doc); if (c) t.post("tail.at", { caret: c }); } catch { /* a caret that cannot be read is not reported */ }
  };

  const move = (e: PointerEvent) => {
    if (!e.isTrusted || e.pointerType === "touch") return;
    point = { x: r1(e.clientX), y: r1(e.clientY) };
    if (!quiet) pointTimer ??= setTimeout(flushPoint, TAIL_POINT_MS);
  };
  // A `pointerover` that comes from nothing is the pointer arriving in this document. It can arrive without moving: the
  // shell's tail slid under a resting pointer and on again (which this document saw as the pointer leaving, and said so).
  const over = (e: PointerEvent) => { if (!e.relatedTarget) move(e); };
  // A `pointerout` that goes to nothing is the pointer leaving this document (into another pane, the band, or off the window).
  const out = (e: PointerEvent) => {
    if (!e.isTrusted || e.relatedTarget || e.pointerType === "touch") return;
    if (pointTimer) { clearTimeout(pointTimer); pointTimer = null; }
    point = null;
    if (!quiet) t.post("tail.at", { out: true });
  };
  // Typing: an edit, or a key that moves the caret. Only that something was typed is used here, never which key.
  const typed = (e: Event) => {
    if (!e.isTrusted || quiet) return;
    caretTimer ??= setTimeout(flushCaret, TAIL_POINT_MS);
  };
  // The app keeps first claim on Shift+Escape: this listens in the bubble phase and leaves a key the app took.
  const key = (e: KeyboardEvent) => {
    if (!e.isTrusted || e.defaultPrevented || e.isComposing || e.repeat) return;
    if (e.key !== "Escape" || !e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    t.post("tail.at", { unfurl: true });
  };
  win.addEventListener("pointermove", move, { capture: true, passive: true });
  win.addEventListener("pointerover", over, { capture: true, passive: true });
  win.addEventListener("pointerout", out, { capture: true, passive: true });
  win.addEventListener("input", typed, true);
  win.addEventListener("keyup", typed, true);
  win.addEventListener("keydown", key);
  const drop = () => { if (pointTimer) clearTimeout(pointTimer); if (caretTimer) clearTimeout(caretTimer); pointTimer = caretTimer = null; };
  return {
    quiet(on) { if (quiet === on) return; quiet = on; if (on) drop(); else flushPoint(); },
    stop() {
      drop(); point = null; dropCaretRoom(doc);
      win.removeEventListener("pointermove", move, { capture: true });
      win.removeEventListener("pointerover", over, { capture: true });
      win.removeEventListener("pointerout", out, { capture: true });
      win.removeEventListener("input", typed, true);
      win.removeEventListener("keyup", typed, true);
      win.removeEventListener("keydown", key);
    },
  };
}
