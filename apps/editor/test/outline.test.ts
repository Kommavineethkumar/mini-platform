import { expect, it } from "vitest";
import { FILES_KEPT, holdsLines, isOutlinePath, keepOutline, readOutlines, WORKSPACES_KEPT } from "../src/outline/model";

it("is offered for the files that hold JSON", () => {
  for (const f of ["a.json", "A.JSON", "b.jsonl", "c.ndjson", "map.geojson", "app.webmanifest", "trace.har"]) expect(isOutlinePath(f)).toBe(true);
  for (const f of ["a.jsonc", "a.js", "json", "a.json.bak"]) expect(isOutlinePath(f)).toBe(false);
  expect(holdsLines("b.jsonl")).toBe(true);
  expect(holdsLines("a.json")).toBeUndefined();
});

it("remembers the choice for each file and workspace, and forgets the oldest", () => {
  let kept = keepOutline(keepOutline({}, "w", "a.json", true), "w", "b.json", true);
  expect(kept).toEqual({ w: ["b.json", "a.json"] });
  expect(keepOutline(keepOutline(kept, "w", "a.json", false), "w", "b.json", false)).toEqual({});
  for (let i = 0; i < FILES_KEPT + 5; i++) kept = keepOutline(kept, "w", `${i}.json`, true);
  expect(kept.w).toHaveLength(FILES_KEPT);
  for (let i = 0; i < WORKSPACES_KEPT + 5; i++) kept = keepOutline(kept, `w${i}`, "a.json", true);
  expect(Object.keys(kept)).toHaveLength(WORKSPACES_KEPT);
});

it("reads back only what it would have written", () => {
  for (const v of [null, 3, "x", [], { w: "a" }]) expect(readOutlines(v)).toEqual({});
  expect(readOutlines({ w: ["a.json", 4, null] })).toEqual({ w: ["a.json"] });
});
