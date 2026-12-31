// @vitest-environment happy-dom
// What is copied from a note as it is read: every word of it, as a note or a mail takes it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { markdownFromHtml } from "../src/insert/fromHtml";
import { Markdown } from "../src/markdown";
import { chosenHtml } from "../src/ui/copyChosen";
import { clipboardText } from "../src/ui/copyFormatted";

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { act(() => render(null, root)); });
const NOTE = "# Trip\n\nSee [[Costs]] and [[Costs|the sums]] #plan.\n\n- one\n  - two **bold**\n- [ ] open\n  - [x] done #x\n\n3. third\n4. fourth\n\n> [!tip] Idea\n> Take [[Costs]].\n\n| A | B |\n| --- | --- |\n| 1 | [[Costs]] |\n\nlast words";
const draw = (text: string) => act(() => { render(<div class="preview"><Markdown note text={text} onWikiLink={() => {}} onTag={() => {}} hasNote={() => true} onToggleTask={() => {}} /></div>, root); });
/** The part of the page from `from` to `to`, as a selection hands it over. */
const part = (from: Node, at: number, to: Node, end: number) => { const r = document.createRange(); r.setStart(from, at); r.setEnd(to, end); return r.cloneContents(); };
const all = () => { const p = root.querySelector(".preview") as Element; return part(p, 0, p, p.childNodes.length); };
const words = (say: string): Text => { const w = document.createTreeWalker(root, 4); for (let n = w.nextNode(); n; n = w.nextNode()) if (n.textContent?.includes(say)) return n as Text; throw new Error(say); };

describe("copying from a drawn note", () => {
  it("takes the words of links and tags, and gives a note the same text again", () => {
    draw(NOTE);
    const html = chosenHtml(all()) ?? "";
    expect(html).not.toMatch(/<button|<svg|<input|data-to|onclick|\stitle=/);
    // Words that stand for another title stay words.
    expect(markdownFromHtml(html)).toBe(NOTE.replace("[[Costs|the sums]]", "the sums"));
    expect(clipboardText(html)).toContain("See Costs and the sums #plan.");
    expect(clipboardText(html)).toContain("• one\n  • two bold\n☐ open\n  ☑ done #x");
    expect(clipboardText(html)).toContain("3. third\n4. fourth");
  });
  it("takes a part of a line, and some items of a list", () => {
    draw(NOTE);
    const line = words("See ").parentElement as Element;
    const some = chosenHtml(part(words("See "), 0, line, line.childNodes.length - 1)) ?? "";
    expect(clipboardText(some)).toBe("See Costs and the sums #plan");
    const items = root.querySelectorAll(".md-list")[0] as Element;
    expect(clipboardText(chosenHtml(part(items, 1, items, 3)) ?? "")).toBe("• two bold\n☐ open");
  });
  it("keeps the title of a part that folds, and says where a picture was", () => {
    draw("> [!note]+ Long story\n> Its words.\n\nend");
    expect(markdownFromHtml(chosenHtml(all()) ?? "")).toBe("> [!note]+ Long story\n> Its words.\n\nend");
    root.insertAdjacentHTML("beforeend", '<div class="preview"><p>Look <button class="md-pic-open" title="The garden" aria-label="Open the picture"><img src="blob:x"></button> <button class="btn" aria-haspopup="menu">Change</button></p></div>');
    const p = root.querySelectorAll(".preview")[1] as Element;
    expect(clipboardText(chosenHtml(part(p, 0, p, 1)) ?? "").trim()).toBe("Look [Picture: The garden]");
    p.remove();
  });
  it("gives formulas, diagrams and code as they were written", () => {
    const text = "# Sums\n\nSee [[Costs]] and $a^2$ here\n\n$$\nx^2 + 1\n$$\n\n```js\nconst a = 1;\n```\n\n```mermaid\ngraph TD\n  A --> B\n```";
    draw(text);
    const html = chosenHtml(all()) ?? "";
    expect(markdownFromHtml(html)).toBe(text);
    expect(clipboardText(html)).toBe("Sums\n\nSee Costs and a² here\n\nx² + 1\n\nconst a = 1;\n\ngraph TD\n  A --> B");
  });
  it("leaves plain words to the browser", () => {
    draw("Only **words** here");
    expect(chosenHtml(all())).toBeNull();
  });
});
