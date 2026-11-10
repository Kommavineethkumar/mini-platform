// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InstalledApp } from "@mini/types";
import { api } from "../api/client";
import { apps } from "./store";
import { loadSidebarWidgets, removeFromSidebar, sidebarWidgets } from "./widgets";

const sysmon = (enabled = true, placements = ["sidebar"]) => ({
  id: "dev.mini.sysmon", enabled, manifest: { widgets: [{ id: "summary", placements }] },
}) as unknown as InstalledApp;

afterEach(() => { vi.restoreAllMocks(); apps.value = []; sidebarWidgets.value = []; });

describe("default sidebar system monitor", () => {
  it("appears only for an enabled, installed app supporting sidebar, without writing settings", async () => {
    vi.spyOn(api, "coreSettings").mockResolvedValue({} as never);
    const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
    apps.value = [sysmon()];
    await loadSidebarWidgets();
    expect(sidebarWidgets.value).toMatchObject([{ app: "dev.mini.sysmon", widget: "summary" }]);
    expect(save).not.toHaveBeenCalled();
    for (const list of [[], [sysmon(false)], [sysmon(true, ["dashboard"])]]) {
      apps.value = list;
      await loadSidebarWidgets();
      expect(sidebarWidgets.value).toEqual([]);
    }
  });

  it("respects existing lists and an explicit removal, including stale reads", async () => {
    apps.value = [sysmon()];
    const read = vi.spyOn(api, "coreSettings").mockResolvedValue({ "sidebar.widgets": { items: [] } } as never);
    const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
    await loadSidebarWidgets();
    expect(sidebarWidgets.value).toEqual([]);
    read.mockResolvedValueOnce({ sidebar: { widgets: null } } as never);
    await loadSidebarWidgets();
    expect(sidebarWidgets.value).toEqual([]);
    read.mockResolvedValueOnce({} as never);
    await loadSidebarWidgets();
    let resolve!: (value: never) => void;
    read.mockImplementationOnce(() => new Promise((r) => { resolve = r; }));
    const stale = loadSidebarWidgets();
    removeFromSidebar("sysmon-summary");
    resolve({} as never);
    await stale;
    expect(sidebarWidgets.value).toEqual([]);
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith({ "sidebar.widgets": { items: [], sysmonSummaryMigrated: true } }));
  });

  it("shows a synthetic default without writing a custom list, then preserves its explicit removal", async () => {
    apps.value = [sysmon()];
    const original = { id: "note", app: "notes", widget: "recent", extra: "preserve" };
    let stored: Record<string, unknown> = { items: [original], other: "keep" };
    vi.spyOn(api, "coreSettings").mockImplementation(async () => ({ "sidebar.widgets": stored }) as never);
    const save = vi.spyOn(api, "saveCoreSettings").mockImplementation(async (patch) => { stored = patch["sidebar.widgets"] as Record<string, unknown>; return {} as never; });
    await loadSidebarWidgets();
    const first = sidebarWidgets.value;
    expect(first).toHaveLength(2);
    await loadSidebarWidgets();
    expect(sidebarWidgets.value).toEqual(first);
    expect(save).not.toHaveBeenCalled();
    expect(stored).toEqual({ items: [original], other: "keep" });
    removeFromSidebar(first[1]!.id);
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await vi.waitFor(async () => { await loadSidebarWidgets(); expect(sidebarWidgets.value).toHaveLength(1); });
    expect(stored).toMatchObject({ items: [{ id: "note" }], sysmonSummaryMigrated: true });
  });

  it("does not overwrite a concurrent remote update after a stale load", async () => {
    apps.value = [sysmon()];
    const old = { items: [{ id: "old", app: "notes", widget: "recent" }] };
    const remote = { items: [{ id: "remote", app: "notes", widget: "new" }] };
    let stored = old;
    let resolve!: (value: never) => void;
    vi.spyOn(api, "coreSettings").mockImplementationOnce(() => new Promise((r) => { resolve = r; }))
      .mockImplementation(async () => ({ "sidebar.widgets": stored }) as never);
    const save = vi.spyOn(api, "saveCoreSettings").mockImplementation(async (patch) => { stored = patch["sidebar.widgets"] as typeof old; return {} as never; });
    const loading = loadSidebarWidgets();
    stored = remote;
    resolve({ "sidebar.widgets": old } as never);
    await loading;
    await Promise.resolve();
    expect(save).not.toHaveBeenCalled();
    expect(stored).toEqual(remote);
    await loadSidebarWidgets();
    expect(sidebarWidgets.value[0]?.id).toBe("remote");
  });

  it("keeps the newest synchronized load and retains the display on read failure", async () => {
    apps.value = [sysmon()];
    let finish!: (value: never) => void;
    const read = vi.spyOn(api, "coreSettings").mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce({ "sidebar.widgets": { items: [{ id: "new", app: "notes", widget: "new" }], sysmonSummaryMigrated: true } } as never)
      .mockRejectedValueOnce(new Error("offline"));
    const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
    const stale = loadSidebarWidgets();
    await loadSidebarWidgets();
    finish({ "sidebar.widgets": { items: [{ id: "old", app: "notes", widget: "old" }] } } as never);
    await stale;
    expect(sidebarWidgets.value.map((w) => w.id)).toEqual(["new"]);
    await loadSidebarWidgets();
    expect(sidebarWidgets.value.map((w) => w.id)).toEqual(["new"]);
    expect(read).toHaveBeenCalledTimes(3);
    expect(save).not.toHaveBeenCalled();
  });

  it("does not migrate disabled apps, explicit empty lists, or full lists", async () => {
    const items = Array.from({ length: 6 }, (_, i) => ({ id: `w${i}`, app: "a", widget: `w${i}` }));
    const read = vi.spyOn(api, "coreSettings").mockResolvedValue({ "sidebar.widgets": { items } } as never);
    const save = vi.spyOn(api, "saveCoreSettings").mockResolvedValue({} as never);
    apps.value = [sysmon()];
    await loadSidebarWidgets();
    expect(sidebarWidgets.value).toHaveLength(6);
    apps.value = [sysmon(false)];
    read.mockResolvedValue({ "sidebar.widgets": { items: items.slice(0, 1) } } as never);
    await loadSidebarWidgets();
    expect(sidebarWidgets.value).toHaveLength(1);
    expect(save).not.toHaveBeenCalled();
  });

  it("reloads remote changes after a pending explicit save", async () => {
    apps.value = [sysmon()];
    let stored = { items: [{ id: "note", app: "notes", widget: "recent" }] };
    vi.spyOn(api, "coreSettings").mockImplementation(async () => ({ "sidebar.widgets": stored }) as never);
    let finish!: () => void;
    const save = vi.spyOn(api, "saveCoreSettings").mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({} as never); }));
    await loadSidebarWidgets();
    removeFromSidebar(sidebarWidgets.value[1]!.id);
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    stored = { items: [{ id: "remote", app: "notes", widget: "new" }] };
    await loadSidebarWidgets();
    finish();
    await vi.waitFor(() => expect(sidebarWidgets.value[0]?.id).toBe("remote"));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])("rolls back queued failures to the last confirmed save (first succeeds: %s)", async (firstSucceeds) => {
    const items = ["a", "b", "c"].map((id) => ({ id, app: "notes", widget: id }));
    const read = vi.spyOn(api, "coreSettings").mockResolvedValueOnce({ "sidebar.widgets": { items, sysmonSummaryMigrated: true } } as never)
      .mockRejectedValue(new Error("offline"));
    let finishFirst!: (succeeds: boolean) => void;
    let failSecond!: () => void;
    const save = vi.spyOn(api, "saveCoreSettings")
      .mockImplementationOnce(() => new Promise((resolve, reject) => { finishFirst = (ok) => ok ? resolve({} as never) : reject(new Error("offline")); }))
      .mockImplementationOnce(() => new Promise((_, reject) => { failSecond = () => reject(new Error("offline")); }));
    await loadSidebarWidgets();
    removeFromSidebar("a");
    removeFromSidebar("b");
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await loadSidebarWidgets(); // A settings notification during the queue requests a reload.
    finishFirst(firstSucceeds);
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    expect(sidebarWidgets.value.map((w) => w.id)).toEqual(["c"]);
    failSecond();
    await vi.waitFor(() => expect(sidebarWidgets.value.map((w) => w.id)).toEqual(firstSucceeds ? ["b", "c"] : ["a", "b", "c"]));
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("does not roll back over newer independent sidebar state", async () => {
    const items = ["a", "b"].map((id) => ({ id, app: "notes", widget: id }));
    vi.spyOn(api, "coreSettings").mockResolvedValue({ "sidebar.widgets": { items, sysmonSummaryMigrated: true } } as never);
    let fail!: () => void;
    const save = vi.spyOn(api, "saveCoreSettings").mockImplementation(() => new Promise((_, reject) => { fail = () => reject(new Error("offline")); }));
    await loadSidebarWidgets();
    removeFromSidebar("a");
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const concurrent = [{ id: "remote", app: "notes", widget: "remote", size: "m" as const }];
    sidebarWidgets.value = concurrent;
    fail();
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sidebarWidgets.value).toEqual(concurrent);
  });

  it("rolls back a failed explicit removal and retains the synthetic default", async () => {
    apps.value = [sysmon()];
    const stored = { items: [{ id: "note", app: "notes", widget: "recent" }] };
    vi.spyOn(api, "coreSettings").mockResolvedValue({ "sidebar.widgets": stored } as never);
    const save = vi.spyOn(api, "saveCoreSettings").mockRejectedValue(new Error("offline"));
    await loadSidebarWidgets();
    const before = sidebarWidgets.value;
    removeFromSidebar(before[1]!.id);
    await vi.waitFor(() => expect(sidebarWidgets.value).toEqual(before));
    expect(save).toHaveBeenCalledTimes(1);
    await loadSidebarWidgets();
    expect(sidebarWidgets.value).toEqual(before);
    expect(save).toHaveBeenCalledTimes(1);
  });
});
