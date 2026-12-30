import { describe, expect, it } from "vitest";
import { coerceForm, schemaFields } from "../src/model";

describe("a choice between numbers", () => {
  const fields = schemaFields({ type: "object", properties: { weekStart: { type: "integer", enum: [1, 6, 7] }, size: { enum: ["s", 2] } } });
  it("goes to the app as the number it is", () => {
    expect(coerceForm(fields, { weekStart: "6", size: "2" })).toEqual({ ok: true, input: { weekStart: 6, size: 2 } });
    expect(coerceForm(fields, { weekStart: "", size: "s" })).toEqual({ ok: true, input: { size: "s" } });
    expect(coerceForm(fields, { weekStart: "5" })).toMatchObject({ ok: false });
  });
});
