// Mermaid text to a neutral graph or tree and back: flowcharts (`graph` and
// `flowchart`) and mind maps. Hand-written scanners, linear in the source: text
// that arrives by paste or from a model can be anything, so a statement that does
// not parse becomes a warning and the rest is kept, and counts are capped.

import { isMoreKind } from "../moreShapes";
import {
  GRAPH_COLORS, MAX_EDGES, MAX_GROUPS, MAX_GROUP_DEPTH, MAX_ID, MAX_LABEL, MAX_NODES, MAX_TREE_DEPTH,
  type Arrowhead, type Direction, type Graph, type GraphColor, type GraphEdge, type GraphGroup, type GraphNode,
  type LineStyle, type NodeShape, type TreeNode,
} from "./types";

export const MAX_SOURCE = 200_000;
const MAX_WARNINGS = 50;

export interface MermaidWarning { line: number; message: string }
export type MermaidResult<T> =
  | { ok: true; value: T; warnings: MermaidWarning[] }
  | { ok: false; error: string; line: number };

/** Which diagram a text opens with, or null when it is neither kind read here. */
export function mermaidKind(src: string): "flowchart" | "mindmap" | null {
  if (typeof src !== "string" || src.length > MAX_SOURCE) return null;
  const head = openingLine(lines(src));
  if (!head) return null;
  if (/^mindmap\b/.test(head.text)) return "mindmap";
  return /^(graph|flowchart(-elk)?)(?![\w-])/.test(head.text) ? "flowchart" : null;
}

// ---------------------------------------------------------------- shared text

const lines = (src: string): string[] => joined(unfenced(src.replace(/^﻿/, "").split(/\r\n?|\n/)));

/** The lines without the ``` marks round them, when the text is one fenced block and nothing else: how a chat or a Markdown page hands a diagram over. */
function unfenced(ls: string[]): string[] {
  const at = ls.findIndex((l) => l.trim()), mark = at < 0 ? undefined : /^\s*(`{3,}|~{3,})\s*(?:mermaid\b[^`]*)?$/i.exec(ls[at])?.[1];
  if (!mark) return ls;
  const end = ls.findIndex((l, i) => i > at && l.trim().startsWith(mark));
  if (end >= 0 && ls.slice(end + 1).some((l) => l.trim())) return ls;
  return ls.map((l, i) => (i === at || (end >= 0 && i >= end) ? "" : l));
}

/** How many lines one quoted label may run over. */
const LABEL_LINES = 60;
/** A line that ends inside a quoted label: a quote opened as a label opens it, with no other after it. */
const OPEN_LABEL = /(?:[[({>|/\\]|label\s*:)\s*"[^"]*$/;
/** The line that ends it: its first quote, and what closes a label after that. */
const LABEL_ENDS = /^[^"]*"\s*[\])}|/\\,]/;

/** A quoted label may be written over several lines. Its lines are put on the one it starts on, and leave blank ones behind, so every line keeps its number. */
function joined(ls: string[]): string[] {
  let out = ls;
  for (let i = 0; i < out.length; i++) {
    let last = i;
    for (let tries = 0; tries < LABEL_LINES && out[i].includes('"') && !out[i].trimStart().startsWith("%%") && (out[i].split('"').length & 1) === 0 && OPEN_LABEL.test(out[i]); tries++) {
      let end = last + 1;
      while (end < out.length && end - i < LABEL_LINES && !out[end].includes('"')) end++;
      if (end >= out.length || !out[end].includes('"') || !LABEL_ENDS.test(out[end])) break;
      if (out === ls) out = [...ls];
      out[i] = [out[i], ...out.slice(last + 1, end + 1).map((l) => l.trim())].join("\n");
      for (let k = last + 1; k <= end; k++) out[k] = "";
      last = end;
    }
  }
  return out;
}

/** The first line that is not blank, a comment or front matter. */
function openingLine(ls: string[]): { index: number; text: string } | null {
  let i = 0;
  while (i < ls.length && !ls[i].trim()) i++;
  if (i < ls.length && ls[i].trim() === "---") {
    i++;
    while (i < ls.length && ls[i].trim() !== "---") i++;
    i++;
  }
  for (; i < ls.length; i++) {
    const t = ls[i].trim();
    if (t && !t.startsWith("%%")) return { index: i, text: t };
  }
  return null;
}

const ENTITIES: Record<string, string> = { quot: '"', amp: "&", lt: "<", gt: ">", nbsp: " ", apos: "'" };

