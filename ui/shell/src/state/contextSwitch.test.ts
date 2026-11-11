import { describe, expect, it } from "vitest";
import type { ContextsTree } from "@mini/types";
import { resolveContext, sameContext } from "./contextSwitch";

const tree: ContextsTree = {
  local: [{ id: "local:ws_home", name: "Personal" }],
  accounts: [{
    id: "acct_1", portalUrl: "https://portal.example", user: { id: "u_1", email: "a@example.com", name: "A" },
    orgs: [{ id: "org_b", name: "B", role: "member", workspaces: [{ id: "acct_1/ws_b", name: "Team B", role: "member", projects: [{ id: "prj_1", name: "Launch", role: "member" }] }] }],
  }],
  active: { workspace: "local:ws_home" },
};

describe("resolveContext", () => {
  it("matches a local workspace by id", () => {
    expect(resolveContext(tree, { workspace: "local:ws_home" })).toEqual({ workspace: "local:ws_home" });
    expect(resolveContext(tree, { workspace: "local:ws_gone" })).toBeNull();
    expect(resolveContext(tree, { workspace: "local:ws_home", account: "acct_1" })).toBeNull();
  });

  it("matches a portal workspace by bare or prefixed id and completes it", () => {
    const full = { account: "acct_1", org: "org_b", workspace: "acct_1/ws_b", project: "prj_1" };
    expect(resolveContext(tree, { account: "acct_1", org: "org_b", workspace: "ws_b", project: "prj_1" })).toEqual(full);
    expect(resolveContext(tree, { workspace: "acct_1/ws_b", project: "prj_1" })).toEqual(full);
    expect(resolveContext(tree, { workspace: "ws_b" })).toEqual({ account: "acct_1", org: "org_b", workspace: "acct_1/ws_b" });
  });

  it("falls back to the workspace for a project the tree does not list yet", () => {
    expect(resolveContext(tree, { account: "acct_1", workspace: "ws_b", project: "prj_new" })).toEqual({ account: "acct_1", org: "org_b", workspace: "acct_1/ws_b" });
  });

  it("refuses contexts that are not the person's", () => {
    expect(resolveContext(tree, { account: "acct_2", workspace: "ws_b" })).toBeNull();
    expect(resolveContext(tree, { account: "acct_1", workspace: "ws_other" })).toBeNull();
    expect(resolveContext(tree, { account: "acct_1", org: "org_x", workspace: "ws_b" })).toBeNull();
    expect(resolveContext(tree, { workspace: "acct_9/ws_b" })).toBeNull();
    expect(resolveContext(tree, { workspace: "" })).toBeNull();
    expect(resolveContext(null, { workspace: "local:ws_home" })).toBeNull();
  });
});

describe("sameContext", () => {
  it("treats missing and empty parts as equal", () => {
    expect(sameContext({ workspace: "local:a" }, { workspace: "local:a", project: "" })).toBe(true);
    expect(sameContext({ workspace: "acct_1/ws_b", account: "acct_1" }, { workspace: "acct_1/ws_b", account: "acct_1", project: "prj_1" })).toBe(false);
    expect(sameContext(null, { workspace: "local:a" })).toBe(false);
  });
});
