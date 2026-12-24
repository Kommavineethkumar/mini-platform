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
  it.each(["From $5 to $10 a day", "Pay $5, or US$ 6", "Set $HOME and $PATH", "$HOME/bin:$PATH", "Between $5-$10", "$\\begin{matrix}1\\end{matrix}$", "$_GET and $_POST"])("leaves %s as written", (text) => {
    const el = show(text);
    expect(el.querySelector(".md-math")).toBeNull();
    expect(el.textContent).toBe(text);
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
