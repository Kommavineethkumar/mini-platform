// An action's schema as plain fields, and what a field may and may not do to the step's text.
import { describe, expect, it } from "vitest";
import { carryOver, fieldProblem, fieldsOf, fits, numberOf, offersFor, readInput, refProblems, unshown, withValue } from "../src/stepFields";

const SCHEMA = {
  type: "object", required: ["text", "shape"],
  properties: {
    limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
    text: { type: "string", description: "Note text" },
    pinned: { type: "boolean" },
    kind: { type: "string", enum: ["note", "web_clip"], description: "What this is" },
    tags: { type: "array", items: { type: "string" } },
    owner: { type: ["string", "null"], title: "Who has it" },
    shape: { type: "object", properties: {} },
    rows: { type: "array", items: { type: "object" } },
    any: { description: "Any JSON" },
    kinFrom: { type: "string", description: "Filled in by Mini. Leave it out." },
  },
};
const F = fieldsOf(SCHEMA) ?? [];
const field = (key: string) => { const f = F.find((x) => x.key === key); if (!f) throw new Error(key); return f; };

describe("fieldsOf", () => {
  it("makes the right kind of field for each value, the required ones first", () => {
    expect(F.slice(0, 2).map((f) => f.key)).toEqual(["text", "shape"]);
    expect(Object.fromEntries(F.map((f) => [f.key, f.kind]))).toEqual({ text: "long", shape: "other", limit: "number", pinned: "yesno", kind: "choice", tags: "list", owner: "text", rows: "other", any: "other", kinFrom: "other" });
  });
  it("says it in words", () => {
    expect(field("owner").label).toBe("Who has it");
    expect(field("text")).toMatchObject({ label: "Text", hint: "Note text", required: true });
    expect(field("kind").options).toEqual([{ value: "note", label: "Note" }, { value: "web_clip", label: "Web clip" }]);
    expect(field("limit").usual).toBe("20");
    const long = fieldsOf({ properties: { a: { type: "string", description: `Short one. ${"word ".repeat(60)}.` } } })?.[0]?.hint;
    expect(long).toBe("Short one.");
    const tab = fieldsOf({ properties: { tabId: { type: "string", description: "A tab id from browser.tabs.list.v1. Left out, e.g. at first, the latest tab." }, url: { type: "string", description: "See x.y.v1" } } });
    expect(tab?.map((f) => [f.label, f.hint])).toEqual([["Tab ID", "Left out, e.g. at first, the latest tab."], ["Web address", undefined]]);
  });
  it("tells an action with nothing to fill in from one that is not known", () => {
    expect(fieldsOf({ type: "object" })).toEqual([]);
    expect(fieldsOf(undefined)).toBeNull();
  });
});

describe("the step's text", () => {
  it("changes one value and leaves the others where and as they are", () => {
    const input = { rows: [{ a: 1 }], text: "x", extra: null, limit: 3 };
    expect(withValue(input, "text", "y")).toBe(JSON.stringify({ rows: [{ a: 1 }], text: "y", extra: null, limit: 3 }, null, 2));
    expect(readInput(withValue(input, "text", undefined))).toEqual({ rows: [{ a: 1 }], extra: null, limit: 3 });
    expect(Object.keys(readInput(withValue(input, "tags", ["a"])) ?? {})).toEqual(["rows", "text", "extra", "limit", "tags"]);
  });
  it("is not read when it is no object", () => {
    expect([readInput("{"), readInput("[]"), readInput("3"), readInput(" ")]).toEqual([null, null, null, {}]);
  });
  it("names what no field shows", () => {
    expect(unshown(F, { text: 3, owner: null, rows: [], somethingNew: 1, tags: ["a", 2], limit: "{{n}}" })).toEqual(["Text", "Who has it", "Rows", "Something new", "Tags"]);
    expect(fits(field("tags"), ["a"])).toBe(true);
  });
  it("keeps what two actions share, and all of it when one of them is not known", () => {
    const other = fieldsOf({ properties: { text: { type: "string" }, limit: { type: "string" } } });
    const text = JSON.stringify({ text: "a", limit: 3, tags: [] });
    expect(readInput(carryOver(text, F, other))).toEqual({ text: "a" });
    expect([carryOver(text, F, null), carryOver("{", F, other), carryOver('{"text":"a"}', F, other)]).toEqual([text, "{", '{"text":"a"}']);
  });
  it("reads a number only from what is one", () => {
    expect(["5", "-1.5", "1.", " 7 ", ""].map(numberOf)).toEqual([5, -1.5, 1, 7, undefined]);
    expect(["-", "1e3", "five", "{{n}}"].map(numberOf)).toEqual(["-", "1e3", "five", "{{n}}"]);
  });
});

describe("what is wrong", () => {
  const ok = { text: "a", shape: {} };
  it("is said by the field's name, never in JSON terms", () => {
    const say = (v: object) => fieldProblem(F, { ...ok, ...v })?.text;
    expect(fieldProblem(F, { shape: {} })).toEqual({ key: "text", text: "fill in “Text”." });
    expect(say({ limit: "many" })).toBe("“Limit” must be a number.");
    expect(say({ limit: 2.5 })).toBe("“Limit” must be a whole number.");
    expect(say({ limit: 90 })).toBe("“Limit” must be 50 or less.");
    expect(say({ kind: "poem" })).toBe("choose something for “Kind”.");
    expect(say({ tags: "Fill in: tags" })).toBe("fill in “Tags”.");
    expect(say({ kind: "{{kind}}", limit: 5, pinned: false, tags: [], owner: "me" })).toBeUndefined();
  });
  it("tells when a result is used that will not be there", () => {
    const w = { inputs: [], steps: ["A", "B"] };
    expect(refProblems(F, { text: "{{steps.1.output.text}} {{today}}", rows: [{ a: "{{steps.removed.output}}" }] }, 0, w))
      .toEqual(["“Text” uses the result of step 2, which runs after it.", "“Rows” uses the result of a step that was removed."]);
  });
});

it("offers inputs, today and the result of each earlier step that fits the field best", () => {
  const w = { inputs: [{ name: "url", label: "Page address", type: "url" as const }], steps: ["Open page", "Read it", "List", "Now"] };
  const out = [{ properties: { ok: { type: "boolean" }, tabId: { type: "string" }, url: { type: "string" } } }, { properties: { text: { type: "string" } } }, { properties: { notes: { type: "array" } } }, undefined];
  const o = offersFor("tabId", 3, w, out);
  expect([o.inputs, o.date, ...o.results].flat().map((x) => x.label)).toEqual(["Page address", "Today’s date", "Tab ID from step 1: Open page", "Result of step 2: Read it", "Everything from step 3: List"]);
  expect(o.more.map((x) => x.path)).toEqual(["yesterday", "weekday", "now", "steps.0.output.url", "steps.0.output", "steps.1.output"]);
  expect(offersFor("query", 1, w, [{ properties: { url: { type: "string" }, title: { type: "string" } } }]).results.map((x) => x.label)).toEqual(["Title from step 1: Open page"]);
  expect(offersFor("text", 0, w, out).results).toEqual([]);
});
