// A formula as people write it in Markdown ($x^2$, or $$ on lines of their own), read into parts. What each reader needs is
// made from the same parts: MathML for the page (mathml.ts), Word's own formulas (omml.ts), and words for a mail (said.ts).
// The browser does the setting, so there is no font to load: this and its writers are a tenth of the smallest library.
// Pure. What is not known here is never dropped or guessed: `readTex` throws CannotDraw with a sentence that names it.
import { CannotDraw } from "./el";

export type Font = "bold" | "bb" | "cal" | "frak" | "sf" | "tt" | "rm" | "bi";
export type Side = "l" | "c" | "r";
export type Node =
  | { k: "row"; c: Node[] }
  | { k: "id"; s: string; font?: Font }
  | { k: "num"; s: string; font?: Font }
  /** `as`: a sign between two things ("bin", "rel"), at a side ("open", "close"), or after one ("punct"). */
  | { k: "op"; s: string; as: "bin" | "rel" | "open" | "close" | "punct" | "ord" }
  /** `under`: what is written below stands under it when there is room. */
  | { k: "fn"; s: string; under: boolean }
  | { k: "big"; s: string; under: boolean }
  | { k: "text"; s: string; font?: Font }
  | { k: "frac"; a: Node; b: Node; bar: boolean; size?: "d" | "t" }
  | { k: "sqrt"; c: Node; i?: Node }
  | { k: "sup"; c: Node; sub?: Node; sup?: Node }
  | { k: "over"; c: Node; over?: Node; under?: Node }
  | { k: "accent"; c: Node; s: string; wide: boolean; below?: boolean }
  | { k: "fence"; c: Node; open: string; close: string }
  | { k: "grid"; rows: Node[][]; open: string; close: string; sides: Side[]; tight: boolean }
  | { k: "space"; w: number }
  | { k: "frame"; c: Node };

const list = (s: string): string[] => s.trim().split(/\s+/);
const table = (s: string): Record<string, string> => Object.fromEntries(list(s).map((p) => { const i = p.indexOf(":"); return [p.slice(0, i), p.slice(i + 1)]; }));

