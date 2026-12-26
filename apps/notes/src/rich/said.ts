// A formula in ordinary letters, for a mail, a page or a slide that can't set one: "x² + 1", "(a + b)/2", "√(x + 1)". Pure.
import { CannotDraw, esc } from "./el";
import { inFont, readTex, type Node } from "./tex";

const UP: Record<string, string> = Object.fromEntries([..."0123456789+−=()nixyabcdeTk′*∗"].map((c, i) => [c, [..."⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ⁿⁱˣʸᵃᵇᶜᵈᵉᵀᵏ′*∗"][i] ?? c]));
const DOWN: Record<string, string> = Object.fromEntries([..."0123456789+−=()aeijkmnoprtx"].map((c, i) => [c, [..."₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑᵢⱼₖₘₙₒₚᵣₜₓ"][i] ?? c]));
const small = (s: string, of: Record<string, string>): string | null => { const all = [...s.replace(/\s/g, "")]; return all.every((c) => of[c]) ? all.map((c) => of[c]).join("") : null; };

/** `html`: raised and lowered letters and slanted names, as a mail shows them. */
export function saidTex(tex: string, html = false): string {
  const out = (s: string) => (html ? esc(s) : s);
  /** Whether it can stand next to a "/" or in a root without brackets. */
  const alone = (n: Node): boolean => n.k === "id" || n.k === "num" || n.k === "text" || n.k === "fence" || n.k === "sqrt" || (n.k === "sup" && alone(n.c)) || (n.k === "row" && n.c.length > 0 && n.c.length < 4 && n.c.every((x) => x.k === "num" || x.k === "id" || (x.k === "sup" && alone(x.c))));
  const held = (n: Node): string => (alone(n) ? say(n) : `(${say(n)})`);
  const say = (n: Node): string => {
    switch (n.k) {
      case "row": return n.c.map((x, i) => {
        const was = n.c[i - 1], next = n.c[i + 1];
        if (x.k === "op" && (x.as === "rel" || x.as === "bin")) return x.s === ":" ? ": " : x.as === "rel" ? `${was ? " " : ""}${out(x.s)} ` : was && !(was.k === "op" && was.as !== "close" && was.as !== "ord") ? ` ${out(x.s)} ` : out(x.s);
        if (x.k === "op" && x.as === "punct") return `${out(x.s)} `;
        const name = x.k === "sup" || x.k === "over" ? x.c : x;
        return `${was && (name.k === "fn" || name.k === "big") && !(was.k === "op") ? " " : ""}${say(x)}${(name.k === "fn" || name.k === "big") && next && next.k !== "fence" && !(next.k === "op" && next.as === "open") ? " " : ""}`;
      }).join("").replace(/ {2,}/g, " ");
      case "id": return html && !n.font && /[a-zα-ω]/i.test(n.s) ? `<i>${esc(n.s)}</i>` : out(inFont(n.s, n.font === "bb" ? "bb" : undefined));
      case "num": case "op": case "fn": case "big": case "text": return out(n.s);
      case "space": return n.w > 0.1 ? " " : "";
      case "frac": return n.bar ? `${held(n.a)}/${held(n.b)}` : `${say(n.a)} over ${say(n.b)}`;
      case "sqrt": return `${n.i ? raised(n.i) : ""}√${n.c.k === "num" || n.c.k === "id" ? say(n.c) : `(${say(n.c)})`}`;
      case "sup": return `${alone(n.c) || ["op", "fn", "big", "accent"].includes(n.c.k) || (n.c.k === "row" && !n.c.c.length) ? say(n.c) : `(${say(n.c)})`}${n.sub ? lowered(n.sub) : ""}${n.sup ? raised(n.sup) : ""}`;
      case "over": return `${say(n.c)}${n.under ? lowered(n.under) : ""}${n.over ? raised(n.over) : ""}`;
      case "accent": {
        const mark = { "^": "\u0302", "~": "\u0303", "¯": "\u0304", "→": "\u20d7", "˙": "\u0307", "¨": "\u0308", "´": "\u0301", "`": "\u0300", ˇ: "\u030c", "˘": "\u0306", "˚": "\u030a", _: "\u0332" }[n.s];
        return n.c.k === "id" && mark ? out(`${n.c.s}${mark}`) : say(n.c);
      }
      case "fence": return `${out(n.open)}${say(n.c)}${out(n.close)}`;
      case "grid": return `${out(n.open)}${n.rows.map((r) => r.map(say).join(n.tight ? " " : ", ")).join("; ")}${out(n.close)}`;
      case "frame": return `[${say(n.c)}]`;
    }
  };
  const raised = (n: Node): string => (html ? `<sup>${say(n)}</sup>` : small(say(n), UP) ?? `^${n.k === "id" || n.k === "num" ? say(n) : `(${say(n)})`}`);
  const lowered = (n: Node): string => (html ? `<sub>${say(n)}</sub>` : small(say(n), DOWN) ?? `_${n.k === "id" || n.k === "num" ? say(n) : `(${say(n)})`}`);
  return say(readTex(tex)).trim();
}
/** The same, or what was written where it can't be read. */
export function saidOrWritten(tex: string, html = false): string {
  try { return saidTex(tex, html); } catch (e) { if (!(e instanceof CannotDraw)) throw e; return html ? `<code>${esc(tex.trim())}</code>` : tex.trim(); }
}
