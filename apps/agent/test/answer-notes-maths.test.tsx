// @vitest-environment happy-dom
// Footnotes, simple maths and the small tags in an answer, and a long picture name's short form.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { shortName } from "../src/ui/images";
import { Markdown } from "../src/ui/markdown";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));
const show = (text: string) => { act(() => { render(<Markdown text={text} />, root); }); return root.querySelector(".md")!; };

describe("footnotes", () => {
  it("numbers them in reading order, says the note in the tooltip and lists the notes", () => {
    const el = show("One[^b] and two[^a].\n\n[^a]: Second *note*\n[^b]: First");
    expect([...el.querySelectorAll(".md-note-ref")].map((x) => [x.textContent, x.getAttribute("title")])).toEqual([["1", "First"], ["2", "Second note"]]);
    expect([...el.querySelectorAll(".md-notes li")].map((x) => [(x as HTMLLIElement).value, x.textContent])).toEqual([[2, "Second note"], [1, "First"]]);
  });
  it("leaves a label with no note, and one in code, as written", () => {
    const el = show("A set [^abc] and `x[^1]`");
    expect(el.textContent).toBe("A set [^abc] and x[^1]");
    expect(el.querySelector(".md-note-ref")).toBeNull();
  });
});

describe("simple maths", () => {
  it("raises, lowers and names signs", () => {
    const el = show("So $a^2 + b^2 = c^2$, \\(90^\\circ\\) and $x_1 \\leq \\frac{a+b}{2}$.");
    expect(el.textContent).toBe("So a2 + b2 = c2, 90° and x1 ≤ (a + b)/2.");
    expect(el.querySelectorAll("sup")).toHaveLength(3);
  });
  it("shows maths on its own lines", () => {
    expect(show("$$\n\\sqrt{16} \\times 3\n$$").querySelector(".md-math-block")?.textContent).toBe("√16 × 3");
    expect(show("\\[ E = mc^2 \\]").querySelector(".md-math-block")?.textContent).toBe("E = mc2");
  });
  it.each(["From $5 to $10 a day", "Pay $5, or US$ 6", "Set $HOME and $PATH", "$HOME/bin:$PATH", "Between $5-$10", "$\\unknownthing{x}^2$", "$\\begin{tikzpicture}1\\end{tikzpicture}$", "Set ${HOME} and ${PATH}", "$_GET and $_POST"])("leaves %s as written", (text) => {
    const el = show(text);
    expect(el.querySelector(".md-math")).toBeNull();
    expect(el.textContent).toBe(text);
  });
});

const block = (text: string) => show(text).querySelector(".md-math-block");
/** The line as it is copied: without the words that are only read out. */
const written = (el: Element) => { const copy = el.cloneNode(true) as Element; for (const x of copy.querySelectorAll(".sr-only")) x.remove(); return copy.textContent; };
/** The line as it is read out: without what is hidden from a screen reader. */
const readOut = (el: Element) => { const copy = el.cloneNode(true) as Element; for (const x of copy.querySelectorAll("[aria-hidden]")) x.remove(); return copy.textContent; };

describe("maths an answer often holds", () => {
  it("draws a formula with a root, a sum and a bar over a letter", () => {
    const el = block("$$\\sigma = \\sqrt{\\frac{1}{n}\\sum_{i=1}^{n}(x_i-\\bar{x})^2}$$");
    expect(el && written(el)).toBe("σ = √(1/n\u2009∑i=1n(xi − x\u0304)2)");
  });
  it.each([
    ["$\\hat{y} = \\vec{a} \\cdot \\overline{AB}$", "ŷ = a\u20d7·AB"],
    ["$\\sqrt[3]{8} = 2$", "3√8 = 2"],
    ["$x \\in \\mathbb{R}$", "x ∈ ℝ"],
    ["$f(x) = 1 \\text{ if } x > 0$", "f(x) = 1 if x > 0"],
    ["$E_{kinetic} = \\frac{1}{2}mv^2$", "Ekinetic = 1/2\u2009mv2"],
    ["$\\lim_{n \\to \\infty} a_n = \\log x$", "limn→∞an = log x"],
    ["$\\binom{n}{k}$", "(nk)"],
    ["$a \\equiv b \\pmod{n}$", "a ≡ b (mod n)"],
    ["$\\operatorname{softmax}(z)$", "softmax(z)"],
  ])("shows %s as maths", (text, said) => {
    const el = show(text);
    expect(el.querySelector(".md-math")).not.toBeNull();
    expect(el.textContent).toBe(said);
  });
  it("sets a matrix in rows and columns between its brackets", () => {
    const el = block("$$\nA = \\begin{bmatrix} 1 & 2 \\\\ 3 & 4 \\end{bmatrix}\n$$")!;
    expect([...el.querySelectorAll(".md-math-cells > span")].map((x) => x.textContent!.trim())).toEqual(["1", "2", "3", "4"]);
    expect(el.querySelectorAll(".md-math-side svg")).toHaveLength(2);
    expect(el.textContent!.replace(/\s+/g, " ")).toBe("A = [1 2 3 4]");
  });
  it("sets cases beside one brace, and lines up lines at their sign, with or without marks around them", () => {
    const cases = block("$$|x| = \\begin{cases} x & \\text{if } x \\ge 0 \\\\ -x & \\text{otherwise} \\end{cases}$$")!;
    expect(cases.querySelectorAll(".md-math-side")).toHaveLength(1);
    expect(cases.querySelectorAll(".md-math-cells > span")).toHaveLength(4);
    for (const text of ["\\begin{align*}\nx &= 1 + 2 \\\\\n  &= 3\n\\end{align*}", "$$\\begin{aligned} x &= 1 + 2 \\\\ &= 3 \\end{aligned}$$"]) {
      expect([...block(text)!.querySelectorAll(".md-math-cells > span")].map((x) => x.textContent!.trim())).toEqual(["x", "= 1 + 2", "", "= 3"]);
    }
  });
  it("shows the source while its end has not come", () => {
    const el = show("\\begin{align}\nx &= 1");
    expect(el.querySelector(".md-math-block")).toBeNull();
    expect(el.textContent).toContain("\\begin{align}");
  });
});

