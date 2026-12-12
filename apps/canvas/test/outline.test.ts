// Outlines as text (outline.ts): what people have on a clipboard reads as a tree, and a tree written out reads back
// as itself when every label has text (and as what, when one does not).
import { describe, expect, it } from "vitest";
import { MAX_LABEL, MAX_NODES, MAX_TREE_DEPTH, type TreeNode } from "../src/graph/types";
import { parseOutline, toOutline } from "../src/outline";

/** A tree as nested labels: "a(b(c),d)". */
const shape = (n: TreeNode): string => (n.children.length ? `${n.label}(${n.children.map(shape).join(",")})` : n.label);
/** What the text reads as, where it must read as something. */
const parse = (text: string) => {
  const read = parseOutline(text);
  if (!read) throw new Error("the text reads as an outline");
  return read;
};
const read = (text: string) => shape(parse(text).tree);
const depth = (n: TreeNode): number => 1 + Math.max(0, ...n.children.map(depth));

describe("reading an outline", () => {
  it("nests by indentation, spaces or tabs", () => {
    expect(read("Plan\n  Build\n    Parser\n    Layout\n  Ship")).toBe("Plan(Build(Parser,Layout),Ship)");
    expect(read("Plan\n\tBuild\n\t\tParser\n\tShip")).toBe("Plan(Build(Parser),Ship)");
    expect(read("Plan\r\n   Build\r\n      Parser\r\n   Ship\r\n")).toBe("Plan(Build(Parser),Ship)");
  });

  it("keeps sibling tasks aligned when a pasted outline mixes spaces and tabs", () => {
    expect(read("- Launch\n    - [ ] Draft notes\n \t- [ ] Review notes\n    \t- [ ] Verify sources\n    - [ ] Share notes"))
      .toBe("Launch(Draft notes,Review notes(Verify sources),Share notes)");
  });

  it("drops bullets, numbers and task boxes, and keeps the rest of the line", () => {
    expect(read("- Plan\n  * Build\n    + Parser\n  1. Ship\n  2) Learn\n  • Rest")).toBe("Plan(Build(Parser),Ship,Learn,Rest)");
    expect(read("- [ ] Plan\n  - [x] Build - the parser\n  - [X] Ship")).toBe("Plan(Build - the parser,Ship)");
    expect(read("-not a bullet\n  3.14 is pi")).toBe("-not a bullet(3.14 is pi)");
  });

  it("puts lines under the heading above them, and a deeper heading under a shallower one", () => {
    expect(read("# Plan\n## Build\n- Parser\n  - Tokens\n- Layout\n## Ship\nSoon")).toBe("Plan(Build(Parser(Tokens),Layout),Ship(Soon))");
  });

  it("hangs further top lines from the first, and skips empty ones", () => {
    expect(read("Plan\n\n\nBuild\n   \nShip")).toBe("Plan(Build,Ship)");
    expect(read("    Plan\n  Build\nShip")).toBe("Plan(Build,Ship)");
    expect(parseOutline("")).toBeNull();
    expect(parseOutline(" \n\t\n- \n")).toBeNull();
  });

  it("holds to what a mind map holds: label length, depth, and count", () => {
    expect(parse("x".repeat(MAX_LABEL + 50)).tree.label).toHaveLength(MAX_LABEL);
    const deep = parse(Array.from({ length: MAX_TREE_DEPTH + 20 }, (_, i) => `${" ".repeat(i)}n${i}`).join("\n"));
    expect(depth(deep.tree)).toBeLessThanOrEqual(MAX_TREE_DEPTH);
    expect(deep.nodes).toBe(MAX_TREE_DEPTH + 20);
    const many = parse(Array.from({ length: MAX_NODES + 7 }, (_, i) => (i ? ` n${i}` : "root")).join("\n"));
    expect(many).toMatchObject({ nodes: MAX_NODES, left: 7 });
  });
});

describe("writing an outline", () => {
  it("gives Markdown bullets that read back as the same tree", () => {
    const tree = parse("Plan\n  Build\n    Parser\n    Layout\n  Ship\n    Soon").tree;
    const text = toOutline(tree);
    expect(text).toBe("- Plan\n  - Build\n    - Parser\n    - Layout\n  - Ship\n    - Soon\n");
    expect(read(text)).toBe(shape(tree));
  });
  it("reads back without a node that has no text, its children under the node above, and without a label's task box", () => {
    const node = (label: string, ...children: TreeNode[]): TreeNode => ({ id: label, label, children });
    const back = (tree: TreeNode) => read(toOutline(tree));
    // Reading skips a bare bullet (pinned above), so the round trip is exact only for labels with text.
    expect(back(node("a", node("", node("c")), node("d")))).toBe("a(c,d)");
    expect(back(node("", node("b", node("c"))))).toBe("b(c)");
    expect(parseOutline(toOutline(node("")))).toBeNull();
    expect(back(node("a", node("[x] done")))).toBe("a(done)");
    expect(back(node("a", node("two\nlines"), node("  pad  ")))).toBe("a(two lines,pad)");
    // What looks like a bullet, a number or a heading inside a label is kept: only the writer's own bullet is taken off.
    expect(back(node("a", node("- b"), node("# c"), node("1. d")))).toBe("a(- b,# c,1. d)");
  });
  it("writes a label with line breaks on one line", () => {
    expect(toOutline({ id: "a", label: "two\n  lines", children: [{ id: "b", label: "", children: [] }] })).toBe("- two lines\n  - \n");
  });
});
