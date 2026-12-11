// @vitest-environment happy-dom
// The default surface is published (docs/design/default-surface.md) and capped: code and page must agree, so a lab cannot
// become default-on, or the default sidebar layout change, without the page being edited too.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_ON_LAB_CAP, LABS } from "./labs";
import { DEFAULT_LAYOUT } from "./sidebar";
import { LAYOUTS } from "./sidebarModel";

const CAP = DEFAULT_ON_LAB_CAP;
// Anchored to this file, so it reads the page whatever directory vitest runs from.
const page = readFileSync(resolve(import.meta.dirname, "../../../../docs/design/default-surface.md"), "utf8");
const listed = ((page.split("## Labs that are on by default")[1] ?? "").split("##")[0] ?? "")
  .split("\n").map((l) => /^\d+\.\s+(.+)$/.exec(l)?.[1]).filter((n): n is string => n !== undefined);

describe("default surface", () => {
  it("lists exactly the labs that are on by default, in order, within the cap", () => {
    const names = LABS.filter((l) => l.defaultOn).map((l) => l.name);
    expect(listed).toEqual(names);
    expect(names.length).toBeLessThanOrEqual(CAP);
    expect(page).toContain(`capped at ${["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][CAP]} features`);
  });

  it("names the one default sidebar layout", () => {
    const layout = LAYOUTS.find((l) => l.id === DEFAULT_LAYOUT);
    if (!layout) throw new Error("DEFAULT_LAYOUT is not one of the layouts");
    expect(page).toContain(`**${layout.label}** (\`DEFAULT_LAYOUT\``);
  });
});
