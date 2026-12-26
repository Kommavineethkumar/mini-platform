// Boxes, folding parts, formulas and diagrams (src/rich): how they are read, changed, and written for each way out of a note.
import { describe, expect, it } from "vitest";
import { previewOf, toggleTaskLine } from "../src/core";
import { blockOf, turnInto } from "../src/format/blocks";
import { toggle } from "../src/format/model";
import { INLINE_RE } from "../src/inline";
import { editFor, matchChoices, ADD_CHOICES, MORE_CHOICES, type AddId, type Edit } from "../src/insert/rules";
import { wordFile } from "../src/leave/word";
import { lettersOf, readLine } from "../src/livemarks/model";
import { markdownHtml, noteHtml } from "../src/portable";
import { paperOf } from "../src/print/paper";
import { boxHead, withHead } from "../src/rich/box";
import { drawDiagram } from "../src/rich/diagram";
import { layout } from "../src/rich/diagram/layout";
import { markup } from "../src/rich/el";
import { mathOf } from "../src/rich/mathml";
import { ommlOf } from "../src/rich/omml";
import { hasDrawn, hasRich, plainRich } from "../src/rich/plain";
import { diagramsIn } from "../src/rich/raster";
import { formulaAt } from "../src/rich/read";
import { saidTex } from "../src/rich/said";
import { placeOfLine } from "../src/rich/useChangeLine";

const done = (text: string, e: Edit | null) => (e ? text.slice(0, e.from) + e.insert + text.slice(e.to) : text);
const chosen = (text: string, e: Edit | null) => done(text, e).slice(e?.selFrom, e?.selTo);
const formulas = (line: string) => [...line.matchAll(INLINE_RE)].flatMap((m) => (m[16] === undefined ? [] : [m[16]]));
const why = (f: () => unknown) => { try { f(); return ""; } catch (e) { return (e as Error).message; } };

describe("a box's first line", () => {
  it("is read as GitHub and Obsidian write it, other words for it too", () => {
    expect(boxHead("[!TIP] Pack light")).toEqual({ word: "tip", look: "tip", fold: "", title: "Pack light" });
    expect(boxHead("[!caution]-")).toMatchObject({ look: "danger", fold: "-", title: "" });
    expect(boxHead("[!recipe]+ Soup")).toMatchObject({ look: "note", fold: "+", title: "Soup" });
    expect(boxHead("[!details] More")).toMatchObject({ look: "details", fold: "-" });
    for (const s of ["[tip] x", "[!] x", "words [!tip]", "[!tip](https://a.b)"]) expect(boxHead(s)).toBeNull();
  });
  it("changes on its own line and keeps every other letter", () => {
    expect(withHead("> [!tip]- **Pack** light  ", { word: "warning" })).toBe("> [!warning]- **Pack** light  ");
    expect(withHead("> > [!tip] a", { fold: "-" })).toBe("> > [!tip]- a");
    expect(withHead("> words", { fold: "-" })).toBeNull();
  });
  it("is looked for in the text as it is now", () => {
    expect(placeOfLine("a\n> [!tip]\nb\n> [!tip]", 3, "> [!tip]")).toBe(13);
    expect(placeOfLine("new\na\n> [!tip]\r\nb", 1, "> [!tip]")).toBe(6);
    expect(placeOfLine("a\n> [!note]", 1, "> [!tip]")).toBe(-1);
  });
  it("a to-do in it is ticked, and nothing else changes", () => expect(toggleTaskLine("> [!tip]\n> - [ ] a\r\n> b", 1, true)).toBe("> [!tip]\n> - [x] a\r\n> b"));
  it("says its title in the list, not its marks", () => expect(previewOf("T\n> [!tip]- Pack light\n> One bag")).toBe("Pack light One bag"));
});

