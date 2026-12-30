import { describe, expect, it } from "vitest";
import { MAX_SOURCE, mermaidKind, parseFlowchart, parseMindmap, serializeFlowchart, serializeMindmap } from "../../src/graph/mermaid";
import { MAX_GROUP_DEPTH, MAX_LABEL, MAX_NODES, MAX_TREE_DEPTH, validGraph, validTree, walkTree, type Graph, type GraphEdge, type TreeNode } from "../../src/graph/types";
import { must, randomGraph, randomTree, rng } from "./gen";

function flow(src: string): Graph & { warnings: string[] } {
  const r = parseFlowchart(src);
  if (!r.ok) throw new Error(`line ${r.line}: ${r.error}`);
  return { ...r.value, warnings: r.warnings.map((w) => `${w.line}: ${w.message}`) };
}
const node = (g: Graph, id: string) => g.nodes.find((n) => n.id === id);
const edge = (src: string): GraphEdge => flow(`graph TD\n${src}`).edges[0];

describe("flowchart header", () => {
  it("reads graph and flowchart with each direction", () => {
    expect(flow("graph TD\nA").direction).toBe("TB");
    expect(flow("flowchart TB\nA").direction).toBe("TB");
    expect(flow("flowchart BT\nA").direction).toBe("BT");
    expect(flow("graph LR\nA").direction).toBe("LR");
    expect(flow("graph RL;A").direction).toBe("RL");
    expect(flow("flowchart\nA").direction).toBeUndefined();
    expect(flow("flowchart-elk LR\nA").direction).toBe("LR");
  });

  it("skips blank lines, comments, a BOM and front matter before it", () => {
    const g = flow("﻿---\ntitle: Plan\n---\n\n%% a note\n%%{init: {'theme':'dark'}}%%\ngraph LR\n  A --> B %% not a comment marker\n%% gone\n");
    expect(g.direction).toBe("LR");
    expect(g.nodes.map((n) => n.id)).toContain("A");
  });

  it("refuses what is not a flowchart, naming the line", () => {
    expect(parseFlowchart("sequenceDiagram\nA->>B: hi")).toEqual({ ok: false, error: expect.stringContaining("not a flowchart"), line: 1 });
    expect(parseFlowchart("\n\ngraphics TD").ok).toBe(false);
    expect(parseFlowchart("").ok).toBe(false);
    expect(parseFlowchart(42 as unknown as string).ok).toBe(false);
  });

  it("reads a diagram copied with the code marks round it, and leaves a page of text that holds one alone", () => {
    expect(flow("```mermaid\ngraph LR\nA --> B\n```\n").edges).toHaveLength(1);
    expect(flow("\n~~~\ngraph LR\nA --> B\n~~~").edges).toHaveLength(1);
    expect(mermaidKind("```mermaid\nflowchart LR\nA --> B")).toBe("flowchart");
    expect(mermaidKind("```mermaid\nflowchart LR\nA --> B\n```\nThat is the plan.")).toBeNull();
    expect(mermaidKind("```js\ngraph LR\n```")).toBeNull();
  });

  it("tells the two kinds apart", () => {
    expect(mermaidKind("graph TD\nA")).toBe("flowchart");
    expect(mermaidKind("%% x\nflowchart LR")).toBe("flowchart");
    expect(mermaidKind("mindmap\n  root")).toBe("mindmap");
    expect(mermaidKind("pie\n")).toBeNull();
    expect(mermaidKind("")).toBeNull();
  });
});

