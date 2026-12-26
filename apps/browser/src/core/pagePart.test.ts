// Finding a part of a page again. The sample pages and the ways they change are test-support/changedPages.ts. Two things are held here:
// never another part than the one that was picked, on any page after any change, and how often the right one is found.
import { describe, expect, it } from "vitest";
import { CHANGES, PAGES, changed, marked, page, partsOf, says, without, type Node } from "../test-support/changedPages";
import { describePart, findPart, followablePart, readPartRef, type PartRef } from "./pagePart";
import { linesOf, treeOfAnswer, treeOfHtml, withoutPart, wordsOf, type PageTree, type TreeEl } from "./pagePartTree";

const tight = (s: string) => s.replace(/\s+/g, "");
/** The place of the part a person points at. */
const placeOf = (body: Node, pick: string, after = false): number => treeOfHtml(page(marked(body, pick), after)).els.findIndex((e) => e.at.role === "picked");
const picks = Object.entries(PAGES).flatMap(([name, body]) => [...partsOf(body).keys()].map((pick) => ({ name, body, pick })));
const refs = new Map<string, PartRef>();
for (const { name, body, pick } of picks) { const d = describePart(treeOfHtml(page(body)), placeOf(body, pick)); if (d.ok) refs.set(`${name}/${pick}`, d.ref); }

/** What is not found after each change. A redesign that takes away names, neighbours and classes at once leaves nothing to go by. */
const LOST: Record<string, string[]> = {
  "no ids or marks": ["shop/price"], "boxes for tables and lists": ["boxes/waits"], "a redesign": ["shop/price", "status/overall", "status/services", "boxes/stats"],
};

describe("on sample pages that change", () => {
  it("describes every part, small enough to keep, and reads it back the same", () => {
    expect(refs.size).toBe(picks.length);
    for (const ref of refs.values()) { expect(readPartRef(JSON.parse(JSON.stringify(ref)))).toEqual(ref); expect(JSON.stringify(ref).length).toBeLessThan(4000); }
  });
  for (const [change, how] of Object.entries(CHANGES)) it(`${change}: finds the same part, or none`, () => {
    const lost: string[] = [];
    for (const { name, body, pick } of picks) {
      const next = changed(body, how), tree = treeOfHtml(page(next, true)), got = findPart(tree, refs.get(`${name}/${pick}`) as PartRef);
      if (!got.el) lost.push(`${name}/${pick}`);
      else if (got.el.i !== placeOf(next, pick, true)) expect(tight(wordsOf(tree, got.el)), `${name}/${pick}`).toBe(tight(says(partsOf(next).get(pick) as Node, true)));
    }
    expect(lost).toEqual(LOST[change] ?? []);
  });
  it("answers with nothing when the part, or its row, was taken off the page, whatever else changed", () => {
    let tried = 0;
    for (const { name, body, pick } of picks) for (const row of [false, true]) for (const [change, how] of Object.entries(CHANGES)) {
      const less = without(body, pick, row);
      if (!less) continue;
      const tree = treeOfHtml(page(changed(less, how), true)), got = findPart(tree, refs.get(`${name}/${pick}`) as PartRef);
      tried++;
      expect(got.el && wordsOf(tree, got.el), `${name}/${pick} without its ${row ? "row" : "place"}, ${change}`).toBeNull();
    }
    expect(tried).toBe(400);
  });
});

/** The place of the smallest element that says just this. */
const saying = (tree: PageTree, text: string): number => { const all = tree.els.filter((e) => wordsOf(tree, e) === text); return all[all.length - 1]?.i ?? -1; };
const allLines = (tree: PageTree): string[] => linesOf(tree, tree.els[0] as TreeEl);
const pickIn = (html: string, text: string) => { const tree = treeOfHtml(html); return describePart(tree, saying(tree, text)); };
const found = (html: string, d: ReturnType<typeof pickIn>): string | null => { if (!d.ok) throw new Error(d.why); const tree = treeOfHtml(html), f = findPart(tree, d.ref); return f.el && linesOf(tree, f.el).join(" / "); };

