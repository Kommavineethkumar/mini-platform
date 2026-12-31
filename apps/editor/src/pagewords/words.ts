// Words on a page being built, in the code that has them: where a piece of text stands as a whole (between tags, or as a string), and
// that piece with other words in it, written the way that place needs. Pure; ./change looks in the files and writes.
//
// Only a whole piece counts. "Bag" on a page is not the "Bag" in "Baggage", nor the one in a longer sentence: what a page shows as one
// piece is one piece in its code too, or it is put together there, and then no file has it.

export type SpotKind = /** Between tags. */ "tags" | /** The value of an attribute. */ "attribute" | /** A quoted string in code or data. */ "string" | /** The rest of a line, in YAML and the like. */ "line" | /** Markdown. */ "prose";
export interface Spot {
  start: number;
  end: number;
  /** 1-based. */
  line: number;
  kind: SpotKind;
  /** The quote round it. */
  quote?: string;
  /** Where each of its words stands. */
  words: { start: number; end: number }[];
}

export const MAX_WORDS_CHARS = 2000;
export const flat = (s: string): string => s.replace(/[\s\u00a0]+/g, " ").trim();
const extOf = (path: string): string => /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? "";
const MARKUP = new Set(["html", "htm", "vue", "svelte", "astro", "php", "erb", "hbs", "njk", "liquid", "twig", "ejs", "jinja", "j2", "heex", "xml", "cshtml", "razor", "templ"]);
const JSX = new Set(["jsx", "tsx", "js", "ts", "mjs", "mdx"]);
const DATA = new Set(["yaml", "yml", "properties", "ini", "env"]);
const PROSE = new Set(["md", "mdx", "markdown"]);
/** Attributes whose words a page does not draw where they stand. */
const UNSEEN = /(?:^|[\s"'])(?:aria-[a-z]+|alt|placeholder|class|classname|id|key|href|src|srcset|name|type|value|for|htmlfor|role|style|rel|target|content|data-[\w-]+)\s*=\s*\{?\s*$/i;

const lit = (c: string): string => c.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
/** One character of the page, in the ways code writes it. */
function written(c: string): string {
  switch (c) {
    case "&": return "&(?:amp;|#38;)?";
    case "<": return "(?:<|&lt;|&#60;)";
    case ">": return "(?:>|&gt;|&#62;)";
    case '"': return '(?:\\\\?"|&quot;|&#34;)';
    case "'": return "(?:\\\\?'|&apos;|&#0?39;|&#x27;)";
    case "`": return "(?:\\\\?`|&#96;)";
    case "{": return "(?:\\{|&#123;|&lbrace;)";
    case "}": return "(?:\\}|&#125;|&rbrace;)";
    case "\\": return "\\\\\\\\";
    case "\u2019": return "(?:\u2019|&rsquo;|&#8217;|\\\\u2019)";
    case "\u2018": return "(?:\u2018|&lsquo;|&#8216;|\\\\u2018)";
    case "\u201c": return "(?:\u201c|&ldquo;|&#8220;|\\\\u201[cC])";
    case "\u201d": return "(?:\u201d|&rdquo;|&#8221;|\\\\u201[dD])";
    case "\u2013": return "(?:\u2013|&ndash;|&#8211;|\\\\u2013)";
    case "\u2014": return "(?:\u2014|&mdash;|&#8212;|\\\\u2014)";
    case "\u2026": return "(?:\u2026|&hellip;|&#8230;|\\\\u2026)";
    case "\u00a9": return "(?:\u00a9|&copy;|&#169;|\\\\u00[aA]9)";
    default: return c > "\u007f" ? `(?:${lit(c)}|${c.split("").map((x) => `\\\\u${x.charCodeAt(0).toString(16).padStart(4, "0").replace(/[a-f]/g, (h) => `[${h}${h.toUpperCase()}]`)}`).join("")})` : lit(c);
  }
}
const GAP = "(?:\\s|&nbsp;|&#160;|\\\\[nt]|\\\\u00[aA]0|\\{\\s*[\"'`]\\s[\"'`]\\s*\\})+";
const SKIP = /(?:\s|&nbsp;|\{\s*["'`]\s["'`]\s*\})/;

/** What stands before `at`, past white space and `{" "}`. */
function before(text: string, at: number): number {
  let i = at;
  for (;;) {
    while (i > 0 && /\s/.test(text[i - 1] ?? "")) i--;
    const m = /(?:&nbsp;|\{\s*["'`]\s["'`]\s*\})$/.exec(text.slice(Math.max(0, i - 12), i));
    if (!m) return i;
    i -= m[0].length;
  }
}
function after(text: string, at: number): number {
  let i = at;
  while (i < text.length) {
    const m = SKIP.exec(text.slice(i, i + 12));
    if (m?.index !== 0) break;
    i += m[0].length;
  }
  return i;
}

/** Every place in `text` that has `was` as a whole piece. */
export function findWords(text: string, was: string, path: string): Spot[] {
  const words = flat(was).split(" ").filter(Boolean), ext = extOf(path);
  if (!words.length || was.length > MAX_WORDS_CHARS) return [];
  const each = words.map((w) => [...w].map(written).join("")), all = new RegExp(each.join(GAP), "g"), out: Spot[] = [];
  let line = 1, seen = 0;
  for (let m = all.exec(text); m; m = all.exec(text)) {
    const start = m.index, end = start + m[0].length;
    if (m[0].length === 0) { all.lastIndex++; continue; }
    // The next one may begin inside this one ("a a a").
    all.lastIndex = start + 1;
    const is = whole(text, start, end, ext);
    if (!is) continue;
    for (; seen < start; seen++) if (text[seen] === "\n") line++;
    const at: Spot["words"] = [];
    let i = start;
    for (const e of each) {
      const w = new RegExp(e, "g"); w.lastIndex = i;
      const x = w.exec(text);
      if (!x) break;
      at.push({ start: x.index, end: x.index + x[0].length });
      i = x.index + x[0].length;
    }
    if (at.length === words.length) out.push({ start, end, line, ...is, words: at });
  }
  return out;
}

function whole(text: string, start: number, end: number, ext: string): { kind: SpotKind; quote?: string } | null {
  const b = before(text, start), a = after(text, end), left = text[b - 1] ?? "", right = text[a] ?? "";
  if (/["'`]/.test(left) && right === left && text[b - 2] !== "\\") {
    const lead = text.slice(Math.max(0, b - 60), b - 1);
    // <a title="…">: written as markup, not as a string of the language. A key of an object ("Save": …) is a name, not words.
    const attribute = left !== "`" && /[\w:@-]=$/.test(lead) && (MARKUP.has(ext) || JSX.has(ext)) && !/(?:const|let|var)\s+\w+=$/.test(lead);
    if (attribute && UNSEEN.test(lead)) return null;
    if (!attribute && /^\s*:/.test(text.slice(a + 1, a + 4)) && /[{,]\s*$/.test(lead)) return null;
    return { kind: attribute ? "attribute" : "string", quote: left };
  }
  if ((MARKUP.has(ext) || JSX.has(ext)) && (left === "}" || (left === ">" && !/[=-]/.test(text[b - 2] ?? ""))) && (right === "<" || right === "{")) return { kind: "tags" };
  const bol = text.lastIndexOf("\n", start - 1) + 1, nl = text.indexOf("\n", end), eol = nl < 0 ? text.length : nl;
  const head = text.slice(bol, start), tail = text.slice(end, eol).trim();
  if (DATA.has(ext) && /^[^#]*(?:[:=]|^\s*-)\s+$/.test(head) && !tail) return { kind: "line" };
  if (PROSE.has(ext) && /^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s+)?(?:\*\*|__)?$/.test(head) && /^(?:\*\*|__|#+|\s)*$/.test(tail)) return { kind: "prose" };
  return null;
}

const AS_NAME: Readonly<Record<string, string>> = { '"': "&quot;", "'": "&#39;", "`": "&#96;" };
/** The markup at `at` is itself in quotes, and this is the quote that would end them: `:label="'Save'"`, `innerHTML = "<b>Save</b>"`. */
function roundIt(text: string, spot: Spot, ext: string): string | undefined {
  const lead = text.slice(Math.max(0, spot.start - 400), spot.start);
  // Vue and a browser read the names of marks in a property before they read the code in it; Svelte and Astro do not.
  if (spot.kind === "string") return ext === "vue" || ext === "html" || ext === "htm" ? /[\w\]]=(?:"([^"<>]*)|'([^'<>]*))$/.exec(lead)?.[0].replace(/^[^"']*(["'])[\s\S]*$/, "$1") : undefined;
  return JSX.has(ext) ? /(["'])<(?:(?!\1)[^\n])*$/.exec(lead)?.[1] : undefined;
}
/** `now` as this place writes it. */
function encode(now: string, spot: Spot, path: string, text: string): string {
  const ext = extOf(path), round = roundIt(text, spot, ext), s = plainly(now, spot, ext);
  // Between tags a mark by its name reads the same, so one that could end a template string is always written so.
  const named = spot.kind === "tags" && JSX.has(ext) ? s.replaceAll("`", "&#96;") : s;
  return round && round !== spot.quote ? named.replaceAll(round, AS_NAME[round] ?? round) : named;
}
function plainly(now: string, spot: Spot, ext: string): string {
  const amp = (s: string) => s.replace(/&(?=#?\w+;)/g, "&amp;");
  if (spot.kind === "tags") {
    const s = amp(now).replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return ext === "html" || ext === "htm" ? s : s.replace(/\{/g, "&#123;").replace(/\}/g, "&#125;");
  }
  if (spot.kind === "attribute") return amp(now).replace(spot.quote === "'" ? /'/g : /"/g, spot.quote === "'" ? "&#39;" : "&quot;");
  if (spot.kind === "string") {
    const s = now.replace(/\\/g, "\\\\");
    if (spot.quote === "`") return s.replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
    return spot.quote === "'" ? (DATA.has(ext) ? now.replace(/'/g, "''") : s.replace(/'/g, "\\'")) : s.replace(/"/g, '\\"');
  }
  return ext === "properties" ? now.replace(/\\/g, "\\\\") : now;
}

/** `text` with `now` in place of the words at `spot`: only the words that are otherwise are written, so its lines stay as they are. */
export function changeWords(text: string, spot: Spot, was: string, now: string, path: string): string {
  const old = flat(was).split(" "), next = flat(now).split(" ").filter(Boolean), at = spot.words;
  // A bare value that would read as something else gets quotes, all of it. In a .properties file quotes would be words of the page.
  if (spot.kind === "line" && extOf(path) !== "properties" && (/^[\s\-?:,[\]{}#&*!|>'"%@`]|: |\s#|:$/.test(flat(now)) || /^(?:true|false|yes|no|on|off|null|~|[\d.]+)$/i.test(flat(now)))) return text.slice(0, spot.start) + JSON.stringify(flat(now)) + text.slice(spot.end);
  let p = 0, s = 0;
  while (p < old.length && p < next.length && old[p] === next[p]) p++;
  while (s < old.length - p && s < next.length - p && old[old.length - 1 - s] === next[next.length - 1 - s]) s++;
  const mid = encode(next.slice(p, next.length - s).join(" "), spot, path, text), first = at[p], last = at[old.length - 1 - s];
  if (p + s < old.length && first && last) {
    if (mid) return text.slice(0, first.start) + mid + text.slice(last.end);
    // Taken out, with the space before what follows, or after what stood before.
    const from = s ? first.start : (at[p - 1]?.end ?? first.start), to = s ? (at[old.length - s]?.start ?? last.end) : last.end;
    return text.slice(0, from) + text.slice(to);
  }
  if (!mid) return text;
  const prev = at[p - 1], follow = at[p];
  if (prev) return `${text.slice(0, prev.end)} ${mid}${text.slice(prev.end)}`;
  return follow ? `${text.slice(0, follow.start)}${mid} ${text.slice(follow.start)}` : text;
}