describe("flowchart nodes", () => {
  it("maps each bracket form to a shape hint", () => {
    const g = flow(`graph TD
      a[Box]
      b(Round)
      c([Stadium])
      d[[Subroutine]]
      e[(Database)]
      f((Circle))
      g{Decision}
      h{{Hexagon}}
      i[/Lean right/]
      j[\\Lean left\\]
      k[/Trapezoid\\]
      l(((Double)))
      m>Flag]
      n`);
    expect(Object.fromEntries(g.nodes.map((n) => [n.id, n.shape]))).toEqual({
      a: "rect", b: "rect", c: "pill", d: "subprocess", e: "cylinder", f: "ellipse", g: "diamond", h: "hexagon",
      i: "parallelogram", j: "parallelogram", k: "trapezoid", l: "ellipse", m: "rect", n: "rect",
    });
    expect(g.nodes.map((n) => n.label)).toEqual(["Box", "Round", "Stadium", "Subroutine", "Database", "Circle", "Decision", "Hexagon", "Lean right", "Lean left", "Trapezoid", "Double", "Flag", "n"]);
    expect(g.warnings).toEqual([]);
  });

  it("reads the named-shape form", () => {
    const g = flow('graph TD\nA@{ shape: diamond, label: "Go, or no?" } --> B@{ shape: cyl }\nC@{ shape: unheard-of, label: Plain }');
    expect(node(g, "A")).toEqual({ id: "A", label: "Go, or no?", shape: "diamond" });
    expect(node(g, "B")).toEqual({ id: "B", label: "B", shape: "cylinder" });
    expect(node(g, "C")).toEqual({ id: "C", label: "Plain", shape: "rect" });
  });

  it("keeps tab-separated words readable when teammates share Mermaid labels", () => {
    const flowchart = parseFlowchart('flowchart TD\n  a["Review\tOwner"] -->|Next\tstep| b[Done]');
    const map = parseMindmap('mindmap\n  root["Review\tOwner"]\n    child["Next\tstep"]');
    expect(flowchart).toMatchObject({ ok: true, value: { nodes: [{ label: "Review Owner" }, { label: "Done" }], edges: [{ label: "Next step" }] } });
    expect(map).toMatchObject({ ok: true, value: { label: "Review Owner", children: [{ label: "Next step" }] } });
  });

  it("reads quoted labels, line breaks, entity codes and markdown strings", () => {
    const g = flow('graph TD\nA["has (brackets) ] and; semicolons"]\nB[one<br>two<br/>three<BR />four]\nC["#quot;hi#quot; #35;1 &amp; #9731;"]\nD["`**bold** text`"]\nE[  padded  ]');
    expect(must(node(g, "A")).label).toBe("has (brackets) ] and; semicolons");
    expect(must(node(g, "B")).label).toBe("one\ntwo\nthree\nfour");
    expect(must(node(g, "C")).label).toBe('"hi" #1 & ☃');
    expect(must(node(g, "D")).label).toBe("**bold** text");
    expect(must(node(g, "E")).label).toBe("padded");
  });

  it("reads a quoted label written over several lines, and names later lines by their own number", () => {
    const g = flow('graph TD\nA["First line\n  second line"] --> B{"`Is it\n\nready?`"}\nB --> C\n?\nsubgraph s ["Two\nlines"]\nD\nend');
    expect(g.nodes.map((n) => n.label)).toEqual(["First line\nsecond line", "Is it\n\nready?", "C", "D"]);
    expect(g.edges.map((e) => `${e.from}>${e.to}`)).toEqual(["A>B", "B>C"]);
    expect(must(g.groups?.[0]).label).toBe("Two\nlines");
    expect(g.warnings.map((w) => w.split(":")[0])).toEqual(["7"]);
  });

  it("does not take a stray quote for a label that goes on", () => {
    const g = flow('graph TD\nA[5" pipe] --> B\nB --> C["open\nC --> D["shut"]');
    expect(must(node(g, "A")).label).toBe('5" pipe');
    expect(must(node(g, "D")).label).toBe("shut");
  });

  it("keeps the words of a label and not the HTML that styles them", () => {
    const g = flow('graph TD\nA[<b>Order</b> <i>now</i><br>today] --> B["a #lt;b#gt; tag, 1 < 2 > 0"]\nC["<span style=\'color:red\'>Late</span>"]');
    expect(g.nodes.map((n) => n.label)).toEqual(["Order now\ntoday", "a <b> tag, 1 < 2 > 0", "Late"]);
  });

  it("keeps the first shape a node was given until another is given", () => {
    const g = flow("graph TD\nA{First} --> B\nA --> C\nB[Later]");
    expect(node(g, "A")).toMatchObject({ shape: "diamond", label: "First" });
    expect(node(g, "B")).toMatchObject({ shape: "rect", label: "Later" });
    expect(g.nodes.map((n) => n.id)).toEqual(["A", "B", "C"]);
  });

  it("takes ids with unicode, dashes and dots", () => {
    const g = flow("graph TD\nnode-1 --> node.2\nétape --> 手順\nnode-1-->手順");
    expect(g.nodes.map((n) => n.id)).toEqual(["node-1", "node.2", "étape", "手順"]);
    expect(g.edges).toHaveLength(3);
  });
});

