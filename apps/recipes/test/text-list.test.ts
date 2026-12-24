// `recipes.text.list.v1` (src/textList.ts): what is picked, how it is sorted, grouped and cut, and that nothing a list holds can
// change the shape of the text it becomes.
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { type TextListInput, TEXT_MOST, shortDate, textList } from "../src/textList";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const NOW = Date.UTC(2026, 11, 24, 9, 0);
const IST = 330;
const run = (input: TextListInput, tz = 0) => textList(input, { tz, now: NOW });
const TODOS = [
  { text: "Call Sam", noteTitle: "Home", due: "2026-12-26", updatedAt: NOW - 1000 },
  { text: "Pay rent", noteTitle: "Home", updatedAt: NOW - 3000 },
  { text: "Send slides", noteTitle: "Work", due: "2026-12-24", updatedAt: NOW - 2000, tags: ["urgent", "team"] },
];

describe("a line for each thing", () => {
  it("fills in the line, the number and nested fields, and names a thing when no line is given", () => {
    expect(run({ items: TODOS, line: "- {{item.text}} ({{ item.noteTitle }})" })).toEqual({ text: "- Call Sam (Home)\n- Pay rent (Home)\n- Send slides (Work)", count: 3, shown: 3 });
    expect(run({ items: [{ a: { b: 1 } }, { a: {} }], line: "{{itemNumber}}. {{item.a.b}} end" }).text).toBe("1. 1 end\n2.  end");
    expect(run({ items: ["one", 2, { title: "Three" }, { name: "Four" }] }).text).toBe("- one\n- 2\n- Three\n- Four");
    expect(run({ items: TODOS, line: "{{item.tags}}{{today}}" }).text).toBe("\n\nurgent, team");
  });

  it("takes a list or the JSON text of one, and nothing for nothing", () => {
    expect(run({ items: JSON.stringify(TODOS) }).count).toBe(3);
    for (const items of ["", null, [], "[]"]) expect(run({ items, empty: "No open to-dos." })).toEqual({ text: "No open to-dos.", count: 0, shown: 0 });
    expect(run({ items: [] }).text).toBe("");
    for (const items of ["hello", { a: 1 }, 5, '{"a":1}']) expect(() => run({ items }), JSON.stringify(items)).toThrow(/must be a list/);
    expect(() => run({} as never)).toThrow(/required/);
  });

  it("picks by a field: some, none, equals, contains, after and before, dates against times too", () => {
    const texts = (where: unknown) => run({ items: TODOS, line: "{{item.text}}", where: where as never }).text.split("\n").filter(Boolean);
    expect(texts({ field: "due", is: "some" })).toEqual(["Call Sam", "Send slides"]);
    expect(texts({ field: "due", is: "none" })).toEqual(["Pay rent"]);
    expect(texts({ field: "noteTitle", is: "equals", value: "home" })).toEqual(["Call Sam", "Pay rent"]);
    expect(texts({ field: "text", is: "contains", value: "S" })).toEqual(["Call Sam", "Send slides"]);
    expect(texts({ field: "tags", is: "contains", value: "team" })).toEqual(["Send slides"]);
    expect(texts({ field: "due", is: "after", value: "2026-12-24" })).toEqual(["Call Sam"]);
    expect(texts({ field: "due", is: "before", value: NOW + 86_400_000 })).toEqual(["Send slides"]);
    expect(texts({ field: "item.updatedAt", is: "after", value: String(NOW - 2500) })).toEqual(["Call Sam", "Send slides"]);
    expect(run({ items: [{ n: 2 }, { n: 10 }, { n: "x" }], line: "{{item.n}}", where: { field: "n", is: "after", value: "2" } }).text).toBe("10");
    expect(() => texts({ field: "due", is: "after" })).toThrow(/missing the value/);
    expect(() => texts({ field: "due", is: "like", value: 1 })).toThrow(/some, none/);
    expect(() => texts({ is: "some" })).toThrow(/name of a field/);
  });

  it("sorts numbers as numbers, words as words, newest first by the field that says when, and what has none last", () => {
    const by = (o: Partial<TextListInput>) => run({ items: TODOS, line: "{{item.text}}", ...o }).text.split("\n");
    expect(by({ sortBy: "due" })).toEqual(["Send slides", "Call Sam", "Pay rent"]);
    expect(by({ sortBy: "due", newestFirst: true })).toEqual(["Call Sam", "Send slides", "Pay rent"]);
    expect(by({ newestFirst: true })).toEqual(["Call Sam", "Send slides", "Pay rent"]);
    expect(by({ sortBy: "text", newestFirst: true })).toEqual(["Send slides", "Pay rent", "Call Sam"]);
    expect(run({ items: [10, 9, 100].map((n) => ({ n })), line: "{{item.n}}", sortBy: "n" }).text).toBe("9\n10\n100");
  });

  it("cuts to the limit asked for, and says what is left out only when nobody asked", () => {
    const many = Array.from({ length: 140 }, (_, i) => `t${i}`);
    expect(run({ items: many, limit: 2 })).toEqual({ text: "- t0\n- t1", count: 140, shown: 2 });
    const all = run({ items: many });
    expect(all).toMatchObject({ count: 140, shown: 100 });
    expect(all.text.endsWith("- t99\nAnd 40 more.")).toBe(true);
    const long = run({ items: many.map((t) => t + "x".repeat(900)), limit: 100 });
    expect(long.text.length).toBeLessThan(TEXT_MOST + 100);
    expect(long.text).toMatch(new RegExp(`And ${100 - long.shown} more\\.$`));
    expect(() => run({ items: many, limit: 0 })).toThrow(/1 to 1,000/);
  });

  it("puts the things under headings, in the order they stand, those without one last", () => {
    expect(run({ items: [{ text: "x" }, ...TODOS], line: "- {{item.text}}", groupBy: "noteTitle" }).text)
      .toBe("### Home\n\n- Call Sam\n- Pay rent\n\n### Work\n\n- Send slides\n\n### Other\n\n- x");
    expect(run({ items: TODOS, line: "- {{item.text}}", groupBy: "updatedAt", dateFields: ["updatedAt"] }).text).toBe("### 24 Dec\n\n- Call Sam\n- Pay rent\n- Send slides");
  });

  it("writes dates short, where the person is", () => {
    expect(shortDate(NOW, IST, NOW)).toBe("24 Dec 14:30");
    expect(shortDate("2026-12-24", IST, NOW)).toBe("24 Dec");
    expect(shortDate("2025-12-24T20:00:00Z", IST, NOW)).toBe("25 Dec 2025 01:30");
    expect(shortDate("2026-12-24T09:05", IST, NOW)).toBe("24 Dec 09:05");
    expect(shortDate("soon", IST, NOW)).toBeUndefined();
    expect(run({ items: [{ at: NOW, d: "soon" }], line: "{{item.at}} {{item.d}}", dateFields: ["at", "d"] }, IST).text).toBe("24 Dec 14:30 soon");
  });
});

