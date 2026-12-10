import { describe, expect, it } from "vitest";
import { prepareToolCall, validateArguments } from "../src/core/gate";
import { coerceArguments, repairToolName } from "../src/core/tool-repair";
import type { Run } from "../src/core/types";

const offered = ["files__read__v1", "files__write__v1", "calendar__list__v1", "todo", "goal_complete"];

describe("repairToolName", () => {
  it("matches a name that differs only in case or punctuation", () => {
    expect(repairToolName("Files.Read.v1", offered).name).toBe("files__read__v1");
    expect(repairToolName("files_read_v1", offered).name).toBe("files__read__v1");
    expect(repairToolName("TODO", offered).name).toBe("todo");
    expect(repairToolName("goalComplete", offered).name).toBe("goal_complete");
  });

  it("fills in the version when only one is on offer", () => {
    expect(repairToolName("files_read", offered).name).toBe("files__read__v1");
    const two = [...offered, "files__read__v2"];
    const r = repairToolName("files_read", two);
    expect(r.name).toBeUndefined();
    expect(r.suggestions).toEqual(["files__read__v1", "files__read__v2"]);
  });

  it("only suggests when the name is merely close", () => {
    const r = repairToolName("file_read", offered);
    expect(r.name).toBeUndefined();
    expect(r.suggestions).toContain("files__read__v1");
    expect(repairToolName("bash", offered)).toEqual({ suggestions: [] });
    expect(repairToolName("", offered)).toEqual({ suggestions: [] });
  });
});

describe("coerceArguments", () => {
  const schema = {
    type: "object",
    properties: {
      limit: { type: "integer" },
      ratio: { type: "number" },
      all: { type: "boolean" },
      tags: { type: "array", items: { type: "string" } },
      where: { type: "object", properties: { day: { type: "string" } }, required: ["day"] },
      mode: { type: "string", enum: ["read", "write"] },
      note: { type: "string" },
    },
    required: ["limit"],
    additionalProperties: false,
  };

  it("puts right the type slips whose meaning is plain", () => {
    const input = { limit: "20", ratio: "0.5", all: "True", tags: "a", where: '{"day":"monday"}', mode: "READ", note: null };
    expect(validateArguments(input, schema)).toBe(false);
    const fixed = coerceArguments(input, schema);
    expect(fixed).toEqual({ limit: 20, ratio: 0.5, all: true, tags: ["a"], where: { day: "monday" }, mode: "read" });
    expect(validateArguments(fixed, schema)).toBe(true);
  });

  it("reads a list or the whole input sent as JSON text", () => {
    expect(coerceArguments({ limit: 1, tags: '["a","b"]' }, schema)).toEqual({ limit: 1, tags: ["a", "b"] });
    expect(coerceArguments('{"limit":"3"}', schema)).toEqual({ limit: 3 });
  });

  it("leaves alone what it cannot be sure of", () => {
    expect(coerceArguments({ limit: "about 20" }, schema)).toEqual({ limit: "about 20" });
    expect(coerceArguments({ limit: "1.5" }, schema)).toEqual({ limit: "1.5" });
    expect(coerceArguments({ limit: 1, all: "yes" }, schema)).toEqual({ limit: 1, all: "yes" });
    expect(coerceArguments({ limit: 1, mode: "delete" }, schema)).toEqual({ limit: 1, mode: "delete" });
    // Text that happens to look like a number stays text where text is asked for.
    expect(coerceArguments({ limit: 1, note: "42" }, schema)).toEqual({ limit: 1, note: "42" });
    expect(coerceArguments({ limit: null }, schema)).toEqual({ limit: null });
  });
});

describe("prepareToolCall", () => {
  const run = { id: "r1" } as Run;
  const schema = { type: "object", properties: { day: { type: "string" }, limit: { type: "integer" } }, required: ["day"] };

  it("runs the repaired input when it then fits the schema", async () => {
    const r = await prepareToolCall({ action: "calendar.list.v1", info: { sideEffect: "none" }, schema, input: { day: "monday", limit: "5" }, mode: "full", run });
    expect(r.kind).toBe("ready");
    expect(r.call.input).toEqual({ day: "monday", limit: 5 });
  });

  it("keeps the input as sent when no repair makes it fit", async () => {
    const input = { limit: "five" };
    const r = await prepareToolCall({ action: "calendar.list.v1", info: { sideEffect: "none" }, schema, input, mode: "full", run });
    expect(r.call.input).toBe(input);
  });

  it("does not touch an input that already fits", async () => {
    const input = { day: "monday", limit: 5 };
    const r = await prepareToolCall({ action: "calendar.list.v1", info: { sideEffect: "none" }, schema, input, mode: "full", run });
    expect(r.call.input).toBe(input);
  });
});
