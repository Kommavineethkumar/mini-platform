// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { parseCollabScope, type ContextsTree } from "@mini/types";
import { appCollabMode, collabStatus, focusedCollab, forgetCollabStatus, frameCollabScopes, parseRelay, recordCollabStatus, resetCollab, resolveCollabScope, scopeFor, setAppCollabMode } from "./collabScope";
import { contexts, focusedId, layout } from "./store";

const tree = (active: ContextsTree["active"], roles: { org?: string; ws?: string; prj?: string; sharedFrom?: string } = {}): ContextsTree => ({
  local: [{ id: "home", name: "Home" }],
  accounts: [{
    id: "acc", portalUrl: "https://portal.example", user: { id: "u1", email: "asha@example.com", name: "Asha" },
    orgs: [{ id: "org", name: "Acme", role: roles.org ?? "member", workspaces: [{ id: "ws", name: "Design review", role: roles.ws ?? "member", projects: [{ id: "prj", name: "Launch", role: roles.prj ?? "member", ...(roles.sharedFrom ? { sharedFrom: roles.sharedFrom } : {}) }] }] }],
  }],
  active,
});
const team = { account: "acc", org: "org", workspace: "ws" };

afterEach(() => { resetCollab(); contexts.value = null; });

describe("scopeFor", () => {
  it("goes by the project's own role where another workspace shares it, and says whose it is", () => {
    const at = { ...team, project: "prj" }, look = scopeFor(tree(at, { ws: "admin", prj: "viewer", sharedFrom: "Studio" }))!;
    expect(look).toMatchObject({ role: "viewer", sharedFrom: "Studio", capabilities: { canRead: true, canWrite: false } });
    expect(parseCollabScope(look)).toEqual({ ok: true, scope: look });
    expect(scopeFor(tree(at, { ws: "viewer", prj: "member", sharedFrom: "Studio" }))!.capabilities.canWrite).toBe(true);
    expect(scopeFor(tree(at, { ws: "admin" }))).not.toHaveProperty("sharedFrom");
  });
  it("has no scope before a workspace is known", () => {
    expect(scopeFor(null)).toBeNull();
    expect(scopeFor(tree({ workspace: "" }))).toBeNull();
  });

  it("is personal with full access in a local workspace", () => {
    const s = scopeFor(tree({ workspace: "home" }))!;
    expect(s).toMatchObject({ kind: "personal", key: "p:home", role: "owner", label: { workspace: "Home" } });
    expect(s.capabilities).toEqual({ canRead: true, canWrite: true, canArrange: true, isPersonal: true });
    expect(s.self).toBeUndefined();
    expect(s.account).toBeUndefined();
  });

  it("resolves the role and capabilities of a team workspace", () => {
    const s = scopeFor(tree(team, { org: "developer" }))!;
    expect(s).toMatchObject({ kind: "workspace", key: "w:acc/org/ws", account: "acc", orgId: "org", workspaceId: "ws", role: "developer", self: { id: "u1", name: "Asha" } });
    expect(s.label).toEqual({ workspace: "Design review", org: "Acme" });
    expect(s.capabilities).toEqual({ canRead: true, canWrite: true, canArrange: true, isPersonal: false });
  });

  it("resolves a project scope, where a workspace admin is a manager", () => {
    const s = scopeFor(tree({ ...team, project: "prj" }, { ws: "admin" }))!;
    expect(s).toMatchObject({ kind: "project", key: "j:acc/org/ws/prj", projectId: "prj", role: "manager" });
    expect(s.label.project).toBe("Launch");
  });

  it.each(["viewer", "guest"])("keeps %s strictly read-only", (role) => {
    const s = scopeFor(tree(team, { org: role, ws: role }))!;
    expect(s.role).toBe(role);
    expect(s.capabilities).toMatchObject({ canRead: true, canWrite: false, canArrange: false });
  });

  it("says who is a guest of the organisation, also where they were given a role in the place", () => {
    expect(scopeFor(tree(team, { org: "guest", ws: "viewer" }))!).toMatchObject({ role: "viewer", guest: true });
    expect(scopeFor(tree(team, { org: "guest" }))!).toMatchObject({ role: "guest", guest: true });
    // An app reads the same: it hides what a guest cannot do from this.
    expect(parseCollabScope(scopeFor(tree(team, { org: "guest", ws: "viewer" })))).toMatchObject({ ok: true, scope: { role: "viewer", guest: true } });
    for (const org of ["member", "viewer", "admin", "wizard"]) expect(scopeFor(tree(team, { org }))!).not.toHaveProperty("guest");
  });

  it("fails closed: an unknown role, or a context missing from the tree, is a viewer", () => {
    expect(scopeFor(tree(team, { org: "wizard" }))!.role).toBe("viewer");
    const s = scopeFor(tree({ account: "acc", org: "nope", workspace: "gone" }))!;
    expect(s.role).toBe("viewer");
    expect(s.capabilities.canWrite).toBe(false);
    expect(s.label.workspace).toBe("gone");
  });

  it("lets go of a place the person was taken out of, once the account is online to say so", () => {
    const seen = (status: string, active: ContextsTree["active"]) => { const t = tree(active); t.accounts[0].status = status; return scopeFor(t)?.capabilities.canRead; };
    expect(seen("online", team)).toBe(true);
    expect(seen("online", { ...team, project: "prj" })).toBe(true);
    expect(seen("online", { ...team, project: "left" })).toBe(false);
    expect(seen("online", { ...team, workspace: "left" })).toBe(false);
    expect(seen("offline", { ...team, workspace: "left" })).toBe(true);
  });

  it("gives the personal copy of a team workspace: owner, personal key, no account", () => {
    const s = scopeFor(tree(team, { org: "viewer" }), "personal")!;
    expect(s).toMatchObject({ kind: "personal", key: "p:ws", role: "owner", label: { workspace: "Design review" } });
    expect(s.capabilities.isPersonal).toBe(true);
    expect(s.account).toBeUndefined();
  });

  it("produces scopes the SDK accepts", () => {
    for (const s of [scopeFor(tree({ workspace: "home" })), scopeFor(tree(team)), scopeFor(tree({ ...team, project: "prj" })), scopeFor(tree(team), "personal"), scopeFor(tree({ account: "acc", workspace: "gone" }))]) {
      const r = parseCollabScope(JSON.parse(JSON.stringify(s)));
      expect(r.ok ? r.scope : r.problem).toEqual(s);
    }
  });
});

