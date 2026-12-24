// Recipes typed with their details, in the launcher's list: only for the words as they are, once each, and where they stand.
import { describe, expect, it } from "vitest";
import type { CrossHit } from "../../state/crossSearch";
import type { PaletteItem } from "../../state/rank";
import type { AppSearch } from "../picker/appThings";
import type { PaletteGroup } from "./bar";
import { SAID_GROUP_KEY, currentRecipes, placeSaid, withoutSaid } from "./recipeRows";

const search = (appId: string): AppSearch => ({ appId, appName: appId, label: "Recipes", action: "x.v1", asked: true, ours: true });
const thing = (id: string, title: string, key?: string, appId = "dev.mini.recipes"): PaletteItem => ({ id: `thing:${appId}:${id}`, kind: "thing", title, data: { search: search(appId), item: { id, title, ...(key ? { keywords: [key] } : {}) } } });
const group = (kind: PaletteItem["kind"], ...items: PaletteItem[]): PaletteGroup => ({ kind, title: kind, items });
const row = (kind: PaletteItem["kind"], title: string): PaletteItem => ({ id: `${kind}:${title}`, kind, title });
const kinds = (gs: PaletteGroup[]) => gs.map((g) => g.key ?? g.kind);
const LOG = "log call Ravi", log = thing("say:daily-log", "Add “call Ravi” to today’s log", LOG);

describe("recipes by typing them", () => {
  it("drops a row that was made for other words, and no other app's", () => {
    const book = thing("b1", "Book", "x", "books"), half = thing("say:other", "Half a name");
    expect(currentRecipes([log, book, half], `  ${LOG} `)).toEqual([log, book, half]);
    expect(currentRecipes([log, book, half], "log call Rav")).toEqual([book, half]);
  });

  it("lists a recipe and a routine once", () => {
    const hit = (kind: "recipe" | "routine", ref: string) => ({ id: `${kind}:${ref}`, kind, title: ref, sub: "", appId: "dev.mini.recipes", ref }) as CrossHit;
    const hits = [hit("recipe", "daily-log"), hit("recipe", "tidy"), hit("routine", "r1"), hit("routine", "r2")];
    expect(withoutSaid(hits, [log, thing("run:r1", "Run “A” now", LOG)]).map((h) => h.ref)).toEqual(["tidy", "r2"]);
    expect(withoutSaid(hits, [])).toEqual(hits);
  });

  it("leads, but under a sum and under what is called exactly that", () => {
    const calc = group("calc", row("calc", "4")), ask = group("agent", row("agent", "Ask")), other = group("view", row("view", "Settings")), named = group("note", row("note", "Log call Ravi"));
    expect(kinds(placeSaid([calc, other, ask, group("thing", log)], LOG))).toEqual(["calc", SAID_GROUP_KEY, "view", "agent"]);
    expect(kinds(placeSaid([other, named, ask, group("thing", log)], LOG))).toEqual(["view", "note", SAID_GROUP_KEY, "agent"]);
    // The row for all routines stands in for its plain action.
    const pause = thing("all:pause", "Pause all routines", "pause routines"), act = { ...row("action", "Pause all routines"), id: "action:recipes.routines.pause.v1" };
    expect(kinds(placeSaid([group("action", act), group("thing", pause), ask], "pause routines"))).toEqual([SAID_GROUP_KEY, "agent"]);
    // Half a name stays where an app's things are.
    const half = [other, group("thing", thing("say:other", "Half a name"))];
    expect(placeSaid(half, LOG)).toBe(half);
  });
});