describe("flowchart edges", () => {
  it("reads each line style and arrowhead", () => {
    const ops: Record<string, [GraphEdge["line"], GraphEdge["tail"], GraphEdge["head"]]> = {
      "-->": ["solid", "none", "arrow"], "---": ["solid", "none", "none"], "--o": ["solid", "none", "circle"], "--x": ["solid", "none", "cross"],
      "<-->": ["solid", "arrow", "arrow"], "o--o": ["solid", "circle", "circle"], "x--x": ["solid", "cross", "cross"],
      "-.->": ["dashed", "none", "arrow"], "-.-": ["dashed", "none", "none"], "<-.->": ["dashed", "arrow", "arrow"], "-..->": ["dashed", "none", "arrow"],
      "==>": ["thick", "none", "arrow"], "===": ["thick", "none", "none"], "<==>": ["thick", "arrow", "arrow"], "==x": ["thick", "none", "cross"],
      "~~~": ["hidden", "none", "none"], "----->": ["solid", "none", "arrow"], "=====": ["thick", "none", "none"], "<---": ["solid", "arrow", "none"],
    };
    for (const [op, [line, tail, head]] of Object.entries(ops)) {
      expect(edge(`A ${op} B`), op).toEqual({ from: "A", to: "B", line, tail, head });
      if (!/^[ox]/.test(op) && !/[ox]$/.test(op)) expect(edge(`A${op}B`), `tight ${op}`).toEqual({ from: "A", to: "B", line, tail, head });
    }
  });

  it("reads a label between bars or inside the line", () => {
    expect(edge("A -->|yes| B")).toMatchObject({ label: "yes", head: "arrow" });
    expect(edge("A-->|  two words  |B").label).toBe("two words");
    expect(edge('A -->|"a | bar"| B').label).toBe("a | bar");
    expect(edge("A -- yes --> B")).toMatchObject({ label: "yes", line: "solid", head: "arrow" });
    expect(edge("A --yes--- B")).toMatchObject({ label: "yes", head: "none" });
    expect(edge("A -. maybe .-> B")).toMatchObject({ label: "maybe", line: "dashed", head: "arrow" });
    expect(edge("A == surely ==> B")).toMatchObject({ label: "surely", line: "thick", head: "arrow" });
    expect(edge("A -- no --x B")).toMatchObject({ label: "no", head: "cross" });
    expect(edge("A --> B").label).toBeUndefined();
  });

  it("reads a quoted label inside the line that holds dashes itself", () => {
    expect(edge('A -- "9 -- 5" --> B')).toMatchObject({ label: "9 -- 5", from: "A", to: "B", head: "arrow" });
    expect(edge('A -. "v1.-v2" .-> B')).toMatchObject({ label: "v1.-v2", to: "B", line: "dashed" });
  });

  it("reads an edge that has a name, and draws nothing for what is said about it", () => {
    const g = flow("graph TD\nA e1@--> B\nB e2@== yes ==> C\ne1@{ animate: true }\nD@{ shape: diam }");
    expect(g.nodes.map((n) => n.id)).toEqual(["A", "B", "C", "D"]);
    expect(g.edges).toMatchObject([{ from: "A", to: "B" }, { from: "B", to: "C", label: "yes", line: "thick" }]);
    expect(g.warnings).toEqual([]);
  });

  it("chains, and fans out with &", () => {
    const g = flow("graph TD\nA --> B -->|then| C --- D\nP & Q --> R & S");
    expect(g.edges.map((e) => `${e.from}>${e.to}`)).toEqual(["A>B", "B>C", "C>D", "P>R", "P>S", "Q>R", "Q>S"]);
    expect(g.edges[1].label).toBe("then");
    expect(g.edges[2].head).toBe("none");
  });

  it("splits statements at semicolons outside labels", () => {
    const g = flow('graph TD; A[one; two] --> B; B --> C["x;y"];\nC --> A;');
    expect(g.edges).toHaveLength(3);
    expect(must(node(g, "A")).label).toBe("one; two");
    expect(must(node(g, "C")).label).toBe("x;y");
    expect(g.warnings).toEqual([]);
  });

  it("keeps self-loops and parallel edges", () => {
    const g = flow("graph TD\nA --> A\nA --> B\nA --> B");
    expect(g.edges.map((e) => e.from + e.to)).toEqual(["AA", "AB", "AB"]);
  });
});