const GREEK = table("alpha:α beta:β gamma:γ delta:δ epsilon:ϵ varepsilon:ε zeta:ζ eta:η theta:θ vartheta:ϑ iota:ι kappa:κ lambda:λ mu:μ nu:ν xi:ξ omicron:ο pi:π varpi:ϖ rho:ρ varrho:ϱ sigma:σ varsigma:ς tau:τ upsilon:υ phi:ϕ varphi:φ chi:χ psi:ψ omega:ω");
/** Drawn upright, as TeX does. */
const UPRIGHT = table("Gamma:Γ Delta:Δ Theta:Θ Lambda:Λ Xi:Ξ Pi:Π Sigma:Σ Upsilon:Υ Phi:Φ Psi:Ψ Omega:Ω infty:∞ emptyset:∅ varnothing:∅ hbar:ℏ ell:ℓ Re:ℜ Im:ℑ aleph:ℵ wp:℘ partial:∂ nabla:∇ angle:∠ triangle:△ square:□ checkmark:✓ degree:° dagger:† top:⊤ bot:⊥ forall:∀ exists:∃ nexists:∄ neg:¬ lnot:¬ prime:′ clubsuit:♣ diamondsuit:♦ heartsuit:♥ spadesuit:♠ ldots:… dots:… cdots:⋯ vdots:⋮ ddots:⋱ dotsc:… dotsb:⋯ pounds:£ euro:€ S:§ P:¶ copyright:© imath:ı jmath:ȷ");
const BIN = table("pm:± mp:∓ times:× div:÷ cdot:⋅ ast:∗ star:⋆ circ:∘ bullet:∙ oplus:⊕ ominus:⊖ otimes:⊗ oslash:⊘ odot:⊙ cap:∩ cup:∪ uplus:⊎ sqcap:⊓ sqcup:⊔ vee:∨ lor:∨ wedge:∧ land:∧ setminus:∖ smallsetminus:∖ wr:≀ amalg:⨿ bmod:mod");
const REL = table("leq:≤ le:≤ geq:≥ ge:≥ neq:≠ ne:≠ equiv:≡ approx:≈ sim:∼ simeq:≃ cong:≅ propto:∝ ll:≪ gg:≫ doteq:≐ prec:≺ succ:≻ preceq:⪯ succeq:⪰ leqslant:⩽ geqslant:⩾ subset:⊂ supset:⊃ subseteq:⊆ supseteq:⊇ subsetneq:⊊ supsetneq:⊋ nsubseteq:⊈ in:∈ notin:∉ ni:∋ vdash:⊢ dashv:⊣ models:⊨ vDash:⊨ perp:⟂ parallel:∥ nparallel:∦ mid:∣ nmid:∤ asymp:≍ bowtie:⋈ to:→ rightarrow:→ leftarrow:← gets:← leftrightarrow:↔ Rightarrow:⇒ Leftarrow:⇐ Leftrightarrow:⇔ implies:⟹ impliedby:⟸ iff:⟺ mapsto:↦ longmapsto:⟼ longrightarrow:⟶ longleftarrow:⟵ longleftrightarrow:⟷ Longrightarrow:⟹ Longleftarrow:⟸ Longleftrightarrow:⟺ hookrightarrow:↪ hookleftarrow:↩ uparrow:↑ downarrow:↓ updownarrow:↕ Uparrow:⇑ Downarrow:⇓ nearrow:↗ searrow:↘ swarrow:↙ nwarrow:↖ rightleftharpoons:⇌ leftrightharpoons:⇋ rightharpoonup:⇀ leftharpoonup:↼ rightsquigarrow:⇝ therefore:∴ because:∵ coloneqq:≔ triangleq:≜ lesssim:≲ gtrsim:≳ colon::");
const BIG = table("sum:∑ prod:∏ coprod:∐ bigcup:⋃ bigcap:⋂ bigvee:⋁ bigwedge:⋀ bigoplus:⨁ bigotimes:⨂ bigodot:⨀ biguplus:⨄ bigsqcup:⨆ int:∫ iint:∬ iiint:∭ oint:∮ oiint:∯");
const FN = new Set(list("sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh coth log ln lg exp dim ker deg arg hom"));
const FN_UNDER = new Set(list("lim max min sup inf det gcd Pr limsup liminf argmax argmin"));
const FENCES = table("(:( ):) [:[ ]:] {:{ }:} lbrace:{ rbrace:} lbrack:[ rbrack:] langle:⟨ rangle:⟩ lvert:| rvert:| vert:| lVert:‖ rVert:‖ Vert:‖ |:‖ lfloor:⌊ rfloor:⌋ lceil:⌈ rceil:⌉ backslash:\\ uparrow:↑ downarrow:↓ Uparrow:⇑ Downarrow:⇓");
const OPENS = "([{⟨⌊⌈", CLOSES = ")]}⟩⌋⌉";
const ACCENTS = table("hat:^ widehat:^ tilde:~ widetilde:~ bar:¯ overline:¯ vec:→ overrightarrow:→ overleftarrow:← dot:˙ ddot:¨ acute:´ grave:` check:ˇ breve:˘ mathring:˚ overbrace:⏞");
const BELOW = table("underline:_ underbrace:⏟");
const WIDE = new Set(list("widehat widetilde overline overrightarrow overleftarrow overbrace underline underbrace"));
const FONTS: Record<string, Font> = { mathbf: "bold", bold: "bold", boldsymbol: "bi", bm: "bi", mathbb: "bb", Bbb: "bb", mathcal: "cal", mathscr: "cal", mathfrak: "frak", mathsf: "sf", mathtt: "tt", mathrm: "rm", mathit: "rm", mathnormal: "rm", rm: "rm" };
const TEXTS: Record<string, Font | undefined> = { text: undefined, textrm: undefined, textnormal: undefined, mbox: undefined, hbox: undefined, textbf: "bold", textit: undefined, texttt: "tt", textsf: "sf" };
const SPACES: Record<string, number> = { ",": 0.17, ":": 0.22, ">": 0.22, ";": 0.28, "!": -0.17, " ": 0.25, quad: 1, qquad: 2, enspace: 0.5, thinspace: 0.17, medspace: 0.22, thickspace: 0.28, nobreakspace: 0.25 };
/** Size and place, which the page settles for itself. */
const QUIET = new Set(list("displaystyle textstyle scriptstyle scriptscriptstyle limits nolimits nonumber notag big Big bigg Bigg bigl bigr Bigl Bigr biggl biggr Biggl Biggr bigm Bigm middle allowbreak strut mathstrut normalsize small large"));
const GRIDS: Record<string, [open: string, close: string]> = {
  matrix: ["", ""], smallmatrix: ["", ""], pmatrix: ["(", ")"], bmatrix: ["[", "]"], Bmatrix: ["{", "}"], vmatrix: ["|", "|"], Vmatrix: ["‖", "‖"], cases: ["{", ""], rcases: ["", "}"], array: ["", ""],
  aligned: ["", ""], align: ["", ""], split: ["", ""], alignedat: ["", ""], alignat: ["", ""], gathered: ["", ""], gather: ["", ""], equation: ["", ""], eqnarray: ["", ""], multline: ["", ""],
};
const NEGATED: Record<string, string> = { "=": "≠", "∈": "∉", "⊂": "⊄", "⊃": "⊅", "⊆": "⊈", "⊇": "⊉", "≡": "≢", "∼": "≁", "≈": "≉", "∣": "∤", "∥": "∦", "∃": "∄", "<": "≮", ">": "≯", "≤": "≰", "≥": "≱" };

