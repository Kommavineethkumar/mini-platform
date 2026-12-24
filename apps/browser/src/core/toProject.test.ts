import { describe, expect, it } from "vitest";
import { isCleanPageUrl } from "@mini/types/pageAddress";
import { parsePickItems } from "@mini/types/projectPick";
import { addLabel, leftWords, mayAddFrom, namedPages, tabToAdd } from "./toProject";

describe("naming a page to Mini", () => {
  it("is an open tab by its id, and any other page by its address without a sign-in", () => {
    const { named } = namedPages([{ tabId: "t1", url: "https://a.test/?token=s3", title: "A" }, { url: "https://v:pw@b.test/x?q=1&access_token=s3#access_token=s3", title: "B" }]);
    expect(named.map((n) => n.item)).toEqual([{ id: "t1", title: "A" }, { url: "https://b.test/x?q=1", title: "B" }]);
    expect(JSON.stringify(named)).not.toMatch(/s3|pw/);
    expect(parsePickItems(named.map((n) => n.item))).toHaveLength(2);
  });
  it("never lets a title carry the part of the address that was cut", () => {
    const url = "https://a.test/x?token=s3";
    for (const title of ["", url, "a.test/x?token=s3"]) expect(JSON.stringify(namedPages([{ url, title }])), title).not.toContain("s3");
  });
  it("leaves out what has no address a project can keep, and says how many", () => {
    const bad = ["mailto:v@a.test", "file:///etc/hosts", "data:text/html,hi", "mini://history", "about:blank", "javascript:alert(1)", "", `https://a.test/${"x".repeat(2100)}`];
    expect(namedPages(bad.map((url) => ({ url, title: "x" })))).toEqual({ named: [], left: bad.length, more: 0 });
    expect(leftWords(1, 3)).toBe("1 of 3 is left out, because a project can't keep its address.");
    expect(leftWords(2, 3)).toBe("2 of 3 are left out, because a project can't keep their addresses.");
  });
  it("names a page once and at most fifty, and the row says so before the press", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ url: `https://p${i}.test/`, title: `${i}` }));
    const r = namedPages([...many, ...many]);
    expect([r.named.length, r.more, r.left]).toEqual([50, 10, 0]);
    expect(r.named.every((n) => isCleanPageUrl(n.url))).toBe(true);
    expect([addLabel(1), addLabel(50, "this group"), addLabel(60, "this group")]).toEqual(["Add to project…", "Add this group to a project…", "Add the first 50 to a project…"]);
  });
  it("keeps the project profile of a page with no tab, and a preview goes by its address", () => {
    expect(namedPages([{ url: "https://a.test/", title: "A", profile: "project-birch" }]).named[0]?.profile).toBe("project-birch");
    expect(tabToAdd({ id: "p", url: "https://a.test/", title: "A", peek: true, profile: "project-birch" })).toEqual({ url: "https://a.test/", title: "A", profile: "project-birch" });
    expect(tabToAdd({ id: "t", url: "https://a.test/", title: "A", profile: "project-birch" })).toEqual({ url: "https://a.test/", title: "A", tabId: "t" });
  });
  it("is not offered from a private or an agent's tab", () => {
    expect([{ private: false, agent: false }, { private: true, agent: false }, { private: false, agent: true }, null].map(mayAddFrom)).toEqual([true, false, false, true]);
  });
});