describe("rows that look alike", () => {
  const list = (...rows: [string, string][]) => `<main><h1>Orders</h1><table><tr><th>Order</th><th>State</th></tr>${rows.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join("")}</table></main>`;
  it("goes by the name of the row, not by its number or by what it says", () => {
    const d = pickIn(list(["#4821", "Packed"], ["#4822", "Sent"], ["#4823", "Packed"]), "Sent");
    expect(found(list(["#4824", "Sent"], ["#4823", "Sent"], ["#4822", "Delivered"], ["#4821", "Sent"]), d)).toBe("Delivered");
    expect(found(list(["#4824", "Sent"], ["#4823", "Sent"], ["#4821", "Sent"]), d)).toBeNull();
  });
  it("goes by the head of the column when a column is added", () => {
    const d = pickIn(list(["#4821", "Packed"], ["#4822", "Sent"]), "Sent");
    expect(found("<main><h1>Orders</h1><table><tr><th>Order</th><th>Price</th><th>State</th></tr><tr><td>#4821</td><td>€2</td><td>Packed</td></tr><tr><td>#4822</td><td>€9</td><td>Delivered</td></tr></table></main>", d)).toBe("Delivered");
  });
  it("refuses a row with no name of its own, and offers the list around it", () => {
    const html = `<main><h1>Queue</h1><ul>${["10:20", "10:40", "11:00"].map((t) => `<li>${t}</li>`).join("")}</ul></main>`, tree = treeOfHtml(html);
    expect(pickIn(html, "10:40")).toEqual({ ok: false, why: "alike" });
    const around = followablePart(tree, saying(tree, "10:40"));
    expect([around?.wider, around?.el.tag]).toEqual([true, "ul"]);
  });
  it("offers nothing when only the whole page would do", () => {
    const tree = treeOfHtml("<main><p>10:20</p><p>10:40</p><p>11:00</p></main>");
    expect(followablePart(tree, saying(tree, "10:40"))).toBeNull();
  });
});

describe("what a part may say", () => {
  it("follows a part that is only a number", () => {
    const at = (n: string) => `<main><h1>Dollar today</h1><div><span>One dollar is</span><strong>${n}</strong><span>rupees</span></div><p>From the central bank.</p></main>`;
    expect(found(at("85.02"), pickIn(at("84.91"), "84.91"))).toBe("85.02");
  });
  it("follows text that no longer shares a word with what it said, between the same neighbours", () => {
    const at = (t: string) => `<main><h1>Ferry</h1><p>Lines run every day.</p><p>${t}</p><p>Buy a ticket on board.</p></main>`;
    expect(found(at("Cancelled because of storm"), pickIn(at("Sailing on time"), "Sailing on time"))).toBe("Cancelled because of storm");
  });
  it("does not take the next line for one that went away", () => {
    const d = pickIn("<main><h1>Ferry</h1><p>Lines run every day.</p><p>Sailing on time</p><p>Buy a ticket on board.</p></main>", "Sailing on time");
    expect(found("<main><h1>Ferry</h1><p>Lines run every day.</p><p>Buy a ticket on board.</p></main>", d)).toBeNull();
  });
  it("is unsure when what it said now stands in another line like it", () => {
    const at = (...lines: string[]) => `<main><h1>Bays</h1><div><h3>North side</h3>${lines.map((l) => `<p>${l}</p>`).join("")}<b>South side</b></div></main>`;
    const d = pickIn(at("Bus to Oslo", "Bus to Lyon", "Gates open early"), "Bus to Lyon");
    expect(found(at("Bus to Lyon", "Bus to Oslo", "Gates open early"), d)).not.toBe("Bus to Oslo");
    expect(found(at("Bus to Oslo", "Bus to Graz", "Gates open early"), d)).toBe("Bus to Graz");
  });
});

