// @vitest-environment happy-dom
// Find in the open article, over the stand-in host: what is found, the keys, and that the article itself is not changed.
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { findAll, readText } from "../src/ui/findText";
import { all, button, calls, key, must, press, row, settle, start, stop } from "./ui.setup";
afterEach(() => { stop(); vi.unstubAllGlobals(); painted.clear(); });

/** The engine's own marks, as far as the view uses them. */
const painted = new Map<string, Range[]>();
const canPaint = () => { vi.stubGlobal("Highlight", class { constructor(...r: Range[]) { return r as never; } }); vi.stubGlobal("CSS", { escape: CSS.escape.bind(CSS), highlights: painted }); };
const mod = async (k: string, shiftKey = false, on: Element = document.activeElement ?? document.body) => { const e = new KeyboardEvent("keydown", { key: k, ctrlKey: true, shiftKey, bubbles: true, cancelable: true }); await act(async () => { on.dispatchEvent(e); }); await settle(); return e; };
const enter = async (shiftKey = false) => { await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey, bubbles: true, cancelable: true })); }); await settle(); };
const field = () => must(document.querySelector<HTMLInputElement>(".find input"), "the bar");
const look = async (words: string) => { await act(async () => { field().value = words; field().dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const count = () => document.querySelector(".find-count")?.textContent;
const here = () => painted.get("article-found-here")?.map(String);
const html = (s: string) => { const d = document.createElement("div"); d.append(...new DOMParser().parseFromString(s, "text/html").body.childNodes); document.body.append(d); return d; };
const found = (s: string, words: string) => { const d = html(s), page = readText([d]); const out = findAll(page.text, words).map((m) => page.rangeOf(m)?.toString()); d.remove(); return out; };

it("finds words that cross a bold span, a link or a line, and none that cross two paragraphs", () => {
  expect(found("<p>That ni<strong>ght the t</strong>ide came <a>in</a>, at night</p>", "night the tide")).toEqual(["night the tide"]);
  expect(found("<p>That ni<strong>ght</strong> at NIGHT</p>", "Night")).toEqual(["night", "NIGHT"]);
  expect(found("<p>one\n  two</p><p>one</p><p>two</p>", "one two")).toEqual(["one\n  two"]);
  expect(found("<ul><li>tide<ul><li>table</li></ul></li></ul><table><tr><td>ti</td><td>de</td></tr></table>", "tide")).toEqual(["tide"]);
});
it("finds other scripts, accents in one piece or two, and quotes as the keyboard has them", () => {
  expect(found("<p>மாலையில் <b>பேருந்து</b> நிறுத்தத்தில்</p>", "பேருந்து நிறு")).toEqual(["பேருந்து நிறு"]);
  expect(found("<p>雨の日の<em>本棚</em></p>", "の本棚")).toEqual(["の本棚"]);
  expect(found("<p>مدونة البحر</p>", "البحر")).toEqual(["البحر"]);
  expect(found("<p>Cafe\u0301 and Caf\u00e9 ДОЖДЬ</p>", "caf\u00e9")).toEqual(["Cafe\u0301", "Caf\u00e9"]);
  expect(found("<p>ДОЖДЬ 😀 x</p>", "дождь 😀")).toEqual(["ДОЖДЬ 😀"]);
  expect(found("<p>“It’s\u00a0home”</p>", `"it's home"`)).toEqual(["“It’s\u00a0home”"]);
});
it("reads what is typed as words, not as a pattern", () => {
  expect(found("<p>a.b (c) [d] a+b \\ $5 a/b</p>", "a.b (c) [d]")).toEqual(["a.b (c) [d]"]);
  expect(found("<p>aab</p>", "a+b")).toEqual([]);
  expect(found("<p>x</p>", "   ")).toEqual([]);
  expect(found("<p>x</p>", "\ufffc")).toEqual([]);
});
it("is quick with a long article", () => {
  const text = "The tide came in and all four of them left. ".repeat(12_000), at = performance.now();
  expect(findAll(text, "e")).toHaveLength(60_000);
  expect(performance.now() - at).toBeLessThan(1500);
});

it("opens with the find keys, steps with Enter and Shift+Enter round the ends, and closes with Escape", async () => {
  canPaint();
  await start();
  expect((await mod("f")).defaultPrevented).toBe(false); // no article is open: the keys do what they always do
  await press(row("post:tidepoolnotes:limpet"));
  await settle(30); // its pictures
  const before = must(document.querySelector(".art")).outerHTML;
  expect((await mod("f")).defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(field());
  await look("home scar");
  expect(count()).toBe("1 of 2");
  expect(here()).toEqual(["home scar"]);
  await enter();
  expect(count()).toBe("2 of 2");
  await enter();
  expect(count()).toBe("1 of 2");
  await enter(true);
  expect(count()).toBe("2 of 2");
  await mod("g");
  expect(count()).toBe("1 of 2");
  await look("no such words");
  expect(count()).toBe("No matches");
  expect(button("Next match").hasAttribute("disabled")).toBe(true);
  expect(here()).toBeUndefined();
  expect(must(document.querySelector(".art")).outerHTML).toBe(before);
  await key("Escape");
  expect(document.querySelector(".find")).toBeNull();
  expect(painted.size).toBe(0);
  expect(document.querySelector(".pane")).not.toBeNull();
  await key("Escape");
  expect(document.querySelector(".pane")).toBeNull();
});
it("is in the menu, starts with the words chosen in the article, and searches the whole post once it is here", async () => {
  await start();
  await press(row("post:harbourledger:ledger-0"));
  const p = must(document.querySelector(".art-body p")), words = must(document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode());
  const r = document.createRange(); r.setStart(words, 4); r.setEnd(words, 8);
  window.getSelection()?.removeAllRanges(); window.getSelection()?.addRange(r);
  await press("More for this article"); await press(must(all('[role="menuitem"]').find((m) => m.textContent?.startsWith("Find in this article"))));
  expect(field().value).toBe("lamp");
  expect(count()).toBe("1 of 1");
  await press("Get the whole post");
  expect(count()).toBe("1 of 2");
  await press("Close find");
  await mod("f");
  expect(field().value).toBeTruthy();
});
it("lays boxes over the text where the engine cannot paint, and takes them away", async () => {
  await start();
  await press(row("post:tidepoolnotes:limpet"));
  await mod("f"); await look("limpet");
  expect(count()).toMatch(/^1 of \d+$/);
  expect(document.querySelector(".pane .scroll > .found-boxes")?.getAttribute("aria-hidden")).toBe("true");
  await press("Close find");
  expect(document.querySelector(".found-boxes")).toBeNull();
});
it("does not take a jump to the last match for reading to the end", async () => {
  await start({ params: { tab: "saved" } });
  await press(row("page:queue"));
  await mod("f"); await look("queue");
  const scroller = must(document.querySelector(".pane .scroll"));
  const told = () => calls("articles.saved.progress.v1").length;
  const before = told();
  await act(async () => { scroller.dispatchEvent(new Event("scroll")); });
  await settle(1000);
  expect(told()).toBe(before);
  await press("Close find");
  await act(async () => { scroller.dispatchEvent(new Event("scroll")); });
  await settle(1000);
  expect(told()).toBe(before + 1);
});
