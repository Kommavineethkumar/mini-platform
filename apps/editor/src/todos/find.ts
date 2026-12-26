// To-dos in your code (Labs, `labsCodeTodos`): the comments of a file that leave something to do, by its syntax tree, so the same word
// in a string or a name is not one. What each says, its title as a task, and what goes when it is taken out. Pure: text and tree in.
import type { ensureSyntaxTree } from "@codemirror/language";
import type { Lang } from "../paths";

type Tree = NonNullable<ReturnType<typeof ensureSyntaxTree>>;
export interface Todo {
  /** The word that marks it, in the text (line breaks as one character each). */
  mark: { from: number; to: number };
  /** Where its words end. */
  to: number;
  /** Its lines, from 1. */
  line: number;
  toLine: number;
  /** Its words, without the word that marks it: one for each line of the comment. */
  said: string[];
  /** What goes when it is taken out: the comment, or its part of a longer one. */
  out: { from: number; to: number };
}

/** Anything a to-do could begin with: a file without it is not looked at more closely. */
export const MAY_HOLD = /\b(?:TODO|FIXME|HACK|XXX)\b|\btodo\s*[:(]|\bfixme\s*[:(]|@todo\b|\bto do:/i;
/** At the start of a comment's line. */
const AT_START = /^(?:(?:TODO|FIXME|HACK|XXX)\b|@?(?:[Tt]odo|[Ff]ixme)(?=\s*[:(])|@(?:todo|fixme)\b|[Tt]o do(?=:))/;
/** Further on, only as people write one there: "Slow. TODO: keep the answer". */
const LATER = /(?<=[\s(])(?:TODO|FIXME|HACK|XXX)(?=\s*[:(])/;
const OPENS = /^(?:\/\*|<!--|\(\*|\{-|--\[=*\[|<#)/, CLOSES = /(?:\*\/|-->|\*\)|-\}|\]=*\]|#>)$/;
/** What a comment's line begins and ends with, before and after what it says. */
const LEAD = /^\s*(?:\/\*+!?|<!--+|\(\*+|\{-|--\[=*\[|<#|\/\/+[/!]?|#+!?|--+|;+|%+|\*+(?![/)]))?[ \t]*/, TAIL = /\s*(?:\*+\/|--+>|\*+\)|-\}|\]=*\]|#>)?\s*$/;
/** Lines one to-do runs over, and the words kept of a line. */
const MAX_LINES = 12, MAX_WORDS = 500;
/** Samples in a document are not its own code. */
const SAMPLES = /^(?:FencedCode|CodeBlock|InlineCode)$/;
const COMMENT = /comment/i, NOT_COMMENT = /^(?:Comments?Start|CommentMark)/;

/** `wrap`: the braces around it between a page's tags, which are nothing without it. */
interface Span { from: number; to: number; wrap?: { from: number; to: number } }

/** The comments of a text, in order; one that a reader cut into its lines is one again. */
export function commentsIn(text: string, tree: Tree | null, lang: Lang): Span[] {
  const all: Span[] = [];
  // JSON's reader has no comments: the kinds of settings that allow them are read by hand.
  if (lang === "json" || lang === "jsonc") {
    for (const m of text.matchAll(/"(?:[^"\\\n]|\\.)*"?|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g)) if (m[0][0] === "/") all.push({ from: m.index, to: m.index + m[0].length });
    return all;
  }
  tree?.iterate({ enter: (n) => {
    if (SAMPLES.test(n.name)) return false;
    if (!COMMENT.test(n.name) || NOT_COMMENT.test(n.name) || n.to <= n.from) return;
    const last = all[all.length - 1], was = last && text.slice(last.from, last.to).trimEnd();
    if (last && n.from < last.to) return false;
    if (last && was && OPENS.test(was.trimStart()) && !CLOSES.test(was) && !text.slice(last.to, n.from).trim()) last.to = n.to;
    else {
      const up = n.node.parent, shut = up && /^JSX/.test(up.name) && /^\{\s*$/.test(text.slice(up.from, n.from)) ? /^\s*\}/.exec(text.slice(n.to, n.to + 200)) : null, wrap = up && shut ? { from: up.from, to: n.to + shut[0].length } : null;
      all.push({ from: n.from, to: n.to, ...(wrap ? { wrap } : {}) });
    }
    return false;
  } });
  return all;
}

/** One line of a comment. */
interface Piece { of: Span; line: number; from: number; to: number; /** Where what it says is. */ a: number; b: number; /** Nothing but white space is before it on its line. */ alone: boolean; column: number }

/** The to-dos of a text, from its top. */
export function todosIn(text: string, tree: Tree | null, lang: Lang): Todo[] {
  if (!MAY_HOLD.test(text)) return [];
  const pieces: Piece[] = [];
  let line = 1, seen = 0;
  for (const of of commentsIn(text, tree, lang)) {
    for (let at = of.from; ;) {
      for (let k = text.indexOf("\n", seen); k >= 0 && k < at; k = text.indexOf("\n", seen)) { line++; seen = k + 1; }
      const nl = text.indexOf("\n", at), to = nl < 0 || nl > of.to ? of.to : nl, own = text.slice(at, to);
      const lead = LEAD.exec(own)?.[0].length ?? 0, tail = TAIL.exec(own.slice(lead))?.[0].length ?? 0;
      pieces.push({ of, line, from: at, to, a: at + lead, b: Math.max(at + lead, to - tail), alone: !text.slice(seen, at).trim(), column: at - seen });
      if (to >= of.to) break;
      at = to + 1;
    }
  }
  const opens = (p: Piece): boolean => OPENS.test(text.slice(p.of.from, p.of.to)), out: Todo[] = [];
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i] as Piece, own = text.slice(p.a, p.b), m = AT_START.exec(own) ?? LATER.exec(own);
    if (!m) continue;
    const from = p.a + m.index, end = from + m[0].length, said = [clean(text.slice(end, p.b))];
    let last = p, k = i + 1;
    for (; k < pieces.length && said.length < MAX_LINES; k++) {
      const n = pieces[k] as Piece, words = text.slice(n.a, n.b);
      if (n.line !== last.line + 1 || (n.of !== last.of && (!(last.alone && n.alone && n.column === last.column) || opens(last) || opens(n))) || !words.trim() || AT_START.test(words) || LATER.test(words) || /^@\w/.test(words)) break;
      said.push(clean(words)); last = n;
    }
    out.push({ mark: { from, to: end }, to: last.b, line: p.line, toLine: last.line, said, out: outOf(text, pieces, i, k, from) });
    i = k - 1;
  }
  return out;
}
const clean = (s: string): string => s.replace(/\s+/g, " ").trim().slice(0, MAX_WORDS);

/** What to take out for the to-do in `pieces[i..k)` that begins at `from`. */
function outOf(text: string, pieces: readonly Piece[], i: number, k: number, from: number): Span {
  const first = pieces[i] as Piece, last = pieces[k - 1] as Piece, whole = new Set(pieces.slice(i, k).map((p) => p.of));
  let a = i, b = k;
  while (pieces[a - 1]?.of === first.of) a--;
  while (pieces[b]?.of === last.of) b++;
  const all = from === first.a && pieces.slice(a, i).concat(pieces.slice(k, b)).every((p) => p.b <= p.a);
  let start: number, end: number;
  if (all) { start = Math.min(...[...whole].map((s) => (s.wrap ?? s).from)); end = Math.max(...[...whole].map((s) => (s.wrap ?? s).to)); }
  else {
    // Its part of a longer comment: whole lines where it has them, and what opens or closes the comment stays.
    const closes = last.b < last.to && last.to === last.of.to && CLOSES.test(text.slice(last.from, last.to));
    start = from === first.a && first.from !== first.of.from && !closes ? first.from : from === first.a && !OPENS.test(text.slice(first.from, first.to)) ? first.from : from;
    end = closes ? last.b : last.to;
  }
  const from0 = text.lastIndexOf("\n", start - 1) + 1, nl = text.indexOf("\n", end), to0 = nl < 0 ? text.length : nl;
  if (!text.slice(from0, start).trim() && !text.slice(end, to0).trim()) return nl < 0 ? { from: Math.max(0, from0 - 1), to: to0 } : { from: from0, to: nl + 1 };
  // Behind some code: the space before it goes too, and what is after it stays.
  while (start > from0 && /[ \t]/.test(text[start - 1] ?? "")) start--;
  if (!text.slice(end, to0).trim()) end = to0;
  return { from: start, to: end };
}

// ------------------------------------------------------------------ as a task

const MAX_TITLE = 100;
/** Its words in one line, without who it was for and the marks around them. */
export const wordsOf = (t: Pick<Todo, "said">): string => t.said.join(" ").replace(/^\s*(?:\([^)\n]{0,60}\)|\[[^\]\n]{0,60}\]|\{[^}\n]{0,60}\})/, "").replace(/^[\s:;,.\-–—]+/, "").replace(/[\s:;,.\-–—]+$/, "").replace(/\s+/g, " ");
/** The first letter large, unless the first word is a name in the code. */
const large = (s: string): string => (/^\p{Ll}+(?![\p{L}\p{N}]*[\p{Lu}_(]|[.(/_])/u.test(s) ? s.charAt(0).toLocaleUpperCase() + s.slice(1) : s);
const place = (path: string, line: number): string => `${path.slice(path.lastIndexOf("/") + 1)}, line ${line}`;

/** The title and the description of the task made from it. */
export function asTask(t: Pick<Todo, "said" | "line">, path: string): { title: string; notes: string } {
  const all = wordsOf(t), from = `From ${path}, line ${t.line}`;
  if (!/[\p{L}\p{N}]/u.test(all)) return { title: `Look at ${place(path, t.line)}`, notes: from };
  if (all.length <= MAX_TITLE) return { title: large(all), notes: t.said.length > 1 ? `${from}\n\n${t.said.map((s, i) => (i ? s : wordsOf({ said: [s] }))).join("\n")}` : from };
  // A whole sentence is a better title than one cut in the middle.
  const sentence = /^.{12,100}?[.!?](?=\s)/.exec(all)?.[0].replace(/\.$/, ""), cut = all.slice(0, MAX_TITLE), at = cut.lastIndexOf(" ");
  return { title: large(sentence ?? `${cut.slice(0, at > 40 ? at : MAX_TITLE).replace(/[\s:;,.\-–—]+$/, "").replace(/[\uD800-\uDBFF]$/, "")}…`), notes: `${from}\n\n${all}` };
}