/** A label as written to the text it shows: quotes off, `<br>` and entity codes read, control characters dropped. */
function decodeLabel(raw: string): string {
  let t = raw.trim();
  if (t.length >= 2 && t[0] === '"' && t[t.length - 1] === '"') t = t.slice(1, -1);
  if (t.length >= 2 && t[0] === "`" && t[t.length - 1] === "`") t = t.slice(1, -1);
  // A label may carry HTML that says how it looks. The words are kept and the look is not; a `<` that is to be read is written as a code.
  t = t.replace(/<br\s*\/?>|<\/?(?:b|i|u|s|em|strong|small|sub|sup|code|center|span|div|p|font)(?:\s[^<>]*)?>|[#&](\w+);/gi, (m, name: string | undefined) => {
    if (name === undefined) return /^<br/i.test(m) ? "\n" : "";
    if (/^\d+$/.test(name)) {
      const cp = Number(name);
      return m[0] === "#" && cp >= 32 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : m;
    }
    return ENTITIES[name.toLowerCase()] ?? m;
  });
  let out = "";
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c === 9) out += " "; // a pasted tab is a word separator, not a character to erase
    else if ((c >= 32 && c !== 127) || c === 10) out += t[i];
  }
  out = out.trim();
  if (out.length > MAX_LABEL) {
    out = out.slice(0, MAX_LABEL);
    const last = out.charCodeAt(out.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) out = out.slice(0, -1);
  }
  return out;
}

const ENCODE: Record<string, string> = {
  // style-ok: Mermaid entity codes, not colours
  "#": "#35;", '"': "#quot;", "<": "#lt;", ">": "#gt;", "&": "#amp;", "|": "#124;", "`": "#96;", "\n": "<br/>", "\r": "",
};
/** A label as a quoted Mermaid string that `decodeLabel` reads back to the same text. */
const quote = (text: string) => `"${text.replace(/[#"<>&|`\n\r]/g, (c) => ENCODE[c])}"`;

const DIRS: Record<string, Direction> = { TB: "TB", TD: "TB", BT: "BT", LR: "LR", RL: "RL" };

/** Raised inside a parse to stop it: a cap was passed. */
class Stop extends Error {}

// ---------------------------------------------------------------- flowchart

const ID_CHAR = /[A-Za-z0-9_\u0080-￿]/;
const WORD_CHAR = /[A-Za-z0-9_]/;
const SPACE = /\s/;

/** Openers longest first, each with the closers it accepts and the shape it hints. */
const BRACKETS: [string, string[], NodeShape][] = [
  ["(((", [")))"], "ellipse"],
  ["((", ["))"], "ellipse"],
  ["([", ["])"], "pill"],
  ["[(", [")]"], "cylinder"],
  ["[[", ["]]"], "subprocess"],
  ["[/", ["/]", "\\]"], "parallelogram"],
  ["[\\", ["\\]", "/]"], "parallelogram"],
  ["{{", ["}}"], "hexagon"],
  ["(", [")"], "rect"],
  ["[", ["]"], "rect"],
  ["{", ["}"], "diamond"],
  [">", ["]"], "rect"],
];

/** Shape names of the `id@{ shape: … }` form that have a hint here; the rest are boxes. */
const NAMED: Record<string, NodeShape> = {
  rect: "rect", rectangle: "rect", process: "rect", rounded: "rect", event: "rect",
  stadium: "pill", pill: "pill", terminal: "pill",
  diamond: "diamond", diam: "diamond", decision: "diamond", question: "diamond",
  hex: "hexagon", hexagon: "hexagon", prepare: "hexagon",
  cyl: "cylinder", cylinder: "cylinder", database: "cylinder", db: "cylinder",
  circle: "ellipse", circ: "ellipse", "dbl-circ": "ellipse", "double-circle": "ellipse", "sm-circ": "ellipse",
  tri: "triangle", triangle: "triangle", extract: "triangle", "lean-r": "parallelogram", "lean-right": "parallelogram", "in-out": "parallelogram", "lean-l": "parallelogram", "lean-left": "parallelogram", "out-in": "parallelogram",
  "trap-b": "trapezoid", trapezoid: "trapezoid", "trapezoid-bottom": "trapezoid", priority: "trapezoid", doc: "document", document: "document", delay: "delay", "half-rounded-rectangle": "delay",
  subproc: "subprocess", subprocess: "subprocess", subroutine: "subprocess", "fr-rect": "subprocess", "framed-rectangle": "subprocess", cloud: "cloud",
  "notch-rect": "sticky", card: "sticky", "notched-rectangle": "sticky",
};

const NAMED_COLORS: Record<string, string> = {
  // style-ok: CSS colour names as Mermaid text spells them, read as data and never drawn
  red: "#f00", green: "#080", blue: "#00f", yellow: "#ff0", orange: "#fa0", purple: "#808", pink: "#fcc",
  // style-ok: the same table, second row
  gray: "#888", grey: "#888", white: "#fff", black: "#000", lightblue: "#add8e6", lightgreen: "#90ee90",
};

