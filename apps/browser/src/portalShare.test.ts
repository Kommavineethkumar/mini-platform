import { describe, expect, it } from "vitest";
import { packetShare } from "./core/share";
import { projectChoices, sendPacket, type PortalApi } from "./portalShare";

describe("portalShare", () => {
  it("lists the projects a person belongs to, with where each lives", async () => {
    const api: PortalApi = { request: async (a, m, p) => { expect([a, m, p]).toEqual(["acct", "GET", "/me"]); return { orgs: [{ id: "o1", name: "Acme", workspaces: [{ id: "w1", name: "Research", projects: [{ id: "p1", name: "Atlas" }] }, { id: "w2", name: "Empty" }] }] } as any; } };
    expect(await projectChoices(api, "acct")).toEqual([{ orgId: "o1", orgName: "Acme", workspaceName: "Research", projectId: "p1", projectName: "Atlas" }]);
  });

  it("posts the packet as a project-scoped snapshot and returns the link", async () => {
    const calls: unknown[][] = [];
    const api: PortalApi = { request: async (...a: any[]) => { calls.push(a); return { snapshot: { id: "s1", expiresAt: 9 }, path: "/portal/v1/snapshots/tok", url: null } as any; } };
    const s = packetShare([{ url: "https://a.example/", title: "A" }], { projectId: "p1", projectName: "Atlas" })!;
    expect(await sendPacket(api, "acct", "o 1", s.request)).toEqual({ id: "s1", path: "/portal/v1/snapshots/tok", url: null, expiresAt: 9 });
    expect(calls).toEqual([["acct", "POST", "/orgs/o%201/snapshots", s.request]]);
  });
});