describe("the page of an open tab", () => {
  const answer = (rate: string) => ({ v: 1, cut: false, page: ["body", 0, ["main", 0, ["h2", 0, "Rate"], ["x-rate", 0, ["+shadow", 0, ["div", { class: "box" }, ["span", 0, "Dollar: "], ["*b", 0, rate]]]], ["iframe", { id: "q" }, ["=body", 0, ["p", 0, "Queue: ", ["b", 0, "12"]]]]]] });
  it("holds what stands in its components and frames, and says so", () => {
    const tree = treeOfAnswer(answer("84.91")) as PageTree;
    expect(allLines(tree)).toEqual(["Rate", "Dollar: 84.91", "Queue: 12"]);
    const d = describePart(tree, tree.picked as number);
    expect(d).toMatchObject({ ok: true, ref: { deep: "shadow", beside: { t: "dollar", firm: true } } });
    const next = treeOfAnswer(answer("85.02")) as PageTree, f = findPart(next, (d as { ref: PartRef }).ref);
    expect(f.el && wordsOf(next, f.el)).toBe("85.02");
  });
  it("is read as a stranger's answer", () => {
    for (const bad of [null, 1, "x", {}, { v: 2, page: ["body", 0] }, { v: 1, page: "body" }, { v: 1, page: [7] }, { v: 1, page: ["script", 0, "x"] }, { v: 1, page: ["<b>", 0] }]) expect(treeOfAnswer(bad)).toBeNull();
    const tree = treeOfAnswer({ v: 1, page: ["body", { onload: "x", id: 7, class: "a", href: "y".repeat(900) }, 5, null, ["script", 0, "bad"], ["p", null, "ok\u0001\u202e"]] }) as PageTree;
    expect(tree.els.map((e) => [e.tag, e.at])).toEqual([["body", { class: "a" }], ["p", {}]]);
    expect(allLines(tree)).toEqual(["ok"]);
    let deep: unknown[] = ["b", 0, "x"];
    for (let i = 0; i < 3000; i++) deep = ["div", 0, deep];
    expect(treeOfAnswer({ v: 1, page: ["body", 0, deep] })?.cut).toBe(true);
  });
});

it("reads neither what people type nor what the page hides", () => {
  const tree = treeOfHtml(`<main><p>Shown</p><p hidden>one</p><p style="display: none">two</p><input value="three"><textarea>four</textarea><div contenteditable>five</div><script>six</script><select><option>seven</select></main>`);
  expect(allLines(tree)).toEqual(["Shown"]);
});
it("takes a part off without touching the rest", () => {
  const tree = treeOfHtml("<main><p>One</p><div><b>Two</b></div><p>Three</p></main>"), less = withoutPart(tree, tree.els[saying(tree, "Two")] as TreeEl);
  expect(allLines(less)).toEqual(["One", "Three"]);
  expect(less.els.map((e) => [e.i, e.last, e.up])).toEqual(less.els.map((e, i) => [i, e.last, e.up]));
});
it("refuses a description that is not whole", () => {
  const ref = refs.get("orders/status") as PartRef;
  for (const bad of [null, [], {}, { ...ref, v: 2 }, { ...ref, tag: "a b" }, { ...ref, path: "" }, { ...ref, items: [{ up: 1, keys: [] }] }, { ...ref, items: [{ up: -1, keys: ref.items[0]?.keys }] }]) expect(readPartRef(bad)).toBeNull();
  expect(readPartRef({ ...ref, extra: "x", name: "a\u202eb", words: ["ok", 7] })).toMatchObject({ name: "a b", words: ["ok"] });
  expect(readPartRef({ ...ref, extra: "x" })).not.toHaveProperty("extra");
});
it("is quick on a long page made of rows that all look alike", () => {
  const html = `<main><h1>All</h1><table>${Array.from({ length: 3000 }, (_, i) => `<tr><td><a href="/o/${10000 + i}">Order ${10000 + i}</a></td><td>Packed</td><td>Item</td></tr>`).join("")}</table></main>`, tree = treeOfHtml(html), at = saying(tree, "Order 12500");
  const from = performance.now(), d = followablePart(tree, at);
  expect(d && wordsOf(tree, d.el)).toBe("Order 12500 Packed Item");
  expect(performance.now() - from).toBeLessThan(4000);
});