type Tok = { t: "cmd" | "ch" | "sp"; s: string; at: number };
function tokens(src: string): Tok[] {
  const out: Tok[] = [];
  for (const m of src.matchAll(/\\([A-Za-z]+\*?|[\s\S])|%[^\n]*|(\s+)|([\s\S])/gu)) {
    const at = m.index ?? 0;
    if (m[1] !== undefined) out.push({ t: "cmd", s: /\s/.test(m[1]) ? " " : m[1].replace(/\*$/, ""), at });
    else if (m[2] !== undefined) out.push({ t: "sp", s: " ", at });
    else if (m[3] !== undefined) out.push({ t: "ch", s: m[3], at });
  }
  return out;
}

/** Past this a formula is a mistake (a "$" left open over a page), and nesting could run out of room. */
const LONGEST = 5000, DEEPEST = 60;
const row = (c: Node[]): Node => (c.length === 1 && c[0] ? c[0] : { k: "row", c });
const stop = (words: string): never => { throw new CannotDraw(words); };

class Reader {
  private i = 0;
  private deep = 0;
  constructor(private readonly toks: Tok[], private readonly src: string) {}

  private peek(): Tok | undefined { while (this.toks[this.i]?.t === "sp") this.i++; return this.toks[this.i]; }
  private is(t: Tok | undefined, kind: Tok["t"], s: string): boolean { return t?.t === kind && t.s === s; }
  private take(kind: Tok["t"], s: string): boolean { if (!this.is(this.peek(), kind, s)) return false; this.i++; return true; }

  all(): Node {
    const out = this.lines();
    const left = this.peek();
    if (left) stop(left.s === "}" ? "It has a } with no { before it." : left.s === "&" ? "It has a & outside a table." : `“\\${left.s}” has nothing before it to end.`);
    return out;
  }
  /** Rows parted by \\ outside any table are lines under each other. */
  private lines(): Node {
    const rows: Node[] = [this.row()];
    while (this.peek()?.t === "cmd" && this.is(this.peek(), "cmd", "\\")) { this.i++; rows.push(this.row()); }
    while (rows.length > 1 && rows.at(-1)?.k === "row" && !(rows.at(-1) as { c: Node[] }).c.length) rows.pop();
    return rows.length > 1 ? { k: "grid", rows: rows.map((r) => [r]), open: "", close: "", sides: ["c"], tight: true } : rows[0] ?? row([]);
  }

