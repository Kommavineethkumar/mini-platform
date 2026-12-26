// A formula as Word's own, which can be changed there like one typed in Word. Pure.
import { esc } from "./el";
import { inFont, readTex, type Node } from "./tex";

const t = (s: string, plain = false): string => (s ? `<m:r>${plain ? '<m:rPr><m:nor/></m:rPr>' : ""}<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/></w:rPr><m:t xml:space="preserve">${esc(s)}</m:t></m:r>` : "");
const e = (tag: string, inner: string): string => `<m:${tag}>${inner}</m:${tag}>`;
const val = (tag: string, v: string): string => `<m:${tag} m:val="${esc(v)}"/>`;
const chr = (open: string, close: string, inner: string): string => e("d", e("dPr", `${val("begChr", open)}${val("endChr", close)}`) + e("e", inner));

/** A sum takes what it is over: everything up to the next sign it does not reach across. */
const stops = (n: Node): boolean => n.k === "op" && (n.as === "rel" || n.as === "punct" || n.as === "close" || (n.as === "bin" && /[+−±]/.test(n.s)));

function row(all: readonly Node[]): string {
  let out = "";
  for (let i = 0; i < all.length; i++) {
    const n = all[i] as Node, base = n.k === "sup" ? n.c : n;
    if (base.k !== "big") { out += one(n); continue; }
    const over: Node[] = [];
    while (all[i + 1] && !stops(all[i + 1] as Node) && (all[i + 1] as Node).k !== "big" && !((all[i + 1] as Node).k === "sup" && (all[i + 1] as { c: Node }).c.k === "big")) over.push(all[++i] as Node);
    const sub = n.k === "sup" ? n.sub : undefined, sup = n.k === "sup" ? n.sup : undefined;
    out += e("nary", e("naryPr", `${val("chr", base.s)}${val("limLoc", base.under ? "undOvr" : "subSup")}${sub ? "" : val("subHide", "1")}${sup ? "" : val("supHide", "1")}`) + e("sub", sub ? one(sub) : "") + e("sup", sup ? one(sup) : "") + e("e", row(over)));
  }
  return out;
}
const matrix = (n: Extract<Node, { k: "grid" }>): string => {
  const width = Math.max(...n.rows.map((r) => r.length));
  if (n.tight) return e("eqArr", n.rows.map((r) => e("e", r.map((c, i) => `${i % 2 ? t("&") : ""}${one(c)}`).join(""))).join(""));
  const side = n.sides[0] === "l" ? "left" : n.sides[0] === "r" ? "right" : "center";
  return e("m", e("mPr", e("mcs", e("mc", e("mcPr", `${val("count", String(width))}${val("mcJc", side)}`)))) + n.rows.map((r) => e("mr", Array.from({ length: width }, (_, i) => e("e", r[i] ? one(r[i] as Node) : "")).join(""))).join(""));
};
function one(n: Node): string {
  switch (n.k) {
    case "row": return row(n.c);
    case "id": case "num": return t(inFont(n.s, n.font), n.k === "id" && n.font === "rm");
    case "op": return t(n.s);
    case "fn": return t(`${n.s}\u2009`, true);
    case "big": return row([n]);
    case "text": return t(n.s, true);
    case "space": return n.w > 0 ? t(n.w >= 1 ? "\u2003".repeat(Math.round(n.w)) : "\u2005", true) : "";
    case "frac": return e("f", `${n.bar ? "" : e("fPr", val("type", "noBar"))}${e("num", one(n.a))}${e("den", one(n.b))}`);
    case "sqrt": return e("rad", `${n.i ? "" : e("radPr", val("degHide", "1"))}${e("deg", n.i ? one(n.i) : "")}${e("e", one(n.c))}`);
    case "sup": {
      if (n.c.k === "big") return row([n]);
      const c = one(n.c.k === "fn" ? { ...n.c, k: "text" } : n.c), sub = n.sub && one(n.sub), sup = n.sup && one(n.sup);
      if (n.c.k === "fn" && n.c.under && sub && !sup) return e("limLow", e("e", c) + e("lim", sub)) + t("\u2009", true);
      return sub && sup ? e("sSubSup", e("e", c) + e("sub", sub) + e("sup", sup)) : sub ? e("sSub", e("e", c) + e("sub", sub)) : e("sSup", e("e", c) + e("sup", sup ?? ""));
    }
    case "over": { const low = n.under ? e("limLow", e("e", one(n.c)) + e("lim", one(n.under))) : one(n.c); return n.over ? e("limUpp", e("e", low) + e("lim", one(n.over))) : low; }
    case "accent":
      if (n.s === "¯" || n.s === "_") return e("bar", e("barPr", val("pos", n.below ? "bot" : "top")) + e("e", one(n.c)));
      if (n.s === "⏞" || n.s === "⏟") return e("groupChr", e("groupChrPr", `${val("chr", n.s)}${val("pos", n.below ? "bot" : "top")}`) + e("e", one(n.c)));
      return e("acc", e("accPr", val("chr", { "^": "\u0302", "~": "\u0303", "→": "\u20d7", "←": "\u20d6", "˙": "\u0307", "¨": "\u0308", "´": "\u0301", "`": "\u0300", ˇ: "\u030c", "˘": "\u0306", "˚": "\u030a" }[n.s] ?? "\u0302")) + e("e", one(n.c)));
    case "fence": return chr(n.open, n.close, one(n.c));
    case "grid": return n.open || n.close ? chr(n.open, n.close, matrix(n)) : matrix(n);
    case "frame": return e("borderBox", e("e", one(n.c)));
  }
}
/** Throws CannotDraw. */
export const ommlOf = (tex: string, block: boolean): string => { const m = e("oMath", one(readTex(tex))); return block ? e("oMathPara", m) : m; };
