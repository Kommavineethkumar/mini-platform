// @vitest-environment happy-dom
// The rendered note: its first line as the title, underscores and pictures as Markdown writes them, and numbers in a list.
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { extractTags } from "../src/core";
import { Markdown } from "../src/markdown";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));
const draw = async (text: string, note = false) => { await act(async () => { render(<Markdown text={text} note={note} />, host); }); return host.querySelector(".md") as HTMLElement; };

describe("the first line of a note", () => {
  it("is drawn as the title when it is plain text, and the text under it keeps its own line", async () => {
    const md = await draw("\nWeekly plan\nSee the list\n- [ ] one", true);
    expect(md.querySelector("h1")?.textContent).toBe("Weekly plan");
    expect(md.querySelector("h1")?.getAttribute("data-block-line")).toBe("1");
    expect(md.querySelector("p")?.textContent).toBe("See the list");
    expect(md.querySelector("p")?.getAttribute("data-block-line")).toBe("2");
    expect(md.querySelector(".md-task")?.getAttribute("data-line")).toBe("3");
  });
  it("stays what it is when it is a list, a heading of its own, or a whole paragraph", async () => {
    expect((await draw("- milk\n- eggs", true)).querySelector("h1")).toBeNull();
    expect((await draw("## Plan\ntext", true)).querySelector("h1")).toBeNull();
    expect((await draw(`${"word ".repeat(30)}\nmore`, true)).querySelector("h1")).toBeNull();
    expect((await draw("Not a whole note")).querySelector("h1")).toBeNull();
  });
});

describe("a done task", () => {
  const struck = (md: HTMLElement) => [...md.querySelectorAll(".md-done-words")].map((w) => w.textContent);
  it("has its line through the words, and none over the space beside a tag", async () => {
    const md = await draw("- [x] Paint docs- #work\n- [x] #home Paint **the** docs #work and send it\n- [x] #home\n- [ ] Open #work");
    expect(struck(md)).toEqual(["Paint docs-", "Paint the docs", "and send it"]);
    expect([...md.querySelectorAll(".md-task-text")].map((t) => t.textContent)).toEqual(["Paint docs- #work", "#home Paint the docs #work and send it", "#home", "Open #work"]);
  });
});

describe("the tags of a note", () => {
  it("are the ones the preview draws, whatever stands around them", async () => {
    const bits = ["word", "**bold**", "`#code`", "[[Plan #in]]", "[[a|#shown]]", "[see #label](https://x.y/#z)", "[x](https://x.y/?q=#z)", "https://a.b/?q=#url", "#tag", "(#work/q3)", "**#Bold**", "~~#gone~~", "[", "]", "|", "é"];
    let seed = 7;
    const random = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (let i = 0; i < 400; i++) {
      const text = ["", "- ", "> ", "## ", "- [x] "][i % 5] + Array.from({ length: 1 + Math.floor(random() * 6) }, () => bits[Math.floor(random() * bits.length)]).join(" ");
      render(<Markdown text={text} onTag={() => {}} />, host);
      const drawn = new Set([...host.querySelectorAll(".md-tag")].map((t) => t.textContent?.slice(1).toLowerCase()));
      expect([...extractTags(text)].sort(), text).toEqual([...drawn].sort());
    }
  });
});

describe("inline Markdown", () => {
  it("offers nothing to press where a note link or a tag leads nowhere, as in Trash", async () => {
    const md = await draw("See [[Weekly plan|the plan]] #Home/now-.");
    expect(md.textContent).toBe("See the plan #Home/now-.");
    expect(md.querySelector("button, .md-wiki, [title]")).toBeNull();
    expect(md.querySelector(".md-tag")?.textContent).toBe("#Home/now");
  });
  it("reads underscores as bold and emphasis, never inside a word", async () => {
    const md = await draw("a __bold__ and _soft_ word, snake_case_name, __init__.py, (_so_) and _ alone _");
    expect([...md.querySelectorAll("strong")].map((e) => e.textContent)).toEqual(["bold"]);
    expect([...md.querySelectorAll("em")].map((e) => e.textContent)).toEqual(["soft", "so"]);
    expect(md.textContent).toContain("snake_case_name, __init__.py");
    expect(md.textContent).toContain("_ alone _");
  });
  it("leaves underscores in an address or in code alone", async () => {
    const md = await draw("https://a.example/_one_/__two__ and `_x_` and [_t_](https://a.example/b_c_d)");
    expect(md.querySelector("a")?.getAttribute("href")).toBe("https://a.example/_one_/__two__");
    expect(md.querySelector("code")?.textContent).toBe("_x_");
    expect(md.querySelectorAll("a")[1]?.getAttribute("href")).toBe("https://a.example/b_c_d");
  });
  it("shows a picture as its link, without the mark in front", async () => {
    const md = await draw("Look: ![Diagram](https://a.example/d.png)!");
    expect(md.textContent).toBe("Look: Diagram!");
    expect(md.querySelector("a")?.getAttribute("href")).toBe("https://a.example/d.png");
  });
});

it("numbers of a list share one column as wide as the longest", async () => {
  const md = await draw("9. nine\n10. ten");
  const widths = [...md.querySelectorAll<HTMLElement>(".md-marker")].map((e) => e.getAttribute("style"));
  expect(widths[0]).toBeTruthy();
  expect(new Set(widths).size).toBe(1);
});