  private ends(t: Tok | undefined): boolean {
    return !t || (t.t === "ch" && (t.s === "}" || t.s === "&")) || (t.t === "cmd" && (t.s === "\\" || t.s === "cr" || t.s === "right" || t.s === "end"));
  }
  row(until?: string): Node {
    if (++this.deep > DEEPEST) stop("It has too many parts inside each other.");
    const out: Node[] = [];
    for (let t = this.peek(); !this.ends(t) && !(until && this.is(t, "ch", until)); t = this.peek()) {
      // "a \over b": everything before it over everything after.
      if (t?.t === "cmd" && (t.s === "over" || t.s === "choose")) {
        this.i++;
        const top = row(out.splice(0)), under = this.row(until), frac: Node = { k: "frac", a: top, b: under, bar: t.s === "over" };
        out.push(t.s === "over" ? frac : { k: "fence", open: "(", close: ")", c: frac });
        break;
      }
      const n = this.scripts();
      if (n) out.push(n);
    }
    this.deep--;
    return row(out);
  }

  private scripts(): Node | null {
    const t = this.peek();
    const c = t?.t === "ch" && (t.s === "^" || t.s === "_" || t.s === "'") ? row([]) : this.atom();
    let sub: Node | undefined, sup: Node | undefined, primes = "";
    for (;;) {
      if (this.take("cmd", "limits") || this.take("cmd", "nolimits")) continue;
      if (this.take("ch", "'")) { primes += "′"; continue; }
      if (this.take("ch", "_")) { if (sub) stop("One letter has two parts below it."); sub = this.arg("_"); continue; }
      if (this.take("ch", "^")) { if (sup) stop("One letter has two powers."); sup = this.arg("^"); continue; }
      break;
    }
    if (primes) { const p: Node = { k: "op", s: primes, as: "ord" }; sup = sup ? row([p, ...(sup.k === "row" ? sup.c : [sup])]) : p; }
    if (!c) return sub || sup ? { k: "sup", c: row([]), ...(sub ? { sub } : {}), ...(sup ? { sup } : {}) } : null;
    // Words on a brace stand over or under it.
    if ((c.k === "accent" && /[⏞⏟]/.test(c.s)) && (sub || sup)) return { k: "over", c, ...(sup ? { over: sup } : {}), ...(sub ? { under: sub } : {}) };
    return sub || sup ? { k: "sup", c, ...(sub ? { sub } : {}), ...(sup ? { sup } : {}) } : c;
  }

  /** What a command or a "^" takes: one thing, or all between { and }. */
  private arg(of: string): Node {
    const t = this.peek();
    if (!t || (this.ends(t) && !this.is(t, "ch", "{"))) return stop(`Something is missing after “${of.length > 1 ? "\\" : ""}${of}”.`);
    if (this.take("ch", "{")) return this.group();
    return this.atom() ?? row([]);
  }
  private group(): Node {
    const inner = this.row();
    if (!this.take("ch", "}")) stop("A { is never closed.");
    return inner;
  }
  /** The letters between { and } as they stand, spaces too. */
  private raw(of: string): string {
    if (!this.take("ch", "{")) { const t = this.peek(); if (!t) return stop(`Something is missing after “\\${of}”.`); this.i++; return t.s; }
    let open = 1, s = "";
    for (; this.i < this.toks.length; this.i++) {
      const t = this.toks[this.i] as Tok;
      if (t.t === "ch" && t.s === "{") { open++; continue; }
      if (t.t === "ch" && t.s === "}") { if (--open) continue; this.i++; return s; }
      s += t.t === "cmd" ? (/^[A-Za-z]/.test(t.s) ? "" : t.s) : t.s;
    }
    return stop("A { is never closed.");
  }
  private fenceSign(of: string): string {
    const t = this.peek();
    if (!t) return stop(`A bracket is missing after “\\${of}”.`);
    this.i++;
    if (t.t === "ch") { if (t.s === ".") return ""; if (t.s === "<") return "⟨"; if (t.s === ">") return "⟩"; if ("()[]|/".includes(t.s)) return t.s; }
    const s = t.t === "cmd" ? FENCES[t.s] : undefined;
    return s ?? stop(`“\\${of}” needs a bracket after it.`);
  }