describe("formulas", () => {
  it("prices are not formulas", () => {
    for (const s of ["$5 and $10", "It is $5, or $6 there", "US$5 and A$6", "$20k-$30k", "`$a$`", "costs $5 (or 4$)", "$ a $", "$$"]) expect([s, formulas(s)]).toEqual([s, []]);
    expect(formulas("so $x^2$, $a*b*c$ and ($\\$5 + y$).")).toEqual(["x^2", "a*b*c", "\\$5 + y"]);
  });
  it("a block needs its end, and one never closed takes nothing with it", () => {
    const at = (s: string) => { const l = s.split("\n"); return formulaAt((i) => l[i], 0); };
    expect(at("$$x$$")).toEqual({ tex: "x", to: 1 });
    expect(at("$$\na\nb\n$$\nc")).toEqual({ tex: "a\nb", to: 4 });
    expect(at("$$\na\n\nwords $$")).toBeNull();
    expect(at("$$ a")).toBeNull();
  });
  it("are set as MathML, and in Word's own way", () => {
    const m = markup(mathOf("\\frac{a}{b} \\le \\sqrt[3]{x_1^2}", true));
    expect(m).toContain("<mfrac><mi>a</mi><mi>b</mi></mfrac><mo>≤</mo><mroot><msubsup><mi>x</mi><mn>1</mn><mn>2</mn></msubsup><mn>3</mn></mroot>");
    const w = ommlOf("\\sum_{i=1}^n i = 3", false);
    expect(w).toMatch(/^<m:oMath><m:nary>.*<m:e><m:r>.*i<\/m:t><\/m:r><\/m:e><\/m:nary>.*=/);
    expect(ommlOf("\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}", true)).toContain("<m:mr>");
  });
  it("are said in ordinary letters", () => {
    expect(saidTex("x^2 + y_1 = \\frac{a+b}{2}")).toBe("x² + y₁ = (a + b)/2");
    expect(saidTex("e^{-x^2}\\,dx")).toBe("e^(−x²) dx");
    expect(saidTex("x^2", true)).toBe("<i>x</i><sup>2</sup>");
  });
  it("say plainly what is wrong with them", () => {
    expect(why(() => mathOf("\\foo x", false))).toBe("“\\foo” is not a sign or command Notes knows.");
    expect(why(() => mathOf("\\frac{a}{b", false))).toBe("A { is never closed.");
    expect(why(() => mathOf("a}", false))).toBe("It has a } with no { before it.");
    expect(why(() => mathOf("\\left( a", false))).toBe("“\\left” has no “\\right”.");
    expect(why(() => mathOf("\\begin{tikz}a\\end{tikz}", false))).toBe("Notes can't draw “\\begin{tikz}”.");
    expect(why(() => mathOf("{".repeat(500), false))).not.toBe("");
    for (const s of ["", "^", "_", "\\frac", "x^", "\\sqrt[", "\\begin{matrix}", "a & b", "\\\\", "\\constructor", "'"]) expect(() => why(() => mathOf(s, true))).not.toThrow();
  });
});

