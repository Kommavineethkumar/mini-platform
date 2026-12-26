// The place in a file, kept from reading to writing and back: Edit opens at the lines that were on top of the page, and Save shows the
// ones that were on top of the text box. A place is a 0-based line of the file, because that is what the page and its text share.

/** Room above the line a view is brought to. */
const ROOM = 12;

export const lineOfOffset = (text: string, at: number): number => { let n = 0; for (let i = text.indexOf("\n"); i >= 0 && i < at; i = text.indexOf("\n", i + 1)) n++; return n; };
export function offsetOfLine(text: string, line: number): number {
  let at = 0;
  for (let i = 0; i < line; i++) { const next = text.indexOf("\n", at); if (next < 0) return text.length; at = next + 1; }
  return at;
}

/** Marks down a page, each with its line and how far down it stands: the line at `y`, between two marks in proportion. Pure. */
export function lineAt(marks: readonly { line: number; y: number }[], y: number): number | undefined {
  let i = -1;
  while (i + 1 < marks.length && marks[i + 1].y <= y) i++;
  if (i < 0) return marks.length ? 0 : undefined;
  const from = marks[i], to = marks[i + 1];
  return !to || to.y <= from.y ? from.line : from.line + Math.max(0, Math.min(1, (y - from.y) / (to.y - from.y))) * (to.line - from.line);
}
/** The other way round. Pure. */
export function yOf(marks: readonly { line: number; y: number }[], line: number): number | undefined {
  let i = -1;
  while (i + 1 < marks.length && marks[i + 1].line <= line) i++;
  if (i < 0) return marks.length ? 0 : undefined;
  const from = marks[i], to = marks[i + 1];
  return !to || to.line <= from.line ? from.y : from.y + Math.max(0, Math.min(1, (line - from.line) / (to.line - from.line))) * (to.y - from.y);
}

interface Shown { box: HTMLElement; /** Laid out as a page, with its lines marked. */ page?: HTMLElement; /** The file's text as it is. */ raw?: HTMLElement }
function shownIn(body: HTMLElement | null): Shown | null {
  const page = body?.querySelector<HTMLElement>(".pv-page"), raw = page ? null : body?.querySelector<HTMLElement>("pre.markdown, .numbered-code pre");
  const box = (page ?? raw)?.closest<HTMLElement>(".pv-scroll, .text-preview");
  return box ? { box, ...(page ? { page } : {}), ...(raw ? { raw } : {}) } : null;
}
/** How far down the scrolled content each marked line stands. One inside another (a list in a list) comes after it, so only what goes on down counts. */
function marksOf(box: HTMLElement, page: HTMLElement): { line: number; y: number }[] {
  const top = box.getBoundingClientRect().top - box.scrollTop, out: { line: number; y: number }[] = [];
  for (const el of page.querySelectorAll<HTMLElement>("[data-line]")) {
    const line = Number(el.dataset.line), y = el.getBoundingClientRect().top - top, last = out.at(-1);
    if (!last || (line > last.line && y >= last.y)) out.push({ line, y });
  }
  return out;
}
/** The text node an offset falls in. */
function nodeAt(root: Node, offset: number): { node: Text; at: number } | null {
  const walk = document.createTreeWalker(root, 4 /* text */);
  let left = offset, last: Text | null = null;
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) { if (left < n.data.length) return { node: n, at: left }; left -= n.data.length; last = n; }
  return last ? { node: last, at: last.data.length } : null;
}
function topOf(root: Node, offset: number): number | undefined {
  const to = nodeAt(root, offset);
  if (!to) return undefined;
  const r = document.createRange();
  r.setStart(to.node, to.at);
  r.setEnd(to.node, Math.min(to.node.data.length, to.at + 1));
  return r.getClientRects?.()[0]?.top;
}
/** The last offset whose first character stands at or above `y`: the text only goes down, so it is looked for by halves. */
function offsetAbove(root: Node, starts: readonly number[], y: number): number {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if ((topOf(root, starts[mid]) ?? Number.POSITIVE_INFINITY) <= y) lo = mid; else hi = mid - 1; }
  return lo;
}
const lineStarts = (text: string): number[] => { const out = [0]; for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) out.push(i + 1); return out; };

/** The line on top of what is shown, or nothing where the whole file is in sight or it is not text. */
export function readingLine(body: HTMLElement | null): number | undefined {
  const s = shownIn(body);
  if (!s || s.box.scrollHeight <= s.box.clientHeight + 1) return undefined;
  if (s.box.scrollTop <= 1) return 0;
  if (s.page) { const line = lineAt(marksOf(s.box, s.page), s.box.scrollTop + ROOM); return line === undefined ? undefined : Math.round(line); }
  return s.raw && offsetAbove(s.raw, lineStarts(s.raw.textContent ?? ""), s.box.getBoundingClientRect().top + ROOM);
}
/** Brings a line of the file to the top of what is shown. */
export function showReadingLine(body: HTMLElement | null, line: number): void {
  const s = shownIn(body);
  if (!s) return;
  if (s.page) { const y = line <= 0 ? 0 : yOf(marksOf(s.box, s.page), line); if (y !== undefined) s.box.scrollTop = Math.max(0, y - ROOM); return; }
  // The parts of a long file far from what is in sight have a guessed height until they are near: the second time they are not.
  for (let i = 0; i < 2 && s.raw; i++) {
    const top = line <= 0 ? undefined : topOf(s.raw, offsetOfLine(s.raw.textContent ?? "", line));
    if (top === undefined) { if (line <= 0) s.box.scrollTop = 0; return; }
    s.box.scrollTop += top - s.box.getBoundingClientRect().top - ROOM;
  }
}

/** A hidden copy of the text box, drawn as it is, to measure where its lines stand: a text box does not say. */
function measured<T>(field: HTMLTextAreaElement, use: (copy: HTMLElement) => T): T {
  const cs = getComputedStyle(field), copy = document.createElement("div");
  for (const p of ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight", "tabSize", "wordSpacing"] as const) copy.style[p] = cs[p];
  Object.assign(copy.style, { position: "fixed", visibility: "hidden", top: "0", left: "0", boxSizing: "border-box", width: `${field.clientWidth}px`, whiteSpace: "pre-wrap", overflowWrap: "break-word" });
  copy.textContent = `${field.value}\u200b`;
  document.body.append(copy);
  try { return use(copy); } finally { copy.remove(); }
}
/** The line on top of the text box, or nothing where all of the text is in sight. */
export function writingLine(field: HTMLTextAreaElement | null): number | undefined {
  if (!field || field.scrollHeight <= field.clientHeight + 1) return undefined;
  return field.scrollTop <= 1 ? 0 : measured(field, (copy) => offsetAbove(copy, lineStarts(field.value), field.scrollTop + ROOM));
}
/** Puts the cursor at the start of a line, with that line on top. */
export function writeAtLine(field: HTMLTextAreaElement, line: number): void {
  const at = offsetOfLine(field.value, line);
  field.setSelectionRange(at, at);
  field.scrollTop = line <= 0 ? 0 : Math.max(0, (measured(field, (copy) => topOf(copy, at)) ?? 0) - ROOM);
}
