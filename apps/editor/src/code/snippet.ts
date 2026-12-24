// Code help (Labs, `labsCode`): a suggestion's snippet, from the protocol's syntax to CodeMirror's. Pure.
//
// The protocol: $1, ${1:words}, ${1|a,b|}, ${NAME:words}, $0 for where the caret ends, \$ \} \\ for the signs themselves; words may
// hold more places. CodeMirror: ${1:words} and ${} for the end, with { and } escaped everywhere else.

// biome-ignore lint/suspicious/noTemplateCurlyInString: CodeMirror's own sign for where the caret ends
const END = "${}";
const plain = (text: string): string => text.replace(/[{}]/g, "\\$&");
/** A place's words can hold no bracket there: they are only what is selected and typed over. */
const inPlace = (text: string): string => text.replace(/[{}\n]/g, "");

export function snippetFrom(source: string): string {
  let i = 0, ended = false;
  /** Reads up to `end` (or the end), as text for the snippet and as bare words. */
  const read = (end: string | null): { out: string; bare: string } => {
    let out = "", bare = "";
    const put = (text: string) => { out += plain(text); bare += text; };
    while (i < source.length) {
      const c = source[i] ?? "";
      if (c === end) return { out, bare };
      if (c === "\\" && i + 1 < source.length && /[$}\\,|]/.test(source[i + 1] ?? "")) { put(source[i + 1] ?? ""); i += 2; continue; }
      if (c !== "$") { put(c); i++; continue; }
      const m = /^\$(?:(\d+)|([A-Za-z_]\w*)|\{(\d+|[A-Za-z_]\w*))/.exec(source.slice(i));
      if (!m) { put(c); i++; continue; }
      i += m[0].length;
      const name = m[1] ?? m[2] ?? m[3] ?? "", numbered = /^\d/.test(name);
      let words = "";
      if (m[3] !== undefined) {
        const next = source[i];
        if (next === ":") { i++; words = read("}").bare; }
        else if (next === "|") { const close = source.indexOf("|}", i + 1), all = source.slice(i + 1, close < 0 ? source.length : close); words = all.split(/(?<!\\),/)[0]?.replace(/\\([,|\\])/g, "$1") ?? ""; i = close < 0 ? source.length : close + 1; }
        else if (next === "/") while (i < source.length && source[i] !== "}") i += source[i] === "\\" ? 2 : 1;
        if (source[i] === "}") i++;
      }
      if (!numbered) put(words); // a variable: none is filled in here
      else if (name === "0") { out += END; bare += words; ended = true; }
      else { out += `\${${name}${inPlace(words) ? `:${inPlace(words)}` : ""}}`; bare += words; }
    }
    return { out, bare };
  };
  const { out } = read(null);
  return ended ? out : out + END; // with no end of its own, the caret ends after it
}
