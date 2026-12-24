// LaTeX as BibTeX files hold it, as the letters it stands for: accents (`{\"o}`, `\'{\i}`, `\v{s}`), letters of their own (`\ss`,
// `\L`), escaped marks, dashes and quotes, and the braces that keep capitals. Nothing is run; a command that is not known gives way
// to what is in its braces. One pass from front to back. Pure.
const ACCENT: Record<string, string> = {
  "`": "\u0300", "'": "\u0301", "^": "\u0302", "~": "\u0303", "=": "\u0304", u: "\u0306", ".": "\u0307", '"': "\u0308", r: "\u030a", H: "\u030b", v: "\u030c", d: "\u0323", c: "\u0327", k: "\u0328", b: "\u0331",
};
const LETTER: Record<string, string> = {
  ss: "ß", o: "ø", O: "Ø", l: "ł", L: "Ł", ae: "æ", AE: "Æ", oe: "œ", OE: "Œ", aa: "å", AA: "Å", i: "i", j: "j", dh: "ð", DH: "Ð", th: "þ", TH: "Þ", dj: "đ", DJ: "Đ",
  textendash: "–", textemdash: "—", textquoteleft: "‘", textquoteright: "’", textquotedblleft: "“", textquotedblright: "”", textbackslash: "\\", textasciitilde: "~", textasciicircum: "^", textunderscore: "_", textquotesingle: "'",
  textregistered: "®", texttrademark: "™", copyright: "©", ldots: "…", dots: "…", textellipsis: "…", pounds: "£", euro: "€", S: "§", P: "¶", times: "×", alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", lambda: "λ", mu: "μ", pi: "π", sigma: "σ", Delta: "Δ", Omega: "Ω",
  quad: " ", qquad: " ", newline: " ", par: " ",
};

const LINK_ARG = /^(?:url|href|path)$/;

export function plainLatex(raw: string): string {
  let i = 0, out = "";
  /** What an accent stands on: the next letter, one in braces, or `\i`. */
  const base = (): string => {
    while (raw[i] === " ") i++;
    const braced = raw[i] === "{";
    if (braced) i++;
    let c = "";
    if (raw[i] === "\\") { const m = /^\\([a-zA-Z]+)\s*/.exec(raw.slice(i, i + 24)); if (m) { c = LETTER[m[1] ?? ""] ?? ""; i += m[0].length; } }
    else { c = String.fromCodePoint(raw.codePointAt(i) ?? 0x20); i += c.length; }
    // The rest of a longer group follows as it is.
    if (braced && raw[i] === "}") i++;
    return c;
  };
  while (i < raw.length) {
    const c = raw[i] ?? "";
    if (c !== "\\") {
      i++;
      if (c === "{" || c === "}" || c === "$") continue;
      if (c === "~") out += " ";
      else if (c === "-" && raw[i] === "-") { i++; if (raw[i] === "-") { i++; out += "—"; } else out += "–"; }
      else if (c === "`" && raw[i] === "`") { i++; out += "“"; }
      else if (c === "'" && raw[i] === "'") { i++; out += "”"; }
      else out += c;
      continue;
    }
    const next = raw[i + 1] ?? "", word = /^[a-zA-Z]+/.exec(raw.slice(i + 1, i + 40))?.[0] ?? "";
    if (!word) {
      i += 2;
      if (ACCENT[next]) { const b = base(); out += b.trim() ? `${b}${ACCENT[next]}` : ""; }
      else if (next === "\\" || /\s/.test(next)) out += " ";
      // "\-" is a place to break a word; the others are the mark itself.
      else if (/[&%$#_{}]/.test(next)) out += next;
      else if (/[,;:]/.test(next)) out += " ";
      continue;
    }
    i += 1 + word.length;
    if (word.length === 1 && ACCENT[word] && /^\s*[{\\]|^\s+\p{L}/u.test(raw.slice(i, i + 8))) { const b = base(); out += b.trim() ? `${b}${ACCENT[word]}` : ""; continue; }
    const known = LETTER[word];
    if (known !== undefined) { out += known; if (raw.startsWith("{}", i)) i += 2; else while (raw[i] === " " && /[a-zA-Z]/.test(word.at(-1) ?? "")) i++; continue; }
    // `\textit{words}` is its words, and an address is taken to the letter.
    while (raw[i] === " ") i++;
    if (LINK_ARG.test(word) && raw[i] === "{") { const end = raw.indexOf("}", i); if (end > 0) { out += raw.slice(i + 1, end); i = end + 1; } }
  }
  return out.normalize("NFC").replace(/\s+/g, " ").trim();
}