describe("frame collaboration scopes", () => {
  it("gives only the Notes private copy a companion scope for its own bound team project", () => {
    const active = tree({ workspace: "home" });
    const bound = { ...team, project: "prj" };
    const notes = frameCollabScopes("dev.mini.notes", active, bound, "personal");
    expect(notes?.scope).toMatchObject({ kind: "personal", key: "p:ws" });
    expect(notes?.teamScope).toMatchObject({ kind: "project", key: "j:acc/org/ws/prj", self: { id: "u1" } });
    expect(frameCollabScopes("dev.mini.canvas", active, bound, "personal")).toEqual({ scope: notes?.scope });
    expect(frameCollabScopes("dev.mini.notes", active, { workspace: "home" }, "personal")?.teamScope).toBeUndefined();
    expect(frameCollabScopes("dev.mini.notes", active, bound, "team")).toEqual({ scope: notes?.teamScope });
  });
});

describe("per-app mode", () => {
  it("switches one app to its personal copy and back", () => {
    contexts.value = tree(team);
    expect(resolveCollabScope("a.notes")!.kind).toBe("workspace");
    expect(setAppCollabMode("a.notes", "personal")).toBe(true);
    expect(setAppCollabMode("a.notes", "personal")).toBe(false);
    expect(resolveCollabScope("a.notes")!.kind).toBe("personal");
    expect(resolveCollabScope("a.board")!.kind).toBe("workspace");
    expect(setAppCollabMode("a.notes", "team")).toBe(true);
    expect(appCollabMode.value).toEqual({});
    expect(setAppCollabMode("a.notes", "team")).toBe(false);
  });
});

describe("status and relay", () => {
  it("records and forgets a view's room status; nothing is focused without panes", () => {
    recordCollabStatus("v1", { room: "main", status: "live", readOnly: false, peers: [] });
    expect(collabStatus.value.v1?.status).toBe("live");
    expect(focusedCollab.value).toBeNull();
    forgetCollabStatus("v1");
    forgetCollabStatus("v1");
    expect(collabStatus.value).toEqual({});
  });

  it("leaves a way back to the team from a personal copy, also for an app that opens no room there", () => {
    contexts.value = tree(team);
    layout.value = { mode: 1, items: [{ id: "v1", appId: "a.term", viewId: "main", slot: "pane" }] } as never;
    focusedId.value = "v1";
    recordCollabStatus("v1", { room: "shared", status: "live", readOnly: false, peers: [] });
    expect(focusedCollab.value).toMatchObject({ personalCopy: false, scope: { kind: "workspace" } });
    setAppCollabMode("a.term", "personal");
    recordCollabStatus("v1", { room: "shared", status: "closed", readOnly: false, peers: [] });
    expect(focusedCollab.value).toMatchObject({ appId: "a.term", personalCopy: true, scope: { kind: "workspace", label: { workspace: "Design review" } } });
    forgetCollabStatus("v1");
    expect(focusedCollab.value?.personalCopy).toBe(true);
    setAppCollabMode("a.term", "team");
    expect(focusedCollab.value).toBeNull();
    layout.value = { mode: 1, items: [] } as never;
  });

  it("adds up what a view still has to send over all its rooms, and forgets it with the view", () => {
    contexts.value = tree(team);
    layout.value = { mode: 1, items: [{ id: "v1", appId: "a.trips", viewId: "main", slot: "pane" }] } as never;
    focusedId.value = "v1";
    const said = (room: string, status: "live" | "offline", waiting?: number) => recordCollabStatus("v1", { room, status, readOnly: false, peers: [], ...(waiting ? { waiting } : {}) });
    said("plan", "offline", 2);
    said("costs", "offline", 1);
    said("notes", "offline");
    expect(focusedCollab.value?.waiting).toBe(3); // the last report is of a room with nothing to send
    said("plan", "live");
    expect(focusedCollab.value?.waiting).toBe(1);
    forgetCollabStatus("v1");
    said("costs", "live");
    expect(focusedCollab.value?.waiting).toBe(0);
    layout.value = { mode: 1, items: [] } as never;
  });

  it("accepts only well-formed messages from other windows", () => {
    const m = { appId: "a.notes", room: "main", scopeKey: "p:home", payload: { k: "bye", session: "s" }, from: "w2" };
    expect(parseRelay(m, "w1")).toEqual(m);
    expect(parseRelay(m, "w2")).toBeNull(); // our own echo
    expect(parseRelay({ ...m, payload: "x" }, "w1")).toBeNull();
    expect(parseRelay({ ...m, appId: "" }, "w1")).toBeNull();
    expect(parseRelay({ ...m, room: "r".repeat(65) }, "w1")).toBeNull();
    expect(parseRelay(null, "w1")).toBeNull();
  });
});
