// A ```mermaid block as a drawing. The simple charts people put in a note are drawn here, in a few KB; Mermaid itself is 2.6 MB,
// more than all of Notes. Any other kind, or one that can't be read, throws CannotDraw with a sentence saying why. Pure.
import { CannotDraw } from "../el";
import { drawChart, readFlow, readStates, rowsOf } from "./flow";
import { drawPie } from "./pie";
import { drawSequence } from "./sequence";
import type { Drawing } from "./shapes";

export type { Drawing } from "./shapes";
const OTHERS: Record<string, string> = { gantt: "a plan over time", classDiagram: "a class diagram", erDiagram: "a data model", journey: "a journey", gitGraph: "a history of branches", mindmap: "a mind map", timeline: "a timeline", quadrantChart: "a chart in four fields", xychart: "a chart with axes", sankey: "a chart of flows", kanban: "a board", block: "a block diagram", packet: "a packet diagram", architecture: "an architecture diagram", requirementDiagram: "a diagram of requirements", C4Context: "a system diagram", zenuml: "a sequence in another form", radar: "a radar chart", treemap: "a tree map" };
const LONGEST = 40_000;

function make(src: string): Drawing {
  if (src.length > LONGEST) throw new CannotDraw("Its text is too long to draw.");
  const rows = rowsOf(src.replace(/\r/g, "")), first = rows[0]?.s ?? "", word = /^[A-Za-z0-9]+/.exec(first)?.[0] ?? "";
  if (!first) throw new CannotDraw("There is nothing in it yet.");
  if (word === "graph" || word === "flowchart") return drawChart(readFlow(rows));
  if (word === "stateDiagram") return drawChart(readStates(rows));
  if (word === "sequenceDiagram") return drawSequence(rows);
  if (word === "pie") return drawPie(rows);
  const other = Object.hasOwn(OTHERS, word) ? OTHERS[word] : undefined;
  throw new CannotDraw(other ? `This is ${other}. Notes draws flow charts, state charts, messages in order and pie charts.` : "Its first line has to say what it is, like “flowchart TD”.");
}
const kept = new Map<string, Drawing | CannotDraw>();
export function drawDiagram(src: string): Drawing {
  let got = kept.get(src);
  if (!got) {
    try { got = make(src); } catch (e) { if (!(e instanceof CannotDraw)) throw e; got = e; }
    if (kept.size > 60) kept.clear();
    kept.set(src, got);
  }
  if (got instanceof CannotDraw) throw got;
  return got;
}
export const isDiagram = (lang: string | undefined): boolean => lang?.toLowerCase() === "mermaid";