describe("flowchart subgraphs", () => {
  it("reads ids, titles, nesting and directions", () => {
    const g = flow(`flowchart TB
      subgraph one [First stage]
        direction LR
        a --> b
        subgraph inner
          c
        end
      end
      subgraph Second stage
        d
      end
      subgraph "Quoted title"
      end
      a --> d
      e`);
    expect(g.groups).toEqual([
      { id: "one", label: "First stage", direction: "LR" },
      { id: "inner", label: "inner", parent: "one" },
      { id: "subgraph1", label: "Second stage" },
      { id: "subgraph2", label: "Quoted title" },
    ]);
    expect(Object.fromEntries(g.nodes.map((n) => [n.id, n.group]))).toEqual({ a: "one", b: "one", c: "inner", d: "subgraph1", e: undefined });
    expect(g.direction).toBe("TB");
    expect(validGraph(g)).toBeNull();
  });

  it("puts a node in the subgraph that first claims it", () => {
    const g = flow("graph TD\na --> b\nsubgraph s\n b\nend\nsubgraph t\n b --> c\nend");
    expect(must(node(g, "a")).group).toBeUndefined();
    expect(must(node(g, "b")).group).toBe("s");
    expect(must(node(g, "c")).group).toBe("t");
  });

  it("lands an edge to a subgraph on its first node, wherever the subgraph is declared", () => {
    const g = flow("graph TD\nstart --> s\nsubgraph s\n subgraph deep\n  x\n end\n y\nend\ns --> done\nstart --> hollow\nsubgraph hollow\nend");
    expect(g.nodes.map((n) => n.id)).toEqual(["start", "x", "y", "done"]);
    expect(g.edges.map((e) => `${e.from}>${e.to}`)).toEqual(["start>x", "x>done"]);
    expect(g.warnings).toEqual([expect.stringContaining("empty subgraph")]);
    expect(validGraph(g)).toBeNull();
  });

  it("warns about an unclosed subgraph and a stray end, and carries on", () => {
    const g = flow("graph TD\nend\nsubgraph s\na --> b");
    expect(g.warnings).toEqual([expect.stringContaining("without a subgraph"), expect.stringContaining("not closed")]);
    expect(must(node(g, "a")).group).toBe("s");
  });

  it("flattens nesting deeper than a board allows", () => {
    const depth = 40;
    const g = flow(`graph TD\n${Array.from({ length: depth }, (_, i) => `subgraph s${i}`).join("\n")}\nleaf\n${"end\n".repeat(depth)}after`);
    expect(g.groups).toHaveLength(MAX_GROUP_DEPTH);
    expect(must(node(g, "leaf")).group).toBe(`s${MAX_GROUP_DEPTH - 1}`);
    expect(must(node(g, "after")).group).toBeUndefined();
    expect(validGraph(g)).toBeNull();
  });
});

