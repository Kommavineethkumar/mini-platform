import { describe, expect, it } from "vitest";
import { BUNDLE_FORMAT, BUNDLE_VERSION, bundleFileName, countsText, identityMap, initialChoice, mustBeMapped, parseBundle, receiptSummary, sharedTargets, shortfall, undecided, usedAsText, type ImportReceipt, type MoveIdentity, type MoveManifest } from "./projectmove";

const ids: MoveIdentity[] = [
  { sourceUserId: "u_lena", name: "Lena", usedAs: ["lead", "assignee"] },
  { sourceUserId: "u_priya", name: "Priya", usedAs: ["author"] },
];
const manifest: MoveManifest = {
  format: BUNDLE_FORMAT, version: BUNDLE_VERSION, exportId: "pex_1", createdAt: 1, createdBy: "u_lena",
  source: { orgId: "o", workspaceId: "w", projectId: "p", projectName: "Launch: Q4 / Beta!" },
  payloadSha256: "ab", counts: { tasks: 3 }, identities: ids, excluded: [], unavailableLinks: 0,
};

describe("parseBundle", () => {
  it("accepts a well-formed bundle", () => {
    const r = parseBundle(JSON.stringify({ manifest, payload: {} }));
    expect("bundle" in r && r.bundle.manifest.exportId).toBe("pex_1");
  });
  it("refuses files that are not a current Mini project export, in words", () => {
    expect(parseBundle("not json")).toEqual({ error: expect.stringContaining("not JSON") });
    expect(parseBundle(JSON.stringify({ manifest }))).toEqual({ error: expect.stringContaining("no manifest and payload") });
    expect(parseBundle(JSON.stringify({ manifest: { ...manifest, format: "mini.backup" }, payload: {} }))).toEqual({ error: "This file is not a Mini project export." });
    expect(BUNDLE_VERSION).toBe(2);
    expect(parseBundle(JSON.stringify({ manifest: { ...manifest, version: 1 }, payload: {} }))).toEqual({ error: expect.stringContaining("version 1") });
    expect(parseBundle(JSON.stringify({ manifest: { ...manifest, version: 3 }, payload: {} }))).toEqual({ error: expect.stringContaining("version 3") });
    expect(parseBundle(JSON.stringify({ manifest: { ...manifest, identities: undefined }, payload: {} }))).toEqual({ error: expect.stringContaining("incomplete") });
  });
});

describe("identity mapping", () => {
  it("starts with nobody decided, so nobody is mapped silently", () => {
    const c = initialChoice(ids);
    expect(undecided(ids, c).map((i) => i.name)).toEqual(["Lena", "Priya"]);
    expect(identityMap(ids, c)).toBeNull();
  });
  it("needs a decision for every person; leaving someone behind is an explicit null", () => {
    expect(identityMap(ids, { u_lena: "d_lena" })).toBeNull();
    expect(identityMap(ids, { u_lena: "d_lena", u_priya: null })).toEqual({ u_lena: "d_lena", u_priya: null });
  });
  it("flags one destination member chosen for two source people", () => {
    expect(sharedTargets({ u_lena: "d_x", u_priya: "d_x", u_y: null })).toEqual(["d_x"]);
    expect(sharedTargets({ u_lena: "d_x", u_priya: null })).toEqual([]);
  });
  it("names roles in words", () => expect(usedAsText(["lead", "author", "x"])).toBe("lead, check-in author, x"));
  it("will not leave a decision owner, author, decider or reviewer behind", () => {
    const withDecider: MoveIdentity[] = [...ids, { sourceUserId: "u_rahul", name: "Rahul", usedAs: ["assignee", "decider"] }];
    expect(mustBeMapped(withDecider, { u_lena: null, u_priya: null, u_rahul: null }).map((i) => i.name)).toEqual(["Rahul"]);
    expect(identityMap(withDecider, { u_lena: null, u_priya: null, u_rahul: null })).toBeNull();
    expect(identityMap(withDecider, { u_lena: null, u_priya: null, u_rahul: "d_rahul" })).toEqual({ u_lena: null, u_priya: null, u_rahul: "d_rahul" });
  });
});

describe("words and file names", () => {
  it("makes a readable, collision-free file name", () => expect(bundleFileName(manifest)).toBe("launch-q4-beta-pex_1.miniproject.json"));
  it("counts in a fixed order with singulars", () => {
    expect(countsText({ artifacts: 2, tasks: 1, milestones: 0, zz: 4 })).toBe("1 task, 0 milestones, 2 shared artifacts, 4 zz");
  });
});

describe("receiptSummary", () => {
  const receipt: ImportReceipt = {
    exportId: "pex_1", payloadSha256: "ab", source: manifest.source,
    project: { id: "dp", name: "Launch" },
    moved: { tasks: 3, milestones: 1, artifacts: 1 }, expected: { tasks: 3, milestones: 1, artifacts: 1 },
    artifacts: [], identities: [{ ...ids[0]!, mappedTo: "d_lena" }, { ...ids[1]!, mappedTo: null }],
    lead: { sourceUserId: "u_lena", mappedTo: "d_lena", applied: false, rule: "A mapped lead is given the lead role only if they can already see the destination workspace." },
    notApplied: [], assigneesDropped: 2, unavailableLinks: 1,
    excluded: [{ what: "Task comments", count: 4, reason: "Discussion history stays." }, { what: "Credentials", reason: "Never part of an export." }],
    grantsCarried: false, alreadyImported: false,
    access: { projectMembers: [{ userId: "d_owner", name: "Bea", role: "manager" }], inherited: "Destination workspace and organisation admins, by their own roles." },
  };
  it("answers what moved, what stayed behind and who has access", () => {
    const s = receiptSummary(receipt);
    expect(s.moved).toBe("3 tasks, 1 milestone, 1 shared artifact");
    expect(s.stayed).toEqual([
      "Task comments (4): Discussion history stays.",
      "Credentials: Never part of an export.",
      "1 link to things that did not move, marked unavailable",
      "People left unmapped: Priya",
      "2 task assignments not applied (no mapping or no access here)",
      "Lead not applied: A mapped lead is given the lead role only if they can already see the destination workspace.",
    ]);
    expect(s.access).toEqual(["Bea (manager)", receipt.access.inherited, "No access was copied from the source portal."]);
  });
  it("reports a shortfall only when fewer arrived than promised", () => {
    expect(shortfall(receipt)).toEqual([]);
    expect(shortfall({ moved: { tasks: 2 }, expected: { tasks: 3, milestones: 0 } })).toEqual(["tasks"]);
  });
});