/** The theme colour nearest a CSS colour by hue, or undefined when it is not one read here. */
function themeColor(css: string): GraphColor | undefined {
  let hex = NAMED_COLORS[css.toLowerCase()] ?? css;
  if (!/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(hex)) return undefined;
  hex = hex.slice(1);
  if (hex.length <= 4) hex = [...hex].map((c) => c + c).join("");
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const l = (max + min) / 2;
  if (d === 0 || d / (1 - Math.abs(2 * l - 1)) < 0.15) return "neutral";
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  if (h < 20 || h >= 330) return "danger";
  if (h < 70) return "progress";
  if (h < 170) return "ok";
  return h < 260 ? "accent" : "private";
}

/** The canonical fill written for each theme colour; `themeColor` reads each back to its name. */
const FILL_HEX: Record<GraphColor, string> = {
  // style-ok: written into Mermaid text for other tools to draw; the canvas draws theme tokens
  neutral: "#e5e5e5", accent: "#bfdbfe", ok: "#bbf7d0", progress: "#fde68a", danger: "#fecaca", private: "#e9d5ff",
};

/** Split a line at `;` outside quotes and brackets. */
function statements(line: string): string[] {
  if (!line.includes(";")) return [line];
  const out: string[] = [];
  let depth = 0, quoted = false, start = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (c === "[" || c === "(" || c === "{") depth++;
    else if (c === "]" || c === ")" || c === "}") depth = Math.max(0, depth - 1);
    else if (c === ";" && depth === 0) { out.push(line.slice(start, i)); start = i + 1; }
  }
  out.push(line.slice(start));
  return out;
}

interface EdgeOp { head: Arrowhead; tail: Arrowhead; line: LineStyle; label?: string; next: number }

const HEADS: Record<string, Arrowhead> = { ">": "arrow", o: "circle", x: "cross" };

/** Where to look for the end of a label written inside an edge from `i`: after its closing quote when it is a quoted one, which may hold dashes. */
function pastQuoted(s: string, i: number): number {
  let j = i;
  while (j < s.length && SPACE.test(s[j])) j++;
  const q = s[j] === '"' ? s.indexOf('"', j + 1) : -1;
  return q < 0 ? i : q + 1;
}

/** The name an edge may be given before it (`e1@-->`). It says nothing about the picture. */
const EDGE_NAME = /[\w-]+@(?=[-=~<]|[ox][-=])/y;

/**
 * An edge operator at `p`: an optional start mark (`<`, `o`, `x`), a body (`--`,
 * `==`, `-.-`, `~~~`, any length), an optional end mark, with the label either
 * inside the body (`-- text -->`) or after it between bars (`-->|text|`).
 */
function readEdge(s: string, p: number): EdgeOp | null {
  let i = p;
  let tail: Arrowhead = "none";
  const second = s[i + 1];
  if (s[i] === "<" && (second === "-" || second === "=")) { tail = "arrow"; i++; }
  else if ((s[i] === "o" || s[i] === "x") && (second === "-" || second === "=") && "-=.".includes(s[i + 2] ?? " ")) { tail = HEADS[s[i]]; i++; }

  let line: LineStyle = "solid";
  let inline: string | undefined;
  const c = s[i];
  if (c === "~") {
    let n = 0;
    while (s[i] === "~") { i++; n++; }
    if (n < 3) return null;
    line = "hidden";
  } else if (c === "-" && s[i + 1] === ".") {
    line = "dashed";
    i += 2;
    while (s[i] === ".") i++;
    if (s[i] !== "-") {
      const close = s.indexOf(".-", pastQuoted(s, i));
      if (close < 0) return null;
      inline = s.slice(i, close);
      i = close;
      while (s[i] === ".") i++;
    }
    i++;
    while (s[i] === "-") i++;
  } else if (c === "-" || c === "=") {
    if (c === "=") line = "thick";
    let n = 0;
    while (s[i] === c) { i++; n++; }
    if (n < 2) return null;
    const after = s[i];
    // Two marks then text: the label sits inside the body, up to the next run of marks.
    if (n === 2 && after !== undefined && !">ox|".includes(after)) {
      const close = s.indexOf(c + c, pastQuoted(s, i));
      if (close >= 0) {
        inline = s.slice(i, close);
        i = close;
        while (s[i] === c) i++;
      }
    }
  } else return null;

  let head: Arrowhead = "none";
  if (line !== "hidden" && s[i] !== undefined && s[i] in HEADS) { head = HEADS[s[i]]; i++; }

  let label = inline !== undefined ? decodeLabel(inline) : "";
  while (i < s.length && SPACE.test(s[i])) i++;
  if (s[i] === "|") {
    let j = i + 1;
    while (j < s.length && SPACE.test(s[j])) j++;
    let close: number;
    if (s[j] === '"') {
      const q = s.indexOf('"', j + 1);
      close = q < 0 ? -1 : s.indexOf("|", q + 1);
    } else close = s.indexOf("|", i + 1);
    if (close < 0) return null;
    label = decodeLabel(s.slice(i + 1, close));
    i = close + 1;
  }
  const op: EdgeOp = { head, tail, line, next: i };
  if (label) op.label = label;
  return op;
}

