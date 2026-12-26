// Naming one of the team's items in plain text: which names fit what was typed, and what is sent for the ones picked.
import { describe, expect, it } from "vitest";
import { notePick, withLinks } from "./itemThreadLogic";
import { nameFits } from "./teamFind";

const A = "mini://open?app=dev.mini.canvas&item=a&ws=ws", B = "mini://open?app=dev.mini.canvas&item=b&ws=ws";

describe("a name and the letters typed", () => {
  it("fits from its start, or when each typed word starts one of its words", () => {
    expect(nameFits("Launch plan", "lau")).toBe(0);
    expect(nameFits("Launch plan", "")).toBe(0);
    expect(nameFits("Spring: launch plan", "plan lau")).toBe(1);
    expect(nameFits("Déjà vu", "dé")).toBe(0);
    for (const q of ["aunch", "launch x", "plans"]) expect(nameFits("Launch plan", q)).toBeNull();
  });
});

describe("what is sent for a picked item", () => {
  it("is its link, where its name still stands whole", () => {
    const items = [{ name: "Launch", link: A }, { name: "Launch plan", link: B }];
    expect(withLinks("#Launch plan, then #Launch. And #Launchpad", items)).toBe(`${B}, then ${A}. And #Launchpad`);
    expect(withLinks("a#Launch #Lunch", items)).toBe("a#Launch #Lunch");
    expect(withLinks("#Launch", undefined)).toBe("#Launch");
    expect(withLinks("see #Cost ($&) (v1)", [{ name: "Cost ($&) (v1)", link: A }])).toBe(`see ${A}`);
  });
  it("keeps two items of one name apart, and forgets one that is not in the text any more", () => {
    const one = notePick(undefined, "#Unt", "Untitled", A);
    expect(one).toEqual({ name: "Untitled", items: [{ name: "Untitled", link: A }] });
    const two = notePick(one.items, "#Untitled and #unt", "Untitled", B);
    expect(two.name).toBe("Untitled 2");
    expect(withLinks("#Untitled and #Untitled 2", two.items)).toBe(`${A} and ${B}`);
    expect(notePick(one.items, "#Untitled #unt", "Untitled", A).items).toHaveLength(1);
    expect(notePick(one.items, "#unt", "Untitled", B)).toEqual({ name: "Untitled", items: [{ name: "Untitled", link: B }] });
  });
});
