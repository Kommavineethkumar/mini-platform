import { describe, expect, it } from "vitest";
import { coerceInput, humanize, initialValues, isReady, schemaToFields } from "./schema";

const schema = {
  type: "object",
  properties: {
    text: { type: "string", description: "What to write" },
    count: { type: "integer", minimum: 1, maximum: 5 },
    ratio: { type: "number" },
    urgent: { type: "boolean" },
    folder: { type: "string", title: "Working folder", default: "~/mini" },
    shell: { type: "string", enum: ["zsh", "bash"] },
    level: { type: "number", enum: [1, 2, 3] },
    tags: { type: "array", items: { type: "string" } },
    parts: { type: "array", items: { type: "object" } },
    when: { type: ["string", "null"] },
    long: { type: "string", maxLength: 1000 },
  },
  required: ["text", "shell"],
};

describe("schemaToFields", () => {
  const f = schemaToFields(schema);
  const by = Object.fromEntries(f.map((x) => [x.key, x]));
  it("maps types", () => {
    // required fields (text, shell) first, then schema order
    expect(f.map((x) => `${x.key}:${x.type}`)).toEqual(["text:string", "shell:enum", "count:integer", "ratio:number", "urgent:boolean", "folder:string", "level:enum", "tags:string", "parts:json", "when:string", "long:string"]);
  });
  it("carries required, labels, constraints", () => {
    expect(by.text).toMatchObject({ required: true, label: "Text", description: "What to write" });
    expect(by.folder).toMatchObject({ label: "Working folder", required: false, default: "~/mini" });
    expect(by.count).toMatchObject({ min: 1, max: 5 });
    expect(by.shell!.options!.map((o) => o.value)).toEqual(["zsh", "bash"]);
    expect(by.long!.multiline).toBe(true);
  });
  it("is empty for schemas without properties", () => {
    for (const s of [undefined, null, 5, {}, { type: "string" }, []]) expect(schemaToFields(s)).toEqual([]);
  });
  it("humanizes keys", () => {
    expect(humanize("workingFolder")).toBe("Working folder");
    expect(humanize("api_key-name")).toBe("Api key name");
  });
});

describe("values and coercion", () => {
  const f = schemaToFields(schema);
  it("initial values use defaults, first enum option for required enums", () => {
    const v = initialValues(f);
    expect(v.folder).toBe("~/mini");
    expect(v.shell).toBe("zsh");
    expect(v.urgent).toBe(false);
    expect(v.text).toBe("");
  });
  it("reports required fields", () => {
    const { errors } = coerceInput(f, { ...initialValues(f) });
    expect(errors).toEqual({ text: "Required" });
    expect(isReady(f, initialValues(f))).toBe(false);
  });
  it("coerces numbers, booleans, enums and json; omits empty optionals", () => {
    const v = { ...initialValues(f), text: "hello", count: "3", ratio: "0.5", urgent: true, level: "2", tags: '["a","b"]' };
    const { input, errors } = coerceInput(f, v);
    expect(errors).toEqual({});
    expect(input).toEqual({ text: "hello", count: 3, ratio: 0.5, urgent: true, folder: "~/mini", shell: "zsh", level: 2, tags: ["a", "b"] });
    expect(isReady(f, v)).toBe(true);
  });
  it("validates ranges, integers, json, enums", () => {
    const v = { ...initialValues(f), text: "x", count: "9", ratio: "abc", parts: "{", shell: "fish" };
    const { errors } = coerceInput(f, v);
    expect(errors).toEqual({ count: "At most 5", ratio: "Enter a number", parts: "Enter valid JSON", shell: "Choose one of the options" });
    expect(coerceInput(f, { ...initialValues(f), text: "x", count: "1.5" }).errors.count).toBe("Enter a whole number");
    expect(coerceInput(f, { ...initialValues(f), text: "x", count: "0" }).errors.count).toBe("At least 1");
  });
  it("keeps string whitespace the user typed", () => {
    expect(coerceInput(f, { ...initialValues(f), text: " hi " }).input.text).toBe(" hi ");
  });
});
