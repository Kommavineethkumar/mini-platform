// @vitest-environment happy-dom
// Which parts of a page Mini would put on a card it suggests: what stands out as an answer, with the panel around it, and never words.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cardPicksScript, parsePicks } from "./cardPicksScript";

const run = (html: string) => { document.body.innerHTML = html; return parsePicks(new Function(`return (${cardPicksScript()})`)()); };
const at = (html: string) => (run(html) ?? []).map((p) => document.querySelector(p.path)?.id);
beforeEach(() => {
  // Every box is a small one, but for those that say how tall they are.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) { return { width: 300, height: Number(this.getAttribute("data-h") ?? 40), top: 10 } as DOMRect; });
});
afterEach(() => { document.body.innerHTML = ""; vi.restoreAllMocks(); });

const PAGE = `<nav><b>Orders 12</b></nav><main data-h="2000">
  <h1>Your order</h1><p>Thank you for shopping with us. We hope to see you soon again.</p>
  <section id="box"><h2>Status</h2><strong style="font-weight:700;font-size:30px">Out for delivery</strong><span>Arriving by 6 PM</span></section>
  <p>Questions? Read the help pages.</p></main><footer><p>Open 9 to 5</p></footer>`;

it("takes the panel around what stands out, and leaves menus and footers alone", () => { expect(at(PAGE)).toEqual(["box"]); });
it("answers a place, a weight and a number that changes with the words, never the words", () => {
  const a = run(PAGE)?.[0], b = run(PAGE.replace("Out for delivery", "Delivered"))?.[0], again = run(PAGE)?.[0];
  expect(Object.keys(a ?? {}).sort()).toEqual(["path", "score", "words"]);
  expect(a?.score).toBeGreaterThanOrEqual(6);
  expect(b?.path).toBe(a?.path);
  expect(b?.words).not.toBe(a?.words);
  expect(again?.words).toBe(a?.words);
  expect(JSON.stringify([a, b])).not.toMatch(/deliver/i);
});
it("sees progress move, though it has no words", () => {
  const bar = (v: number) => `<main data-h="2000"><section id="up"><h3>Upload</h3><div role="progressbar" aria-valuenow="${v}"></div></section></main>`;
  expect(at(bar(10))).toEqual(["up"]);
  expect(run(bar(10))?.[0]?.words).not.toBe(run(bar(60))?.[0]?.words);
});
it("never takes a part with something to type in, or grows to a big one", () => {
  expect(at(`<main data-h="2000"><section id="f"><label>Amount due 40</label><input value="4111"></section></main>`)).not.toContain("f");
  expect(at(`<main data-h="2000"><section id="big" data-h="900"><strong id="n" style="font-weight:700">12 open</strong></section></main>`)).toEqual(["n"]);
});
it("reads nothing on a page that asks to sign in", () => { expect(run(`<main><b>3 failed</b><input type="password"></main>`)).toBeNull(); });
it("trusts nothing the page answers", () => {
  expect(parsePicks(null)).toBeNull();
  expect(parsePicks({ signIn: false, picks: "x" })).toBeNull();
  expect(parsePicks({ signIn: false, picks: [{ path: "#a", words: 1, score: 999 }, { path: "#a{}<", words: 1, score: 1 }, { path: "#b", words: "x", score: 1 }, null] })).toEqual([{ path: "#a", words: 1, score: 20 }]);
});
it("gives the words only when the agent is to choose, and then none that somebody typed", () => {
  document.body.innerHTML = PAGE.replace("</main>", `<section id="f"><b>Amount 40</b><input value="4111 SECRET"><p contenteditable>9 SECRET</p></section></main>`);
  const said = parsePicks(new Function(`return (${cardPicksScript(true)})`)());
  expect(said?.[0]?.text).toContain("Out for delivery");
  expect(JSON.stringify(said)).not.toContain("SECRET");
  expect(parsePicks({ signIn: false, picks: [{ path: "#a", words: 1, score: 1, text: `a\u202eb${"x".repeat(500)}` }] })?.[0]?.text?.length).toBeLessThanOrEqual(160);
});
