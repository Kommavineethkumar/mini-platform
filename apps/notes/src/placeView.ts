// Pins as places in Notes, the view's half (place.ts holds the rules): read where the person is in the open note, and put
// them back at a resolved spot. Only ever run from the person's press (pinning, "Remember this spot", opening a place).

import { carrier } from "./mergeNotes";

/** Offset of the first character of 0-based `line`. */
export function lineStart(text: string, line: number): number {
  let at = 0;
  for (let i = 0; i < line; i++) {
    const nl = text.indexOf("\n", at);
    if (nl < 0) return text.length;
    at = nl + 1;
  }
  return at;
}

/** 0-based line of offset `pos`. */
export const lineOf = (text: string, pos: number): number => {
  let n = 0;
  for (let i = text.indexOf("\n"); i >= 0 && i < pos; i = text.indexOf("\n", i + 1)) n++;
  return n;
};

function lineHeight(el: HTMLElement): number {
  const cs = getComputedStyle(el);
  const lh = parseFloat(cs.lineHeight);
  if (Number.isFinite(lh) && lh > 0) return lh;
  const fs = parseFloat(cs.fontSize);
  return Number.isFinite(fs) && fs > 0 ? fs * 1.5 : 20;
}

/** Preview blocks carry their source line (including ordinary paragraphs, not only headings). */
const previewBlocks = (preview: HTMLElement): NodeListOf<HTMLElement> => preview.querySelectorAll<HTMLElement>("[data-block-line]");
const blockLine = (block: HTMLElement) => Number(block.dataset.blockLine);

/** The blocks of the preview that can be seen, each with its line and how far it stands from the preview's top. */
export function blockTops(preview: HTMLElement): { line: number; top: number }[] {
  const from = preview.getBoundingClientRect().top + preview.clientTop - preview.scrollTop;
  return [...previewBlocks(preview)].flatMap((b) => (b.getClientRects().length ? [{ line: blockLine(b), top: b.getBoundingClientRect().top - from }] : []));
}

/**
 * Where the person is in the open note: the caret or selection in the text box when it has one (or has focus), else the line
 * at the top of the text box's view, else, in Preview, the block at the top of the preview; the top of the note otherwise.
 */
export function readSpotPosition(text: string, ta: HTMLTextAreaElement | null, preview: HTMLElement | null): { pos: number; end: number; view?: true } {
  if (ta?.isConnected) {
    const s = ta.selectionStart ?? 0;
    const e = ta.selectionEnd ?? s;
    if (s > 0 || e > 0 || ta.scrollTop <= 0 || document.activeElement === ta) return { pos: s, end: e };
    const at = lineStart(text, Math.floor(ta.scrollTop / lineHeight(ta)));
    return { pos: at, end: at, view: true };
  }
  if (preview?.isConnected && preview.scrollTop > 0) {
    const top = preview.getBoundingClientRect().top + 8;
    let line = -1;
    for (const block of previewBlocks(preview)) if (block.getBoundingClientRect().top <= top) line = blockLine(block);
    if (line >= 0) { const at = lineStart(text, line); return { pos: at, end: at, view: true }; }
  }
  return { pos: 0, end: 0 };
}

