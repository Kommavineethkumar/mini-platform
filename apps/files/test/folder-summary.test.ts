import { expect, it } from "vitest";
import { folderSummary } from "../src/core";

it("counts folders and files and adds up the file sizes", () => {
  expect(folderSummary([{ kind: "dir", size: 0 }, { kind: "file", size: 1024 }, { kind: "file", size: 1024 }])).toMatch(/^1 folder · 2 files · 2(\.0)? KB$/);
  expect(folderSummary([{ kind: "dir", size: 0 }, { kind: "dir", size: 4096 }])).toBe("2 folders");
  expect(folderSummary([{ kind: "file", size: 10 }])).toMatch(/^1 file · 10 B$/);
});

it("writes thousands so that they can be read", () => {
  expect(folderSummary(Array.from({ length: 5000 }, () => ({ kind: "file", size: 1 })))).toMatch(/^5,000 files · /);
});

it("says nothing for an empty list", () => {
  expect(folderSummary([])).toBe("");
});

it("counts search matches in plain words", async () => {
  const { matchSummary } = await import("../src/core");
  expect(matchSummary(1)).toBe("1 match");
  expect(matchSummary(3)).toBe("3 matches");
  expect(matchSummary(0)).toBe("");
});
