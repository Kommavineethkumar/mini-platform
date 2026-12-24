// Code help: a program's words made easier to read, which repairs are in sight, and where things are put.
import { expect, it } from "vitest";
import { infoPlace } from "../../src/code/codeField";
import { pointsBack, readCompletions, readDiagnostic } from "../../src/code/read";
import { SERVERS } from "../../src/code/servers";
import { callAt } from "../../src/code/text";
import { fixName, isAll, saysNothing, shortType, tidyDocs, tidyType } from "../../src/code/tidy";
import { folderOf } from "../../src/code/uri";
import { arrange, counted, type Offer } from "../../src/problems/list";

it("a type without how it was imported, and documentation with plain headings", () => {
  expect(tidyType("(alias) total(order: Order, rate: number): number\nimport total")).toBe("total(order: Order, rate: number): number");
  expect(tidyType("(alias) const a: string\nimport a")).toBe("const a: string");
  expect(tidyType("const a: 'import x'")).toBe("const a: 'import x'");
  const docs = "Adds up.\n\n*@param* `order` — The order.\n\n*@param* `rate` — A share, so `0.2`.\n\n*@returns* — The total.\n\n*@example*\n```ts\n*@param* stays\n```";
  expect(tidyDocs(docs)).toBe("Adds up.\n\n#### Takes\n\n- `order`: The order.\n- `rate`: A share, so `0.2`.\n\n#### Gives back\n\nThe total.\n\n#### Example\n\n```ts\n*@param* stays\n```");
  expect(tidyDocs("*@typeParam* `T` — A thing")).toBe("#### Type param\n\n`T` A thing");
  expect(tidyDocs("*@param* `a`\nIf a is less,\nmore.\n\n*@param* `b`")).toBe("#### Takes\n\n- `a`: \nIf a is less,\nmore.\n- `b`");
  expect(tidyDocs("Plain *words* stay.")).toBe("Plain *words* stay.");
});

it("knows a hover that says nothing, and the type for the end of a row", () => {
  const says = (text: string) => saysNothing({ parts: [{ kind: "code", lang: "ts", text }] });
  expect([says("any"), says("let x: any"), says("(function) bigest: Unknown"), says("let x: {unknown}")]).toEqual([true, true, true, true]);
  expect([says("let x: number"), says("const many: Company")]).toEqual([false, false]);
  expect(saysNothing({ parts: [{ kind: "code", lang: "", text: "any" }, { kind: "markdown", text: "Words." }] })).toBe(false);
  expect(shortType("const orders: Order[]", "orders")).toBe("Order[]");
  expect(shortType("(method) Array<Order>.at(index: number): Order | undefined", "at")).toBe("(index: number): Order | undefined");
  expect(shortType("(property) Order.note?: string | undefined", "note?")).toBe("string | undefined");
  expect(shortType("Auto import from './prices'\n(alias) const formatPrice: (value: number) => string\nimport formatPrice", "formatPrice")).toBe("(value: number) => string");
  expect(shortType("class Shelf", "Shelf")).toBeNull();
});

it("names known repairs plainly and leaves the rest as they are", () => {
  expect(fixName("Change spelling to 'formatPrice'")).toBe("Change to formatPrice");
  expect(fixName("Remove unused declaration for: 'formatPrice'")).toBe("Remove formatPrice");
  expect(fixName("Add import from \"./x\"")).toBe("Add the missing import from \"./x\"");
  expect(fixName("if this is intentional, prefix it with an underscore: `_unused`")).toBe("Rename to _unused");
  expect(fixName("consider cloning it")).toBe("Consider cloning it");
  expect([isAll("Fix all detected spelling errors"), isAll("Delete all unused imports"), isAll("Change spelling to 'all'")]).toEqual([true, true, false]);
});

