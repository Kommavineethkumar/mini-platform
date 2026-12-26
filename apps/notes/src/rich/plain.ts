// A note for a reader that knows headings, lists, quotes and tables and nothing of this folder: the organisation's pages and
// PowerPoint slides. A box becomes a quote with its name in bold, a formula ordinary letters, a diagram what it says. Pure.
import { underEach } from "../columns/model";
import { boxSays } from "./box";
import { drawDiagram, isDiagram } from "./diagram";
import { CannotDraw } from "./el";
import { FORMULA } from "./formula";
import { boxAt, formulaAt, isMathCode, startsFormula } from "./read";
import { saidOrWritten } from "./said";
import { readTex } from "./tex";

const FENCE = /^(\s*)(`{3,}|~{3,})(.*)$/;
const IN_LINE = new RegExp(`(\`+)[\\s\\S]*?\\1|\\]\\([^)\\s]+\\)|https?:\\/\\/\\S+|${FORMULA}`, "gu");
/** Letters a reader could take for marks are kept from being any. */
const calm = (s: string): string => s.replace(/[*_`[\]\\]/g, "\\$&");
const said = (tex: string): string => { const s = saidOrWritten(tex); return /[*_`]/.test(s) ? `\`${s.replace(/`/g, "‘")}\`` : s; };
const inLine = (line: string): string => (line.includes("$") ? line.replace(IN_LINE, (all, _code: string | undefined, tex: string | undefined) => (tex === undefined ? all : said(tex))) : line);

function rewrite(lines: readonly string[]): string[] {
  const out: string[] = [], at = (k: number) => lines[k];
  const clear = (rows: string[]) => { out.push(...((!out.length || out.at(-1)?.trim() === "") && !rows[0] ? rows.slice(1) : rows)); };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "", fence = FENCE.exec(line);
    if (fence) {
      const from = i, mark = fence[2] ?? "", body: string[] = [];
      while (++i < lines.length) { const m = FENCE.exec(lines[i] ?? ""); if (m?.[2]?.startsWith(mark) && !m[3]?.trim()) break; body.push(lines[i] ?? ""); }
      const lang = fence[3]?.trim().split(/\s+/)[0], text = body.join("\n");
      if (isMathCode(lang)) { clear(rowsOf(text)); continue; }
      if (isDiagram(lang)) {
        try { const d = drawDiagram(text); out.push(`**${d.kind}**`, "", ...d.says.map((s) => `- ${calm(s)}`)); continue; } catch (e) { if (!(e instanceof CannotDraw)) throw e; out.push(...lines.slice(from, i + 1), "", calm(`This diagram can’t be drawn. ${e.message}`)); continue; }
      }
      out.push(...lines.slice(from, i + 1));
      continue;
    }
    const formula = startsFormula(line) ? formulaAt(at, i) : null;
    if (formula) { clear(rowsOf(formula.tex)); i = formula.to - 1; continue; }
    const box = boxAt(at, i);
    // Columns have no place there: what is in them goes one under the other.
    if (box?.head.look === "columns") { clear(["", ...(box.head.title ? [`**${inLine(box.head.title)}**`, ""] : []), ...rewrite(underEach(box.body)), ""]); i = box.to - 1; continue; }
    if (box) {
      const says = inLine(boxSays(box.head)).replace(/\*\*/g, "");
      out.push(`> **${says}**`, ...(box.body.length ? [">"] : []), ...rewrite(box.body).map((l) => (l ? `> ${l}` : ">")));
      i = box.to - 1;
      continue;
    }
    // One empty line parts two blocks, whatever stood between them.
    if (line.trim() || out.at(-1)?.trim() !== "") out.push(inLine(line));
  }
  return out;
}
const rowsOf = (tex: string): string[] => {
  try { readTex(tex); return ["", said(tex), ""]; } catch (e) { if (!(e instanceof CannotDraw)) throw e; return ["```", ...tex.split("\n"), "```", "", calm(`This formula can’t be drawn. ${e.message}`), ""]; }
};

const RICH = /^\s{0,3}(?:>\s?)+\s*\[!|\$|^\s*(?:>\s?)*(?:`{3,}|~{3,})\s*(?:mermaid|math)\b/m;
export const hasRich = (text: string): boolean => RICH.test(text) && plainRich(text) !== text;
/** Whether it has a diagram or a formula: what a page in words loses something of. */
export const hasDrawn = (text: string): boolean => /\$|mermaid|math/.test(text) && rewrite(text.split("\n").filter((l) => !/\[!/.test(l))).join("\n") !== text.split("\n").filter((l) => !/\[!/.test(l)).join("\n");
export const plainRich = (text: string): string => (RICH.test(text) ? rewrite(text.split(/\r?\n/)).join("\n") : text);
