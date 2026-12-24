// A file's text with its line numbers. Long lines wrap, so a number is followed by as many empty rows as its line takes more
// than one: each number stands beside the line it counts at every width.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";

/** Measuring a longer text than this would hold the page up. Its lines are not wrapped, so each takes one row; they scroll sideways. */
export const MAX_WRAPPED = 60_000;

/** "1\n2\n\n3" when the second line takes two rows. */
export function numbersBeside(count: number, rows: ReadonlyMap<number, number>): string {
  let out = "";
  for (let line = 0; line < count; line++) out += `${line ? "\n" : ""}${line + 1}${"\n".repeat(Math.max(0, (rows.get(line) ?? 1) - 1))}`;
  return out;
}

/** The rows each wrapped line takes as it is drawn now. Lines of one row are left out. */
function wrapped(code: HTMLElement, lines: readonly string[]): Map<number, number> {
  const rows = new Map<number, number>(), node = code.firstChild, view = code.ownerDocument.defaultView;
  const height = view ? Number.parseFloat(view.getComputedStyle(code).lineHeight) : Number.NaN;
  if (!node || !(height > 0)) return rows;
  const range = code.ownerDocument.createRange();
  // One letter at a time: WebKit counts the end of the line before in with a range over a whole line, so the last box is the letter's.
  const topOf = (offset: number) => { range.setStart(node, offset); range.setEnd(node, offset + 1); return [...range.getClientRects()].at(-1)?.top; };
  let at = 0;
  for (const [line, text] of lines.entries()) {
    // No pane is so narrow that a few letters wrap.
    if (text.length > 16) {
      const first = topOf(at), last = topOf(at + Math.max(0, text.trimEnd().length - 1));
      const n = first === undefined || last === undefined ? 1 : Math.round((last - first) / height) + 1;
      if (n > 1) rows.set(line, n);
    }
    at += text.length + 1;
  }
  return rows;
}

export function NumberedCode({ text }: { text: string }) {
  const lines = useMemo(() => text.split("\n"), [text]);
  const code = useRef<HTMLPreElement>(null);
  const [numbers, setNumbers] = useState(() => numbersBeside(lines.length, new Map()));
  useLayoutEffect(() => {
    const el = code.current;
    if (!el || text.length > MAX_WRAPPED) { setNumbers(numbersBeside(lines.length, new Map())); return; }
    const measure = () => setNumbers(numbersBeside(lines.length, wrapped(el, lines)));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    let width = el.clientWidth;
    const seen = new ResizeObserver(() => { if (el.clientWidth !== width) { width = el.clientWidth; measure(); } });
    seen.observe(el);
    return () => seen.disconnect();
  }, [lines, text]);
  return <><pre class="line-numbers" aria-hidden="true">{numbers}</pre><pre class={`code${text.length > MAX_WRAPPED ? " unwrapped" : ""}`} ref={code}>{text}</pre></>;
}
