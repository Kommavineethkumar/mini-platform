// Maths in an answer (`$a^2$`, `\(…\)`, `$$…$$`), written with ordinary letters, signs, raised and lowered text, marks over a
// letter (x̄), and rows and columns for a matrix, cases or lines that line up (`.md-math-*` in agent.css). It is not a
// typesetter: what it does not know comes back as undefined, and the caller shows the source as it was written.
import type { ComponentChildren } from "preact";

const SIGNS: Record<string, string> = {
  times: "×", cdot: "·", div: "÷", pm: "±", mp: "∓", ast: "∗", leq: "≤", le: "≤", geq: "≥", ge: "≥", neq: "≠", ne: "≠", approx: "≈", equiv: "≡", sim: "∼", propto: "∝",
  ll: "≪", gg: "≫", infty: "∞", partial: "∂", nabla: "∇", sum: "∑", prod: "∏", int: "∫", in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", supset: "⊃", cup: "∪", cap: "∩",
  emptyset: "∅", forall: "∀", exists: "∃", neg: "¬", land: "∧", lor: "∨", to: "→", rightarrow: "→", leftarrow: "←", Rightarrow: "⇒", implies: "⇒", iff: "⇔", Leftrightarrow: "⇔", mapsto: "↦",
  circ: "°", degree: "°", ldots: "…", dots: "…", cdots: "⋯", prime: "′", angle: "∠", perp: "⊥", parallel: "∥", mid: "|", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉", langle: "⟨", rangle: "⟩", therefore: "∴", because: "∵",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ",
  upsilon: "υ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω", Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  asymp: "≍", cong: "≅", simeq: "≃", doteq: "≐", models: "⊨", vdash: "⊢", dashv: "⊣", prec: "≺", succ: "≻", preceq: "≼", succeq: "≽", lesssim: "≲", gtrsim: "≳", leqslant: "≤", geqslant: "≥",
  nsubseteq: "⊈", supseteq: "⊇", subsetneq: "⊊", ni: "∋", setminus: "∖", smallsetminus: "∖", varnothing: "∅", complement: "∁", nexists: "∄", bigcup: "⋃", bigcap: "⋂", bigoplus: "⨁", bigotimes: "⨂", bigvee: "⋁", bigwedge: "⋀", coprod: "∐",
  oplus: "⊕", ominus: "⊖", otimes: "⊗", odot: "⊙", oslash: "⊘", bullet: "•", star: "⋆", circledast: "⊛", dagger: "†", ddagger: "‡", wedge: "∧", vee: "∨", lnot: "¬", top: "⊤", bot: "⊥",
  gets: "←", longrightarrow: "⟶", longleftarrow: "⟵", Longrightarrow: "⟹", impliedby: "⇐", Leftarrow: "⇐", leftrightarrow: "↔", Longleftrightarrow: "⟺", longmapsto: "⟼", uparrow: "↑", downarrow: "↓", updownarrow: "↕", hookrightarrow: "↪", nearrow: "↗", searrow: "↘", rightharpoonup: "⇀", rightleftharpoons: "⇌", leadsto: "⇝",
  iint: "∬", iiint: "∭", oint: "∮", hbar: "ℏ", ell: "ℓ", Re: "ℜ", Im: "ℑ", aleph: "ℵ", wp: "℘", imath: "ı", jmath: "ȷ", square: "□", Box: "□", blacksquare: "■", qed: "∎", triangle: "△", diamond: "⋄", checkmark: "✓", surd: "√",
  vdots: "⋮", ddots: "⋱", dotsc: "…", dotsb: "⋯", dotsm: "⋯", colon: ":", vert: "|", lvert: "|", rvert: "|", Vert: "‖", lVert: "‖", rVert: "‖", "|": "‖", lbrace: "{", rbrace: "}", lbrack: "[", rbrack: "]", backslash: "\\", measuredangle: "∡", nmid: "∤", ltimes: "⋉", rtimes: "⋊",
  varepsilon: "ε", vartheta: "ϑ", varpi: "ϖ", varrho: "ϱ", varsigma: "ς", digamma: "ϝ", Upsilon: "Υ",
  quad: "  ", qquad: "    ", ",": " ", ";": " ", ":": " ", "!": "", " ": " ", "%": "%", $: "$", "&": "&", "#": "#", _: "_", "{": "{", "}": "}",
};
const SPACED = new Set(["×", "÷", "±", "∓", "≤", "≥", "≠", "≈", "≡", "∼", "∝", "≪", "≫", "∈", "∉", "⊂", "⊆", "⊃", "∪", "∩", "→", "←", "⇒", "⇔", "↦", "∧", "∨", "≍", "≅", "≃", "≐", "⊨", "⊢", "≺", "≻", "≼", "≽", "≲", "≳", "⊈", "⊇", "⊊", "∋", "∖", "⊕", "⊖", "⊗", "⟶", "⟵", "⟹", "⇐", "↔", "⟺", "⟼", "↪", "⇌", "⇝"]);
const NAMES = new Set(["sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "log", "ln", "exp", "lim", "min", "max", "sup", "inf", "gcd", "det", "dim", "mod", "bmod", "arg", "ker", "deg", "hom", "Pr", "liminf", "limsup", "coth", "lg"]);
/** Words, kept with their spaces. */
const WORDS = new Set(["text", "textrm", "textsf", "texttt", "textbf", "textit", "textnormal", "emph", "mbox", "hbox", "mathrm", "operatorname"]);
/** Another cut of the same letters: drawn as the letters they are. */
const PLAIN = new Set(["mathbf", "mathit", "mathcal", "mathsf", "mathtt", "mathfrak", "mathscr", "mathnormal", "boldsymbol", "bm", "pmb", "bf", "rm", "it", "boxed", "mathop", "mathbin", "mathrel", "mathord", "ensuremath", "phantom", "smash", "cancel"]);
const DROPPED = new Set(["left", "right", "middle", "big", "Big", "bigg", "Bigg", "bigl", "bigr", "bigm", "Bigl", "Bigr", "Bigm", "biggl", "biggr", "biggm", "Biggl", "Biggr", "Biggm", "displaystyle", "limits", "nolimits", "textstyle", "scriptstyle", "scriptscriptstyle", "nonumber", "notag", "hline", "centering"]);
/** Marks over (or under) what they hold: the sign that sits on one letter, and the one drawn over several. */
const MARKS: Record<string, [one: string, many: string]> = {
  bar: ["\u0304", "line"], overline: ["\u0304", "line"], hat: ["\u0302", "^"], widehat: ["\u0302", "^"], tilde: ["\u0303", "~"], widetilde: ["\u0303", "~"], vec: ["\u20d7", "→"], overrightarrow: ["\u20d7", "→"], overleftarrow: ["\u20d6", "←"],
  dot: ["\u0307", "˙"], ddot: ["\u0308", "¨"], dddot: ["\u20db", "⃛"], check: ["\u030c", "ˇ"], breve: ["\u0306", "˘"], acute: ["\u0301", "´"], grave: ["\u0300", "`"], mathring: ["\u030a", "˚"],
};
const DOUBLE: Record<string, string> = { C: "ℂ", H: "ℍ", N: "ℕ", P: "ℙ", Q: "ℚ", R: "ℝ", Z: "ℤ", E: "𝔼", F: "𝔽", K: "𝕂", "1": "𝟙" };
/** The brackets around rows and columns, and whether they line up at their signs (`&` before each) or stand centred. */
const TABLES: Record<string, { open?: string; close?: string; cells: "centre" | "start" | "signs" }> = {
  matrix: { cells: "centre" }, smallmatrix: { cells: "centre" }, array: { cells: "centre" }, pmatrix: { open: "(", close: ")", cells: "centre" }, bmatrix: { open: "[", close: "]", cells: "centre" }, Bmatrix: { open: "{", close: "}", cells: "centre" },
  vmatrix: { open: "|", close: "|", cells: "centre" }, Vmatrix: { open: "‖", close: "‖", cells: "centre" }, cases: { open: "{", cells: "start" }, dcases: { open: "{", cells: "start" }, rcases: { close: "}", cells: "start" }, substack: { cells: "centre" },
  align: { cells: "signs" }, aligned: { cells: "signs" }, alignat: { cells: "signs" }, alignedat: { cells: "signs" }, flalign: { cells: "signs" }, split: { cells: "signs" }, eqnarray: { cells: "signs" }, gather: { cells: "centre" }, gathered: { cells: "centre" }, multline: { cells: "centre" }, equation: { cells: "centre" }, displaymath: { cells: "centre" }, math: { cells: "centre" },
};

/** A bracket as tall as the rows beside it. The sign itself is there to read and to copy; the line is what shows. */
const SIDES: Record<string, string> = {
  "(": "M9 1C-1 25 -1 75 9 99", ")": "M1 1C11 25 11 75 1 99", "[": "M9 1H2V99H9", "]": "M1 1H8V99H1", "|": "M5 0V100", "‖": "M3 0V100M7 0V100",
  "√": "M0 62L2.4 57L5 98L10 .5",
  "{": "M9 1C3 1 5 14 5 30S5 50 1 50C5 50 5 54 5 70S3 99 9 99", "}": "M1 1C7 1 5 14 5 30S5 50 9 50C5 50 5 54 5 70S7 99 1 99",
};
function Bracket({ sign }: { sign: string }) {
  return <span class="md-math-side"><span>{sign}</span><svg viewBox="0 0 10 100" preserveAspectRatio="none" aria-hidden="true"><path d={SIDES[sign]} /></svg></span>;
}

/** Marks that a line of text needs and a drawing does not, `(a + b)/2`: not seen, copied, and not read out. */
const Said = ({ children }: { children: string }) => <span class="md-math-said" aria-hidden="true">{children}</span>;

/** Whether what stands between two dollar signs is maths, and not two prices or shell names in one sentence. */
export function looksLikeMath(s: string): boolean {
  if (/(^|[^\\A-Za-z])[A-Za-z]{4,}/.test(s.replace(/[_^]\{[A-Za-z ,]*\}/g, "_x").replace(/\\(?:text[a-z]*|math[a-z]+|operatorname\*?|mbox|begin|end|tag)\{[^{}]*\}/g, ""))) return false;
  return /[\\^={}<>]/.test(s) || /[A-Za-z0-9)]_[A-Za-z0-9{]/.test(s) || /^[A-Za-z]$/.test(s.trim()) || (/[A-Za-z]/.test(s) && /[+\-*/()]/.test(s) && !/[A-Za-z]{3,}/.test(s));
}

/** Holds something taller than a line, so the brackets around it are drawn as tall as it is. */
const TALL = /\\(?:[dc]?frac|binom|begin)(?![A-Za-z])/;

/**
 * The maths as nodes, or undefined when it holds something this does not know how to write. `display`: it stands on lines of its own,
 * where a fraction is one number over another; in a sentence that would open the lines, so there it is `a/b`.
 */
export function mathNodes(source: string, display = false): ComponentChildren[] | undefined {
  let i = 0;
  let k = 0;
  let ok = true;
  let small = false;
  /** Inside a fraction, where another one is written in the line: three storeys are hard to read. */
  let flat = false;
  /** One argument: a `{group}`, a `\command`, or a single character. */
  const argument = (): ComponentChildren[] => {
    while (source[i] === " ") i++;
    if (source[i] === "{") { i++; const body = run("}"); return body; }
    if (source[i] === "\\") return command();
    const ch = source[i++];
    if (ch === undefined) { ok = false; return []; }
    return [letter(ch)];
  };
  /** What stands in the next `{…}`, as it was written; undefined (and not maths) when there is none. */
  const written = (): string | undefined => {
    while (source[i] === " ") i++;
    const m = /^\{([^{}]*)\}/.exec(source.slice(i));
    if (!m) { ok = false; return undefined; }
    i += m[0].length;
    return m[1]!;
  };
  /** A thin space after a fraction that something is multiplied by, so 1/2 mv² does not read as 1/(2mv²). */
  const apart = (): string => {
    const [, plain, name] = /^\s*(?:([A-Za-z\d(])|\\([A-Za-z]+))/.exec(source.slice(i)) ?? [];
    return plain || (name && name !== "right" && name !== "end" && !name.endsWith("quad") && !SPACED.has(SIGNS[name] ?? "")) ? "\u2009" : "";
  };
  /** One thing above another: a label on an arrow, a choice of k from n. */
  const stack = (over: ComponentChildren, under: ComponentChildren, kind = ""): ComponentChildren => <span key={k++} class={`md-math-stack${kind}`}><span>{over}</span><span>{under}</span></span>;
  /** The rows and columns of an environment, up to its `\end{name}`. */
  const table = (name: string): ComponentChildren[] => {
    const plain = name.replace(/\*$/, "");
    const shape = Object.hasOwn(TABLES, plain) ? TABLES[plain]! : undefined;
    if (!shape) { ok = false; return []; }
    if (plain === "array" || plain === "alignat" || plain === "alignedat") written();
    const was = small;
    small = false;
    const rows: ComponentChildren[][][] = [[]];
    while (ok) {
      rows[rows.length - 1]!.push(run("cell"));
      if (source[i] === "&") { i++; continue; }
      if (source.startsWith("\\\\", i)) { i += 2; const gap = /^\*?\s*\[[^\]]*\]/.exec(source.slice(i)); if (gap) i += gap[0].length; rows.push([]); continue; }
      const end = /^\\end\s*\{([^{}]*)\}/.exec(source.slice(i));
      if (!end || end[1] !== name) { ok = false; break; }
      i += end[0].length;
      break;
    }
    small = was;
    return ok ? [grid(rows.filter((row) => row.some((cell) => cell.some((n) => n !== "" && n !== " "))), shape)] : [];
  };
  const grid = (rows: ComponentChildren[][][], shape: (typeof TABLES)[string]): ComponentChildren => {
    const columns = Math.max(1, ...rows.map((row) => row.length));
    return (
      <span key={k++} class="md-math-table" data-cells={shape.cells}>
        {shape.open && <Bracket sign={shape.open} />}
        <span class="md-math-cells" style={{ gridTemplateColumns: `repeat(${columns}, auto)` }}>
          {rows.flatMap((row, y) => Array.from({ length: columns }, (_, x) => <span key={`${y}:${x}`} class={shape.cells === "signs" && columns > 1 && x % 2 === 0 ? "before" : undefined}>{row[x] ?? ""}{x < columns - 1 ? "\t" : y < rows.length - 1 ? "\n" : ""}</span>))}
        </span>
        {shape.close && <Bracket sign={shape.close} />}
      </span>
    );
  };
  /** A bracketed part whose brackets, or root, are drawn as tall as what they hold. */
  const tall = (open: string, body: ComponentChildren[], close = "", root = false): ComponentChildren => (
    <span key={k++} class={`md-math-tall${root ? " root" : ""}`}>{open && <Bracket sign={open} />}{root && <Said>(</Said>}<span>{body}</span>{root && <Said>)</Said>}{close && <Bracket sign={close} />}</span>
  );
  const fraction = (name: string): ComponentChildren[] => {
    const stacked = display && !small && !flat && name !== "tfrac";
    const was = flat;
    if (name !== "cfrac") flat = true;
    const top = argument();
    const under = argument();
    flat = was;
    if (!stacked) return [...grouped(top), "/", ...grouped(under), apart()];
    const [a, b] = [grouped(top) !== top, grouped(under) !== under];
    const gap = apart();
    return [
      <span key={k++} class="md-math-frac">
        <span>{a && <Said>(</Said>}{top}{a && <Said>)</Said>}</span>
        <span class="md-math-rule"><Said>/</Said><span class="sr-only"> over </span></span>
        <span>{b && <Said>(</Said>}{under}{b && <Said>)</Said>}{gap && <Said>{gap}</Said>}</span>
      </span>,
    ];
  };
  const letter = (ch: string): ComponentChildren => (/[A-Za-z]/.test(ch) ? <i key={k++}>{ch}</i> : ch === "-" ? "−" : ch);
  const grouped = (nodes: ComponentChildren[]): ComponentChildren[] => (nodes.filter((n) => n !== "").length > 1 && !nodes.every((n) => typeof n === "string" && /^[\d.]+$/.test(n)) ? ["(", ...nodes, ")"] : nodes);
  /** The bracket after `\left` or `\right`: "" for none (`.`), undefined for one this does not draw. */
  const side = (): string | undefined => {
    const m = /^\s*(?:([()[\]|.])|\\([{}|])|\\([lr]?[vV]ert|[lr]brac[ek])(?![A-Za-z]))/.exec(source.slice(i));
    if (!m) return undefined;
    i += m[0].length;
    const sign = m[1] ?? (m[2] === "|" ? "‖" : m[2]) ?? SIGNS[m[3]!]!;
    return sign === "." ? "" : sign;
  };
  const command = (): ComponentChildren[] => {
    i++;
    if (source[i] === "\\") { i++; return ["\n"]; }
    const name = /^[A-Za-z]+/.exec(source.slice(i))?.[0] ?? source[i] ?? "";
    i += name.length;
    if (name.length > 1 || /[A-Za-z]/.test(name)) while (source[i] === " ") i++;
    if (name === "frac" || name === "dfrac" || name === "tfrac" || name === "cfrac") return fraction(name);
    if (name === "sqrt") {
      const root: ComponentChildren[] = [];
      if (source[i] === "[") { i++; const was = small; small = true; const nth = run("]"); small = was; root.push(<sup key={k++}>{nth}</sup>); }
      const from = i;
      const body = argument();
      return display && !small && !flat && TALL.test(source.slice(from, i)) ? [...root, tall("√", body, "", true)] : [...root, "√", ...grouped(body)];
    }
    if (name === "left" && display && !small && !flat) {
      // `\left( … \right)` around something tall. Anything else keeps the plain brackets, as they were written.
      const from = i;
      const kept = k;
      const open = side();
      const start = i;
      const body = open === undefined ? [] : run("right");
      const inside = source.slice(start, i);
      if (ok && open !== undefined && TALL.test(inside)) { i += "\\right".length; const close = side(); if (close !== undefined) return [tall(open, body, close)]; }
      i = from;
      k = kept;
      ok = true;
      if (source[i] === ".") i++;
      return [];
    }
    if (name === "begin") { const env = written(); return env === undefined ? [] : table(env); }
    if (name === "substack") { const at = /^\s*\{/.exec(source.slice(i)); if (!at) { ok = false; return []; } i += at[0].length; const rows: ComponentChildren[][][] = []; do rows.push([run("line")]); while (ok && source[i - 1] === "\\"); return ok ? [grid(rows, TABLES.substack!)] : []; }
    if (name === "binom" || name === "dbinom" || name === "tbinom") { const top = argument(); const under = argument(); return ["(", stack(top, under), ")"]; }
    if (name === "overset" || name === "stackrel") { const over = argument(); return [stack(over, argument(), " over")]; }
    if (name === "underset") { const under = argument(); return [stack(argument(), under, " under")]; }
    if (name === "xrightarrow" || name === "xleftarrow") { const over = argument(); return [" ", stack(over, name === "xrightarrow" ? "⟶" : "⟵", " over"), " "]; }
    if (name === "underline") return [<u key={k++}>{argument()}</u>];
    if (name === "overbrace" || name === "underbrace") {
      const body = argument();
      const labelled = name === "overbrace" ? "^" : "_";
      while (source[i] === " ") i++;
      if (source[i] !== labelled) return body;
      i++;
      const was = small;
      small = true;
      const said = argument();
      small = was;
      return [name === "overbrace" ? stack(said, <span class="md-math-brace over">{body}</span>, " over") : stack(<span class="md-math-brace">{body}</span>, said, " under")];
    }
    if (Object.hasOwn(MARKS, name)) {
      const [one, many] = MARKS[name]!;
      const from = i;
      const body = argument();
      // On one letter the mark is part of the letter; over more it is a line or a sign above them all.
      const letterOnly = /^\s*\{?\s*(?:([A-Za-z])|\\([A-Za-z]+))\s*\}?$/.exec(source.slice(from, i));
      const ch = letterOnly?.[1] ?? (letterOnly?.[2] ? SIGNS[letterOnly[2]] : undefined);
      if (ch) return [<i key={k++}>{`${ch}${one}`.normalize("NFC")}</i>];
      return [many === "line" ? <span key={k++} class="md-math-bar">{body}</span> : stack(many, body, " over")];
    }
    if (name === "mathbb") { const m = written(); return m === undefined ? [] : [[...m.trim()].map((c) => DOUBLE[c] ?? c).join("")]; }
    if (name === "pmod") return [" (mod ", ...argument(), ")"];
    if (name === "pod") return [" (", ...argument(), ")"];
    if (name === "tag") { const m = written(); return m === undefined ? [] : [`  (${m})`]; }
    if (name === "label" || name === "hspace" || name === "vspace" || name === "color") { if (source[i] === "*") i++; written(); return []; }
    if (name === "textcolor" || name === "colorbox") { written(); return argument(); }
    if (name === "not") { const what = argument(); return typeof what[0] === "string" && what.length === 1 ? [what[0].replace(/(\S)/, "$1\u0338").normalize("NFC")] : what; }
    if (WORDS.has(name)) { if (source[i] === "*") i++; const m = written(); return m === undefined ? [] : [m]; }
    if (PLAIN.has(name)) return source[i] === "{" ? argument() : [];
    if (DROPPED.has(name)) { if (source[i] === ".") i++; return []; }
    if (NAMES.has(name)) return [/^\s*[_^]/.test(source.slice(i)) ? name : `${name} `];
    const sign = Object.hasOwn(SIGNS, name) ? SIGNS[name] : undefined;
    if (sign === undefined) { ok = false; return []; }
    return [SPACED.has(sign) && !small ? ` ${sign} ` : sign];
  };
  const run = (end?: string): ComponentChildren[] => {
    const out: ComponentChildren[] = [];
    while (ok && i < source.length) {
      const ch = source[i]!;
      if (ch === end) { i++; return out; }
      if (end === "cell" && (ch === "&" || source.startsWith("\\\\", i) || /^\\end\s*\{/.test(source.slice(i, i + 12)))) return out;
      if (end === "right" && /^\\right(?![A-Za-z])/.test(source.slice(i, i + 7))) return out;
      if (end === "line" && (ch === "}" || source.startsWith("\\\\", i))) { i += ch === "}" ? 1 : 2; return out; }
      if (ch === "}") { ok = false; return out; }
      if (ch === "{") { i++; out.push(...run("}")); continue; }
      if (ch === "\\") { out.push(...command()); continue; }
      if (ch === "^" || ch === "_") {
        i++;
        const was = small;
        small = true;
        const body = argument();
        small = was;
        // A degree sign is raised already.
        out.push(ch === "^" ? (body.length === 1 && (body[0] === "°" || body[0] === "′") ? body[0] : <sup key={k++}>{body}</sup>) : <sub key={k++}>{body}</sub>);
        continue;
      }
      i++;
      if (ch === "&" || ch === "~") { if (ch === "~") out.push(" "); continue; }
      if (/[\d.]/.test(ch)) { let n = ch; while (/[\d.,]/.test(source[i] ?? "") && /\d/.test(source[i + 1] ?? source[i]!)) n += source[i++]; out.push(n); continue; }
      // Spaces in the source mean nothing in maths: the signs bring their own, except in small raised or lowered text.
      if (ch === " ") continue;
      if (ch === ",") { out.push(source[i] === " " ? ", " : ","); continue; }
      const before = out[out.length - 1];
      const opens = before === undefined || (typeof before === "string" && /[\s(\[/]$/.test(before));
      // The sign a line is lined up at starts its column, and keeps its distance from what follows.
      if (/[=<>]/.test(ch) && end === "cell" && !out.length) { out.push(`${ch} `); continue; }
      if (/[=+<>-]/.test(ch) && !small && !opens) { out.push(` ${ch === "-" ? "−" : ch} `); continue; }
      out.push(letter(ch));
    }
    if (end) ok = false;
    return out;
  };
  const nodes = run();
  return ok ? nodes : undefined;
}
