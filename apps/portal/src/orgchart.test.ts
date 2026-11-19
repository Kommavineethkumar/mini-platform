import { describe, expect, it } from "vitest";
import { buildChart, chainAbove, everyoneBelow, managerChoices, managerLinks, matches, shownFor, type ChartNode } from "./orgchart";
import type { Person } from "./types";

const p = (userId: string, managerUserId: string | null = null, extra: Partial<Person> = {}): Person => ({ userId, name: userId.toUpperCase(), managerUserId, teams: [], ...extra });
const shape = (nodes: ChartNode[]): unknown => nodes.map((n) => (n.reports.length ? { [n.person.userId]: shape(n.reports) } : n.person.userId));

describe("org chart", () => {
  it("puts everyone under their manager, by name, with the count below each", () => {
    const roots = buildChart([p("dee", "bea"), p("bea"), p("cal", "bea"), p("eve", "cal"), p("amy")]);
    expect(shape(roots)).toEqual(["amy", { bea: [{ cal: ["eve"] }, "dee"] }]);
    expect(roots[1]!.below).toBe(3);
    expect(roots[1]!.reports[0]!.below).toBe(1);
  });

  it("draws a manager outside the list, or oneself, as no manager", () => {
    expect(shape(buildChart([p("amy", "gone"), p("bea", "bea")]))).toEqual(["amy", "bea"]);
  });

  it("survives a reporting loop: everyone appears once and the loop's first id is cut", () => {
    const people = [p("a", "b"), p("b", "c"), p("c", "a"), p("d", "c")];
    expect(managerLinks(people).has("a")).toBe(false);
    expect(shape(buildChart(people))).toEqual([{ a: [{ c: ["b", "d"] }] }]);
    expect(chainAbove(people, "b").map((x) => x.userId)).toEqual(["c", "a"]);
  });

  it("offers as manager everyone but the person and the people below them", () => {
    const people = [p("amy"), p("bea", "amy"), p("cal", "bea"), p("dee")];
    expect([...everyoneBelow(people, "amy")].sort()).toEqual(["bea", "cal"]);
    expect(managerChoices(people, "amy").map((x) => x.userId)).toEqual(["dee"]);
    expect(managerChoices(people, "cal").map((x) => x.userId)).toEqual(["amy", "bea", "dee"]);
    expect(chainAbove(people, "cal").map((x) => x.userId)).toEqual(["bea", "amy"]);
  });

  it("search keeps the matches and the managers above them", () => {
    const people = [p("amy"), p("bea", "amy", { title: "Designer" }), p("cal", "amy"), p("dee", "cal", { teams: [{ workspaceId: "w", name: "Support", role: "member", lead: true }] })];
    const roots = buildChart(people);
    expect(shownFor(roots, "")).toBeNull();
    expect([...shownFor(roots, "design")!].sort()).toEqual(["amy", "bea"]);
    expect([...shownFor(roots, "support")!].sort()).toEqual(["amy", "cal", "dee"]);
    expect(shownFor(roots, "nobody")!.size).toBe(0);
    expect(matches(p("x", null, { email: "x@acme.test" }), "ACME")).toBe(true);
  });
});