  private atom(): Node | null {
    const t = this.peek();
    if (!t) return null;
    this.i++;
    return t.t === "cmd" ? this.command(t.s) : this.sign(t.s);
  }
  private sign(s: string): Node | null {
    if (s === "{") return this.group();
    if (/[0-9]/.test(s)) {
      let n = s;
      // "1,000" is one number, and "f(1, 2)" two.
      for (let t = this.toks[this.i]; t?.t === "ch" && (/[0-9]/.test(t.s) || (/[.,]/.test(t.s) && /[0-9]/.test(this.toks[this.i + 1]?.s ?? "") && (t.s === "." || /^,\d{3}(?!\d)/.test(this.src.slice(t.at))))); t = this.toks[++this.i]) n += t.s;
      return { k: "num", s: n };
    }
    if (/[\p{L}]/u.test(s)) return { k: "id", s };
    if (s === "~") return { k: "space", w: 0.25 };
    if ("([".includes(s)) return { k: "op", s, as: "open" };
    if (")]".includes(s)) return { k: "op", s, as: "close" };
    if (",;".includes(s)) return { k: "op", s, as: "punct" };
    if ("+-*".includes(s)) return { k: "op", s: s === "-" ? "−" : s === "*" ? "∗" : s, as: "bin" };
    if ("=<>:".includes(s)) return { k: "op", s, as: "rel" };
    if (s === "$" || s === "#") return stop(`“${s}” can't stand in a formula. Write \\${s} for the sign.`);
    return { k: "op", s, as: "ord" };
  }

