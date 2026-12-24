// `recipes.text.lines.v1` and `recipes.text.join.v1` (src/textParts.ts), and a step's input fitted to its action (src/fitInput.ts).
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { fitInput } from "../src/fitInput";
import { TEXT_MOST } from "../src/textList";
import { textJoin, textLines, webAddress } from "../src/textParts";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const O = { tz: 0, now: Date.UTC(2026, 11, 24, 9, 0) };

describe("lines", () => {
  it("keeps each line once, without empty ones and list marks", () => {
    expect(textLines({ text: "one\r\n\n  - two \n* one\n• three\r" })).toEqual({ items: ["one", "two", "three"], count: 3, left: [], note: "" });
    expect(textLines({ text: " \n" })).toMatchObject({ items: [], count: 0, note: "" });
    expect(() => textLines(undefined)).toThrow(/required/);
    expect(() => textLines({ text: "a", kind: "email" as never })).toThrow(/web address/);
    expect(() => textLines({ text: "a", limit: 0 })).toThrow(/1 to 1,000/);
  });
  it("keeps web addresses, adds https, and says which lines it left out and why", () => {
    const r = textLines({ kind: "web address", text: "example.com\nhttps://mini.dev/a?b=1#c\nfoo bar\nexample.com\njavascript:alert(1)" });
    expect(r.items).toEqual(["https://example.com", "https://mini.dev/a?b=1#c"]);
    expect(r.left).toEqual([{ line: "foo bar", why: "It is not a web address." }, { line: "javascript:alert(1)", why: "It is not a web address." }]);
    expect(r.note).toBe("Left out “foo bar” and “javascript:alert(1)”: not web addresses.");
  });
  it("takes the first ones up to the limit and says how many more there were, in few enough words to show", () => {
    const r = textLines({ kind: "web address", limit: 2, text: ["a.com", "b.com", "c.com", "d.com", ...Array.from({ length: 9 }, (_, i) => `${"no ".repeat(60)}${i}`)].join("\n") });
    expect(r.items).toEqual(["https://a.com", "https://b.com"]);
    expect(r.note).toContain("and 6 more: not web addresses. Left out 2 more: only the first 2 are taken.");
    expect(r.note.length).toBeLessThan(300);
  });
  it("tells an address from a file, a mail address and anything that would run", () => {
    for (const ok of ["example.com", "sub.example.co.uk/path?x=1", "example.com:8080/", "http://localhost:3000", "https://10.0.0.1/a", "bücher.de"]) expect(webAddress(ok), ok).toBeTruthy();
    for (const no of ["example", "sam@example.com", "mailto:sam@example.com", "file:///etc/passwd", "data:text/html,x", "https://", "a b.com", "https://a.com/<x>", "//example.com", "example.com\\x"]) expect(webAddress(no), no).toBeUndefined();
  });
});

describe("join", () => {
  it("puts each part under its heading and leaves out the empty ones with theirs", () => {
    const parts = [
      { heading: "Meetings", items: [{ title: "Review", start: "2026-12-23T10:00" }], line: "- {{item.start}}: {{item.title}}", dateFields: ["start"] },
      { heading: "To-dos", items: "" }, { heading: "Focus", text: "No focus blocks.", count: 0 }, { heading: "Blank", text: "  " },
      { text: "The end." },
    ];
    expect(textJoin({ parts: parts as never }, O)).toEqual({ text: "## Meetings\n\n- 23 Dec 10:00: Review\n\nThe end.", count: 2 });
    expect(textJoin({ parts: [{ heading: "A", text: "" }] }, O)).toEqual({ text: "", count: 0 });
    expect(textJoin({ parts: [{ heading: "A", text: "" }], empty: "A quiet week." }, O)).toEqual({ text: "A quiet week.", count: 0 });
  });
  it("picks with several tests at once, and leaves in what a field says nothing about", () => {
    const items = [{ t: "a", yours: true, end: "2026-12-23" }, { t: "b", yours: false, end: "2026-12-23" }, { t: "c", end: "2026-12-23" }, { t: "d", end: "2026-12-25" }];
    expect(textJoin({ parts: [{ items, line: "{{item.t}}", where: [{ field: "yours", is: "not", value: "false" }, { field: "end", is: "before", value: O.now }] }] }, O).text).toBe("a\nc");
  });
  it("stays short enough for a template, cut at the end of a line, and says so", () => {
    const { text } = textJoin({ parts: [{ heading: "Long", text: "- a line of words\n".repeat(3000) }, { heading: "After", text: "x" }] }, O);
    expect(text.length).toBeLessThanOrEqual(TEXT_MOST);
    expect(text).toMatch(/- a line of words\n\nThis part was cut here, because it was too long\.$/);
  });
  it("refuses what is not parts", () => {
    for (const parts of [undefined, [], "x", ["x"], Array.from({ length: 21 }, () => ({ text: "a" }))]) expect(() => textJoin({ parts } as never, O)).toThrow(/parts/);
  });
});

it("both are actions of Recipes that only read, answering as their schemas say", async () => {
  const { ctx } = fakeCtx();
  for (const [id, input] of [["recipes.text.lines.v1", { text: "a" }], ["recipes.text.join.v1", { parts: [{ text: "a" }] }]] as const) {
    const a = manifest.actions.find((x) => x.id === id);
    expect(a?.sideEffect).toBe("none");
    const out = await worker[id](input as never, ctx);
    expect(Object.keys(out).sort()).toEqual(Object.keys(a?.output?.properties ?? {}).sort());
  }
});

it("text that reads as a number becomes one where the action takes a number, and nothing else changes", () => {
  const schema = { type: "object", properties: { days: { type: "integer" }, limit: { type: ["number", "null"] }, text: { type: "string" }, id: { type: "integer" }, any: {} }, required: ["id"] };
  expect(fitInput({ days: "7", limit: "", text: "7", id: "", any: "7" }, schema)).toEqual({ days: 7, text: "7", id: "", any: "7" });
  expect(fitInput({ days: "soon", limit: "1.5" }, schema)).toEqual({ days: "soon", limit: 1.5 });
  const input = { days: 7 };
  expect(fitInput(input, schema)).toBe(input);
  expect(fitInput(input, undefined)).toBe(input);
});
