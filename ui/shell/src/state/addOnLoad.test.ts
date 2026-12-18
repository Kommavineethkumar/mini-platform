// Add-on performance warning (LIB-15, D32): the count of add-on frames open in one host app, the words at three, and the
// hand-off to System Monitor. All of it comes from the shell's own frame registry and the installed apps' manifests.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShellApp } from "../api/client";
import { ADDON_WARN_AT, READ_RETRY_MS, addOnHosts, addOnReadFailed, addOnWarning, hostLoad, hostsOfManifest, kindOf, monitorParams, refreshAddOnHosts, resetAddOnHostsForTest } from "./addOnLoad";

import { PALETTE_COMMANDS_POINT, SHELL_HOST_ID, pluginCommands } from "./contributions";

const EDITOR = "dev.mini.editor";
const NOTES = "dev.mini.notes";
const NAMES: Record<string, string> = { [EDITOR]: "Editor", "dev.x.blame": "Blame", "dev.x.outline": "Outline", "dev.x.todo": "Todo list", "dev.x.notesy": "Notes helper" };
const nameOf = (id: string) => NAMES[id] ?? id;
const hostsOf = new Map<string, readonly string[]>([
  ["dev.x.blame", [EDITOR]], ["dev.x.outline", [EDITOR]], ["dev.x.todo", [EDITOR, NOTES]], ["dev.x.notesy", [NOTES]],
]);
const frames = (...pairs: [string, string][]) => new Map(pairs);

afterEach(() => { resetAddOnHostsForTest(); });

describe("hostsOfManifest", () => {
  it("lists each host once, in order, and nothing for a malformed extends", () => {
    expect(hostsOfManifest({ extends: [{ app: EDITOR, point: "editor.panel", range: "^1" }, { app: NOTES }, { app: EDITOR }] })).toEqual([EDITOR, NOTES]);
    expect(hostsOfManifest({ extends: "dev.mini.editor" })).toEqual([]);
    expect(hostsOfManifest({ extends: [null, { app: 3 }, { app: "" }] })).toEqual([]);
    expect(hostsOfManifest(undefined)).toEqual([]);
  });
});

describe("hostLoad", () => {
  it("counts only frames of add-ons that extend the host, most frames first", () => {
    const load = hostLoad(EDITOR, frames(
      ["p1", "dev.x.blame"], ["p2", "dev.x.outline"], ["p3", "dev.x.outline"], ["p4", "dev.x.todo"],
      ["e1", EDITOR], ["n1", "dev.x.notesy"], ["b1", "dev.mini.browser"],
    ), hostsOf, nameOf);
    expect(load.frames).toBe(4);
    expect(load.addOns).toEqual([
      { id: "dev.x.outline", name: "Outline", frames: 2 },
      { id: "dev.x.blame", name: "Blame", frames: 1 },
      { id: "dev.x.todo", name: "Todo list", frames: 1 },
    ]);
  });

  it("an add-on for two hosts counts in each, and an unknown app (its manifest not read yet) counts nowhere", () => {
    const f = frames(["t1", "dev.x.todo"], ["u1", "dev.x.unread"]);
    expect(hostLoad(NOTES, f, hostsOf, nameOf).frames).toBe(1);
    expect(hostLoad(EDITOR, f, hostsOf, nameOf).frames).toBe(1);
    expect(hostLoad(EDITOR, new Map(), hostsOf, nameOf)).toEqual({ hostId: EDITOR, frames: 0, addOns: [] });
  });
});