describe("flowchart styling", () => {
  it("turns fills into theme colours and skips the rest", () => {
    const g = flow(`graph TD
      A:::warn --> B --> C --> D:::sticky --> E:::accent
      classDef warn fill:#f96,stroke:#333,stroke-width:4px
      classDef calm,cool fill:#bbf
      class B,C calm
      style C fill:#0a0,color:#fff
      style E stroke:#f00
      linkStyle 0 stroke:#ff3
      click A callback "Tooltip"
      classDef default fill:#fff`);
    expect(must(node(g, "A")).color).toBe("progress");
    expect(must(node(g, "B")).color).toBe("accent");
    expect(must(node(g, "C")).color).toBe("ok");
    expect(node(g, "D")).toMatchObject({ shape: "sticky" });
    expect(must(node(g, "D")).color).toBeUndefined();
    expect(must(node(g, "E")).color).toBe("accent");
    expect(g.warnings).toEqual([]);
    expect(g.nodes).toHaveLength(5);
  });

  it("reads red, grey, purple and named colours", () => {
    const g = flow("graph TD\nA\nB\nC\nD\nE\nstyle A fill:#fee2e2\nstyle B fill:#eeeeee\nstyle C fill:#e9d5ff\nstyle D fill:orange\nstyle E fill:url(x)");
    expect(g.nodes.map((n) => n.color)).toEqual(["danger", "neutral", "private", "progress", undefined]);
  });
});

describe("malformed and hostile flowcharts", () => {
  it("turns a bad statement into a warning with its line and keeps the rest", () => {
    const g = flow("graph TD\nA --> B\nC[unclosed --> D\nE -->\n--> F\nG ??? H\nY --> Z");
    expect(g.edges.map((e) => e.from + e.to)).toEqual(["AB", "YZ"]);
    expect(g.warnings.map((w) => w.split(":")[0])).toEqual(["3", "4", "5", "6"]);
  });

  it("never throws on noise", () => {
    const r = rng(7);
    const bits = ["A", "B1", "-->", "---", "-.->", "==>", "--", "==", "-.", "|", "[", "]", "(", ")", "{", "}", '"', "&", ";", "\n", " ", "subgraph", "end", ":::", "@{", "<", "o", "x", "~~~", "%%", "#", "💥", "\u0000", "\t", "class", "style", "direction LR"];
    for (let i = 0; i < 400; i++) {
      let src = "graph TD\n";
      for (let k = r.int(60); k > 0; k--) src += r.pick(bits);
      const out = parseFlowchart(src);
      if (out.ok) expect(validGraph(out.value), src).toBeNull();
    }
  });

  it("reads a very long line in linear time", () => {
    const label = "word ".repeat(20_000);
    const g = flow(`graph TD\nA[${label}] --> B\nC -- ${"x".repeat(30_000)}\nD --${"-".repeat(30_000)}> E`);
    expect(must(node(g, "A")).label).toHaveLength(MAX_LABEL);
    expect(g.edges.map((e) => e.from + e.to)).toEqual(["AB", "DE"]);
  });

  it("stops at the caps instead of building a huge graph", () => {
    const many = Array.from({ length: MAX_NODES + 1 }, (_, i) => `n${i}`).join("\n");
    expect(parseFlowchart(`graph TD\n${many}`)).toEqual({ ok: false, error: "too many nodes", line: MAX_NODES + 2 });
    const fan = Array.from({ length: 80 }, (_, i) => `a${i}`).join(" & ");
    expect(parseFlowchart(`graph TD\n${fan} --> ${fan.replace(/a/g, "b")}`)).toMatchObject({ ok: false, error: "too many edges" });
    const subs = Array.from({ length: 300 }, (_, i) => `subgraph s${i}\nend`).join("\n");
    expect(parseFlowchart(`graph TD\n${subs}`)).toMatchObject({ ok: false, error: "too many subgraphs" });
    expect(parseFlowchart(`graph TD\n${"A --> B\n".repeat(MAX_SOURCE / 8)}`)).toMatchObject({ ok: false, error: "the text is too long" });
    expect(parseFlowchart(`graph TD\n${"x".repeat(500)} --> B`)).toMatchObject({ ok: true, warnings: [{ line: 2, message: "node id too long" }] });
  });

  it("keeps odd unicode and drops control characters", () => {
    const g = flow('graph TD\nA["‮rtl \u0007bell\u0000 zero​width 👩‍👩‍👧 é"] --> B["#0; #1114112; #55357; #x41;"]');
    expect(must(node(g, "A")).label).toBe("‮rtl bell zero​width 👩‍👩‍👧 é");
    expect(must(node(g, "B")).label).toBe("#0; #1114112; #55357; #x41;");
  });
});

