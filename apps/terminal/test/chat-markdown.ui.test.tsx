// @vitest-environment happy-dom
// The chat view's Markdown, drawn: real elements for what the reader knows, and plain text for everything else. Nothing a
// reply says can become a script, a tag or a link to anything but the web or mail.
import { render } from "preact";
import { afterEach, expect, it, vi } from "vitest";
import { Markdown } from "../src/chatMarkdown";

const draw = (text: string): HTMLElement => {
  render(<Markdown text={text} />, document.body);
  const root = document.body.querySelector<HTMLElement>("div.md");
  if (!root) throw new Error("no .md root");
  return root;
};
afterEach(() => {
  render(null, document.body);
  document.body.innerHTML = "";
});

it("draws paragraphs with line breaks inside one root", () => {
  const root = draw("one\ntwo\n\nthree");
  expect(root.parentElement).toBe(document.body);
  const ps = root.querySelectorAll("p");
  expect(ps).toHaveLength(2);
  expect(ps[0]?.querySelectorAll("br")).toHaveLength(1);
  expect(ps[0]?.textContent).toBe("onetwo");
  expect(ps[1]?.textContent).toBe("three");
});

it("draws headings two levels down, under the view's own h2", () => {
  const root = draw("# A\n## B\n### C\n#### D");
  expect([...root.children].map((el) => el.tagName)).toEqual(["H3", "H4", "H5", "H6"]);
  expect(root.querySelector("h1, h2")).toBeNull();
  expect(root.querySelector("h3")?.textContent).toBe("A");
});

it("draws fenced code with a language label, and an unclosed fence to the end", () => {
  const root = draw("```ts\nconst a = <b>1</b>;\n```\n\n```\nno lang\n```\n\n```py\nprint(1)\nstill code");
  const pres = root.querySelectorAll("pre.md-code");
  expect(pres).toHaveLength(3);
  expect(pres[0]?.querySelector("span.md-lang")?.textContent).toBe("ts");
  expect(pres[0]?.querySelector("code")?.textContent).toBe("const a = <b>1</b>;");
  expect(pres[0]?.querySelector("b")).toBeNull();
  expect(pres[1]?.querySelector(".md-lang")).toBeNull();
  expect(pres[2]?.querySelector("code")?.textContent).toBe("print(1)\nstill code");
});

it("draws a task list with a box for each item in place of its marker", () => {
  const root = draw("- [x] fix it\n- [ ] test **it**\n- [y] not a task");
  const items = [...root.querySelectorAll("li")];
  expect(items.map((li) => li.textContent)).toEqual(["fix it", "test it", "[y] not a task"]);
  expect(items.map((li) => li.querySelector(".md-box")?.getAttribute("aria-label"))).toEqual(["Done", "To do", undefined]);
});

it("draws nested lists and keeps an ordered list's start", () => {
  const root = draw("- one\n  - inner\n- two\n\n3. three\n4. four");
  const ul = root.querySelector(":scope > ul");
  expect(ul?.querySelectorAll(":scope > li")).toHaveLength(2);
  expect(ul?.querySelector(":scope > li > ul > li")?.textContent).toBe("inner");
  const ol = root.querySelector(":scope > ol");
  expect(ol?.getAttribute("start")).toBe("3");
  expect([...(ol?.querySelectorAll("li") ?? [])].map((li) => li.textContent)).toEqual(["three", "four"]);
});

it("draws a table, a quote and a rule", () => {
  const root = draw("| Name | Size |\n|---|--:|\n| a | 1 |\n| b | 2 |\n\n> quoted\n\n---");
  const table = root.querySelector("table.md-table");
  expect([...(table?.querySelectorAll("thead th") ?? [])].map((th) => th.textContent)).toEqual(["Name", "Size"]);
  expect(table?.querySelectorAll("tbody tr")).toHaveLength(2);
  expect(table?.querySelector("tbody tr td:last-child")?.textContent).toBe("1");
  expect(table?.querySelector<HTMLElement>("thead th:last-child")?.style.textAlign).toBe("right");
  expect(root.querySelector("blockquote p")?.textContent).toBe("quoted");
  expect(root.querySelector("hr")).not.toBeNull();
});

it("draws bold, italic, strike and inline code, with code left unparsed", () => {
  const root = draw("**b** *i* _u_ ~~s~~ `**raw** <i>x</i>`");
  expect(root.querySelector("strong")?.textContent).toBe("b");
  expect([...root.querySelectorAll("em")].map((el) => el.textContent)).toEqual(["i", "u"]);
  expect(root.querySelector("del")?.textContent).toBe("s");
  const code = root.querySelector("p > code");
  expect(code?.textContent).toBe("**raw** <i>x</i>");
  expect(code?.children).toHaveLength(0);
});

it("opens safe links in a new tab and shows any other target as text", () => {
  const root = draw("[docs](https://example.com/x) [mail](mailto:a@b.co) [bad](javascript:alert(1)) [data](data:text/html,x) https://bare.example");
  const links = [...root.querySelectorAll("a")];
  expect(links.map((a) => a.getAttribute("href"))).toEqual(["https://example.com/x", "mailto:a@b.co"]);
  for (const a of links) {
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toBe("noreferrer noopener");
  }
  expect(root.textContent).toContain("bad (javascript:alert(1))");
  expect(root.textContent).toContain("data (data:text/html,x)");
  expect(root.textContent).toContain("https://bare.example");
  expect(root.innerHTML).not.toContain('href="javascript');
});

it("shows raw HTML as text and creates no elements from it", () => {
  const root = draw('<script>window.__md_ran = 1</script>\n\n<img src=x onerror="window.__md_ran = 2"> <b>bold?</b>\n\n- <iframe src="https://x"></iframe>');
  expect(document.querySelector("script, img, iframe, b")).toBeNull();
  expect(root.textContent).toContain("<script>window.__md_ran = 1</script>");
  expect(root.textContent).toContain('<img src=x onerror="window.__md_ran = 2">');
  expect((window as unknown as { __md_ran?: number }).__md_ran).toBeUndefined();
});

it("never throws on odd input and redraws when the text changes", () => {
  for (const s of ["", "*", "```", "[a](", "|\n|-|", "- ", ">", "\u0000", "**a", "# ", "1.\n2."]) expect(() => draw(s), JSON.stringify(s)).not.toThrow();
  expect(() => draw(undefined as unknown as string)).not.toThrow();
  expect(draw("first").textContent).toBe("first");
  expect(draw("**second**").querySelector("strong")?.textContent).toBe("second");
});

it("opens a file a reply names, with its line, by press or Enter, and leaves the rest as words", () => {
  const onFile = vi.fn();
  render(<Markdown text={"Fixed `src/cart.ts` and src/cart.ts:17.\n\n- see `res.json` and v1.2.3\n- [web](https://a.example/b.ts)\n\n```ts\nsrc/no.ts\n```"} onFile={onFile} />, document.body);
  const links = [...document.querySelectorAll<HTMLElement>(".md-file")];
  expect(links.map((l) => l.textContent)).toEqual(["src/cart.ts", "src/cart.ts:17"]);
  expect(links[1]?.title).toBe("Open src/cart.ts in the Editor at line 17");
  links[0]?.click();
  links[1]?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  expect(onFile.mock.calls).toEqual([[{ path: "src/cart.ts" }], [{ path: "src/cart.ts", line: 17 }]]);
  expect(document.querySelector("li")?.textContent).toBe("see res.json and v1.2.3");
});

it("keeps file names as plain words where nothing opens them", () => {
  expect(draw("`src/cart.ts` src/cart.ts:17").querySelector("[data-file]")).toBeNull();
});
