// "Outline of a long note" (labs): the headings of a note's Markdown, without a view. A heading is what the preview draws as
// one (markdown.tsx): one to six # and a space, never inside a code block. Each one's to-dos are those under it, up to the
// next heading of its own level or above.

export interface Heading {
  /** 0-based line, and the offset of its first character. */
  line: number; at: number;
  title: string;
  /** Steps in from the left: 0 for the note's own title and its top sections. */
  depth: number;
  done: number; total: number;
}

/** A note with fewer headings has no outline. */
export const OUTLINE_FROM = 3;

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const TASK = /^\s*(?:[-*+]|\d{1,9}[.)])\s+\[([ xX])\](?:\s|$)/;
const DEEPEST = 3;

/** A heading's words without its inline marks: links and code by what they show, bold, struck and emphasis as plain words. */
export function plainTitle(raw: string): string {
  return raw
    .replace(/\[\[([^[\]|\n]+?)(?:\|([^[\]\n]+?))?\]\]/g, (_, title: string, shown?: string) => shown ?? title)
    .replace(/\[([^\]\n]*)\]\([^)\s]+\)/g, "$1")
    .replace(/(\*\*|~~|`+)(.+?)\1/g, "$2")
    .replace(/\*([^*\s](?:[^*\n]*[^*\s])?)\*/g, "$1")
    .trim();
}

export function headingsOf(text: string): Heading[] {
  const found: (Heading & { level: number })[] = [];
  let fence: string | null = null;
  let first = true, titled = false;
  for (let line = 0, at = 0; at <= text.length; line++) {
    let end = text.indexOf("\n", at);
    if (end < 0) end = text.length;
    const raw = text.slice(at, text[end - 1] === "\r" ? end - 1 : end);
    const mark = FENCE.exec(raw);
    if (fence) {
      if (mark?.[1] && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2]?.trim()) fence = null;
    } else if (mark?.[1]) fence = mark[1];
    else {
      const h = HEADING.exec(raw), title = h ? plainTitle(h[2] ?? "") : "";
      if (h?.[1] && title) {
        if (first) titled = true;
        found.push({ line, at, title, level: h[1].length, depth: 0, done: 0, total: 0 });
      } else if (!h) {
        const task = TASK.exec(raw);
        if (task) {
          // Counted for every section this line is in: the nearest heading, and each one above it of a higher level.
          let level = 7;
          for (let i = found.length - 1; i >= 0 && level > 1; i--) {
            const s = found[i];
            if (!s || s.level >= level) continue;
            level = s.level;
            s.total++;
            if (task[1] !== " ") s.done++;
          }
        }
      }
    }
    if (raw.trim()) first = false;
    at = end + 1;
  }
  // The note's own title, when nothing else is on its level, stands at the edge beside its sections instead of holding them.
  const top = found[0];
  const alone = titled && top && found.every((h, i) => i === 0 || h.level > top.level);
  const open: number[] = [];
  return found.map(({ level, ...h }, i) => {
    if (alone && i === 0) return h;
    while (open.length && (open[open.length - 1] ?? 0) >= level) open.pop();
    open.push(level);
    return { ...h, depth: Math.min(DEEPEST, open.length - 1) };
  });
}

/** The heading that offset `pos` is under: the last one at or before it, or -1 above them all. */
export function headingAt(headings: readonly Heading[], pos: number): number {
  let here = -1;
  for (let i = 0; i < headings.length && (headings[i]?.at ?? pos + 1) <= pos; i++) here = i;
  return here;
}

/** The last of `tops` (each heading's distance from the top, in order; NaN when not drawn) at or above `y`, or -1. */
export function headingAtHeight(tops: readonly number[], y: number): number {
  let here = -1;
  for (let i = 0; i < tops.length; i++) { const t = tops[i] ?? Number.NaN; if (t <= y) here = i; }
  return here;
}

/**
 * The height a person reads at, from the top of the whole text: near the top of what shows, a third of the way down once they
 * have scrolled, and down to the very end as the text runs out, so a short last section is reached too.
 */
export function readingHeight(scrolled: number, view: number, full: number): number {
  const range = full - view;
  if (range <= 0) return 48;
  const end = view - (range - scrolled) * Math.max(1, view / range);
  return scrolled + Math.max(48, Math.min(scrolled, view / 3), end);
}

/** The row drawn as `want` (at `index`) in a newer reading of the note: the same place, else the nearest one with its title. */
export function sameHeading(now: readonly Heading[], want: Heading, index: number): Heading | undefined {
  if (now[index]?.title === want.title) return now[index];
  let best: Heading | undefined;
  for (const h of now) if (h.title === want.title && (!best || Math.abs(h.line - want.line) < Math.abs(best.line - want.line))) best = h;
  return best ?? now[Math.min(index, now.length - 1)];
}

/** "1 of 3 done", for a section with to-dos. */
export const doneWords = (h: Pick<Heading, "done" | "total">): string => `${h.done} of ${h.total} done`;