class FlowParser {
  direction: Direction | undefined;
  nodes = new Map<string, GraphNode>();
  edges: GraphEdge[] = [];
  groups = new Map<string, GraphGroup>();
  warnings: MermaidWarning[] = [];
  line = 0;
  private open: string[] = [];
  private classColor = new Map<string, GraphColor>();
  private classed: [string, string][] = [];
  private styled: [string, GraphColor][] = [];
  private auto = 0;
  private named = new Set<string>();

  warn(message: string) {
    if (this.warnings.length < MAX_WARNINGS) this.warnings.push({ line: this.line, message });
  }

  statement(raw: string) {
    const s = raw.trim();
    if (!s || s.startsWith("%%")) return;
    const word = /^[A-Za-z]+/.exec(s)?.[0] ?? "";
    const rest = s.slice(word.length);
    const own = rest === "" || SPACE.test(rest[0]);
    if (word === "subgraph" && own) return this.subgraph(rest.trim());
    if (word === "end" && rest === "") {
      if (!this.open.pop()) this.warn('"end" without a subgraph');
      return;
    }
    if (word === "direction" && own) {
      const d = DIRS[rest.trim().toUpperCase()];
      if (!d) return this.warn("unknown direction");
      const group = this.groups.get(this.open[this.open.length - 1]);
      if (group) group.direction = d; else this.direction = d;
      return;
    }
    if (word === "classDef" && own) {
      const m = /^\s+(\S+)\s+(.*)$/.exec(rest);
      const color = m && this.fill(m[2]);
      if (m && color) for (const name of m[1].split(",")) this.classColor.set(name, color);
      return;
    }
    if (word === "class" && own) {
      const m = /^\s+(\S+)\s+(\S+)$/.exec(rest);
      if (!m) return this.warn("class needs node ids and a class name");
      for (const id of m[1].split(",")) this.classed.push([id, m[2]]);
      return;
    }
    if (word === "style" && own) {
      const m = /^\s+(\S+)\s+(.*)$/.exec(rest);
      const color = m && this.fill(m[2]);
      if (m && color) this.styled.push([m[1], color]);
      return;
    }
    // Styling and interaction with no meaning on a canvas.
    const edge = /^([\w-]+)@\{/.exec(s)?.[1];
    if (edge !== undefined && this.named.has(edge)) return;
    if (own && ["linkStyle", "click", "accTitle", "accDescr", "title"].includes(word)) return;
    const error = this.chain(s);
    if (error) this.warn(error);
  }

  private fill(style: string): GraphColor | undefined {
    const m = /(?:^|[,;\s])fill\s*:\s*([^,;\s]+)/i.exec(style);
    return m ? themeColor(m[1]) : undefined;
  }

  private subgraph(rest: string) {
    let id: string, label: string;
    const titled = /^([^\s[]+)\s*\[(.*)\]$/s.exec(rest);
    if (titled) { id = titled[1]; label = decodeLabel(titled[2]); }
    else if (rest && !/[\s"]/.test(rest)) { id = rest; label = decodeLabel(rest); }
    else {
      do id = `subgraph${++this.auto}`; while (this.groups.has(id) || this.nodes.has(id));
      label = decodeLabel(rest);
    }
    const parent = this.open[this.open.length - 1];
    if (this.open.length >= MAX_GROUP_DEPTH) {
      // Deeper than a board nests frames: its content joins the innermost group kept.
      this.warn("subgraphs nest too deep; flattened");
      this.open.push(parent);
      return;
    }
    if (id.length > MAX_ID) { this.warn("subgraph id too long"); this.open.push(parent); return; }
    if (!this.groups.has(id)) {
      if (this.groups.size >= MAX_GROUPS) throw new Stop("too many subgraphs");
      const group: GraphGroup = { id, label };
      if (parent !== undefined) group.parent = parent;
      this.groups.set(id, group);
      // An id used as a node before the subgraph of that name opened was the subgraph all along.
      this.nodes.delete(id);
    }
    this.open.push(id);
  }

  /** `a & b --> c & d -- text --> e`: node lists joined by edge operators. */
  private chain(s: string): string | null {
    let i = 0;
    let from: string[] | null = null;
    let op: EdgeOp | null = null;
    const skip = () => { while (i < s.length && SPACE.test(s[i])) i++; };
    for (;;) {
      const here: string[] = [];
      for (;;) {
        skip();
        const node = this.node(s, i);
        if (typeof node === "string") return node;
        here.push(node.id);
        i = node.next;
        skip();
        if (s[i] !== "&") break;
        i++;
      }
      if (from && op) {
        for (const a of from) for (const b of here) {
          if (this.edges.length >= MAX_EDGES) throw new Stop("too many edges");
          const edge: GraphEdge = { from: a, to: b, head: op.head, tail: op.tail, line: op.line };
          if (op.label) edge.label = op.label;
          this.edges.push(edge);
        }
      }
      if (i >= s.length) return null;
      EDGE_NAME.lastIndex = i;
      const name = EDGE_NAME.exec(s)?.[0];
      if (name) { this.named.add(name.slice(0, -1)); i += name.length; }
      op = readEdge(s, i);
      if (!op) return `cannot read "${s.slice(i, i + 16)}"`;
      from = here;
      i = op.next;
    }
  }

  /** A node reference at `p`: an id, then an optional shape with its label, then an optional `:::class`. */
  private node(s: string, p: number): { id: string; next: number } | string {
    let i = p;
    while (i < s.length) {
      const c = s[i];
      if (ID_CHAR.test(c) && !SPACE.test(c)) i++;
      else if ((c === "-" || c === ".") && i > p && WORD_CHAR.test(s[i + 1] ?? "")) i++;
      else break;
    }
    if (i === p) return p >= s.length ? "an edge leads nowhere" : `expected a node at "${s.slice(p, p + 16)}"`;
    const id = s.slice(p, i);
    if (id.length > MAX_ID) return "node id too long";

    let shape: NodeShape | undefined;
    let label = "";
    if (s.startsWith("@{", i)) {
      let close = i + 2, quoted = false;
      for (; close < s.length; close++) {
        if (s[close] === '"') quoted = !quoted;
        else if (s[close] === "}" && !quoted) break;
      }
      if (close >= s.length) return `"${id}" has an unclosed @{`;
      const body = s.slice(i + 2, close);
      const text = /label\s*:\s*(?:"([^"]*)"|([^,]*))/.exec(body);
      shape = NAMED[/shape\s*:\s*([\w-]+)/.exec(body)?.[1] ?? "rect"] ?? "rect";
      label = text ? decodeLabel(text[1] ?? text[2] ?? "") : id;
      i = close + 1;
    } else {
      const bracket = BRACKETS.find(([open]) => s.startsWith(open, i));
      if (bracket) {
        const [open, closers, hint] = bracket;
        let j = i + open.length;
        while (j < s.length && SPACE.test(s[j])) j++;
        let end = -1, closer = "";
        if (s[j] === '"') {
          const q = s.indexOf('"', j + 1);
          let k = q + 1;
          while (q >= 0 && k < s.length && SPACE.test(s[k])) k++;
          closer = q < 0 ? "" : closers.find((c) => s.startsWith(c, k)) ?? "";
          if (closer) end = k;
        } else {
          for (const c of closers) {
            const at = s.indexOf(c, j);
            if (at >= 0 && (end < 0 || at < end)) { end = at; closer = c; }
          }
        }
        if (end < 0) return `"${id}" has an unclosed ${open}`;
        // One slant is a parallelogram; two that lean towards each other are a trapezoid.
        shape = (open === "[/" && closer === "\\]") || (open === "[\\" && closer === "/]") ? "trapezoid" : hint;
        label = decodeLabel(s.slice(i + open.length, end));
        i = end + closer.length;
      }
    }
    let cls: string | undefined;
    if (s.startsWith(":::", i)) {
      let j = i + 3;
      while (j < s.length && (WORD_CHAR.test(s[j]) || s[j] === "-")) j++;
      cls = s.slice(i + 3, j);
      i = j;
    }

    if (!this.groups.has(id)) {
      let node = this.nodes.get(id);
      if (!node) {
        if (this.nodes.size >= MAX_NODES) throw new Stop("too many nodes");
        node = { id, label: id, shape: "rect" };
        this.nodes.set(id, node);
      }
      const group = this.open[this.open.length - 1];
      if (node.group === undefined && group !== undefined) node.group = group;
      if (shape) { node.shape = shape; node.label = label; }
      if (cls) this.classed.push([id, cls]);
    }
    return { id, next: i };
  }

  finish(): Graph {
    if (this.open.length) this.warn("a subgraph is not closed");
    for (const [id, cls] of this.classed) {
      const node = this.nodes.get(id);
      if (!node) continue;
      if (cls === "sticky" || (isMoreKind(cls) && node.shape === "rect")) node.shape = cls;
      const color = this.classColor.get(cls) ?? GRAPH_COLORS.find((c) => c === cls);
      if (color) node.color = color;
    }
    for (const [id, color] of this.styled) {
      const node = this.nodes.get(id);
      if (node) node.color = color;
    }

    // An edge to a subgraph lands on the first node inside it: connectors join shapes.
    const first = new Map<string, string>();
    for (const node of this.nodes.values()) {
      for (let g = node.group; g !== undefined && !first.has(g); g = this.groups.get(g)?.parent) first.set(g, node.id);
    }
    const end = (id: string) => (this.groups.has(id) ? first.get(id) : id);
    const edges: GraphEdge[] = [];
    let dropped = 0;
    for (const e of this.edges) {
      const from = end(e.from), to = end(e.to);
      if (from === undefined || to === undefined) dropped++;
      else edges.push(from === e.from && to === e.to ? e : { ...e, from, to });
    }
    if (dropped) this.warn(`${dropped === 1 ? "1 connector" : `${dropped} connectors`} to an empty subgraph left out`);

    const graph: Graph = { nodes: [...this.nodes.values()], edges };
    if (this.direction) graph.direction = this.direction;
    if (this.groups.size) graph.groups = [...this.groups.values()];
    return graph;
  }
}

/**
 * Read a Mermaid flowchart. Fails only when the text is not a flowchart at all or
 * passes a cap (source length, nodes, edges, subgraphs); anything else odd is a
 * warning with its line and the statements around it still count.
 */
export function parseFlowchart(src: string): MermaidResult<Graph> {
  if (typeof src !== "string") return { ok: false, error: "not text", line: 0 };
  if (src.length > MAX_SOURCE) return { ok: false, error: "the text is too long", line: 0 };
  const ls = lines(src);
  const head = openingLine(ls);
  const m = head && /^(?:graph|flowchart(?:-elk)?)(?![\w-])\s*(TB|TD|BT|RL|LR)?(?![\w-])/i.exec(head.text);
  if (!head || !m) return { ok: false, error: "not a flowchart: expected it to start with graph or flowchart", line: head ? head.index + 1 : 0 };

  const p = new FlowParser();
  if (m[1]) p.direction = DIRS[m[1].toUpperCase()];
  try {
    for (let i = head.index; i < ls.length; i++) {
      p.line = i + 1;
      const text = i === head.index ? head.text.slice(m[0].length) : ls[i];
      if (text.trimStart().startsWith("%%")) continue;
      for (const s of statements(text)) p.statement(s);
    }
    p.line = ls.length;
    return { ok: true, value: p.finish(), warnings: p.warnings };
  } catch (e) {
    if (e instanceof Stop) return { ok: false, error: e.message, line: p.line };
    throw e;
  }
}

const SAFE_ID = /^[A-Za-z_][A-Za-z0-9_]*$/;
const RESERVED = new Set(["end", "subgraph", "graph", "flowchart", "direction", "class", "classDef", "style", "linkStyle", "click", "default"]);

/** The shapes Mermaid has only by name (`id@{ shape: … }`). */
const BY_NAME: Partial<Record<NodeShape, string>> = { triangle: "tri", document: "doc", delay: "delay" };
const SHAPE_TEXT: Partial<Record<NodeShape, [string, string]>> = {
  parallelogram: ["[/", "/]"], trapezoid: ["[/", "\\]"], subprocess: ["[[", "]]"],
  rect: ["[", "]"], pill: ["([", "])"], diamond: ["{", "}"], hexagon: ["{{", "}}"],
  cylinder: ["[(", ")]"], ellipse: ["((", "))"], sticky: ["[", "]"],
};
const TAIL: Record<Arrowhead, string> = { none: "", arrow: "<", circle: "o", cross: "x" };
const HEAD: Record<Arrowhead, string> = { none: "", arrow: ">", circle: "o", cross: "x" };

/**
 * Write a graph as a Mermaid flowchart that `parseFlowchart` reads back to the
 * same graph. Ids Mermaid cannot take are renamed n1, n2, …; a sticky is a box
 * of class `sticky`; colours are classes named after the theme colour. A hidden
 * edge keeps no arrowheads. An edge whose end is not a node is left out.
 */
export function serializeFlowchart(graph: Graph): string {
  const names = new Map<string, string>();
  const taken = new Set<string>();
  const groups = new Map<string, GraphGroup>();
  for (const g of graph.groups ?? []) if (!groups.has(g.id)) groups.set(g.id, g);
  const nodes = new Map<string, GraphNode>();
  for (const n of graph.nodes) if (!nodes.has(n.id) && !groups.has(n.id)) nodes.set(n.id, n);
  for (const id of [...groups.keys(), ...nodes.keys()]) if (SAFE_ID.test(id) && !RESERVED.has(id)) { names.set(id, id); taken.add(id); }
  let auto = 0;
  for (const id of [...groups.keys(), ...nodes.keys()]) {
    if (names.has(id)) continue;
    let name: string;
    do name = `n${++auto}`; while (taken.has(name));
    names.set(id, name);
    taken.add(name);
  }

  // A group whose parent chain loops or leaves the graph sits at the top level.
  const parentOf = (g: GraphGroup): string | undefined => {
    let steps = 0;
    for (let p = g.parent; p !== undefined; p = groups.get(p)?.parent) {
      if (!groups.has(p) || p === g.id || ++steps > groups.size) return undefined;
    }
    return g.parent;
  };
  const inside = new Map<string | undefined, { nodes: GraphNode[]; groups: GraphGroup[] }>();
  const scope = (id: string | undefined) => {
    const had = inside.get(id);
    if (had) return had;
    const s = { nodes: [], groups: [] };
    inside.set(id, s);
    return s;
  };
  for (const g of groups.values()) scope(parentOf(g)).groups.push(g);
  for (const n of nodes.values()) scope(n.group !== undefined && groups.has(n.group) ? n.group : undefined).nodes.push(n);

  const out = [`flowchart ${graph.direction ?? "TB"}`];
  const written: GraphNode[] = [];
  const write = (id: string | undefined, indent: string) => {
    const s = inside.get(id);
    if (!s) return;
    for (const n of s.nodes) {
      written.push(n);
      const named = BY_NAME[n.shape];
      if (named) { out.push(`${indent}${names.get(n.id)}@{ shape: ${named}, label: ${quote(n.label || " ")} }`); continue; }
      // A shape Mermaid does not have (a star, a block arrow) is a box of a class named after it, as a sticky note is.
      const plain = !SHAPE_TEXT[n.shape] || n.shape === "sticky", [open, close] = SHAPE_TEXT[n.shape] ?? ["[", "]"];
      out.push(`${indent}${names.get(n.id)}${open}${quote(n.label || " ")}${close}${plain ? `:::${n.shape}` : ""}`);
    }
    for (const g of s.groups) {
      out.push(`${indent}subgraph ${names.get(g.id)}[${quote(g.label || " ")}]`);
      if (g.direction) out.push(`${indent}  direction ${g.direction}`);
      write(g.id, `${indent}  `);
      out.push(`${indent}end`);
    }
  };
  write(undefined, "  ");

  for (const e of graph.edges) {
    if (!nodes.has(e.from) || !nodes.has(e.to)) continue;
    const head = HEAD[e.head ?? "arrow"] ?? ">", tail = TAIL[e.tail ?? "none"] ?? "";
    const line = e.line ?? "solid";
    const op = line === "hidden" ? "~~~" : line === "dashed" ? `${tail}-.-${head}` : line === "thick" ? `${tail}==${head || "="}` : `${tail}--${head || "-"}`;
    out.push(`  ${names.get(e.from)} ${op}${e.label ? `|${quote(e.label)}|` : ""} ${names.get(e.to)}`);
  }

  for (const color of GRAPH_COLORS) {
    const ids = written.filter((n) => n.color === color).map((n) => names.get(n.id));
    if (!ids.length) continue;
    out.push(`  classDef ${color} fill:${FILL_HEX[color]}`);
    for (let i = 0; i < ids.length; i += 50) out.push(`  class ${ids.slice(i, i + 50).join(",")} ${color}`);
  }
  return `${out.join("\n")}\n`;
}

// ---------------------------------------------------------------- mind map

/** Mind map outlines: opener, closer, shape hint. Longest opener first. */
const MIND_SHAPES: [string, string, NodeShape][] = [
  ["((", "))", "ellipse"],
  ["{{", "}}", "hexagon"],
  ["))", "((", "sticky"],
  ["[", "]", "rect"],
  ["(", ")", "pill"],
  [")", "(", "cloud"],
];

/**
 * Read a Mermaid mind map: one node a line, nested by indentation. Ids are given
 * afresh (m1, m2, … in order), since a mind map's own ids are optional. Icons are
 * skipped; a `:::class` line sets the colour of the node above it when one of its
 * names is a theme colour, and any other class is skipped. A second top-level line hangs from the root.
 */
/** The warning for a first-level line after the first: a mind map has one root, so the parser hangs it from that. */
export const SECOND_ROOT = "a second root; hung from the first";

export function parseMindmap(src: string): MermaidResult<TreeNode> {
  if (typeof src !== "string") return { ok: false, error: "not text", line: 0 };
  if (src.length > MAX_SOURCE) return { ok: false, error: "the text is too long", line: 0 };
  const ls = lines(src);
  const head = openingLine(ls);
  if (!head || !/^mindmap\s*$/.test(head.text)) return { ok: false, error: "not a mind map: expected it to start with mindmap", line: head ? head.index + 1 : 0 };

  const warnings: MermaidWarning[] = [];
  const warn = (line: number, message: string) => { if (warnings.length < MAX_WARNINGS) warnings.push({ line, message }); };
  const path: { indent: number; node: TreeNode }[] = [];
  let count = 0;
  let last: TreeNode | undefined;
  for (let i = head.index + 1; i < ls.length; i++) {
    const raw = ls[i];
    const text = raw.trim();
    if (!text || text.startsWith("%%")) continue;
    if (text.startsWith(":::")) {
      // A class line decorates the node above it; the first name that is a theme colour is its colour.
      const color = text.slice(3).split(/\s+/).find((c): c is GraphColor => (GRAPH_COLORS as readonly string[]).includes(c));
      if (last && color) last.color = color;
      continue;
    }
    if (text.startsWith("::")) continue;
    let indent = 0;
    while (indent < raw.length && SPACE.test(raw[indent])) indent++;

    let label = text;
    let shape: NodeShape | undefined;
    for (const [open, close, hint] of MIND_SHAPES) {
      const at = text.indexOf(open);
      if (at < 0 || !text.endsWith(close) || at + open.length > text.length - close.length) continue;
      if (at > 0 && !/^[\w-]+$/.test(text.slice(0, at))) continue;
      label = text.slice(at + open.length, text.length - close.length);
      shape = hint;
      break;
    }
    if (++count > MAX_NODES) return { ok: false, error: "too many nodes", line: i + 1 };
    const node: TreeNode = { id: `m${count}`, label: decodeLabel(label), children: [] };
    if (shape) node.shape = shape;
    last = node;

    if (!path.length) { path.push({ indent, node }); continue; }
    while (path.length > 1 && path[path.length - 1].indent >= indent) path.pop();
    if (path.length === 1 && indent <= path[0].indent) warn(i + 1, SECOND_ROOT);
    if (path.length >= MAX_TREE_DEPTH) {
      warn(i + 1, "nested too deep; flattened");
      path[path.length - 2].node.children.push(node);
      continue;
    }
    path[path.length - 1].node.children.push(node);
    path.push({ indent, node });
  }
  if (!path.length) return { ok: false, error: "the mind map has no root", line: head.index + 1 };
  return { ok: true, value: path[0].node, warnings };
}

const MIND_TEXT: Partial<Record<NodeShape, [string, string]>> = {
  rect: ["[", "]"], pill: ["(", ")"], ellipse: ["((", "))"], hexagon: ["{{", "}}"], sticky: ["))", "(("], cloud: [")", "("],
};
const PLAIN = /^[\p{L}\p{N}][\p{L}\p{N} .,'!?-]*$/u;

/**
 * Write a tree as a Mermaid mind map. A colour is a `:::name` line under its node, the theme colour's own name: the
 * format has no `classDef`, so a renderer that does not know the class draws the node as it would without it, and
 * `parseMindmap` reads the name back. Ids, sizes, sides and collapse are not part of the format and are dropped, and
 * so are the outlines a mind map there does not have, such as a diamond's (written as a box): `mindmapLosses` counts all of it. A node with no
 * shape whose label needs quoting becomes a box too.
 */
export function serializeMindmap(tree: TreeNode): string {
  const out = ["mindmap"];
  const stack: [TreeNode, number][] = [[tree, 1]];
  for (let top = stack.pop(); top; top = stack.pop()) {
    const [n, depth] = top;
    const pad = "  ".repeat(depth);
    const shape = n.shape && !MIND_TEXT[n.shape] ? "rect" : n.shape;
    const plain = !shape && PLAIN.test(n.label) && n.label === n.label.trim();
    const [open, close] = MIND_TEXT[shape ?? "rect"] ?? ["[", "]"];
    out.push(plain ? pad + n.label : `${pad}${open}${quote(n.label || " ")}${close}`);
    if (n.color && (GRAPH_COLORS as readonly string[]).includes(n.color)) out.push(`${pad}:::${n.color}`);
    for (let i = n.children.length - 1; i >= 0; i--) stack.push([n.children[i], depth + 1]);
  }
  return `${out.join("\n")}\n`;
}

/** What `serializeMindmap` leaves out of a tree, each a count of nodes. */
export interface MindmapLosses {
  /** A diamond, a star or another outline of ours, written as a box. */
  shapes: number;
  /** Nodes with a size of their own. */
  sizes: number;
  /** Collapsed nodes: their children are written, the fold is not. */
  folded: number;
  /** Nodes placed on a side of the root. */
  sides: number;
}

export function mindmapLosses(tree: TreeNode): MindmapLosses {
  const l: MindmapLosses = { shapes: 0, sizes: 0, folded: 0, sides: 0 };
  const stack = [tree];
  for (let n = stack.pop(); n; n = stack.pop()) {
    if (n.shape && !MIND_TEXT[n.shape]) l.shapes++;
    if (n.size) l.sizes++;
    if (n.collapsed) l.folded++;
    if (n.side) l.sides++;
    stack.push(...n.children);
  }
  return l;
}

/** The words for `mindmapLosses` ("2 sizes not kept, 1 folded branch not kept"), or "" when nothing was lost. */
export function mindmapLossWords(l: MindmapLosses): string {
  const n = (count: number, one: string, many: string) => (count ? [`${count} ${count === 1 ? one : many}`] : []);
  return [
    ...n(l.shapes, "shape written as a box", "shapes written as boxes"),
    ...n(l.sizes, "size not kept", "sizes not kept"),
    ...n(l.folded, "folded branch not kept", "folded branches not kept"),
    ...n(l.sides, "branch side not kept", "branch sides not kept"),
  ].join(", ");
}
