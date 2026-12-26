import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DISK_CHOICES, WATCH_RECIPE, diskLimit, watchRequest } from "../src/core/watch";
import { snapshot } from "./fixtures";

const GB = 1024 ** 3;
const at = (totalBytes: number, scannedAt: number | null = 1) => ({ ...snapshot().disk, totalBytes, scannedAt });

describe("the limit to start with", () => {
  it("is the usual one, and the next that leaves room for a Mini that takes more", () => {
    expect(diskLimit(at(2 * GB))).toBe(10);
    expect(diskLimit(at(8 * GB))).toBe(20);
    expect(diskLimit(at(400 * GB))).toBe(100);
    expect(diskLimit(at(90 * GB, null))).toBe(10); // not counted yet
  });
});

it("names a ready-made recipe of Recipes, by the choices it has, and says to set it up as a routine", () => {
  const recipes = readFileSync(join(__dirname, "../../recipes/src/ready/tidy.ts"), "utf8");
  const mine = recipes.slice(recipes.indexOf(`id: "${WATCH_RECIPE}"`));
  expect(mine).toContain('action: "sysmon.check.v1"');
  expect(mine).toContain(`name: "disk", label: "Most disk space", type: "choice", options: [${DISK_CHOICES.map((n) => `"${n} GB"`).join(", ")}]`);
  expect(watchRequest(snapshot())).toEqual({ intent: "recipe.run", data: { kind: "recipe", title: "Tell me when Mini takes too much", recipeId: WATCH_RECIPE, inputs: { disk: "10 GB" }, routine: { onlyOne: true } } });
});