describe("addOnWarning", () => {
  const load = (n: number, addOns = n) => ({
    hostId: EDITOR, frames: n,
    addOns: Array.from({ length: addOns }, (_, i) => ({ id: `dev.x.a${i}`, name: `A${i}`, frames: i === 0 ? n - addOns + 1 : 1 })),
  });

  it("shows nothing below three", () => {
    expect(ADDON_WARN_AT).toBe(3);
    expect(addOnWarning(load(0, 0), "Editor")).toBeNull();
    expect(addOnWarning(load(2), "Editor")).toBeNull();
  });

  it("at three says how many run there and that each costs memory and processor time", () => {
    const w = addOnWarning(load(3), "Editor");
    expect(w).toEqual({
      count: 3,
      title: "3 add-ons are running in Editor at once.",
      body: "Each one uses its own memory and processor time, so Editor may feel slower. Turning one off frees what it uses.",
    });
    expect(addOnWarning(load(5), "Editor")?.title).toBe("5 add-ons are running in Editor at once.");
  });

  it("counts frames, and says so when one add-on opens more than one", () => {
    expect(addOnWarning(load(4, 2), "Editor")?.title).toBe("4 add-on frames from 2 add-ons are running in Editor at once.");
    expect(addOnWarning(load(3, 1), "Editor")?.title).toBe("3 add-on frames from one add-on are running in Editor at once.");
  });
});

describe("monitorParams", () => {
  it("hands System Monitor ids and names only", () => {
    const load = hostLoad(EDITOR, frames(["p1", "dev.x.blame"], ["p2", "dev.x.outline"]), hostsOf, nameOf);
    expect(monitorParams(load, "Editor")).toEqual({ addOns: { host: EDITOR, hostName: "Editor", apps: [{ id: "dev.x.blame", name: "Blame" }, { id: "dev.x.outline", name: "Outline" }] } });
  });
});

