// A file as a board, whatever made it: what it is is told by what is in it, and only then by its name. Everything is read in the window from
// the file's own text, up to a size, and nothing in it is run or fetched.
import { FileRefusal, fileTitle } from "@mini/bring/text";
import { treeToBoard, type PlaceResult } from "../graphBoard";
import { mermaidKind } from "../graph/mermaid";
import { costWords, placeMermaid, readMermaid } from "../mermaidBoard";
import { buildTree, type Doc, type Shape, type ShapeId } from "../model";
import { parseOutline } from "../outline";
import { isBoardFile, readBoardFile } from "./boardFile";
import { isDrawio, readDrawio } from "./drawio";
import { isExcalidraw, readExcalidraw } from "./excalidraw";
import { amount, type ReadBoard } from "./making";
import { readStickies } from "./stickies";

/** The largest file that is read, and the longest text that is an outline. */
export const FILE_MAX = 50 * 1024 * 1024;
const OUTLINE_MAX = 500_000;
export const ACCEPT = ".miniboard,.excalidraw,.drawio,.dio,.xml,.svg,.csv,.tsv,.mmd,.mermaid,.md,.txt,.json";

const ends = (name: string, ...of: string[]): boolean => of.some((e) => name.toLowerCase().endsWith(`.${e}`));
/** The names a board, or something Canvas makes one of, usually has. For a drop on the board, before anything is read. */
export const looksLikeBoard = (name: string): boolean => ends(name, ...ACCEPT.split(",").map((e) => e.slice(1)));
/** A Mermaid diagram written in a Markdown file, or the text itself. */
const diagramIn = (text: string): string => /(?:^|\n) {0,3}```+ *mermaid[^\n]*\n([\s\S]*?)\n {0,3}```/.exec(text)?.[1] ?? text;

/** A diagram laid out by Canvas itself, on a board of its own. */
function laid(place: (at: { doc: Doc; tree: ReturnType<typeof buildTree>; parent: "root"; anchor: { x: number; y: number }; nextId: () => ShapeId }) => PlaceResult, what: string, notes: string[]): ReadBoard {
  const empty: Doc = new Map(), doc = new Map<ShapeId, Shape>();
  let n = 0;
  const r = place({ doc: empty, tree: buildTree(empty), parent: "root", anchor: { x: 0, y: 0 }, nextId: () => `c:${++n}` });
  if (!r.ok) throw new FileRefusal(r.message, r.reason === "full" ? "too-many" : "damaged");
  for (const op of r.ops) if (op.op === "create") doc.set(op.id, op.shape);
  return { what, title: null, doc, pictures: [], left: [], notes };
}

export async function readBoardText(name: string, text: string): Promise<ReadBoard> {
  const head = text.slice(0, 2000).replace(/^\ufeff/, "").trimStart();
  if (!head) throw new FileRefusal("This file is empty.", "damaged");
  if (head.startsWith("{")) {
    let v: unknown;
    try { v = JSON.parse(text.replace(/^\ufeff/, "")); } catch { throw new FileRefusal("This file is damaged, so it could not be opened.", "damaged"); }
    if (isBoardFile(v)) return readBoardFile(v);
    if (isExcalidraw(v)) return readExcalidraw(v);
    throw new FileRefusal("Canvas doesn’t know this kind of file. It reads boards from Canvas, Excalidraw and draw.io.", "packing");
  }
  if (head.startsWith("<")) {
    if (isDrawio(text)) return readDrawio(text);
    throw new FileRefusal("This file has no draw.io diagram in it.", "packing");
  }
  if (ends(name, "csv", "tsv")) return readStickies(text);
  const diagram = diagramIn(text);
  if (mermaidKind(diagram)) {
    const read = readMermaid(diagram);
    if (!read.ok) throw new FileRefusal(read.line > 0 ? `Line ${read.line} of the diagram: ${read.error}` : read.error, "damaged");
    return laid((at) => placeMermaid(read, at), read.kind === "mindmap" ? "Mermaid mind map" : "Mermaid flowchart", read.warnings.length ? [`${amount(read.warnings.length, "line was", "lines were")} not read.`] : [`It adds ${costWords(read.cost)}, laid out by Canvas.`]);
  }
  if (ends(name, "mmd", "mermaid")) throw new FileRefusal("Canvas reads Mermaid flowcharts and mind maps. This is another kind of diagram.", "packing");
  if (text.length > OUTLINE_MAX) throw new FileRefusal("This text is too long for a mind map.", "too-big");
  const outline = parseOutline(text);
  if (!outline) throw new FileRefusal("This file has no words in it.", "damaged");
  return laid((at) => treeToBoard(outline.tree, at), "Outline", ["Each line becomes a part of a mind map, under the line it is indented from.", ...(outline.left ? [`${amount(outline.left, "line is", "lines are")} past what a mind map holds, and left out.`] : [])]);
}

/** The name a new board gets: the one in the file, else the file's. */
export const boardTitle = (read: ReadBoard, file: string): string => fileTitle(read.title ?? file.replace(/^.*\//, "").replace(/(\.(drawio|excalidraw))?\.[a-z0-9]{1,12}$/i, ""), "Board");
