// Go to where a name is defined (Labs, `labsGoTo`): which kind of code a file holds, and what the person points at in a line.
// No imports, so it is unit-tested alone; it is also in the editor chunk, for the underline while ⌘ or Ctrl is held.

export type Family = "js" | "py" | "rust" | "go" | "jvm" | "c" | "rb" | "php" | "swift" | "css" | "md" | "html";

const ENDINGS: Record<Family, readonly string[]> = {
  js: ["ts", "tsx", "js", "jsx", "mts", "cts", "mjs", "cjs", "vue", "svelte", "astro"],
  py: ["py", "pyi"], rust: ["rs"], go: ["go"], jvm: ["java", "kt", "kts", "cs", "scala"],
  c: ["c", "h", "cc", "cpp", "cxx", "hpp", "hh", "m", "mm"], rb: ["rb", "rake"], php: ["php"], swift: ["swift"],
  css: ["css", "scss", "less", "sass"], md: ["md", "markdown", "mdx"], html: ["html", "htm"],
};
const FAMILY = new Map((Object.keys(ENDINGS) as Family[]).flatMap((f) => ENDINGS[f].map((e) => [e, f] as const)));

export const endingOf = (path: string): string => /\.([^./\\]+)$/.exec(path)?.[1]?.toLowerCase() ?? "";
export const familyOf = (path: string): Family | null => FAMILY.get(endingOf(path)) ?? null;
/** The endings of the files looked in for a name used in `family`. Java, Kotlin and C# stay apart: they share a shape, not their names. */
export function endingsFor(path: string): readonly string[] {
  const f = familyOf(path), e = endingOf(path);
  if (!f) return [];
  if (f === "jvm") return e === "cs" ? ["cs"] : ["java", "kt", "kts", "scala"];
  return ENDINGS[f];
}
/** The kind of file, for people: "TypeScript and JavaScript files". */
export function kindWords(path: string): string {
  const f = familyOf(path);
  const words: Record<Family, string> = {
    js: "TypeScript and JavaScript files", py: "Python files", rust: "Rust files", go: "Go files", jvm: endingOf(path) === "cs" ? "C# files" : "Java and Kotlin files",
    c: "C and C++ files", rb: "Ruby files", php: "PHP files", swift: "Swift files", css: "style sheets", md: "Markdown files", html: "web pages",
  };
  return f ? words[f] : "files";
}

const words = (s: string): ReadonlySet<string> => new Set(s.split(" "));
/** Words of the language itself: nobody defined them in a file here. */
const RESERVED: Record<Family, ReadonlySet<string>> = {
  js: words("abstract any as asserts async await boolean break case catch class const constructor continue debugger declare default delete do else enum export extends false finally for from function get if implements import in infer instanceof interface is keyof let module namespace never new null number object of override private protected public readonly return satisfies set static string super switch symbol this throw true try type typeof undefined unique unknown var void while with yield"),
  py: words("False None True and as assert async await break case class continue def del elif else except finally for from global if import in is lambda match nonlocal not or pass raise return self cls try while with yield"),
  rust: words("Self as async await bool break char const continue crate dyn else enum extern f32 f64 false fn for i128 i16 i32 i64 i8 if impl in isize let loop match mod move mut pub ref return self static str struct super trait true type u128 u16 u32 u64 u8 union unsafe use usize where while"),
  go: words("any append bool break byte cap case chan close const continue copy default defer delete else error fallthrough false float32 float64 for func go goto if import int int16 int32 int64 int8 interface iota len make map new nil package panic print println range recover return rune select string struct switch true type uint uint16 uint32 uint64 uint8 var"),
  jvm: words("abstract as assert async await base bool boolean break byte case catch char class companion const constructor continue data decimal default delegate do double else enum event extends extern false final finally float for foreach fun if implements import in instanceof int interface internal is lateinit long namespace native new null object open operator out override package private protected public readonly record return sealed short static string struct super suspend switch synchronized this throw throws transient true try typeof using val var virtual void volatile when where while yield"),
  c: words("auto bool break case catch char class const constexpr continue decltype default define delete do double else endif enum explicit extern false float for friend goto if ifdef ifndef include inline int long mutable namespace new noexcept nullptr operator override private protected public return short signed sizeof static struct switch template this throw true try typedef typename union unsigned using virtual void volatile while"),
  rb: words("alias and begin break case class def do else elsif end ensure false for if in module new next nil not or private protected public raise redo require require_relative rescue retry return self super then true undef unless until when while yield"),
  php: words("abstract and array as bool break callable case catch class clone const continue declare default do echo else elseif empty enum extends false final finally float fn for foreach function global goto if implements include include_once instanceof insteadof int interface isset list match mixed namespace new null object or print private protected public readonly require require_once return self static string switch this throw trait true try unset use var void while xor yield"),
  swift: words("Any Self as associatedtype async await break case catch class continue default defer deinit do else enum extension fallthrough false fileprivate final for func guard if import in init inout internal is lazy let mutating nil open operator private protocol public repeat rethrows return self static struct subscript super switch throw throws true try typealias var weak where while"),
  css: words("important"), md: new Set(), html: new Set(),
};

