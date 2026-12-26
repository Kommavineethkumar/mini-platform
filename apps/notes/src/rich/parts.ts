// A note cut where a box, a formula or a diagram stands, with ordinary Markdown between: for Word, whose reader (@mini/deck)
// knows none of them. Formulas among words leave a mark of two code points that are never a character. Pure.
import { isDiagram } from "./diagram";
import { FORMULA } from "./formula";
import { boxAt, formulaAt, isMathCode, startsFormula, type BoxLines } from "./read";

export type Part = { k: "md"; md: string } | { k: "box"; box: BoxLines } | { k: "formula"; tex: string } | { k: "diagram"; source: string };
export const FORMULA_AT = /\uFDD2(\d+)\uFDD3/;
const FENCE = /^(\s*)(`{3,}|~{3,})(.*)$/;
const IN_LINE = new RegExp(`(\`+)[\\s\\S]*?\\1|\\]\\([^)\\s]+\\)|https?:\\/\\/\\S+|${FORMULA}`, "gu");

/** `formulas` gathers the ones among words: the mark's number is a place in it. */
export function partsOf(md: string, formulas: string[]): Part[] {
  const lines = md.split(/\r?\n/), at = (k: number) => lines[k], out: Part[] = [];
  let plain: string[] = [];
  const put = (p: Part) => { if (plain.some((l) => l.trim())) out.push({ k: "md", md: plain.join("\n") }); plain = []; out.push(p); };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "", fence = FENCE.exec(line);
    if (fence) {
      const from = i, body: string[] = [];
      while (++i < lines.length) {
        const m = FENCE.exec(lines[i] ?? "");
        if (m?.[2]?.startsWith(fence[2] ?? "") && !m[3]?.trim()) break;
        body.push(lines[i] ?? "");
      }
      const lang = fence[3]?.trim().split(/\s+/)[0], text = body.join("\n");
      if (isDiagram(lang)) put({ k: "diagram", source: text });
      else if (isMathCode(lang)) put({ k: "formula", tex: text });
      else plain.push(...lines.slice(from, i + 1));
      continue;
    }
    const formula = startsFormula(line) ? formulaAt(at, i) : null, box = formula ? null : boxAt(at, i);
    if (formula) { put({ k: "formula", tex: formula.tex }); i = formula.to - 1; }
    else if (box) { put({ k: "box", box }); i = box.to - 1; }
    else plain.push(line.includes("$") ? line.replace(IN_LINE, (all, _code: string | undefined, tex: string | undefined) => (tex === undefined ? all : `\uFDD2${formulas.push(tex) - 1}\uFDD3`)) : line);
  }
  if (plain.some((l) => l.trim())) out.push({ k: "md", md: plain.join("\n") });
  return out;
}