describe("refreshAddOnHosts", () => {
  const row = (id: string, kind: string | undefined, version = "1.0.0", manifestKind?: string): ShellApp =>
    ({ id, version, kind, manifest: { name: nameOf(id), ...(manifestKind ? { kind: manifestKind } : {}) } } as unknown as ShellApp);

  it("reads extends of installed add-ons only, once per version, and drops apps that are gone", async () => {
    const load = vi.fn(async (id: string) => ({ manifest: { extends: [{ app: id === "dev.x.notesy" ? NOTES : EDITOR }] } }));
    await refreshAddOnHosts([row(EDITOR, "app"), row("dev.x.blame", "plugin"), row("dev.x.notesy", undefined, "1.0.0", "plugin")], load);
    expect(load.mock.calls.map((c) => c[0]).sort()).toEqual(["dev.x.blame", "dev.x.notesy"]);
    expect(addOnHosts.value.get("dev.x.blame")).toEqual([EDITOR]);
    expect(addOnHosts.value.get("dev.x.notesy")).toEqual([NOTES]);
    expect(addOnHosts.value.has(EDITOR)).toBe(false);

    await refreshAddOnHosts([row(EDITOR, "app"), row("dev.x.blame", "plugin"), row("dev.x.notesy", "plugin")], load);
    expect(load).toHaveBeenCalledTimes(2);
    await refreshAddOnHosts([row("dev.x.blame", "plugin", "1.1.0")], load);
    expect(load).toHaveBeenCalledTimes(3);
    expect([...addOnHosts.value.keys()]).toEqual(["dev.x.blame"]);
  });

  it("leaves an add-on out when its manifest cannot be read, says so, and tries again once the wait is over", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ manifest: { extends: [{ app: EDITOR }] } });
    await refreshAddOnHosts([row("dev.x.blame", "plugin")], load, 1000);
    expect(addOnHosts.value.has("dev.x.blame")).toBe(false);
    expect(addOnReadFailed.value.has("dev.x.blame")).toBe(true);
    await refreshAddOnHosts([row("dev.x.blame", "plugin")], load, 1000 + READ_RETRY_MS);
    expect(addOnHosts.value.get("dev.x.blame")).toEqual([EDITOR]);
    expect(addOnReadFailed.value.has("dev.x.blame")).toBe(false);
  });

  it("does not ask again on every apps change while a read keeps failing", async () => {
    const load = vi.fn().mockRejectedValue(new Error("offline"));
    const list = [row("dev.x.blame", "plugin")];
    await refreshAddOnHosts(list, load, 1000);
    await refreshAddOnHosts(list, load, 1000 + READ_RETRY_MS - 1);
    await refreshAddOnHosts(list, load, 1000 + READ_RETRY_MS - 1);
    expect(load).toHaveBeenCalledTimes(1);
    await refreshAddOnHosts(list, load, 1000 + READ_RETRY_MS);
    expect(load).toHaveBeenCalledTimes(2);
    await refreshAddOnHosts([], load, 1000 + READ_RETRY_MS);
    expect(addOnReadFailed.value.size).toBe(0);
  });

  it("reads a newly installed version at once even while the old version's read is waiting out its retry", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ manifest: { extends: [{ app: EDITOR }] } });
    await refreshAddOnHosts([row("dev.x.blame", "plugin", "1")], load, 1000);
    await refreshAddOnHosts([row("dev.x.blame", "plugin", "2")], load, 1001);
    expect(load).toHaveBeenCalledTimes(2);
    expect(addOnHosts.value.get("dev.x.blame")).toEqual([EDITOR]);
    expect(addOnReadFailed.value.has("dev.x.blame")).toBe(false);
  });

  const manifest = (app: string, action: string) => ({
    manifest: {
      actions: [{ id: action }],
      extends: [{ app }, { app: SHELL_HOST_ID, point: PALETTE_COMMANDS_POINT, range: "*" }],
      contributes: { [PALETTE_COMMANDS_POINT]: [{ id: action, action, title: action }] },
    },
  });

  it.each(["success", "failure"] as const)("retains the current commands and warning if an old version returns %s late", async (result) => {
    const id = "dev.x.blame";
    let deliver: (value: ReturnType<typeof manifest>) => void = () => {};
    let refuse: (reason: Error) => void = () => {};
    const old = new Promise<ReturnType<typeof manifest>>((resolve, reject) => { deliver = resolve; refuse = reject; });
    const load = vi.fn().mockReturnValueOnce(old).mockResolvedValue(manifest(NOTES, "new-note"));
    const oldRead = refreshAddOnHosts([row(id, "plugin", "1.0.0")], load);
    await refreshAddOnHosts([row(id, "plugin", "2.0.0")], load);
    expect(addOnHosts.value.get(id)).toEqual([NOTES, SHELL_HOST_ID]);
    expect(pluginCommands.value.get(id)?.map(c => c.action)).toEqual(["new-note"]);

    if (result === "success") deliver(manifest(EDITOR, "old-edit"));
    else refuse(new Error("old manifest refused"));
    await oldRead;
    expect(addOnHosts.value.get(id)).toEqual([NOTES, SHELL_HOST_ID]);
    expect(pluginCommands.value.get(id)?.map(c => c.action)).toEqual(["new-note"]);
    expect(addOnReadFailed.value.has(id)).toBe(false);

    await refreshAddOnHosts([row(id, "plugin", "2.0.0")], load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("reads a same-version reinstall separately from an in-flight manifest of the removed copy", async () => {
    const id = "dev.x.blame";
    const list = [row(id, "plugin")];
    let original: (value: ReturnType<typeof manifest>) => void = () => {};
    const old = new Promise<ReturnType<typeof manifest>>(resolve => { original = resolve; });
    const load = vi.fn().mockReturnValueOnce(old).mockResolvedValue(manifest(NOTES, "new-note"));
    const oldRead = refreshAddOnHosts(list, load);
    await refreshAddOnHosts([], load);
    const newRead = refreshAddOnHosts(list, load);
    expect(load).toHaveBeenCalledTimes(2);
    await newRead;
    original(manifest(EDITOR, "old-edit"));
    await oldRead;
    expect(addOnHosts.value.get(id)).toEqual([NOTES, SHELL_HOST_ID]);
    expect(pluginCommands.value.get(id)?.map(c => c.action)).toEqual(["new-note"]);
  });

  it("reads an app with no kind as an app", () => {
    expect(kindOf(row("a.b.c", undefined))).toBe("app");
    expect(kindOf(row("a.b.c", undefined, "1", "plugin"))).toBe("plugin");
  });
});