describe("flowchart round trip", () => {
  const full = (e: GraphEdge): GraphEdge => ({ head: "arrow", tail: "none", line: "solid", ...e });
  const byId = <T extends { id: string }>(list: T[] = []) => [...list].sort((a, b) => (a.id < b.id ? -1 : 1));

  it("writes each construct the way Mermaid spells it", () => {
    const g: Graph = {
      direction: "LR",
      nodes: [
        { id: "a", label: "Start", shape: "pill", color: "ok" },
        { id: "end", label: 'Say "hi"\nnow', shape: "diamond", group: "box 1" },
        { id: "note:1", label: "", shape: "sticky" },
      ],
      edges: [{ from: "a", to: "end", label: "go" }, { from: "end", to: "note:1", line: "dashed", head: "none" }, { from: "a", to: "nowhere" }],
      groups: [{ id: "box 1", label: "Stage", direction: "TB" }],
    };
    expect(serializeFlowchart(g)).toBe([
      "flowchart LR",
      '  a(["Start"])',
      '  n3[" "]:::sticky',
      '  subgraph n1["Stage"]',
      "    direction TB",
      '    n2{"Say #quot;hi#quot;<br/>now"}',
      "  end",
      '  a -->|"go"| n2',
      "  n2 -.- n3",
      "  classDef ok fill:#bbf7d0",
      "  class a ok",
      "",
    ].join("\n"));
  });

  it("reads back what it wrote, for generated graphs", () => {
    for (let seed = 1; seed <= 150; seed++) {
      const g = randomGraph(seed);
      const text = serializeFlowchart(g);
      const back = parseFlowchart(text);
      if (!back.ok) throw new Error(`seed ${seed}: ${back.error}\n${text}`);
      expect(back.warnings, text).toEqual([]);
      expect(back.value.direction).toBe(g.direction ?? "TB");
      expect(byId(back.value.nodes), text).toEqual(byId(g.nodes));
      expect(back.value.edges, text).toEqual(g.edges.map(full));
      expect(byId(back.value.groups), text).toEqual(byId(g.groups));
      expect(serializeFlowchart(back.value)).toBe(text);
    }
  });

  it("writes a graph it would not accept without throwing", () => {
    const g: Graph = {
      nodes: [{ id: "a", label: "A", shape: "rect", group: "gone" }, { id: "a", label: "again", shape: "rect" }, { id: "g", label: "shadowed", shape: "rect" }],
      edges: [{ from: "a", to: "a" }],
      groups: [{ id: "g", label: "G", parent: "h" }, { id: "h", label: "H", parent: "g" }, { id: "lost", label: "", parent: "nobody" }],
    };
    const back = parseFlowchart(serializeFlowchart(g));
    expect(back.ok && validGraph(back.value)).toBeNull();
  });
});