describe("fractions", () => {
  const line = (text: string) => { const el = block(text); if (!el) throw new Error(`No maths in ${text}`); return el; };
  const parts = (el: Element) => [...el.querySelectorAll(".md-math-frac")].map((f) => [f.firstElementChild, f.lastElementChild].map((x) => x && readOut(x)));
  it("stand one part over the other on a line of their own, copy as a/b and read as a over b", () => {
    const el = line("$$x = \\frac{a+b}{2}$$");
    expect(parts(el)).toEqual([["a + b", "2"]]);
    expect(written(el)).toBe("x = (a + b)/2");
    expect(readOut(el)).toBe("x = a + b over 2");
  });
  it("stay a/b in a sentence, in raised text and inside another fraction", () => {
    expect(show("So $\\frac{a}{b}$ of it").querySelector(".md-math-frac")).toBeNull();
    expect(show("So $\\dfrac{a}{b}$ of it").textContent).toBe("So a/b of it");
    expect(line("$$e^{\\frac{1}{2}}$$").querySelector(".md-math-frac")).toBeNull();
    const nested = line("$$\\frac{\\frac{1}{2}}{x}$$");
    expect(nested.querySelectorAll(".md-math-frac")).toHaveLength(1);
    expect(written(nested)).toBe("(1/2)/x");
  });
  it("stand in the lines of an align and in cases", () => {
    expect(line("\\begin{align}\ny &= \\frac{1}{2} \\\\\nz &= \\frac{3}{4}\n\\end{align}").querySelectorAll(".md-math-frac")).toHaveLength(2);
  });
  it("get brackets and a root as tall as they are", () => {
    const el = line("$$\\left( \\frac{a}{b} \\right)^2 + \\sqrt{\\frac{c}{d}}$$");
    expect(el.querySelectorAll(".md-math-tall")).toHaveLength(2);
    expect(el.querySelectorAll(".md-math-tall.root")).toHaveLength(1);
    expect(written(el)).toBe("(a/b)2 + √(c/d)");
  });
  it.each([
    ["$$\\left( a + b \\right)^2$$", "(a + b)2"],
    ["$$\\left. \\frac{a}{b} \\right|_0$$", "a/b|0"],
    ["$$\\left\\{ \\frac{a}{b} \\right\\}$$", "{a/b}"],
    ["$$\\left\\langle \\frac{a}{b} \\right\\rangle$$", "⟨a/b⟩"],
    ["$$\\left( \\left( \\frac{a}{b} \\right) + 1 \\right)$$", "((a/b) + 1)"],
    ["$$\\sqrt[3]{\\frac{a}{b}}$$", "3√(a/b)"],
    ["$$\\frac{1}{2}mv^2$$", "1/2\u2009mv2"],
  ])("writes %s as it is copied", (text, said) => { expect(written(line(text))).toBe(said); });
  it("show the source when a bracket or a part is missing", () => {
    expect(block("$$\\frac{a}$$")).toBeNull();
    expect(block("$$\\left( \\frac{a}{b}$$")?.querySelectorAll(".md-math-frac")).toHaveLength(1);
  });
});

it("shows <sub>, <sup> and <kbd>, and no other tag", () => {
  const el = show("H<sub>2</sub>O, x<sup>2</sup>, <kbd>Ctrl</kbd> and <script>1</script>");
  expect(el.textContent).toBe("H2O, x2, Ctrl and <script>1</script>");
  expect(el.querySelectorAll("sub, sup, kbd")).toHaveLength(3);
  expect(el.querySelector("script")).toBeNull();
});

it("cuts a long picture name in the middle, so its end and kind stay", () => {
  const name = "A very long picture name from the harbour trip in December 2026, final version (2).png";
  expect(shortName(name).length).toBeLessThanOrEqual(60);
  expect(shortName(name)).toMatch(/^A very long .*….*\(2\)\.png$/);
  expect(shortName("tide.png")).toBe("tide.png");
});

describe("terms and their meanings", () => {
  const box = document.createElement("div");
  const show = (text: string) => { render(<Markdown text={text} />, box); return box; };
  it("shows a term with its meaning under it, without the colon that marks it", () => {
    const el = show("Tern\n: The small boat, no bikes\n\nGannet\n: Takes bikes\n: Runs in most weather\n\nAfter.");
    expect([...el.querySelectorAll("dt")].map((x) => x.textContent)).toEqual(["Tern", "Gannet"]);
    expect([...el.querySelectorAll("dd")].map((x) => x.textContent)).toEqual(["The small boat, no bikes", "Takes bikes", "Runs in most weather"]);
    expect(el.textContent).toContain("After.");
    render(null, box);
  });
  it("leaves a line that only holds a colon, a time or an emoji code as written", () => {
    const el = show("Doors at\n:30 past the hour\n\nNote: bring cash");
    expect(el.querySelector("dl")).toBeNull();
    expect(el.textContent).toContain(":30 past the hour");
    render(null, box);
  });
});