/** Of those, the words JavaScript lets a person use as a name too: they are one after a point, or before what only follows a name. */
const EITHER = words("abstract any as asserts constructor declare default delete from get global infer is keyof module namespace number object of override readonly set static string symbol type unique unknown catch");

/** What stands at a place in a line. */
export interface Pointed {
  /** name: an identifier. path: the text of an import, an include or a link. class, id, var: a name of the style sheets. heading: a "#part" of this page. */
  kind: "name" | "path" | "class" | "id" | "var" | "heading";
  text: string;
  /** Where it is in the line. */
  from: number;
  to: number;
  /** For `a.b` with the pointer on b: "a" (the name right before the point, or "" when it is not a plain name). */
  of?: string;
}

const NAME = /[\p{L}_$][\p{L}\p{N}_$]*/gu;
const DASHED = /-{0,2}[\p{L}_][\p{L}\p{N}_-]*/gu;

/** The match of `re` in `line` that `col` is in or right after. */
function around(re: RegExp, line: string, col: number): RegExpExecArray | null {
  re.lastIndex = 0;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    if (m.index > col) return null;
    if (col <= m.index + m[0].length && m[0]) return m;
    if (!m[0]) re.lastIndex++;
  }
  return null;
}

/** The path an import, an include or a link on this line names, where it is. Quotes are left out. */
function pathAt(line: string, col: number, family: Family): Pointed | null {
  const quoted: RegExp[] = family === "js" ? [/\b(?:from|import|require|mock|importActual|URL)\s*\(?\s*(["'])([^"'\n]+)\1/g, /^\s*(["'])([^"'\n]+)\1/g]
    : family === "css" ? [/@(?:import|use|forward)\s+(?:url\(\s*)?(["'])([^"'\n]+)\1/g]
    : family === "c" ? [/#\s*(?:include|import)\s*(["<])([^">\n]+)[">]/g]
    : family === "rb" ? [/\brequire(?:_relative)?\s*\(?\s*(["'])([^"'\n]+)\1/g]
    : family === "php" ? [/\b(?:require|include)(?:_once)?\s*\(?\s*(?:__DIR__\s*\.\s*)?(["'])([^"'\n]+)\1/g]
    : family === "html" ? [/\b(?:src|href)\s*=\s*(["'])([^"'\n]+)\1/g] : [];
  for (const re of quoted) for (const m of line.matchAll(re)) {
    const text = m[2] ?? "", from = m.index + m[0].lastIndexOf(text);
    if (col < from || col > from + text.length) continue;
    // A lone quoted text at the start of a line is a path only when it reads as one next to it ("./a", "../b").
    if (re.source.startsWith("^") && !/^\.{1,2}\//.test(text)) continue;
    return { kind: "path", text, from, to: from + text.length };
  }
  if (family === "py") {
    const m = /^\s*(?:from\s+([.\w]+)\s+import\b|import\s+([.\w]+))/.exec(line), text = m?.[1] ?? m?.[2] ?? "", from = m ? line.indexOf(text, line.indexOf(m[1] ? "from" : "import") + (m[1] ? 4 : 6)) : -1;
    if (text && col >= from && col <= from + text.length) return { kind: "path", text, from, to: from + text.length };
  }
  if (family === "md") {
    for (const m of line.matchAll(/!?\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?[^)\n]*\)|^\s*\[[^\]\n]+\]:\s*(\S+)/g)) {
      const text = m[1] ?? m[2] ?? "";
      if (col < m.index || col > m.index + m[0].length || /^[a-z][a-z\d+.-]*:/i.test(text)) continue;
      return { kind: text.startsWith("#") ? "heading" : "path", text, from: m.index, to: m.index + m[0].length };
    }
  }
  return null;
}

/** Inside `class="…"`, `className="…"` or `class:x`: a class of the style sheets. */
const inClass = (line: string, from: number): boolean => /\bclass(?:Name|List)?\s*(?:=\s*\{?\s*|[^"'`=\n]*\(\s*)(?:"[^"\n]*|'[^'\n]*|`[^`\n]*)$/.test(line.slice(0, from));

/** What the person points at in `line` at `col` (0-based), or null when it is nothing that is defined somewhere. */
export function pointedAt(line: string, col: number, path: string): Pointed | null {
  const family = familyOf(path);
  if (!family) return null;
  const file = pathAt(line, col, family);
  if (file) return file;
  if (family === "md") return null;
  const dashed = around(DASHED, line, col);
  if (dashed) {
    const text = dashed[0], from = dashed.index, to = from + text.length, before = line.slice(0, from);
    if (/^--[\p{L}_]/u.test(text) && (family === "css" || /(["'`(]|var\()\s*$/.test(before))) return { kind: "var", text, from, to };
    if (family === "css") {
      if (/\.$/.test(before) && !/\d\.$/.test(before)) return { kind: "class", text, from, to };
      if (/#$/.test(before) && !/:/.test(before)) return { kind: "id", text, from, to };
      if (/[$@]$/.test(before) || /animation(?:-name)?\s*:[^;]*$|@(?:include|extend|keyframes)\s+[.%]?$/.test(before)) return { kind: "name", text, from, to };
      return null;
    }
    if ((family === "js" || family === "html" || family === "php") && inClass(line, from) && !/\$\{[^}]*$/.test(before)) return { kind: "class", text, from, to };
  }
  if (family === "html") return null;
  const m = around(NAME, line, col);
  if (!m) return null;
  let text = m[0], from = m.index;
  const to = from + text.length;
  if (family !== "js" && family !== "php" && family !== "jvm" && text.startsWith("$")) { from++; text = text.slice(1); }
  const word = RESERVED[family].has(text) && !(family === "js" && EITHER.has(text) && (/[^.]\.\s*$/.test(line.slice(0, from)) || (!/^(?:catch|default|any|string|number|object|symbol|unknown|constructor)$/.test(text) && /^\s*(?:\?\.|[?!]?:|[(,=)])/.test(line.slice(to)))));
  if (!text || word || /[\d]$/.test(line.slice(0, from)) && !/[^\w.]\w*$/.test(line.slice(0, from))) return null;
  const before = line.slice(0, from);
  // <span>: the page's own.
  if (/^[jt]sx$/.test(endingOf(path)) && /<\/?$/.test(before) && /^[a-z]/.test(text) && !/^\s*\./.test(line.slice(to))) return null;
  // Ruby's :name and @name, PHP's $this->name.
  const dot = family === "rust" ? /(?:([\p{L}_][\p{L}\p{N}_]*)(?:<[^<>]*>)?\s*)?(?:\.|::)\s*$/u : family === "c" || family === "php" ? /(?:([\p{L}_$][\p{L}\p{N}_$]*)(?:<[^<>]*>)?\s*)?(?:\.|->|::)\s*$/u : /(?:([\p{L}_$][\p{L}\p{N}_$]*)[!?]?\s*)?\.#?\s*$/u;
  const spread = /\.\.\.?$/.test(before), owner = spread ? null : dot.exec(before);
  return { kind: "name", text, from, to, ...(owner ? { of: owner[1] ?? "" } : {}) };
}
