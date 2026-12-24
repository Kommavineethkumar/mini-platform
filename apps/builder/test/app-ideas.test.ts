// The ideas on Start made from the apps on this Mini (core/appIdeas.ts), held against the manifests Mini really ships: every action is
// there and may be read, and the planner is shown each one for the idea's own words.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { catalogText, type ListedAction, readCatalog } from "../src/core/app/crossApp";
import { rankFor } from "../src/core/app/crossRank";
import { APP_IDEAS, dayOf, ideasFrom, MAX_APP_IDEAS, usesLine } from "../src/core/appIdeas";
import { HOME_STARTERS, WORK_STARTERS } from "../src/core/examples";

const APPS = resolve(import.meta.dirname, "../..");
const LISTED = readdirSync(APPS).map((app) => resolve(APPS, app, "manifest.json")).filter(existsSync).flatMap((path) => {
  const m = JSON.parse(readFileSync(path, "utf8")) as { name: string; actions?: Omit<ListedAction, "appName">[] };
  return (m.actions ?? []).map((a) => ({ ...a, appName: m.name }));
});
const CATALOG = readCatalog(LISTED);
const only = (...prefixes: string[]) => CATALOG.filter((a) => prefixes.includes(a.id.split(".")[0] ?? ""));
const labels = (list: readonly { label: string }[]) => list.map((i) => i.label);

describe("the ideas", () => {
  it.each(APP_IDEAS.map((i) => [i.label, i] as const))("%s reads actions that are there, and its request finds them", (_label, idea) => {
    const ids = CATALOG.map((a) => a.id);
    for (const id of idea.needs) expect(ids, id).toContain(id);
    const ranked = rankFor(CATALOG, idea.text).map((a) => a.id);
    for (const id of idea.needs) expect(ranked, `${id} in ${ranked.join(", ")}`).toContain(id);
    const shown = catalogText(CATALOG, idea.text);
    for (const id of idea.needs) expect(shown, id).toContain(`- ${id} (`);
  });

  it("are full requests in plain words: what is empty is said, and nothing is changed in another app", () => {
    expect(new Set(labels([...APP_IDEAS, ...WORK_STARTERS, ...HOME_STARTERS])).size).toBe(APP_IDEAS.length + WORK_STARTERS.length + HOME_STARTERS.length);
    for (const { label, text } of APP_IDEAS) {
      expect(text.length, label).toBeGreaterThan(200);
      expect(label.length, label).toBeLessThan(18);
      expect(text, label).not.toMatch(/—|\.v\d|\b(API|JSON|sync|add .* to (?:Board|Notes|Schedule))\b/);
    }
  });
});

describe("which are offered", () => {
  it("only those whose apps are all here, three at most, two apps together first", () => {
    expect(ideasFrom([], 1)).toEqual([]);
    expect(labels(ideasFrom(only("notes"), 1))).toEqual(["Pinned notes"]);
    expect(labels(ideasFrom(only("schedule"), 1))).toEqual([]);
    const two = ideasFrom(only("schedule", "teamboard"), 1);
    expect(labels(two).sort()).toEqual(["My day", "Week in review"]);
    expect(usesLine(two.find((i) => i.label === "My day")?.apps ?? [])).toBe("Uses Schedule and Board");
    for (let day = 20_000; day < 20_040; day += 1) {
      const now = ideasFrom(CATALOG, day);
      expect(now).toHaveLength(MAX_APP_IDEAS);
      expect(now.map((i) => i.apps.length > 1)).toEqual([true, true, false]);
      expect(new Set(labels(now)).size).toBe(MAX_APP_IDEAS);
    }
    // Without one of a single app, or with one alone that has two, the others fill in.
    const pairs = ideasFrom(CATALOG.filter((a) => a.id !== "notes.list.v1" && /^(?:notes|schedule|teamboard|keepintouch)\./.test(a.id)), 3);
    expect(pairs.every((i) => i.apps.length > 1)).toBe(true);
    expect(pairs).toHaveLength(3);
  });

  it("the same all day, others the next, and each one in its turn", () => {
    expect(ideasFrom(CATALOG, 20_000)).toEqual(ideasFrom(CATALOG, 20_000));
    expect(labels(ideasFrom(CATALOG, 20_001))).not.toEqual(labels(ideasFrom(CATALOG, 20_000)));
    const seen = new Set(Array.from({ length: 14 }, (_, i) => labels(ideasFrom(CATALOG, 20_000 + i))).flat());
    expect(seen.size).toBe(APP_IDEAS.length);
    const morning = new Date(2026, 11, 24, 0, 5), night = new Date(2026, 11, 24, 23, 55);
    expect(dayOf(morning)).toBe(dayOf(night));
    expect(dayOf(new Date(2026, 11, 25, 0, 5))).toBe(dayOf(night) + 1);
  });
});