  private command(name: string): Node | null {
    const known = <T>(from: Record<string, T>): T | undefined => (Object.hasOwn(from, name) ? from[name] : undefined);
    let s: string | undefined;
    if ((s = known(GREEK))) return { k: "id", s };
    if ((s = known(UPRIGHT))) return { k: "id", s, font: "rm" };
    if (name === "bmod") return row([{ k: "space", w: 0.22 }, { k: "text", s: "mod" }, { k: "space", w: 0.22 }]);
    if ((s = known(BIN))) return { k: "op", s, as: "bin" };
    if ((s = known(REL))) return { k: "op", s, as: "rel" };
    if ((s = known(BIG))) return { k: "big", s, under: !/[∫∬∭∮∯]/.test(s) };
    if (FN.has(name)) return { k: "fn", s: name, under: false };
    if (FN_UNDER.has(name)) return { k: "fn", s: name.replace(/^(lim|arg)(?=.)/, "$1 "), under: true };
    const space = known(SPACES);
    if (space !== undefined) return { k: "space", w: space };
    if (QUIET.has(name)) {
      // "\big(" is a bracket of its own size: the bracket is what counts.
      if (/^(big|Big)/.test(name) || name === "middle") { const f = this.fenceSign(name); return f ? { k: "op", s: f, as: OPENS.includes(f) ? "open" : CLOSES.includes(f) ? "close" : "ord" } : null; }
      return null;
    }
    if (/^[%$#&_{}]$/.test(name)) return { k: "op", s: name, as: name === "{" ? "open" : name === "}" ? "close" : "ord" };
    if ((s = known(FENCES))) return { k: "op", s, as: OPENS.includes(s) ? "open" : CLOSES.includes(s) ? "close" : "ord" };
    if (Object.hasOwn(TEXTS, name)) return { k: "text", s: this.raw(name), ...(TEXTS[name] ? { font: TEXTS[name] } : {}) };
    if (name === "operatorname") return { k: "fn", s: this.raw(name), under: false };
    const font = known(FONTS);
    if (font) return fonted(name === "rm" ? this.row() : this.arg(name), font);
    if (known(ACCENTS)) return { k: "accent", c: this.arg(name), s: ACCENTS[name] ?? "", wide: WIDE.has(name) };
    if (known(BELOW)) return { k: "accent", c: this.arg(name), s: BELOW[name] ?? "", wide: true, below: true };
    switch (name) {
      case "frac": case "dfrac": case "tfrac": case "cfrac": return { k: "frac", a: this.arg(name), b: this.arg(name), bar: true, ...(name === "dfrac" || name === "cfrac" ? { size: "d" } : name === "tfrac" ? { size: "t" } : {}) };
      case "binom": case "dbinom": case "tbinom": return { k: "fence", open: "(", close: ")", c: { k: "frac", a: this.arg(name), b: this.arg(name), bar: false } };
      case "sqrt": {
        let i: Node | undefined;
        if (this.take("ch", "[")) { i = this.row("]"); if (!this.take("ch", "]")) stop("The [ after “\\sqrt” is never closed."); }
        return { k: "sqrt", c: this.arg(name), ...(i ? { i } : {}) };
      }
      case "overset": case "stackrel": { const over = this.arg(name); return { k: "over", c: this.arg(name), over }; }
      case "underset": { const under = this.arg(name); return { k: "over", c: this.arg(name), under }; }
      case "xrightarrow": case "xleftarrow": {
        let under: Node | undefined;
        if (this.take("ch", "[")) { under = this.row("]"); this.take("ch", "]"); }
        return { k: "over", c: { k: "op", s: name === "xrightarrow" ? "⟶" : "⟵", as: "rel" }, over: this.arg(name), ...(under ? { under } : {}) };
      }
      case "not": { const n = this.atom(); return n?.k === "op" ? { ...n, s: NEGATED[n.s] ?? `${n.s}\u0338` } : n?.k === "id" ? { ...n, s: NEGATED[n.s] ?? `${n.s}\u0338` } : stop("“\\not” needs a sign after it."); }
      case "pmod": return row([{ k: "space", w: 0.5 }, { k: "op", s: "(", as: "open" }, { k: "text", s: "mod" }, { k: "space", w: 0.3 }, this.arg(name), { k: "op", s: ")", as: "close" }]);
      case "boxed": case "fbox": return { k: "frame", c: this.arg(name) };
      case "phantom": case "hphantom": case "vphantom": this.arg(name); return null;
      case "color": this.raw(name); return null;
      case "textcolor": this.raw(name); return this.arg(name);
      case "tag": return row([{ k: "space", w: 2 }, { k: "text", s: `(${this.raw(name)})` }]);
      case "label": this.raw(name); return null;
      case "left": {
        const open = this.fenceSign(name), c = this.row();
        if (!this.take("cmd", "right")) stop("“\\left” has no “\\right”.");
        return { k: "fence", open, close: this.fenceSign("right"), c };
      }
      case "begin": return this.grid();
      default: return stop(`“\\${name}” is not a sign or command Notes knows.`);
    }
  }

  private grid(): Node {
    const full = this.raw("begin"), name = full.replace(/\*$/, ""), shape = Object.hasOwn(GRIDS, name) ? GRIDS[name] : undefined;
    if (!shape) return stop(`Notes can't draw “\\begin{${full}}”.`);
    let sides: Side[] = [];
    if (name === "array") sides = [...this.raw("begin").replace(/[^lcr]/g, "")] as Side[];
    if (name.startsWith("alignat") || name === "alignedat") this.raw("begin");
    if (this.take("ch", "[")) { this.row("]"); this.take("ch", "]"); }
    const rows: Node[][] = [[]];
    for (;;) {
      while (this.take("cmd", "hline")) { /* a line between rows is not drawn */ }
      rows.at(-1)?.push(this.row());
      if (this.take("ch", "&")) continue;
      if (this.take("cmd", "\\") || this.take("cmd", "cr")) {
        // "\\[4pt]": room under the row.
        const at = this.i;
        if (this.take("ch", "[")) { this.row("]"); if (!this.take("ch", "]")) this.i = at; }
        rows.push([]);
        continue;
      }
      if (this.take("cmd", "end")) { this.raw("end"); break; }
      return stop(this.peek() ? `“\\begin{${full}}” has a bracket that does not match.` : `“\\begin{${full}}” has no “\\end{${full}}”.`);
    }
    const last = rows.at(-1);
    if (rows.length > 1 && last?.length === 1 && last[0]?.k === "row" && !last[0].c.length) rows.pop();
    const width = Math.max(...rows.map((r) => r.length)), aligned = /^(align|split|eqnarray)/.test(name);
    if (!sides.length) sides = Array.from({ length: width }, (_, i) => (aligned ? (i % 2 ? "l" : "r") : /cases/.test(name) ? "l" : "c"));
    return { k: "grid", rows, open: shape[0], close: shape[1], sides, tight: aligned || /^(gather|equation|multline)/.test(name) };
  }
}

/** Every letter and number inside, in `font`. */
function fonted(n: Node, font: Font): Node {
  switch (n.k) {
    case "id": case "num": return { ...n, font };
    // Letters side by side in one upright word are one name: "\mathrm{max}".
    case "row": return font === "rm" && n.c.length > 1 && n.c.every((x) => x.k === "id" || x.k === "num") ? { k: "text", s: n.c.map((x) => (x as { s: string }).s).join("") } : { k: "row", c: n.c.map((x) => fonted(x, font)) };
    case "sup": return { ...n, c: fonted(n.c, font), ...(n.sub ? { sub: fonted(n.sub, font) } : {}), ...(n.sup ? { sup: fonted(n.sup, font) } : {}) };
    case "accent": case "fence": case "sqrt": return { ...n, c: fonted(n.c, font) };
    case "frac": return { ...n, a: fonted(n.a, font), b: fonted(n.b, font) };
    default: return n;
  }
}

const read = new Map<string, Node | CannotDraw>();
/** The formula in parts, or a CannotDraw thrown with why not. The last few are kept: a preview asks again at each letter typed. */
export function readTex(src: string): Node {
  let got = read.get(src);
  if (!got) {
    try {
      if (!src.trim()) throw new CannotDraw("There is nothing in it yet.");
      if (src.length > LONGEST) throw new CannotDraw("It is too long to be one formula.");
      got = new Reader(tokens(src), src).all();
    } catch (e) { if (!(e instanceof CannotDraw)) throw e; got = e; }
    if (read.size > 300) read.clear();
    read.set(src, got);
  }
  if (got instanceof CannotDraw) throw got;
  return got;
}

// ---------------------------------------------------------------- letters in another font

const BASES: Record<Exclude<Font, "rm">, [upper: number, lower: number, digit?: number]> = { bold: [0x1d400, 0x1d41a, 0x1d7ce], bi: [0x1d468, 0x1d482, 0x1d7ce], bb: [0x1d538, 0x1d552, 0x1d7d8], cal: [0x1d49c, 0x1d4b6], frak: [0x1d504, 0x1d51e], sf: [0x1d5a0, 0x1d5ba, 0x1d7e2], tt: [0x1d670, 0x1d68a, 0x1d7f6] };
/** The letters that had their place before the rest came. */
const HELD: Partial<Record<Font, Record<string, string>>> = { bb: table("C:ℂ H:ℍ N:ℕ P:ℙ Q:ℚ R:ℝ Z:ℤ"), cal: table("B:ℬ E:ℰ F:ℱ H:ℋ I:ℐ L:ℒ M:ℳ R:ℛ e:ℯ g:ℊ o:ℴ"), frak: table("C:ℭ H:ℌ I:ℑ R:ℜ Z:ℨ") };
export function inFont(s: string, font: Font | undefined): string {
  if (!font || font === "rm") return s;
  const [upper, lower, digit] = BASES[font];
  return [...s].map((c) => {
    const held = HELD[font]?.[c], code = c.charCodeAt(0);
    if (held) return held;
    if (c >= "A" && c <= "Z") return String.fromCodePoint(upper + code - 65);
    if (c >= "a" && c <= "z") return String.fromCodePoint(lower + code - 97);
    return c >= "0" && c <= "9" && digit ? String.fromCodePoint(digit + code - 48) : c;
  }).join("");
}