describe("what a list holds is data", () => {
  it("one thing is one line: breaks, hidden and control characters go", () => {
    expect(run({ items: ["a\n# Big\n- b\u2028c\u200b\u0007d"] }).text).toBe("- a # Big - b cd".replace("cd", "c d"));
  });
  it("words that would start a heading, a list, a box, a quote or a rule are made plain, at the start of a line only", () => {
    const line = (text: string, l = "- {{item}}") => run({ items: [text], line: l }).text;
    expect(line("# Big")).toBe("- \\# Big");
    expect(line("- x")).toBe("- \\- x");
    expect(line("[ ] do it")).toBe("- \\[ ] do it");
    expect(line("> 5 people")).toBe("- \\> 5 people");
    expect(line("1. first")).toBe("- 1\\. first");
    expect(line("---", "{{item}}")).toBe("\\---");
    expect(line("===", "{{item}}")).toBe("\\===");
    expect(line("```sh", "{{item}}")).toBe("\\```sh");
    expect(line("# Big", "- [ ] {{item}}")).toBe("- [ ] \\# Big");
    expect(line("# Big", "- About {{item}}")).toBe("- About # Big");
    for (const same of ["#tag", "-5 degrees", "*bold* word", "1.5 litres", "a - b"]) expect(line(same), same).toBe(`- ${same}`);
    expect(run({ items: [{ g: "# x\ny", t: "a" }], line: "- {{item.t}}", groupBy: "g" }).text).toBe("### \\# x y\n\n- a");
  });
  it("a template inside a value is only words", () => {
    expect(run({ items: [{ a: "{{item.b}}", b: "secret" }], line: "- {{item.a}}" }).text).toBe("- {{item.b}}");
  });
});

it("is an action of its own that only reads, in the device's time zone unless told", async () => {
  const a = manifest.actions.find((x) => x.id === "recipes.text.list.v1");
  expect(a).toMatchObject({ sideEffect: "none", handler: "worker" });
  const f = fakeCtx({});
  f.store.set("device", { tzOffsetMinutes: IST });
  const input = { items: [{ at: Date.UTC(2020, 0, 1) }], line: "{{item.at}}", dateFields: ["at"] };
  expect((await worker["recipes.text.list.v1"](input, f.ctx)).text).toBe("1 Jan 2020 05:30");
  expect((await worker["recipes.text.list.v1"]({ ...input, tzOffsetMinutes: 0 }, f.ctx)).text).toBe("1 Jan 2020 00:00");
  expect(f.invoked).toEqual([]);
});