describe("mind map text", () => {
  const map = (src: string): TreeNode => {
    const r = parseMindmap(src);
    if (!r.ok) throw new Error(r.error);
    return r.value;
  };
  const outline = (t: TreeNode): unknown => (t.children.length ? [t.label, t.children.map(outline)] : t.label);

  it("nests by indentation and reads each outline", () => {
    const t = map(`mindmap
  root((Plan))
    Research
      id1[Interviews]
      (Survey)
        deep one
    ::icon(fa fa-book)
    Build
      {{Prototype}}
      ))Launch((
      )Cloud(
    "Ship it"
`);
    expect(outline(t)).toEqual(["Plan", [["Research", ["Interviews", ["Survey", ["deep one"]]]], ["Build", ["Prototype", "Launch", "Cloud"]], "Ship it"]]);
    expect(walkTree(t).map((n) => n.shape)).toEqual(["ellipse", undefined, "rect", "pill", undefined, undefined, "hexagon", "sticky", "cloud", undefined]);
    expect(walkTree(t).map((n) => n.id)).toEqual(["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8", "m9", "m10"]);
    expect(validTree(t)).toBeNull();
  });

  it("reads a quoted node written over several lines, and a map between code marks", () => {
    const t = map('```mermaid\nmindmap\n  root["`Our\n  plan`"]\n    First\n```\n');
    expect(outline(t)).toEqual(["Our\nplan", ["First"]]);
  });

  it("hangs a second root from the first, with a warning", () => {
    const r = parseMindmap("mindmap\nroot\n  a\nother\n  b");
    expect(r.ok && outline(r.value)).toEqual(["root", ["a", ["other", ["b"]]]]);
    expect(r.ok && r.warnings).toEqual([{ line: 4, message: expect.stringContaining("second root") }]);
  });

  it("refuses other text, an empty map and too many nodes; flattens absurd depth", () => {
    expect(parseMindmap("graph TD\nA").ok).toBe(false);
    expect(parseMindmap("mindmap\n\n%% nothing\n").ok).toBe(false);
    expect(parseMindmap(`mindmap\n${"x\n".repeat(MAX_NODES + 1)}`)).toMatchObject({ ok: false, error: "too many nodes" });
    const deep = map(`mindmap\n${Array.from({ length: 300 }, (_, i) => `${" ".repeat(i)}n${i}`).join("\n")}`);
    expect(validTree(deep)).toBeNull();
    expect(walkTree(deep)).toHaveLength(300);
    let depth = 1;
    for (let n = deep; n.children.length; n = n.children[0]) depth++;
    expect(depth).toBe(MAX_TREE_DEPTH);
  });

  it("reads back what it wrote", () => {
    const strip = (t: TreeNode): unknown => ({ label: t.label, shape: t.shape && !["rect", "pill", "ellipse", "hexagon", "sticky", "cloud"].includes(t.shape) ? "rect" : t.shape, children: t.children.map(strip) });
    for (let seed = 1; seed <= 60; seed++) {
      const tree = randomTree(seed);
      const text = serializeMindmap(tree);
      const back = map(text);
      // A label that needs quoting is written as a box, so a shapeless node may come back as one.
      const loose = (v: unknown) => JSON.stringify(v).replace(/,"shape":"rect"/g, "").replace(/"shape":"rect",/g, "");
      expect(loose(strip(back)), text).toBe(loose(strip(tree)));
      expect(serializeMindmap(back)).toBe(text);
    }
    expect(serializeMindmap({ id: "r", label: "Root", children: [{ id: "a", label: "Plain text", children: [] }, { id: "b", label: "a (b)", shape: "pill", children: [] }] }))
      .toBe('mindmap\n  Root\n    Plain text\n    ("a (b)")\n');
  });
});