describe("diagrams", () => {
  const FLOW = "flowchart TD\n  A([Start]) --> B{Rain?}\n  B -- Yes --> C[Museum]\n  B -->|No| D[\"Beach; (sunny)\"]\n  C & D --> E((Dinner)) %% later\n  E --> B";
  it("a flow chart is read whole, and says itself in words", () => {
    const d = drawDiagram(FLOW);
    expect(d.says).toEqual(["Start → Rain?.", "Rain? → Museum (Yes).", "Rain? → Beach; (sunny) (No).", "Museum → Dinner.", "Beach; (sunny) → Dinner.", "Dinner → Rain?."].map((s) => s.replace("?.", "?")));
    const svg = markup(d.svg);
    expect(svg).toContain('role="img"');
    expect(svg).not.toMatch(/NaN|undefined|Infinity/);
  });
  it("steps of one rank never overlap", () => {
    const boxes = Array.from({ length: 30 }, (_, i) => ({ id: `${i}`, w: 40 + (i % 5) * 30, h: 34 })), wires = Array.from({ length: 45 }, (_, i) => ({ from: `${(i * 7) % 30}`, to: `${(i * 11 + 3) % 30}`, ...(i % 4 ? {} : { label: { w: 60, h: 20 } }) }));
    const at = layout(boxes, wires).at;
    for (const a of boxes) for (const b of boxes) {
      const p = at.get(a.id), q = at.get(b.id);
      if (a.id < b.id && p && q && Math.abs(p.y - q.y) < 1) expect(Math.abs(p.x - q.x)).toBeGreaterThanOrEqual((a.w + b.w) / 2);
    }
  });
  it("groups, states, messages and shares are drawn too", () => {
    for (const s of ["graph LR\nsubgraph one [First]\na-->b\nend\nsubgraph two\nc-->d\nend\nb-->c\nd-->a\none-->two", "stateDiagram-v2\n[*] --> A\nA --> B : go\nstate C {\n x --> y\n}\nB --> C\nC --> [*]", "sequenceDiagram\nA->>B: hi\nloop daily\nB-->>A: yes\nend\nNote over A,B: done", 'pie title Day\n"Sleep" : 8\n"Work" : 8']) {
      const svg = markup(drawDiagram(s).svg);
      expect(svg.length).toBeGreaterThan(400);
      expect(svg).not.toMatch(/NaN|undefined|Infinity/);
    }
  });
  it("one that can't be drawn says which line, or what it is", () => {
    expect(why(() => drawDiagram("flowchart TD\nA --> B\nA ??? B"))).toBe("Line 3 can't be read: “A ??? B”.");
    expect(why(() => drawDiagram("gantt\n title x"))).toMatch(/^This is a plan over time\./);
    expect(why(() => drawDiagram("hello"))).toMatch(/first line has to say/);
    expect(why(() => drawDiagram("flowchart TD\nsubgraph a\nb"))).toMatch(/has no “end”/);
    expect(why(() => drawDiagram(`flowchart TD\n${Array.from({ length: 400 }, (_, i) => `a${i}-->a${i + 1}`).join("\n")}`))).toMatch(/up to 150/);
  });
  it("words in it can't become markup", () => {
    const html = markdownHtml('```mermaid\nflowchart TD\nA["<img src=x onerror=alert(1)>"] --> B\n```\n\n> [!tip"><script>]\n\n> [!tip] <b>x</b>\n\n$$\\text{<script>}$$');
    expect(html).not.toMatch(/<(?:img|script|b)\b/);
  });
  it("are found in a box as well", () => expect(diagramsIn("```mermaid\npie\n```\n> [!tip]\n> ```mermaid\n> graph TD\n> ```\n```ts\n```mermaid\n```")).toEqual(["pie", "graph TD"]));
});

const NOTE = "# T\n\nArea $x^2$ here\n\n> [!warning]- Careful\n> Wet *floor*\n> - one\n\n$$\n\\frac{a}{b}\n$$\n\n```mermaid\nflowchart LR\nA[Go] --> B[Stop]\n```\n\n$$\\foo$$";
describe("on the way out", () => {
  it("a web page folds what the note folds, and paper opens it", () => {
    const page = noteHtml({ text: NOTE, createdAt: 1, updatedAt: 1 });
    expect(page).toMatch(/<details class="box warning" data[^>]*><summary>/);
    expect(page).toContain("<annotation encoding=\"application/x-tex\">x^2</annotation>");
    expect(page).toContain("“\\foo” is not a sign or command Notes knows.");
    expect(page).toContain(".box.warning{");
    expect(noteHtml({ text: "# T\nwords", createdAt: 1, updatedAt: 1 })).not.toContain(".box");
    const paper = paperOf(NOTE);
    expect(paper.html).toMatch(/<details class="box warning" open data/);
    expect(paper.html).toMatch(/<figure class="diagram"[^>]*><svg/);
  });
  it("Word gets a coloured cell, its own formulas and the diagram in words or as a picture", () => {
    const as = (pictures?: Parameters<typeof wordFile>[2]) => new TextDecoder("latin1").decode(wordFile("T", { as: "asIs", body: NOTE, marks: [], notes: [], references: [], beside: "" }, pictures));
    const plain = as();
    for (const s of ["FBF3E0", "Warning: Careful", "<m:oMath>", "<m:oMathPara>", "is not a sign or command"]) expect(plain).toContain(s);
    expect(plain).not.toContain("word/media");
    const drawn = as(new Map([["flowchart LR\nA[Go] --> B[Stop]", { data: `data:image/png;base64,${btoa("png")}`, w: 900, h: 100 }]]));
    expect(drawn).toContain("word/media/diagram1.png");
    expect(drawn).toContain('r:embed="rPic1"');
  });
  it("a reader that knows none of it gets quotes, letters and a list", () => {
    expect(plainRich(NOTE)).toBe("# T\n\nArea x² here\n\n> **Warning: Careful**\n>\n> Wet *floor*\n> - one\n\na/b\n\n**Flow chart**\n\n- Go → Stop.\n\n```\n\\foo\n```\n\nThis formula can’t be drawn. “\\\\foo” is not a sign or command Notes knows.\n");
    expect(hasRich("It costs $5")).toBe(false);
    expect(hasDrawn("> [!tip] a\n> b")).toBe(false);
    expect(hasDrawn("$x$")).toBe(true);
    expect(plainRich("`$x$` and $5")).toBe("`$x$` and $5");
  });
});

