import { describe, expect, it, vi } from "vitest";
import { currentProjectHome, rememberProjectHome, retireProjectHome, verifyProjectHome } from "./projectScope";
import type { Me, MeOrg } from "./types";

const ctx = vi.hoisted(() => ({ account: "fixture", org: "org", workspace: "fixture/ws", project: "" }));
vi.mock("./host", () => ({ mini: { get context() { return ctx; } } }));

const scope = { account: "fixture", viewer: "teammate", org: "org", workspace: "ws", project: "one" };
const org: MeOrg = { id: "org", name: "Test studio", role: "member", workspaces: [
  { id: "ws", name: "This team", role: "viewer", projects: [{ id: "one", name: "Review", role: "viewer" }] },
  { id: "ws2", name: "Another team", role: "viewer", projects: [{ id: "two", name: "Review", role: "viewer" }] },
] };
const me: Me = { user: { id: "teammate", name: "Test teammate", email: "fixture@invalid.test" }, orgs: [org] };

describe("retained Project Home", () => {
  it("remembers only an exact Project Home selected within the current workspace", () => {
    const nav = {};
    expect(currentProjectHome(nav, scope.account)).toBeUndefined();
    rememberProjectHome(nav, me, { ...scope, project: "two" });
    expect(currentProjectHome(nav, scope.account)).toBeUndefined();
    rememberProjectHome(nav, me, scope);
    const saved = currentProjectHome(nav, scope.account)!;
    expect(saved?.scope).toEqual(scope);
    expect(saved.checked).toBeUndefined();
    expect(verifyProjectHome(saved, me)).toBe(true);
    expect(currentProjectHome({}, scope.account)).toBeUndefined();
    retireProjectHome(nav);
    expect(saved.stop.signal.aborted).toBe(true);
    expect(currentProjectHome(nav, scope.account)).toBeUndefined();
  });

  it("never restores when the current exact workspace or known roles changed or are ambiguous", () => {
    const nav = {};
    rememberProjectHome(nav, me, scope);
    const saved = currentProjectHome(nav, scope.account)!;
    expect(verifyProjectHome(saved, { ...me, orgs: [{ ...org, role: "unknown" }] })).toBe(false);
    expect(verifyProjectHome(saved, { ...me, orgs: [{ ...org, workspaces: [org.workspaces[1]!] }] })).toBe(false);
    expect(verifyProjectHome(saved, { ...me, orgs: [{ ...org, workspaces: [{ ...org.workspaces[0]!, projects: [
      { id: "one", name: "Review", role: "member" },
    ] }] }] })).toBe(false);
    expect(verifyProjectHome(saved, { ...me, orgs: [{ ...org, workspaces: [org.workspaces[0]!, org.workspaces[0]!] }] })).toBe(false);

    try {
      ctx.workspace = "fixture/ws2";
      expect(currentProjectHome(nav, scope.account)).toBeUndefined();
      expect(saved.stop.signal.aborted).toBe(true);
    } finally { ctx.workspace = "fixture/ws"; }
    expect(currentProjectHome(nav, scope.account)).toBeUndefined();
  });
});
