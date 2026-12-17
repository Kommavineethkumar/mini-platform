// The Playbooks list's find box and order: titles holding every query word, newest first or A–Z.
import { describe, expect, it } from "vitest";
import { shownPlaybooks } from "../src/ui/Playbooks";

const list = [{ title: "Weekly report", updatedAt: 1 }, { title: "Release notes", updatedAt: 3 }, { title: "Another report", updatedAt: 2 }];

describe("shownPlaybooks", () => {
  it("orders newest first or by name", () => {
    expect(shownPlaybooks(list, "", "newest").map((p) => p.title)).toEqual(["Release notes", "Another report", "Weekly report"]);
    expect(shownPlaybooks(list, "", "name").map((p) => p.title)).toEqual(["Another report", "Release notes", "Weekly report"]);
  });
  it("keeps titles holding every word, any case", () => {
    expect(shownPlaybooks(list, "REPORT", "name").map((p) => p.title)).toEqual(["Another report", "Weekly report"]);
    expect(shownPlaybooks(list, "weekly notes", "newest")).toEqual([]);
  });
  it("does not change the list it is given", () => {
    shownPlaybooks(list, "", "name");
    expect(list[0]?.title).toBe("Weekly report");
  });
});