/** A hidden copy of the text box, styled like it, holding `before`: what is appended to it sits where it would in the box. */
function mirrorOf(ta: HTMLTextAreaElement, before: string): HTMLDivElement {
  const cs = getComputedStyle(ta);
  const m = document.createElement("div");
  for (const p of ["boxSizing", "width", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight", "tabSize", "wordSpacing", "textIndent", "textAlign", "unicodeBidi"] as const) {
    (m.style as unknown as Record<string, string>)[p] = (cs as unknown as Record<string, string>)[p] ?? "";
  }
  Object.assign(m.style, { position: "absolute", visibility: "hidden", top: "0", left: "-9999px", whiteSpace: "pre-wrap", overflowWrap: "break-word", height: "auto" });
  m.textContent = before;
  return m;
}

/** How far from the text box's top (its padding edge) the character at `pos` sits, measured on a hidden copy styled like it. */
export function caretTop(ta: HTMLTextAreaElement, pos: number): number {
  const m = mirrorOf(ta, ta.value.slice(0, pos));
  const mark = document.createElement("span");
  mark.textContent = "​";
  m.appendChild(mark);
  document.body.appendChild(m);
  const top = mark.offsetTop;
  m.remove();
  return top;
}

/** How far from the text box's top each of `lines` (0-based, in order) starts, all measured on one copy. */
export function lineTops(ta: HTMLTextAreaElement, lines: readonly number[]): number[] {
  const text = ta.value, m = mirrorOf(ta, "");
  // The box's own scroll bar takes room from its lines; the copy has none.
  Object.assign(m.style, { boxSizing: "border-box", width: `${ta.clientWidth}px`, borderWidth: "0" });
  const marks: HTMLElement[] = [];
  let at = 0, line = 0;
  for (const want of lines) {
    let to = at;
    for (; line < want; line++) { const nl = text.indexOf("\n", to); if (nl < 0) { to = text.length; line = want; break; } to = nl + 1; }
    const mark = document.createElement("span");
    mark.textContent = "\u200b";
    m.append(text.slice(at, to), mark);
    marks.push(mark);
    at = to;
  }
  document.body.appendChild(m);
  const tops = marks.map((mark) => mark.offsetTop);
  m.remove();
  return tops;
}

/**
 * Where the character at `pos` is on screen, as the text box shows it now: its left edge and its line's top and bottom, in
 * the window. `end` is where the word being typed ends, so a word that wrapped is found on the line it wrapped to.
 */
export function caretBox(ta: HTMLTextAreaElement, pos: number, end = pos): { left: number; top: number; bottom: number } {
  const m = mirrorOf(ta, ta.value.slice(0, pos));
  // The box's own scroll bar takes room from its lines; the copy has none.
  Object.assign(m.style, { boxSizing: "border-box", width: `${ta.clientWidth}px`, borderWidth: "0", fontKerning: getComputedStyle(ta).fontKerning, fontFeatureSettings: getComputedStyle(ta).fontFeatureSettings });
  const mark = document.createElement("span");
  mark.textContent = ta.value.slice(pos, end) || "​";
  m.appendChild(mark);
  document.body.appendChild(m);
  const box = ta.getBoundingClientRect(), from = m.getBoundingClientRect(), at = mark.getClientRects()[0];
  const glyph = at ? { left: at.left - from.left, top: at.top - from.top, height: at.height } : { left: 0, top: 0, height: 0 };
  m.remove();
  const top = box.top + ta.clientTop + glyph.top - ta.scrollTop;
  return { left: box.left + ta.clientLeft + glyph.left - ta.scrollLeft, top, bottom: top + glyph.height };
}

/**
 * Put `text`, the same note with someone else's edits in it, in the text box: the caret and the selection stay with the
 * words they were at, and so does what is on screen, however much was added above it. It takes no focus.
 */
export function swapText(ta: HTMLTextAreaElement | null, text: string): void {
  if (!ta?.isConnected || ta.value === text) return;
  const was = ta.value, to = carrier(was, text);
  const { selectionStart: s, selectionEnd: e, selectionDirection: way, scrollTop: top } = ta;
  const typing = document.activeElement === ta;
  // What must not move on screen: the line being typed in, if it is in view, else the line at the top.
  const seen = (pos: number) => { const y = caretTop(ta, pos); return y >= top && y <= top + ta.clientHeight ? y : null; };
  const line = top > 0 ? topLine(ta, null) : 0;
  const caretAt = typing ? seen(s) : null;
  const pos = caretAt !== null ? s : top > 0 ? lineStart(was, line === "end" ? lineOf(was, was.length) : line) : null;
  const y = caretAt ?? (pos === null ? 0 : caretTop(ta, pos));
  ta.value = text;
  ta.setSelectionRange(to(s), to(e), way);
  ta.scrollTop = pos === null ? top : Math.max(0, top + caretTop(ta, to(pos)) - y);
}

/** Scroll the text box only as far as it takes to see the character at `pos`. */
export function keepInView(ta: HTMLTextAreaElement, pos: number): void {
  const y = caretTop(ta, pos), line = lineHeight(ta);
  if (y < ta.scrollTop) ta.scrollTop = y;
  else if (y + line > ta.scrollTop + ta.clientHeight) ta.scrollTop = y + line - ta.clientHeight;
}

/** Said of a line in the preview just before it is shown: a folded part that hides it opens (parts/useFolds.ts). */
export const REACH = "note-reach";

/**
 * The boxes the words `from`..`to` stand in, one or more for each line, measured from the start of the whole text: add
 * `textOrigin` for where they are in the window now. Measured once, they hold while the box scrolls.
 */
export function rangeBoxes(ta: HTMLTextAreaElement, from: number, to: number): { left: number; top: number; right: number; bottom: number }[] {
  const m = mirrorOf(ta, ta.value.slice(0, from)), cs = getComputedStyle(ta);
  Object.assign(m.style, { boxSizing: "border-box", width: `${ta.clientWidth}px`, borderWidth: "0", fontKerning: cs.fontKerning, fontFeatureSettings: cs.fontFeatureSettings });
  const mark = document.createElement("span");
  mark.textContent = ta.value.slice(from, to) || "\u200b";
  m.append(mark, ta.value.slice(to, to + 200));
  document.body.append(m);
  const start = m.getBoundingClientRect();
  const boxes = [...mark.getClientRects()].map((r) => ({ left: r.left - start.left, top: r.top - start.top, right: r.right - start.left, bottom: r.bottom - start.top }));
  m.remove();
  return boxes;
}
/** Where the start of the whole text is in the window, as the box is scrolled now. */
export function textOrigin(ta: HTMLTextAreaElement): { left: number; top: number } {
  const box = ta.getBoundingClientRect();
  return { left: box.left + ta.clientLeft - ta.scrollLeft, top: box.top + ta.clientTop - ta.scrollTop };
}

/** Put the person at `pos` (selecting to `end`) in whichever views show the note: the text box, the preview, or both. */
export function showSpot(text: string, pos: number, end: number, ta: HTMLTextAreaElement | null, preview: HTMLElement | null): void {
  if (ta?.isConnected) {
    try { ta.focus({ preventScroll: true }); } catch { ta.focus(); }
    ta.setSelectionRange(pos, end);
    ta.scrollTop = Math.max(0, caretTop(ta, pos) - ta.clientHeight / 3);
  }
  if (preview?.isConnected) {
    const line = lineOf(text, pos);
    preview.dispatchEvent(new CustomEvent(REACH, { detail: line }));
    let target: HTMLElement | null = null;
    for (const block of previewBlocks(preview)) if (blockLine(block) <= line) target = block;
    if (!target || line === 0) preview.scrollTop = 0;
    else preview.scrollTop += target.getBoundingClientRect().top - preview.getBoundingClientRect().top - preview.clientTop;
    if (!ta?.isConnected) { try { preview.focus({ preventScroll: true }); } catch { preview.focus(); } }
  }
}

/** What is at the top of a view of the note: a 0-based line, or its very start (0) or end. */
export type TopLine = number | "end";

/** The line at the top of the pane showing the note (the text box when both show). Only reads. */
export function topLine(ta: HTMLTextAreaElement | null, preview: HTMLElement | null): TopLine {
  const pane = ta?.isConnected ? ta : preview?.isConnected ? preview : null;
  if (!pane || pane.scrollTop <= 0) return 0;
  if (pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 2) return "end";
  let line = 0;
  if (pane === ta) {
    // The last line that starts at or above the top edge, in a few measurements however long the note is.
    const lines = ta.value.split("\n").length;
    let past = lines;
    while (past - line > 1) {
      const mid = (line + past) >> 1;
      if (caretTop(ta, lineStart(ta.value, mid)) <= ta.scrollTop + 4) line = mid; else past = mid;
    }
    return line;
  }
  const top = pane.getBoundingClientRect().top + 8;
  for (const block of previewBlocks(pane)) if (block.getBoundingClientRect().top <= top) line = blockLine(block);
  return line;
}

/** Put `line` at the top of each pane showing the note. It moves no caret and takes no focus. */
export function scrollToTopLine(line: TopLine, ta: HTMLTextAreaElement | null, preview: HTMLElement | null): void {
  if (ta?.isConnected) ta.scrollTop = line === "end" ? ta.scrollHeight : line === 0 ? 0 : caretTop(ta, lineStart(ta.value, line));
  if (!preview?.isConnected) return;
  if (line === "end") { preview.scrollTop = preview.scrollHeight; return; }
  let target: HTMLElement | null = null;
  if (line > 0) for (const block of previewBlocks(preview)) if (blockLine(block) <= line) target = block;
  preview.scrollTop = target ? preview.scrollTop + target.getBoundingClientRect().top - preview.getBoundingClientRect().top - 4 : 0;
}
