// What the "Send to…" chooser shows of a text (frame/IntentChooser.tsx): its first lines as a person reads them, not as they are
// written. What is sent keeps every mark; here a list reads as a list, a table as its cells, code as code without its fences, and a
// link as its words. Pure, and only ever text: nothing in it is drawn as HTML.

/** How a line starts in the preview: a list item, a to-do that is open or done, a numbered step, or nothing. */
export type LineMark = "item" | "todo" | "done" | "step";
export interface PreviewLine { text: string; mark?: LineMark; /** The number of a step ("2."). */ n?: string }
export interface TextPreview { lines: PreviewLine[]; /** The whole of what is shown is code. */ code?: boolean; /** "312 words", when more goes than is shown. */ size?: string }

export const MAX_SHOWN_LINES = 4;
const MAX_SHOWN_CHARS = 260, MAX_READ = 6000;
const FENCE = /^\s*(?:```+|~~~+)/;
const CODE_NAME = /\.(?:[cm]?[jt]sx?|json[c5]?|py|rs|go|java|kt|swift|c|h|cc|cpp|hpp|cs|rb|php|sh|zsh|bash|ps1|sql|ya?ml|toml|css|scss|html?|xml|vue|svelte|lua|ini|env)$/i;

/** One line's words without the marks around them. */
export function plainInline(s: string): string {
  return s
    .replace(/<!--.*?-->/g, "")
    .replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, (_m, alt: string) => alt || "Picture")
    .replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_m, note: string, as?: string) => as ?? note)
    .replace(/\[([^\]\n]+)\]\([^)\n]*\)/g, "$1")
    .replace(/<(https?:\/\/[^>\s]+)>/g, "$1")
    .replace(/(`+)([^`\n]+)\1/g, "$2")
    .replace(/(\*\*|__|~~|==)(?=\S)(.+?)(?<=\S)\1/g, "$2")
    .replace(/(^|[\s(“"])([*_])(?=\S)([^*_\n]+?)(?<=\S)\2(?=[\s).,;:!?”"]|$)/g, "$1$3")
    .replace(/\\([\\`*_{}[\]()#+.!|>~-])/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** One written line as the preview shows it, or null for a line that says nothing (a rule, a table's separator, an empty one). */
function readLine(raw: string): PreviewLine | null {
  const s = raw.trim();
  if (!s || /^(?:[-*_]\s*){3,}$/.test(s) || (s.includes("|") && /^[|\s:-]+$/.test(s))) return null;
  const make = (text: string, mark?: LineMark, n?: string): PreviewLine | null => { const t = plainInline(text); return t ? { text: t, ...(mark ? { mark } : {}), ...(n ? { n } : {}) } : null; };
  const todo = /^[-*+] \[([ xX])\] (.*)$/.exec(s);
  if (todo) return make(todo[2] ?? "", todo[1] === " " ? "todo" : "done");
  const item = /^[-*+•] (.*)$/.exec(s);
  if (item) return make(item[1] ?? "", "item");
  const step = /^(\d{1,3})[.)] (.*)$/.exec(s);
  if (step) return make(step[2] ?? "", "step", `${step[1]}.`);
  if (/^\|.*\|$/.test(s)) return make(s.slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim()).filter(Boolean).join(" · "));
  return make(s.replace(/^(?:#{1,6}|>+(?: \[![A-Za-z]+\])?)\s*/, ""));
}

const clipTo = (s: string, n: number) => (s.length > n ? `${s.slice(0, Math.max(1, n - 1)).trimEnd()}…` : s);
const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** `lines`, cut so a long text never fills the chooser. */
function fit(lines: PreviewLine[]): PreviewLine[] {
  const out: PreviewLine[] = [];
  let left = MAX_SHOWN_CHARS;
  for (const l of lines.slice(0, MAX_SHOWN_LINES)) {
    if (left <= 0) break;
    out.push({ ...l, text: clipTo(l.text, left) });
    left -= l.text.length;
  }
  return out;
}

/** Code is shown as written, without the indent every line shares. */
function codeLines(raw: string[]): PreviewLine[] {
  const lines = raw.map((l) => l.replace(/\t/g, "  ").trimEnd());
  while (lines.length && !lines[0]) lines.shift();
  const shown = lines.slice(0, MAX_SHOWN_LINES), indent = Math.min(...shown.filter(Boolean).map((l) => l.length - l.trimStart().length));
  return fit(shown.map((l) => ({ text: l.slice(Number.isFinite(indent) ? indent : 0) })));
}

/**
 * The start of `text` as the preview shows it. `head`: the title shown above it, not said twice; a name that ends like a code file's
 * makes the whole text code.
 */
export function readText(text: string, head = ""): TextPreview {
  const raw = text.slice(0, MAX_READ).replace(/\r\n?/g, "\n").replace(/^---\n(?:[\w-]+:.*\n|[ \t].*\n)*---\n/, "").split("\n");
  const start = raw.findIndex((l) => l.trim());
  if (start < 0) return { lines: [] };
  if (FENCE.test(raw[start] ?? "") || CODE_NAME.test(head)) {
    const fenced = FENCE.test(raw[start] ?? ""), body = raw.slice(fenced ? start + 1 : start), end = fenced ? body.findIndex((l) => FENCE.test(l)) : -1;
    const code = end < 0 ? body : body.slice(0, end), after = end >= 0 && body.slice(end + 1).some((l) => l.trim());
    const all = text.length > MAX_READ ? text.trim().split("\n").length - (fenced ? 1 : 0) : code.filter((l, i) => l.trim() || i < code.length - 1).length;
    const lines = codeLines(code);
    if (lines.length) return { lines, code: true, ...(all > MAX_SHOWN_LINES || after ? { size: `${count(all, "line")} of code${after ? " and more" : ""}` } : {}) };
  }
  const lines: PreviewLine[] = [];
  for (const l of raw) { if (FENCE.test(l)) continue; const r = readLine(l); if (r) lines.push(r); }
  if (head && lines.length > 1 && lines[0]?.text === plainInline(head) && !lines[0].mark) lines.shift();
  const shown = fit(lines), cut = lines.length > shown.length || shown.some((l, i) => l.text !== lines[i]?.text);
  if (!cut && text.length <= MAX_READ) return { lines: shown };
  const list = text.length <= MAX_READ && lines.every((l) => l.mark);
  return { lines: shown, size: list ? count(lines.length, "item") : count(text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length, "word") };
}
