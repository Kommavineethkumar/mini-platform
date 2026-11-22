import { describe, expect, it } from "vitest";
import { linkLine, projectLinks, type LinkData } from "./portfolioLinks";

const item = (o: Partial<LinkData["items"][number]>) => ({ shareId: "s", projectId: "pa", kind: "milestone", itemId: "m", title: "T", due: null, done: false, late: false, ...o });
const data = (o: Partial<LinkData> = {}): LinkData => ({
  portfolio: { id: "pf", name: "Q3" },
  projects: [{ id: "acct/pa", name: "API" }, { id: "acct/pb", name: "Billing" }, { id: "acct/pc", name: "Other" }],
  items: [item({ shareId: "s1", projectId: "pa", itemId: "m_api", title: "Ship API", due: "2026-12-01", late: true }), item({ shareId: "s2", projectId: "pb", itemId: "m_bill", title: "Launch billing", due: "2026-12-10" })],
  // Billing's milestone waits on the API milestone.
  dependencies: [{ id: "d1", shareId: "s1", dependentKind: "milestone", dependentId: "m_bill", dependentProjectId: "pb", blockerDone: false, blockerVisible: true }],
  view: "lead",
  ...o,
});

describe("projectLinks", () => {
  it("shows the dependent project what it waits on and the blocker project who waits on it", () => {
    const billing = projectLinks("acct/pb", [data()]);
    expect(billing).toHaveLength(1);
    expect(billing[0]).toMatchObject({ direction: "waits_on", otherTitle: "Ship API", otherProject: "API", late: true });
    expect(linkLine(billing[0])).toBe("Waiting on “Ship API” in API (late)");
    const api = projectLinks("pa", [data()]);
    expect(api[0]).toMatchObject({ direction: "blocks", otherTitle: "Launch billing", otherProject: "Billing" });
    expect(linkLine(api[0])).toBe("Billing is waiting on this project for “Launch billing” (due 2026-12-10)");
  });

  it("says nothing about a project that is not in the dependency, or not in the portfolio", () => {
    expect(projectLinks("acct/pc", [data()])).toEqual([]);
    expect(projectLinks("acct/pz", [data()])).toEqual([]);
  });

  it("names the owner of the decision and why, for a lead only", () => {
    const lead = data({ risks: [{ dependencyId: "d1", reasons: ["late_blocker"], decisionOwner: { name: "Rahul" } }] });
    expect(projectLinks("pb", [lead])[0]).toMatchObject({ reasons: ["Blocker is late"], owner: "Rahul" });
    const limited = projectLinks("pb", [data({ view: "limited" })])[0];
    expect(limited.reasons).toEqual([]);
    expect(limited.owner).toBeNull();
  });

  it("does not invent a title for a commitment that is no longer shared", () => {
    const hidden = data({ items: [item({ shareId: "s2", projectId: "pb", itemId: "m_bill", title: "Launch billing" })] });
    const r = projectLinks("pb", [hidden])[0];
    expect(r).toMatchObject({ otherTitle: null, otherProject: "Another project" });
    expect(linkLine(r)).toContain("no longer shared");
  });

  it("lists open links before finished ones and holds-up-me before holds-up-others", () => {
    const two = data({
      items: [...data().items, item({ shareId: "s3", projectId: "pb", itemId: "m_done", title: "Done thing", done: true })],
      dependencies: [
        ...data().dependencies,
        { id: "d2", shareId: "s2", dependentKind: "milestone", dependentId: "m_api", dependentProjectId: "pa", blockerDone: false },
        { id: "d3", shareId: "s3", dependentKind: "milestone", dependentId: "m_api", dependentProjectId: "pa", blockerDone: true },
      ],
    });
    expect(projectLinks("pa", [two]).map((r) => r.key)).toEqual(["pf:d2", "pf:d1", "pf:d3"]);
  });
});