it("one repair leads, one stands beside it, and \"all\" waits and only when there are more of them", () => {
  const o = (label: string, at: number, more: Partial<Offer> = {}): Offer => ({ label, changes: [{ from: at, to: at + 1, insert: "" }], preferred: false, ...more });
  const names = (list: Offer[]) => { const { first, second, rest } = arrange(list); return [first?.label, second?.label, rest.map((x) => x.label)]; };
  const all = { label: "Fix all", preferred: false, all: true, changes: [{ from: 1, to: 2, insert: "" }, { from: 9, to: 10, insert: "" }] };
  expect(names([o("a", 1), all])).toEqual(["a", undefined, ["Fix all"]]);
  expect(names([o("a", 1), o("Fix all", 1, { all: true })])).toEqual(["a", undefined, []]);
  expect(names([o("b", 2), o("a", 1, { preferred: true }), o("c", 3), all])).toEqual(["a", "b", ["c", "Fix all"]]);
  expect(names([o("b", 2), o("c", 3)])).toEqual([undefined, "b", ["c"]]);
  expect(names([all])).toEqual(["Fix all", undefined, []]);
  expect(counted([{ from: 0, to: 1, words: "x", unused: true, grade: "warning" }, { from: 0, to: 1, words: "y", unused: true, grade: "error" }]).map((p) => p.words)).toEqual(["y"]);
});

it("finds the bracket of the call being written", () => {
  const at = (text: string) => callAt(text, text.length);
  expect(at("total(")).toBe(5);
  expect(at("total(list[0], f(1), ")).toBe(5);
  expect(at("total(\")(\", { a: [1, ")).toBe(5);
  expect(at("total(a, max(b, ")).toBe(12);
  expect(at("don't (x")).toBe(6);
  expect(at("done()")).toBeNull();
});

it("reads the places of a mistake, and tells rust-analyzer's copy of one from a mistake", () => {
  const folder = folderOf("/w"), range = { start: { line: 1, character: 2 }, end: { line: 1, character: 3 } };
  const rel = (message: string) => [{ location: { uri: "file:///w/a.rs", range }, message }];
  expect(readDiagnostic({ range, message: "x", relatedInformation: rel("value moved here") }, folder)?.related).toEqual([{ place: { path: "a.rs", abs: "/w/a.rs", range: { from: { line: 1, col: 2 }, to: { line: 1, col: 3 } } }, message: "value moved here" }]);
  expect(pointsBack(folder, { range, message: "value moved here", relatedInformation: rel("original diagnostic") })?.path).toBe("a.rs");
  expect(pointsBack(folder, { range, message: "x", relatedInformation: rel("value moved here") })).toBeNull();
  expect(pointsBack(folder, { range, message: "x", relatedInformation: rel("Exact error occurred here") })?.path).toBe("a.rs");
  expect(readDiagnostic({ range, message: "x", relatedInformation: rel("Actual error occurred here") }, folder)?.related).toBeUndefined();
});

it("marks TypeScript's names that are in every file, but no keyword", () => {
  const far = SERVERS[0]?.far;
  const items = readCompletions([{ label: "orders", sortText: "11" }, { label: "ondragend", sortText: "15" }, { label: "of", sortText: "15", kind: 14 }, { label: "formatPrice", sortText: "16" }], () => {}, far).items;
  expect(items.filter((i) => i.far).map((i) => i.label)).toEqual(["ondragend"]);
});

it("puts the panel beside the list, or under it in a narrow pane, or over it when the list is over the line", () => {
  const rect = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });
  const place = (space: number, list = rect(40, 100, 320, 280), caret = 80) => infoPlace({ state: { selection: { main: { head: 0 } } }, coordsAtPos: () => rect(40, caret, 41, caret + 18) } as never, list, rect(40, 100, 320, 120), rect(0, 0, 300, 90), rect(8, 0, space, 700));
  expect(place(1000).class).toBe("cm-completionInfo-right");
  expect(place(340)).toMatchObject({ class: "ed-code-info-under", style: expect.stringMatching(/^top: calc\(100% \+ 4px\); left: 0; right: 0/) });
  expect(place(340, rect(40, 300, 320, 480), 500).style).toMatch(/^bottom: calc/);
  expect(place(1000, rect(700, 100, 980, 280)).class).toBe("cm-completionInfo-left");
});
