import { describe, expect, it } from "vitest";
import type { ContextsTree } from "@mini/types";
import { logoSrc, lookOf, teamLook, teamWire } from "./teamLook";

const tree = {
  local: [{ id: "local:ws_1", name: "Personal" }],
  accounts: [
    { id: "acct_1", portalUrl: "https://mini.acme.test", user: { id: "u", email: "ana@acme.test", name: "Ana" }, orgs: [
      { id: "org_1", name: "Acme", role: "member", color: "#2c9f6b", logoSvg: "<svg viewBox='0 0 1 1'/>", workspaces: [] },
      { id: "org_2", name: "Plain", role: "member", workspaces: [] },
    ] },
  ],
  active: { workspace: "local:ws_1" },
} as ContextsTree;

describe("teamLook", () => {
  it("is the organisation's name, colour and logo in its workspaces", () => {
    expect(teamLook({ account: "acct_1", org: "org_1", workspace: "acct_1/ws_1" }, tree)).toEqual({ name: "Acme", color: "#2c9f6b", logoSvg: "<svg viewBox='0 0 1 1'/>" });
    expect(teamLook({ account: "acct_1", org: "org_2", workspace: "acct_1/ws_2", project: "p" }, tree)).toEqual({ name: "Plain" });
  });
  it("is nothing in a personal workspace, for an organisation that is gone, and before the tree is here", () => {
    expect(teamLook({ workspace: "local:ws_1" }, tree)).toBeNull();
    expect(teamLook({ account: "acct_1", org: "gone", workspace: "acct_1/ws_1" }, tree)).toBeNull();
    expect(teamLook({ account: "acct_2", org: "org_1", workspace: "acct_2/ws_1" }, tree)).toBeNull();
    expect(teamLook({ account: "acct_1", org: "org_1", workspace: "acct_1/ws_1" }, null)).toBeNull();
  });
  it("drops a colour or a logo that is not one, because a server someone else runs sent it", () => {
    expect(lookOf({ name: "Acme", color: "red;background:url(x)", logoSvg: "<img src=x onerror=alert(1)>" })).toEqual({ name: "Acme" });
  });
  it("tells a change from a repeat", () => {
    const a = { name: "Acme", color: "#2c9f6b" };
    expect(teamWire(a)).toBe(teamWire({ ...a }));
    expect(teamWire(a)).not.toBe(teamWire({ ...a, color: "#000000" }));
    expect(teamWire(null)).toBe("");
  });
  it("gives the logo as an address with nothing left to break out of it", () => {
    expect(logoSrc('<svg a="#1"/>')).toBe("data:image/svg+xml;utf8,%3Csvg%20a%3D%22%231%22%2F%3E");
  });
});
