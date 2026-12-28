// @vitest-environment happy-dom
// The Labs page's groups and its find field, without the page.
import { describe, expect, it } from "vitest";
import { BROWSER_APP, CANVAS_APP, LABS, labById, type Lab } from "../../state/labs";
import { LAB_GROUP_WORDS } from "../../state/labPlaces";
import { searchSettings } from "./search";
import { findLabs, labGroupId, labGroups, labScore } from "./labsGroups";

const { parts, apps } = labGroups();
const all = [...parts, ...apps];
const lab = (id: Lab["id"]): Lab => { const l = labById(id); if (!l) throw new Error(`no lab ${id}`); return l; };

describe("the groups", () => {
  it("hold every lab once, with the ones that are on for everyone first in their group", () => {
    const ids = all.flatMap((g) => g.labs.map((l) => l.id));
    expect(ids).toHaveLength(LABS.length);
    expect(new Set(ids).size).toBe(LABS.length);
    for (const g of all) { const on = g.labs.map((l) => l.defaultOn === true); expect(on, g.name).toEqual([...on].sort((a, b) => Number(b) - Number(a))); }
  });
  it("list the apps by name, and each has an id a link can use", () => {
    expect(apps.map((g) => g.name)).toEqual([...apps.map((g) => g.name)].sort((a, b) => a.localeCompare(b)));
    expect(labGroupId(CANVAS_APP)).toBe("labs-in-canvas");
    expect(labGroupId("sidebar")).toBe("labs-in-sidebar");
    expect(new Set(all.map((g) => labGroupId(g.place))).size).toBe(all.length);
  });
  it("still list a core lab that forgot to say its place", () => {
    const lost: Lab = { ...lab("kin"), place: undefined };
    expect(labGroups([lost]).parts).toEqual([expect.objectContaining({ name: "Everything else", labs: [lost] })]);
  });
});

describe("Settings search", () => {
  it("finds every group by its name, and opens it", () => {
    expect(Object.entries(LAB_GROUP_WORDS).sort()).toEqual([...all.map((g) => [`${g.name} experiments`, labGroupId(g.place)]), ...labGroups().apps.map((g) => [`What ${g.name} can do`, labGroupId(g.place)])].sort());
    const labs = [{ value: "labs", label: "Labs", icon: "gear" }];
    expect(searchSettings(labs, "canvas exp")[0]).toMatchObject({ match: "Canvas experiments", row: "labs-in-canvas" });
    expect(searchSettings(labs, "what notes can do")[0]).toMatchObject({ row: "labs-in-notes" });
    expect(searchSettings(labs, "Notices and errors")[0]?.row).toBe("labs-in-notices");
  });
});

describe("finding a switch", () => {
  it("puts a name that starts with the words first, then the name, other words, the app, and last the sentence", () => {
    expect(labScore(lab("tape"), "Start page and history", "rewind")).toBe(0);
    expect(labScore(lab("cairn"), "Start page and history", "stones")).toBe(2);
    expect(labScore(lab("sprout"), "Canvas", "canvas")).toBe(3);
    expect(labScore(lab("sprout"), "Canvas", "zzz")).toBeNull();
    expect(findLabs(all, "tape")[0]?.labs[0]?.id).toBe("tape");
  });
  it("needs every word, in any order and any case", () => {
    const hits = findLabs(all, "SELECTED canvas").flatMap((g) => g.labs.map((l) => l.id));
    expect(hits).toContain("sprout");
    expect(hits).not.toContain("kin");
  });
  it("keeps the group each match belongs to, and can look through some labs only", () => {
    expect(findLabs(all, "", (l) => l.id === "enginesites")).toEqual([expect.objectContaining({ place: BROWSER_APP, labs: [lab("enginesites")] })]);
  });
});
