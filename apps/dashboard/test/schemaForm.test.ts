import { describe, expect, it } from "vitest";
import { buildInput, fieldsOf, initialValues } from "../src/core/schemaForm";

const schema = {
  type: "object",
  properties: {
    query: { type: "string", description: "Words to find" },
    limit: { type: "integer", minimum: 1, maximum: 500 },
    ratio: { type: "number" },
    pinned: { type: "boolean" },
    sort: { type: "string", enum: ["recent", "title"], default: "recent" },
    mode: { oneOf: [{ const: "a" }, { const: "b" }] },
    tags: { type: "array", items: { type: "string" } },
    filter: { type: "object" },
    body: { type: "string" },
    nullable: { type: ["string", "null"] },
  },
  required: ["query"],
};

describe("fieldsOf", () => {
  const f = fieldsOf(schema);
  const by = (k: string) => f.find((x) => x.key === k)!;
  it("maps schema types to controls, required first", () => {
    expect(f[0].key).toBe("query");
    expect(by("query")).toMatchObject({ kind: "string", required: true, label: "Query", hint: "Words to find" });
    expect(by("limit")).toMatchObject({ kind: "integer", min: 1, max: 500 });
    expect(by("ratio").kind).toBe("number");
    expect(by("pinned").kind).toBe("boolean");
    expect(by("sort")).toMatchObject({ kind: "enum", options: ["recent", "title"] });
    expect(by("mode")).toMatchObject({ kind: "enum", options: ["a", "b"] });
    expect(by("tags").kind).toBe("stringList");
    expect(by("filter").kind).toBe("json");
    expect(by("body").kind).toBe("text");
    expect(by("nullable").kind).toBe("string");
  });
  it("copes with no schema, a bad schema, odd property values", () => {
    expect(fieldsOf(undefined)).toEqual([]);
    expect(fieldsOf({ type: "object" })).toEqual([]);
    expect(fieldsOf({ properties: { a: null as never, b: 5 as never } }).map((x) => x.kind)).toEqual(["json", "json"]);
  });
});

describe("buildInput", () => {
  const f = fieldsOf(schema);
  it("starts from defaults", () => {
    const raw = initialValues(f);
    expect(raw.sort).toBe("recent");
    expect(raw.pinned).toBe(false);
  });
  it("builds typed input and leaves empty optional fields out", () => {
    const raw = { ...initialValues(f), query: "milk", limit: "25", tags: "a\n b \n\n", filter: '{"x":1}', pinned: true };
    const { value, errors } = buildInput(f, raw);
    expect(errors).toEqual({});
    expect(value).toEqual({ query: "milk", limit: 25, tags: ["a", "b"], filter: { x: 1 }, pinned: true, sort: "recent" });
  });
  it("says what is wrong in plain words", () => {
    const { errors } = buildInput(f, { ...initialValues(f), query: "", limit: "9999", ratio: "abc", filter: "{oops" });
    expect(errors.query).toBe("Query is needed.");
    expect(errors.limit).toBe("Limit should be at most 500.");
    expect(errors.ratio).toBe("Ratio should be a number.");
    expect(errors.filter).toContain("valid JSON");
    expect(buildInput(f, { ...initialValues(f), query: "x", limit: "1.5" }).errors.limit).toBe("Limit should be a whole number.");
    expect(buildInput(f, { ...initialValues(f), query: "x", limit: "0" }).errors.limit).toBe("Limit should be at least 1.");
  });
  it("round-trips an earlier input", () => {
    const raw = initialValues(f, { query: "q", tags: ["x", "y"], limit: 3 });
    expect(raw.tags).toBe("x\ny");
    expect(buildInput(f, raw).value).toMatchObject({ query: "q", tags: ["x", "y"], limit: 3 });
  });
});
