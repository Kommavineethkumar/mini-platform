// @vitest-environment happy-dom
// Click to edit, the rules under it (core/hand.ts): a change by hand goes into the page in one marked block or in place, reads back,
// comes off again, stays through the model's next change, and never takes a value that was not checked.
import { describe, expect, it } from "vitest";
import { sanitize } from "../src/core/app/sanitize";
import { hasPress, opensLink, pressBootSource } from "../src/core/app/press";
import { appBootSource } from "../src/core/app/runtime";
import { applyHand, carryHand, cleanLook, handMade, type HandOp, lookAt, moveOps, pageOf, putBack, readPress, webAddress, writerOf } from "../src/core/hand";
import { readPart } from "../src/core/handFrame";

const PAGE = pageOf(`<!doctype html><html><head><title>Plants</title><style>:root { --accent: #2f7d4f; } .row { padding: 8px; }</style></head><body>
<h1>My plants</h1><p>Water &amp; light</p>
<button id="add" type="button">Add a plant</button><button type="button" class="quiet">More</button>
<section id="tips"><p>Tips</p></section><ul id="list"></ul>
<input id="name" placeholder="Name">
<script>document.getElementById("list").textContent = "Nothing here yet";</script></body></html>`);
const src = (tag: string) => PAGE.indexOf(tag);
const put = (...ops: HandOp[]) => applyHand(PAGE, ops).html;
const H1 = src("<h1>"), ADD = src("<button"), NAME = src("<input");

describe("changing a part by hand", () => {
  it("changes words in place, as text and never as tags", () => {
    const html = put({ k: "words", src: H1, n: 0, before: "My plants", after: "Our <b>green</b> friends" });
    expect(html).toContain("<h1>Our &lt;b&gt;green&lt;/b&gt; friends</h1>");
  });

  it("does not touch words that are not what they were", () => {
    const { html, lost } = applyHand(PAGE, [{ k: "words", src: H1, n: 0, before: "Other words", after: "New" }]);
    expect(html).toBe(PAGE);
    expect(lost.length).toBe(1);
  });

  it("tells the page's own words from those the app writes", () => {
    expect(writerOf(PAGE, H1, 0, "My plants")).toBe("page");
    expect(writerOf(PAGE, null, 0, "Nothing here yet")).toBe("code");
    expect(writerOf(PAGE, null, 0, "Monstera, watered Monday")).toBe("app");
    const set = (code: string) => PAGE.replace("<script>", `<script>${code}\n`);
    expect(writerOf(set('$("add").textContent = view.word;'), ADD, 0, "Add a plant")).toBe("app");
    // It starts from the page's words and writes those back.
    expect(writerOf(set('const A = { words: $("add").textContent, n: 1 }; $("add").replaceChildren(A.words);'), ADD, 0, "Add a plant")).toBe("page");
  });

  it("keeps looks in one readable block that survives the page's own check, and reads them back", () => {
    const html = put({ k: "look", at: { src: H1, rel: "" }, name: "Heading: My plants", look: { color: "var(--accent)", size: 32 }, shape: {} },
      { k: "look", at: { src: src("<ul"), rel: " > li.row" }, name: "All rows like this", look: { background: "#ffeecc", corners: 16 }, shape: {} });
    expect(html.match(/<style data-mini-hand/g)).toHaveLength(1);
    expect(html).toContain("/* All rows like this */");
    expect(html).toMatch(/#list > li\.row \{/);
    expect(sanitize(html).html).toBe(html);
    expect(lookAt(html, { src: html.indexOf("<h1"), rel: "" })).toEqual({ color: "var(--accent)", size: 32 });
    expect(handMade(html).map((m) => [m.name, m.what])).toEqual([["Heading: My plants", "Text color and size"], ["All rows like this", "Background and corners"]]);
    // Both put back, the block is gone.
    let back = html;
    for (const m of handMade(html)) back = putBack(back, m.key);
    expect(back).not.toContain("<style data-mini-hand");
  });

  it("drops every value it does not know", () => {
    expect(cleanLook({ color: "red;} body{display:none", background: "url(https://x.test)", size: 9999, weight: 450, align: "left", hidden: "yes", width: "10vw" } as never)).not.toHaveProperty("color");
    expect(cleanLook({ background: "url(https://x.test)" } as never)).toEqual({});
    expect(webAddress("javascript:alert(1)")).toBeNull();
    expect(webAddress("example.com/a")).toBe("https://example.com/a");
    expect(readPart({ kind: "button" })).toBeNull();
  });

  it("says what a press does with words on the tag, run by Mini's own handler", () => {
    const html = put({ k: "press", src: ADD, name: "Button: Add a plant", press: { does: "toggle", target: { src: src("<section"), name: "Tips" }, closed: true, ask: "Show \"tips\"?" } });
    expect(html).toContain('data-hand-press="toggle"');
    expect(html).toContain('data-hand-to="#tips"');
    expect(readPress(html, html.indexOf("<button"))).toMatchObject({ does: "toggle", closed: true, ask: "Show \"tips\"?" });
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(hasPress(html)).toBe(true);
    expect(appBootSource({} as never, html).includes(pressBootSource(html))).toBe(true);
    expect(hasPress(PAGE)).toBe(false);
    expect(opensLink(put({ k: "press", src: ADD, name: "Add", press: { does: "link", to: "https://example.com/" } }))).toBe(true);
    const back = putBack(html, handMade(html)[0].key);
    expect(hasPress(back)).toBe(false);
  });

  it("changes a field's hint and what it asks for", () => {
    const html = put({ k: "attr", src: NAME, attr: "placeholder", value: "What is it \"called\"?" }, { k: "attr", src: NAME, attr: "required", value: "" });
    const el = new DOMParser().parseFromString(html, "text/html").querySelector("input") as HTMLInputElement;
    expect(el.getAttribute("placeholder")).toBe("What is it \"called\"?");
    expect(el.hasAttribute("required")).toBe(true);
  });
});

describe("what comes after", () => {
  const made = put({ k: "look", at: { src: src('<button type="button" class="quiet"'), rel: "" }, name: "Button: More", look: { weight: 700 }, shape: { button: true } },
    { k: "press", src: ADD, name: "Button: Add a plant", press: { does: "link", to: "https://example.com/" } });

  it("a model that wrote the page again without the hand changes does not lose them", () => {
    const again = PAGE.replace("<h1>My plants</h1>", "<h1>My plants</h1><p>New here</p>");
    const kept = carryHand(made, again);
    expect(kept).toContain("New here");
    expect(kept).toContain("<style data-mini-hand");
    expect(kept).toMatch(/<button[^>]*data-hand="[^"]+"[^>]*>More/);
    expect(kept).toMatch(/id="add"[^>]*data-hand-press="link"/);
  });

  it("what the model kept or changed on purpose stays as the model has it", () => {
    const again = made.replace("https://example.com/", "https://example.org/");
    expect(carryHand(made, again)).toBe(again);
  });

  it("changes in hand move to the same parts of the next version, and say which are gone", () => {
    const next = PAGE.replace("<h1>My plants</h1>", "").replace("<p>Water", "<p>New</p><p>Water");
    const { ops, lost } = moveOps([{ k: "words", src: H1, n: 0, before: "My plants", after: "x" }, { k: "attr", src: NAME, attr: "required", value: "" }], PAGE, next);
    expect(lost).toBe(1);
    expect(ops).toEqual([{ k: "attr", src: next.indexOf("<input"), attr: "required", value: "" }]);
  });
});
