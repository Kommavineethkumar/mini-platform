// How a file is indented, read from its own text: with tabs or with spaces, and how many. Only steps inward from one line of
// code to the next are counted, so that lined-up arguments, comment blocks and list text do not count as a step. No imports
// but the languages' names.
import type { Lang } from "../langs/names";

export interface Indent {
  tabs: boolean;
  /** Spaces in one step, or how wide a tab is drawn. */
  size: number;
}
export const sameIndent = (a: Indent, b: Indent): boolean => a.tabs === b.tabs && a.size === b.size;
export const indentUnitOf = (i: Indent): string => (i.tabs ? "\t" : " ".repeat(i.size));
/** As the status bar says it. */
export const indentLabel = (i: Indent): string => (i.tabs ? "Tabs" : `Spaces: ${i.size}`);
export const indentWords = (i: Indent): string => (i.tabs ? "tabs" : i.size === 1 ? "1 space" : `${i.size} spaces`);

const TABBED = new Set<Lang>(["go", "makefile"]);
const WIDE = new Set<Lang>(["python", "java", "kotlin", "swift", "c", "cpp", "csharp", "php", "rust", "powershell", "groovy", "nginx", "dockerfile"]);
export const TAB_WIDTH = 4;

/** What a file with no indentation of its own gets: what its language's own tools and most of its code use. */
export const defaultIndent = (lang: Lang): Indent => (TABBED.has(lang) ? { tabs: true, size: TAB_WIDTH } : { tabs: false, size: WIDE.has(lang) ? 4 : 2 });

/** make refuses a rule whose lines start with spaces, so no guess and no shared setting makes it use them. */
export const alwaysTabs = (lang: Lang): boolean => lang === "makefile";

/** Lines looked at: enough to be sure, and quick for a file of any length. */
const LINES = 5_000;
const SIZES = [2, 4, 3, 8, 1, 6];

/** Kinds of file whose comment blocks open with these; their insides are laid out by eye. */
const BLOCKS: readonly (readonly [open: RegExp, close: RegExp])[] = [
  [/^\/\*/, /\*\//], [/^<!--/, /-->/], [/^(?:[rbfu]*)("""|''')/i, /"""|'''/], [/^=begin\b/, /^=end\b/], [/^--\[\[/, /\]\]/], [/^\{-/, /-\}/], [/^<#/, /#>/],
];
/** A line that ends like this goes on in the next one, which is then lined up by eye. */
const GOES_ON = /(?:[,\\+\-*|&=?.]|&&|\|\||\b(?:and|or))\s*$/;
const OPENS = /[{([]\s*$|=>\s*$|->\s*$|[^:]:\s*$/;

/**
 * The indentation of `text`, or null when it has too little to tell. In Markdown only a list inside a list of dashes says
 * anything: numbered lists and the text under an item are lined up with their marker.
 */
export function detectIndent(text: string, lang: Lang): Indent | null {
  const md = lang === "markdown", yaml = lang === "yaml";
  if (lang === "diff") return null;
  const steps = new Map<number, number>();
  let tabbed = 0, spaced = 0, at = 0, before = 0, goesOn = false, close: RegExp | null = null, fence = "", item = false;
  for (let n = 0; n < LINES && at <= text.length; n++) {
    const nl = text.indexOf("\n", at), end = nl < 0 ? text.length : nl;
    // A very long line is data, not a line anybody indented.
    const line = text.slice(at, Math.min(end, at + 1_000));
    at = end + 1;
    const code = line.trimStart();
    if (!code || code === "\r") continue;
    if (close) { if (close.test(line)) close = null; continue; }
    if (md) {
      const mark = /^(`{3,}|~{3,})/.exec(code)?.[1];
      if (fence) { if (mark?.startsWith(fence)) fence = ""; continue; }
      if (mark) { fence = mark; continue; }
    } else {
      const block = BLOCKS.find(([open]) => open.test(code));
      if (block) { if (!block[1].test(code.replace(block[0], ""))) close = block[1]; continue; }
      if (/^(?:\*(?!\w)|\/\/|#(?!include|define|if|end|else|!)|--\s)/.test(code)) continue;
    }
    const lead = line.slice(0, line.length - code.length), bullet = /^[-*+]\s+/.exec(code)?.[0];
    if (md && !bullet) { if (!lead) item = false; continue; }
    if (lead.startsWith("\t")) { tabbed++; before = -1; goesOn = GOES_ON.test(code); item = !!bullet; continue; }
    const wide = lead.includes("\t") ? -1 : lead.length;
    if (wide > 0) spaced++;
    const step = wide - before;
    if (wide >= 0 && before >= 0 && step > 0 && step <= 8 && !goesOn && (!md || item)) steps.set(step, (steps.get(step) ?? 0) + 1);
    // In YAML the text after a dash is a level of its own, two in by its nature: what is under it is compared with that.
    before = yaml && bullet && wide >= 0 ? wide + bullet.length : wide;
    goesOn = GOES_ON.test(code) && !OPENS.test(code);
    item = !!bullet;
  }
  if (tabbed > spaced) return { tabs: true, size: TAB_WIDTH };
  let best = 0, most = 0;
  for (const size of SIZES) { const n = steps.get(size) ?? 0; if (n > most) { best = size; most = n; } }
  // One space is how things are lined up, not how code is indented, unless a file does nothing else.
  if (best === 1 && [...steps.values()].reduce((a, b) => a + b, 0) - most > most / 4) best = 0;
  // Four here and there among twos is a double step; a two among fours is not a step of its own.
  if (best === 4 && (steps.get(2) ?? 0) >= most / 2) best = 2;
  return best ? { tabs: false, size: best } : null;
}
