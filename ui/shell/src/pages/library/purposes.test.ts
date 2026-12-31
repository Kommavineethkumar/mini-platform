// What an app is for (purposes.ts): every app that comes with Mini has a place, and anyone else's is placed by what it says.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isEnginePack } from "./logic";
import { matchesPurpose, purposeChips, purposesOf, purposeWords, PURPOSES_FROM } from "./purposes";

const app = (packageId: string, o: Partial<Parameters<typeof purposesOf>[0]> = {}) => ({ packageId, category: "productivity", description: "", ...o });

describe("purposesOf", () => {
  it("puts every app that comes with Mini somewhere, a new one too before it is placed by name", () => {
    const apps = join(dirname(fileURLToPath(import.meta.url)), "../../../../../apps");
    const missing = readdirSync(apps).flatMap((dir) => {
      const file = ["manifest.json"].map((f) => join(apps, dir, f)).find(existsSync);
      if (!file) return [];
      const m = JSON.parse(readFileSync(file, "utf8")) as { id: string; kind?: "pack"; category?: string; description?: string };
      return m.kind === "pack" || isEnginePack({ manifest: m }) || purposesOf({ packageId: m.id, category: m.category ?? "other", description: m.description ?? "", kind: m.kind }).length ? [] : [m.id];
    });
    expect(missing).toEqual([]);
  });

  it("names the category on an app's page in the words of the chips", () => {
    expect(purposeWords(app("dev.mini.workouts"))).toBe("Home and life");
    expect(purposeWords(app("dev.mini.bills"))).toBe("Home and life, Money");
    expect(purposeWords(app("com.acme.thing", { category: "other" }))).toBe("Other");
    expect(purposeWords(app("com.acme.dark", { kind: "pack", category: "appearance" }))).toBe("Appearance");
  });

  it("reads another maker's app by its category and its own words", () => {
    expect(purposesOf(app("com.acme.purse", { description: "A budget for the month" }))).toEqual(["money"]);
    expect(purposesOf(app("com.acme.oven", { summary: "Recipes and what they cost" }))).toEqual(["money", "life"]);
    expect(purposesOf(app("com.acme.minutes", { description: "Writes up a meeting" }))).toEqual(["work"]);
    expect(purposesOf(app("com.acme.lint", { category: "developer", description: "Counts the cost of a build" }))).toEqual(["build"]);
    expect(purposesOf(app("com.acme.thing", { category: "other" }))).toEqual([]);
    expect(purposesOf(app("com.acme.dark", { kind: "pack", description: "A home theme" }))).toEqual([]);
  });

  it("does not take another maker's app for Mini's own because its id ends alike", () => {
    expect(purposesOf(app("com.acme.bills", { category: "developer" }))).toEqual(["build"]);
  });
});

describe("purposeChips", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => app(`com.acme.w${i}`));
  it("divides a long catalogue only, and only when there is something to divide", () => {
    expect(purposeChips([app("dev.mini.bills"), app("dev.mini.notes")])).toEqual([]);
    expect(purposeChips(many(PURPOSES_FROM))).toEqual([]);
    expect(purposeChips([app("dev.mini.bills"), app("dev.mini.terminal"), ...many(PURPOSES_FROM)]).map((c) => `${c.label} ${c.count}`))
      .toEqual(["Home and life 1", "Money 1", `Work ${PURPOSES_FROM}`, "Building 1"]);
  });
  it("matches everything for All", () => {
    expect(matchesPurpose(app("com.acme.thing", { category: "other" }), "all")).toBe(true);
    expect(matchesPurpose(app("dev.mini.bills"), "work")).toBe(false);
  });
});
