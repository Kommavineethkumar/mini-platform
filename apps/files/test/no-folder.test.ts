// No folder yet (APP-FILES-07): reading the host's no-folder reason (CONTRACT § 3.12) and wording the three cases.
import { describe, expect, it } from "vitest";
import { chooseFolderTarget, isTeamWorkspace, noFolderReason, noFolderView } from "../src/noFolder";

const MESSAGE = "no folder is available for this app (the workspace has no folder, or the granted folders do not exist)";

describe("noFolderReason", () => {
  it("reads the host's reason as it is", () => {
    expect(noFolderReason({ code: "forbidden", message: MESSAGE, detail: { reason: "no_workspace_folder" } })).toEqual({});
  });
  it("reads it wrapped by a worker action, with a team workspace's unbound id", () => {
    const e = { code: "forbidden", message: MESSAGE, detail: { detail: { reason: "no_workspace_folder", unboundWorkspace: "acct/ws" }, action: "files.list.v1" } };
    expect(noFolderReason(e)).toEqual({ unboundWorkspace: "acct/ws" });
  });
  it("falls back to the host's unchanged message from an older host", () => {
    expect(noFolderReason({ code: "forbidden", message: MESSAGE })).toEqual({});
  });
  it("is null for every other refusal", () => {
    expect(noFolderReason({ code: "forbidden", message: "That path is protected." })).toBeNull();
    expect(noFolderReason({ code: "not_found", message: "docs is not an accessible folder." })).toBeNull();
    expect(noFolderReason({ code: "forbidden", detail: { reason: "protected_path" } })).toBeNull();
    expect(noFolderReason(new Error("boom"))).toBeNull();
    expect(noFolderReason(null)).toBeNull();
    expect(noFolderReason("no_workspace_folder")).toBeNull();
  });
});

describe("noFolderView", () => {
  it("a local workspace that never had a folder offers to set one up", () => {
    const v = noFolderView({ workspace: "local:ws_1", reason: {}, hadFolder: false });
    expect(v).toMatchObject({ kind: "never", title: "No folder in this workspace", canChoose: true, verb: "Set up a folder" });
    expect(v.body).toBe("This workspace doesn't have a folder yet, so Files has nothing to show.");
  });
  it("a local workspace whose folder Files saw before reads as moved or removed", () => {
    const v = noFolderView({ workspace: "local:ws_1", reason: {}, hadFolder: true });
    expect(v).toMatchObject({ kind: "gone", title: "This workspace's folder is missing", canChoose: true, verb: "Choose folder" });
    expect(v.body).toMatch(/moved, renamed or removed/);
  });
  it("a team workspace offers Choose folder, for this computer", () => {
    for (const v of [
      noFolderView({ workspace: "acct/ws", reason: { unboundWorkspace: "acct/ws" }, hadFolder: true }),
      noFolderView({ workspace: "acct/ws", reason: {}, hadFolder: false }),
    ]) {
      expect(v.kind).toBe("team");
      expect(v.canChoose).toBe(true);
      expect(v.body).toMatch(/doesn't have a folder on this computer yet/);
    }
    // It has one, but the folder is gone from the disk: the host names no unbound workspace then.
    expect(noFolderView({ workspace: "acct/ws", reason: {}, hadFolder: true })).toMatchObject({ kind: "gone", canChoose: true });
  });
  it("each case reads differently, each in one sentence", () => {
    const bodies = [false, true].map((hadFolder) => noFolderView({ workspace: "local:ws_1", reason: {}, hadFolder }).body)
      .concat(noFolderView({ workspace: "acct/ws", reason: {}, hadFolder: false }).body);
    expect(new Set(bodies).size).toBe(3);
    for (const b of bodies) expect(b.match(/[.!?](\s|$)/g)?.length).toBe(1);
  });
  it("tells a team workspace from a local one", () => {
    expect(isTeamWorkspace("local:ws_1", {})).toBe(false);
    expect(isTeamWorkspace(undefined, {})).toBe(false);
    expect(isTeamWorkspace("local:ws_1", { unboundWorkspace: "acct/ws" })).toBe(true);
    expect(isTeamWorkspace("acct/ws", {})).toBe(true);
    expect(isTeamWorkspace("local:ws_1", { unboundWorkspace: "local:ws_1" })).toBe(false);
  });
  it("a personal workspace the host says has no folder is not called a team's, or missing", () => {
    for (const hadFolder of [false, true])
      expect(noFolderView({ workspace: "local:ws_1", reason: { unboundWorkspace: "local:ws_1" }, hadFolder }).kind).toBe("never");
  });
});

describe("chooseFolderTarget", () => {
  it("opens Settings › Accounts › Workspaces on this workspace's folder field, once per press", () => {
    expect(chooseFolderTarget("local:ws_1", 7)).toEqual({ app: "core", view: "settings", params: { section: "workspaces", edit: "local:ws_1", focus: "folder", n: 7 } });
  });
});