it("the list says nothing of what a diagram is drawn from", () => {
  expect(previewOf("# T\n\n```mermaid\nflowchart TD\nA-->B\n```\n\nWords after")).toBe("Words after");
  expect(previewOf("# T\n\n> [!tip] Pack light\n> One bag")).toBe("Pack light One bag");
});

describe("writing them", () => {
  const pick = (id: AddId, text: string) => { const at = text.indexOf("/"); const e = editFor(id, text, at, at + 1, ""); return [done(text, e), chosen(text, e)]; };
  it("from the / menu, clear of the lines around", () => {
    expect(pick("box", "a\n/\nb")).toEqual(["a\n\n> [!note]\n> \n\nb", ""]);
    expect(pick("box-tip", "words /")).toEqual(["> [!tip]\n> words", ""]);
    expect(pick("fold", "/")).toEqual(["> [!details]- Title\n> ", "Title"]);
    expect(pick("formula", "/")).toEqual(["$$\n\n$$", ""]);
    expect(pick("inline", "so /")).toEqual(["so $x$", "x"]);
    for (const [id, sel] of [["diagram", "Start"], ["pie", "Title"], ["messages", "Anna"]] as const) {
      const [text, on] = pick(id, "/");
      expect(on).toBe(sel);
      expect(() => drawDiagram(diagramsIn(text ?? "")[0] ?? "")).not.toThrow();
    }
  });
  it("in a box they stay in it", () => expect(pick("diagram", "> [!tip]\n> see /")).toEqual([expect.stringMatching(/^> \[!tip\]\n> see\n>\n> ```mermaid\n> flowchart TD\n(?:> .*\n)+> ```$/), "Start"]));
  it("each is found by the words people have for it", () => {
    const all = [...ADD_CHOICES, ...MORE_CHOICES], ids = (q: string) => matchChoices(q, all).map((c) => c.id);
    expect(ids("tip")[0]).toBe("box-tip");
    expect(ids("callout")[0]).toBe("box");
    expect(ids("toggle")).toEqual(["fold"]);
    expect(ids("math")).toEqual(["formula", "inline"]);
    expect(ids("mermaid")).toEqual(["diagram", "messages", "pie"]);
  });
  const turn = (text: string, want: Parameters<typeof turnInto>[3], from = 0, to = text.length) => done(text, turnInto(text, from, to, want));
  it("from the format bar, and back with nothing lost", () => {
    expect(turn("one\n\n- two", "box")).toBe("> [!note]\n> one\n>\n> - two");
    const box = "> [!tip] Pack\n> one\n>\n> - two";
    expect(blockOf(box, 14, 18)).toBe("box");
    expect(turn(box, "plain", 16, 18)).toBe("Pack\n\none\n\n- two");
    expect(turn(box, "quote", 16, 18)).toBe("> Pack\n>\n> one\n>\n> - two");
    expect(turn(box, "fold", 16, 18)).toBe("> [!details]- Pack\n> one\n>\n> - two");
    expect(turn("a x^2 b", "formula", 2, 5)).toBe("a $x^2$ b");
    expect(turn("a $x^2$ b", "formula", 3, 6)).toBe("a x^2 b");
    expect(turn("x^2", "formula")).toBe("$$\nx^2\n$$");
    expect(turn("```\nx\n```", "box", 4, 5)).toBe("```\nx\n```");
  });
  it("bold goes round a formula, not into it", () => {
    const text = "see $a_1$ now";
    expect(done(text, toggle(text, 0, text.length, "bold"))).toBe("**see $a_1$ now**");
  });
  it("live marks keep every letter", () => {
    for (const l of ["> [!tip]- Pack **light**", "so $x_1 * y$ is"]) expect(lettersOf(readLine(l, undefined, {}).pieces)).toBe(l);
  });
});
