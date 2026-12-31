import { describe, expect, it } from "vitest";
import { navFor } from "./nav";
import { FIND_LIMIT, SECTION_KEYWORDS, findPages } from "./navFind";
import { SECTIONS } from "./perms";

const admin = navFor("admin");
const where = (g: string) => (g === "org" ? "Acme" : g === "admin" ? "Admin" : "Operator");
const labels = (q: string, items = admin) => findPages(items, q, where).map((h) => h.label);

describe("findPages", () => {
  it("an empty or blank query finds nothing", () => {
    expect(findPages(admin, "")).toEqual([]);
    expect(findPages(admin, "   ")).toEqual([]);
  });

  it("finds a page by its name, ignoring case, exact name first", () => {
    expect(labels("approvals")[0]).toBe("Approvals");
    expect(labels("DEV")[0]).toBe("Devices");
  });

  it("finds a tab by its name and says which item it is in", () => {
    const hit = findPages(admin, "devices", where)[0];
    expect(hit).toMatchObject({ nav: "access", section: "devices", label: "Devices", where: "Admin · People and access" });
  });

  it("a one-section item is named after the item and placed by its group", () => {
    expect(findPages(admin, "messages", where)[0]).toMatchObject({ nav: "messages", label: "Messages", where: "Acme" });
  });

  it("finds pages by plain words people use", () => {
    expect(labels("invite")).toContain("Members");
    expect(labels("budget")).toContain("AI budgets");
    expect(labels("laptop")).toContain("Devices");
    // What stands behind a tab or a fold of its page.
    expect([labels("access review"), labels("sso"), labels("single sign")]).toEqual([["Members"], ["Organisation"], ["Organisation"]]);
  });

  it("ranks names above plain words", () => {
    const hits = labels("apps");
    expect(hits[0]).toBe("Apps");
  });

  it("finds only what the person may open", () => {
    const member = navFor("member");
    expect(labels("devices", member)).toEqual([]);
    expect(labels("budget", member)).toEqual([]);
  });

  it("returns at most a short list", () => {
    expect(findPages(admin, "e").length).toBeLessThanOrEqual(FIND_LIMIT);
  });

  it("keywords name real sections and are lowercase", () => {
    const ids = new Set(SECTIONS.map((s) => s.id));
    for (const [id, words] of Object.entries(SECTION_KEYWORDS)) {
      expect(ids.has(id as never) || id === "releases", id).toBe(true);
      for (const w of words ?? []) expect(w).toBe(w.toLowerCase());
    }
  });
});
