// Simple maths in an answer (`$a^2$`, `\(…\)`, `$$…$$`), written with ordinary letters, signs, raised and lowered text.
// It is not a typesetter: what it does not know comes back as undefined, and the caller shows the source as it was written.
import type { ComponentChildren } from "preact";

const SIGNS: Record<string, string> = {
  times: "×", cdot: "·", div: "÷", pm: "±", mp: "∓", ast: "∗", leq: "≤", le: "≤", geq: "≥", ge: "≥", neq: "≠", ne: "≠", approx: "≈", equiv: "≡", sim: "∼", propto: "∝",
  ll: "≪", gg: "≫", infty: "∞", partial: "∂", nabla: "∇", sum: "∑", prod: "∏", int: "∫", in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", supset: "⊃", cup: "∪", cap: "∩",
  emptyset: "∅", forall: "∀", exists: "∃", neg: "¬", land: "∧", lor: "∨", to: "→", rightarrow: "→", leftarrow: "←", Rightarrow: "⇒", implies: "⇒", iff: "⇔", Leftrightarrow: "⇔", mapsto: "↦",
  circ: "°", degree: "°", ldots: "…", dots: "…", cdots: "⋯", prime: "′", angle: "∠", perp: "⊥", parallel: "∥", mid: "|", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉", langle: "⟨", rangle: "⟩", therefore: "∴", because: "∵",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ",
  upsilon: "υ", phi: "φ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω", Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  quad: "  ", qquad: "    ", ",": " ", ";": " ", ":": " ", "!": "", " ": " ", "%": "%", $: "$", "&": "&", "#": "#", _: "_", "{": "{", "}": "}",
};
const SPACED = new Set(["×", "÷", "±", "∓", "≤", "≥", "≠", "≈", "≡", "∼", "∝", "≪", "≫", "∈", "∉", "⊂", "⊆", "⊃", "∪", "∩", "→", "←", "⇒", "⇔", "↦", "∧", "∨"]);
const NAMES = new Set(["sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "log", "ln", "exp", "lim", "min", "max", "sup", "inf", "gcd", "det", "dim", "mod"]);
const PLAIN = new Set(["text", "mathrm", "mathbf", "mathit", "mathbb", "mathcal", "mathsf", "operatorname", "textbf", "textit", "boxed"]);
const DROPPED = new Set(["left", "right", "big", "Big", "bigg", "Bigg", "bigl", "bigr", "displaystyle", "limits", "nolimits", "textstyle"]);

/** Whether what stands between two dollar signs is maths, and not two prices or shell names in one sentence. */
export function looksLikeMath(s: string): boolean {
  if (/(^|[^\\A-Za-z])[A-Za-z]{4,}/.test(s.replace(/\\(?:text|mathrm|operatorname)\{[^{}]*\}/g, ""))) return false;
  return /[\\^={}<>]/.test(s) || /[A-Za-z0-9)]_[A-Za-z0-9{]/.test(s) || /^[A-Za-z]$/.test(s.trim()) || (/[A-Za-z]/.test(s) && /[+\-*/()]/.test(s) && !/[A-Za-z]{3,}/.test(s));
}

/** The maths as nodes, or undefined when it holds something this does not know how to write. */
export function mathNodes(source: string): ComponentChildren[] | undefined {
  let i = 0;
  let k = 0;
  let ok = true;
  let small = false;
  /** One argument: a `{group}`, a `\command`, or a single character. */
  const argument = (): ComponentChildren[] => {
    while (source[i] === " ") i++;
    if (source[i] === "{") { i++; const body = run("}"); return body; }
    if (source[i] === "\\") return command();
    const ch = source[i++];
    if (ch === undefined) { ok = false; return []; }
    return [letter(ch)];
  };
  const letter = (ch: string): ComponentChildren => (/[A-Za-z]/.test(ch) ? <i key={k++}>{ch}</i> : ch === "-" ? "−" : ch);
  const grouped = (nodes: ComponentChildren[]): ComponentChildren[] => (nodes.filter((n) => n !== "").length > 1 && !nodes.every((n) => typeof n === "string" && /^[\d.]+$/.test(n)) ? ["(", ...nodes, ")"] : nodes);
  const command = (): ComponentChildren[] => {
    i++;
    if (source[i] === "\\") { i++; return ["\n"]; }
    const name = /^[A-Za-z]+/.exec(source.slice(i))?.[0] ?? source[i] ?? "";
    i += name.length;
    if (name.length > 1 || /[A-Za-z]/.test(name)) while (source[i] === " ") i++;
    if (name === "frac" || name === "dfrac" || name === "tfrac") { const top = argument(); const under = argument(); return [...grouped(top), "/", ...grouped(under)]; }
    if (name === "sqrt") { if (source[i] === "[") { ok = false; return []; } return ["√", ...grouped(argument())]; }
    if (PLAIN.has(name)) {
      const m = /^\{([^{}]*)\}/.exec(source.slice(i));
      if (!m) { ok = false; return []; }
      i += m[0].length;
      return [m[1]!];
    }
    if (DROPPED.has(name)) { if (source[i] === ".") i++; return []; }
    if (NAMES.has(name)) return [`${name} `];
    const sign = SIGNS[name];
    if (sign === undefined) { ok = false; return []; }
    return [SPACED.has(sign) && !small ? ` ${sign} ` : sign];
  };
  const run = (end?: string): ComponentChildren[] => {
    const out: ComponentChildren[] = [];
    while (ok && i < source.length) {
      const ch = source[i]!;
      if (ch === end) { i++; return out; }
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
      if (/[=+<>-]/.test(ch) && !small && !opens) { out.push(` ${ch === "-" ? "−" : ch} `); continue; }
      out.push(letter(ch));
    }
    if (end) ok = false;
    return out;
  };
  const nodes = run();
  return ok ? nodes : undefined;
}
