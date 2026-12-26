import { describe, expect, it } from "vitest";
import type { PaletteGroup } from "./bar";
import { findHelpers, helpersOf, placeHelpers, readHelp } from "./helpers";
import { PEOPLE_GROUP_KEY } from "./people";

const all = helpersOf({ profiles: [
  { userId: "sam", name: "Sam Lee", help: ["Pricing", "Czech tax"], languages: ["Czech"] },
  { userId: "ana", name: "Ana", help: ["Hiring"], languages: ["Tamil"] },
  { userId: "me", name: "Me", help: ["Pricing"], languages: [] },
  { userId: "zoe", name: "Zoe", help: [], languages: [] }, null, { userId: 3 },
] }, "me");
const why = (q: string) => findHelpers(all, q).map((r) => `${r.helper.name}: ${r.why}`);

describe("people by what they can help with", () => {
  it("finds others by a skill or a language, and never by the middle of a word", () => {
    expect(all.map((h) => h.id)).toEqual(["sam", "ana"]);
    expect(why("pricing")).toEqual(["Sam Lee: Can help with Pricing"]);
    expect(why("tax")).toEqual(["Sam Lee: Can help with Czech tax"]);
    expect(why("tamil")).toEqual(["Ana: Speaks Tamil"]);
    expect(why("ring")).toEqual([]);
    expect(why("pr")).toEqual([]);
  });
  it("understands the question", () => {
    expect(readHelp("who can help with pricing?")).toEqual({ what: "pricing", asked: true, speaks: false });
    expect(why("who speaks czech")).toEqual(["Sam Lee: Speaks Czech"]);
    expect(why("help with hiring")).toEqual(["Ana: Can help with Hiring"]);
  });
  it("stands with the people a name found, once each, and leads when help was asked for", () => {
    const item = (id: string, title: string) => ({ id, kind: "view" as const, title, sub: "" });
    const groups = [{ kind: "command", key: "c", title: "Commands", items: [item("a", "Pricing page")] }, { kind: "agent", key: "g", title: "Agent", items: [item("b", "Ask")] }] as unknown as PaletteGroup[];
    const keys = (gs: PaletteGroup[]) => gs.map((g) => g.key);
    expect(keys(placeHelpers(groups, findHelpers(all, "pric"), "pric"))).toEqual(["c", PEOPLE_GROUP_KEY, "g"]);
    expect(keys(placeHelpers(groups, findHelpers(all, "who knows pricing"), "who knows pricing"))[0]).toBe(PEOPLE_GROUP_KEY);
    expect(placeHelpers(groups, findHelpers(all, "pric"), "pric", 0, new Set(["sam"]))).toBe(groups);
    const withPeople = [{ kind: "view", key: PEOPLE_GROUP_KEY, title: "People", items: [item("person:x", "Pria")] }] as unknown as PaletteGroup[];
    expect(placeHelpers(withPeople, findHelpers(all, "pric"), "pric")[0]?.items.map((i) => i.title)).toEqual(["Pria", "Sam Lee"]);
  });
});
