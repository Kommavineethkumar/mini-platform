// The form a row opens on one of its app's actions (rowForm.ts), and what a schema says about how its boxes are drawn.
import { describe, expect, it } from "vitest";
import { coerceInput, listText, schemaToFields } from "../../state/schema";
import { rowForm } from "./rowForm";

const SCHEMA = {
  type: "object", required: ["id"], "x-order": ["name", "email", "due", "price", "paid", "tags", "stage"],
  properties: {
    due: { type: "string", format: "date", description: "Due: a date, YYYY-MM-DD" }, email: { type: "string", description: "Email: an email address" }, id: { type: "string", description: "Which" }, name: { type: "string", description: "Name" },
    paid: { type: "boolean", description: "Paid" }, price: { type: "number" }, stage: { type: "string", enum: ["New", "Won"] }, tags: { type: "array", items: { type: "string" }, description: "Tags" },
  },
};
const NOW = { id: "c1", name: "Bo", email: "bo@x.example", due: "2026-03-31", price: 4, paid: true, tags: ["a", "b"], stage: "Won" };
const send = (now: Record<string, unknown> | undefined, change: Record<string, string | boolean> = {}) => {
  const f = rowForm(SCHEMA, now);
  const { input, errors } = coerceInput(f.fields, { ...f.values, ...change });
  expect(errors).toEqual({});
  return f.input(input);
};

describe("the form of a row", () => {
  it("does not offer the thing it is about, keeps the schema's order, and sends back what was there", () => {
    const f = rowForm(SCHEMA, NOW);
    expect(f.fields.map((x) => x.key)).toEqual(["name", "email", "due", "price", "paid", "tags", "stage"]);
    expect(f.edits).toBe(true);
    expect(f.values).toMatchObject({ name: "Bo", price: "4", paid: true, tags: "a, b", stage: "Won" });
    expect(send(NOW)).toEqual(NOW);
  });
  it("a box that was emptied takes the value away; one that was empty before is left out", () => {
    expect(send(NOW, { email: "", due: "", price: "", paid: false, tags: " " })).toEqual({ ...NOW, email: "", due: "", price: null, paid: false, tags: null });
    expect(send({ id: "c1", name: "Bo" }, { name: "Bo L" })).toEqual({ id: "c1", name: "Bo L" });
  });
  it("without an id it is a form to add one: the box shows", () => {
    const f = rowForm({ type: "object", properties: { id: { type: "string" }, name: { type: "string" } } }, { name: "Ada" });
    expect([f.edits, f.fields.map((x) => x.key), f.values.name]).toEqual([false, ["id", "name"], "Ada"]);
  });
});

describe("boxes from a schema", () => {
  const field = (key: string) => schemaToFields(SCHEMA).find((f) => f.key === key);
  it("a hint says only what the label does not, and a day has a picker", () => {
    expect(field("name")?.description).toBeUndefined();
    expect(field("email")?.description).toBe("An email address");
    expect(field("due")).toMatchObject({ format: "mini-day", description: undefined });
  });
  it("a list of words is typed with commas, or as JSON when a word holds one", () => {
    const tags = [field("tags")!];
    expect(tags[0]).toMatchObject({ type: "string", list: true, description: "Put commas between them." });
    expect(coerceInput(tags, { tags: " a ,, b c\n d" }).input).toEqual({ tags: ["a", "b c", "d"] });
    expect(listText(["a", "b, c"])).toBe('["a","b, c"]');
    expect(coerceInput(tags, { tags: '["a","b, c"]' }).input).toEqual({ tags: ["a", "b, c"] });
    expect(coerceInput(tags, { tags: '["a"' }).errors).toEqual({ tags: "Put commas between them" });
    expect(coerceInput(tags, { tags: "" })).toEqual({ input: {}, errors: {} });
  });
});
