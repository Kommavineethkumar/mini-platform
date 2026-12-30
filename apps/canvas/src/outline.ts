// An outline as text, in and out of a mind map: one node a line, a child indented under its parent. Reading takes what
// people actually have on a clipboard: lines indented with spaces or tabs, bullets ("-", "*", "+", "•"), numbers ("1.",
// "1)"), task boxes, and headings (a heading holds the lines under it). Writing gives Markdown bullets two spaces deep.
// That reads back as the same tree when every label has text, and as nearly the same one otherwise, because reading
// is the looser side: a node with no text is a bullet with nothing after it, which reads as an empty line, so the node
// is dropped and what hung under it hangs from the node above; a label that opens with a task box loses the box; and
// a label comes back trimmed and on one line. Pure: no board, no clipboard.
import { MAX_LABEL, MAX_NODES, MAX_TREE_DEPTH, type TreeNode } from "./graph/types";
import { cutText } from "./textLayout";

export interface ReadOutline {
  tree: TreeNode;
  nodes: number;
  /** Lines with text that were not read: the outline had more nodes than a mind map holds. */
  left: number;
}

const HEADING = /^(#{1,6})\s+(.*)$/;
/** A bullet or a number, then the text. One with nothing after it is an empty line. */
const BULLET = /^(?:[-*+•]|\d+[.)])(?:\s+(.*))?$/;
const TASK = /^\[[ xX]\]\s+/;
const TAB_STOP = 4;

/** The tree an outline describes, or null when it has no line with text. More than one top line: the rest hang from the first. */
export function parseOutline(text: string): ReadOutline | null {
  let tree: TreeNode | null = null, nodes = 0, left = 0;
  const open: { indent: number; node: TreeNode }[] = [];
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    let indent = 0, at = 0;
    for (; at < raw.length && (raw[at] === " " || raw[at] === "\t"); at++) indent += raw[at] === "\t" ? TAB_STOP - (indent % TAB_STOP) : 1;
    let label = raw.slice(at).trim();
    const heading = HEADING.exec(label);
    // A heading is shallower than any line that is not one, and a deeper heading sits under a shallower one.
    if (heading) { indent = (heading[1] ?? "").length - 10; label = (heading[2] ?? "").trim(); }
    else { const bullet = BULLET.exec(label); if (bullet) label = (bullet[1] ?? "").replace(TASK, "").trim(); }
    if (!label) continue;
    if (nodes >= MAX_NODES) { left++; continue; }
    const node: TreeNode = { id: `n${++nodes}`, label: cutText(label, MAX_LABEL), children: [] };
    if (!tree) { tree = node; open.push({ indent: -Infinity, node }); continue; }
    // The first line is never closed (nothing is shallower than it), so there is always a node to hang this one from.
    while (open.length > 1 && ((open.at(-1)?.indent ?? -Infinity) >= indent || open.length >= MAX_TREE_DEPTH)) open.pop();
    (open.at(-1)?.node ?? tree).children.push(node);
    open.push({ indent, node });
  }
  return tree ? { tree, nodes, left } : null;
}

/** A tree as Markdown bullets, a level two spaces deep. A label's line breaks become spaces: a line is a node. An empty label is a bare bullet, which `parseOutline` skips. */
export function toOutline(tree: TreeNode): string {
  const out: string[] = [], stack: [TreeNode, number][] = [[tree, 0]];
  for (let top = stack.pop(); top; top = stack.pop()) {
    const [node, depth] = top;
    out.push(`${"  ".repeat(depth)}- ${node.label.replace(/\s*\n\s*/g, " ").trim()}`);
    for (const child of [...node.children].reverse()) stack.push([child, depth + 1]);
  }
  return `${out.join("\n")}\n`;
}
