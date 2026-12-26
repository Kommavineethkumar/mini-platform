// A formula as MathML, which every browser Mini runs in sets by itself. Pure.
import { el, type El } from "./el";
import { inFont, readTex, type Node } from "./tex";

const TALL = "()[]{}|‖⟨⟩⌊⌋⌈⌉/";
const mo = (s: string, a: El["a"] = {}): El => el("mo", a, s);
const fence = (s: string, side: "prefix" | "postfix", grows: boolean): El[] => (s ? [mo(s, { form: side, stretchy: String(grows), fence: "true" })] : []);

function kids(n: Node): El[] {
  if (n.k !== "row") return [one(n)];
  return n.c.flatMap((x, i): El[] => {
    const made = one(x), next = n.c[i + 1], was = n.c[i - 1];
    // A sign at the start, or after another one, belongs to what follows it: "−1", not "− 1".
    if (x.k === "op" && x.as === "bin" && (!was || (was.k === "op" && was.as !== "close" && was.as !== "ord"))) made.a = { ...made.a, form: "prefix" };
    const named = x.k === "fn" || (x.k === "sup" && x.c.k === "fn");
    return named && next && !(next.k === "fence" || (next.k === "op" && next.as !== "ord")) ? [made, el("mspace", { width: ".17em" })] : [made];
  });
}
/** Exactly one element, as a fraction or a power needs. */
const single = (n: Node): El => { const all = kids(n); return all.length === 1 && all[0] ? all[0] : el("mrow", {}, ...all); };

function one(n: Node): El {
  switch (n.k) {
    case "row": return el("mrow", {}, ...kids(n));
    case "id": return el("mi", n.font === "rm" ? { mathvariant: "normal" } : {}, inFont(n.s, n.font));
    case "num": return el("mn", {}, inFont(n.s, n.font));
    case "op": return mo(n.s, TALL.includes(n.s) ? { stretchy: "false", ...(n.as === "open" ? { form: "prefix" } : n.as === "close" ? { form: "postfix" } : {}) } : n.as === "ord" ? { lspace: "0", rspace: "0" } : {});
    case "fn": return n.under ? mo(n.s, { movablelimits: "true", lspace: "0", rspace: "0" }) : el("mi", { mathvariant: "normal" }, n.s);
    case "big": return mo(n.s, { largeop: "true", ...(n.under ? { movablelimits: "true" } : {}) });
    case "text": return el("mtext", {}, inFont(n.s, n.font).replace(/^ | $/g, "\u00a0"));
    case "space": return el("mspace", { width: `${n.w}em` });
    case "frac": { const f = el("mfrac", n.bar ? {} : { linethickness: "0" }, single(n.a), single(n.b)); return n.size ? el("mstyle", { displaystyle: String(n.size === "d"), scriptlevel: "0" }, f) : f; }
    case "sqrt": return n.i ? el("mroot", {}, single(n.c), single(n.i)) : el("msqrt", {}, ...kids(n.c));
    case "sup": {
      const c = single(n.c), sub = n.sub && single(n.sub), sup = n.sup && single(n.sup), under = (n.c.k === "big" || n.c.k === "fn") && n.c.under;
      if (sub && sup) return el(under ? "munderover" : "msubsup", {}, c, sub, sup);
      return el(sub ? (under ? "munder" : "msub") : under ? "mover" : "msup", {}, c, (sub ?? sup) as El);
    }
    case "over": {
      const c = single(n.c), under = n.under && single(n.under), over = n.over && single(n.over);
      if (under && over) return el("munderover", {}, c, under, over);
      return el(under ? "munder" : "mover", {}, c, (under ?? over) as El);
    }
    case "accent": {
      const sign = mo(n.s === "¯" ? "‾" : n.s, { stretchy: String(n.wide) });
      return el(n.below ? "munder" : "mover", n.below ? { accentunder: "true" } : { accent: "true" }, single(n.c), sign);
    }
    case "fence": return el("mrow", {}, ...fence(n.open, "prefix", true), single(n.c), ...fence(n.close, "postfix", true));
    case "grid": {
      const cell = (c: Node, i: number): El => {
        const side = n.sides[i % n.sides.length] ?? "c", pad = n.tight ? `.25em ${side === "r" ? "0" : ".5em"} .25em ${side === "l" ? "0" : ".5em"}` : ".2em .45em";
        // In "aligned" the sign starts the second column: it keeps its room on both sides.
        return el("mtd", { style: `text-align:${side === "l" ? "left" : side === "r" ? "right" : "center"};padding:${pad}` }, ...(n.tight && i % 2 && side === "l" ? [el("mrow", {}, el("mi"), ...kids(c))] : kids(c)));
      };
      const t = el("mtable", n.tight ? { displaystyle: "true" } : {}, ...n.rows.map((r) => el("mtr", {}, ...r.map(cell))));
      return n.open || n.close ? el("mrow", {}, ...fence(n.open, "prefix", true), t, ...fence(n.close, "postfix", true)) : t;
    }
    case "frame": return el("mrow", { style: "border:1px solid;padding:.2em .35em" }, ...kids(n.c)); // style-ok: the line around a formula, in its own ink
  }
}

/** Throws CannotDraw. `source`: also keep what was written in it, for a program that takes the formula from a file. */
export function mathOf(tex: string, block: boolean, source = false): El {
  const c = kids(readTex(tex));
  return el("math", { xmlns: "http://www.w3.org/1998/Math/MathML", ...(block ? { display: "block" } : {}) }, ...(source ? [el("semantics", {}, el("mrow", {}, ...c), el("annotation", { encoding: "application/x-tex" }, tex.trim()))] : c));
}
