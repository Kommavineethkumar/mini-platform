// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { askForFolder, folderTarget, lookForFolder } from "../src/workspaceFolder";

describe("a workspace with no folder", () => {
  it("asks Mini for this workspace's folder, once per press", () => {
    expect(folderTarget("local:ws_1", 7)).toEqual({ app: "core", view: "settings", params: { section: "workspaces", edit: "local:ws_1", focus: "folder", n: 7 } });
    const openView = vi.fn();
    askForFolder({ context: { workspace: "local:ws_2" }, ui: { openView } });
    expect(openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ params: expect.objectContaining({ edit: "local:ws_2", focus: "folder" }) }));
    askForFolder({ ui: { openView } });
    expect(openView).toHaveBeenLastCalledWith({ app: "core", view: "settings", params: { section: "workspaces" } });
  });

  it("looks again when the keyboard comes back, and every few seconds, until it is told to stop", () => {
    const look = vi.fn(), off = vi.fn(), activeInterval = vi.fn(() => off);
    const stop = lookForFolder({ activeInterval }, look);
    expect(activeInterval).toHaveBeenCalledWith(look, 3000, { resume: "always" });
    window.dispatchEvent(new Event("focus"));
    expect(look).toHaveBeenCalledTimes(1);
    stop();
    window.dispatchEvent(new Event("focus"));
    expect([look.mock.calls.length, off.mock.calls.length]).toEqual([1, 1]);
  });
});
