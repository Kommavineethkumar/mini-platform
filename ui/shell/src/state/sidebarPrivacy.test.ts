// The sidebar while Presenting or locked (CONTRACT § 3.4 "Privacy of rows"): what the layouts are handed.
// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InstalledApp } from "@mini/types";
import { presenting, widgetsWhenLocked } from "./audience";
import { protection } from "./lock";
import { entries, hideOptimistically, refreshSidebar, sidebarEntries, sidebarLoaded } from "./sidebar";
import * as client from "../api/client";
import { apps } from "./store";
import type { SbEntry } from "./sidebarModel";

const app = (id: string, privacy?: string): InstalledApp => ({
  id, version: "1.0.0", enabled: true, required: false, scope: { kind: "user" }, source: "", sha256: "", installedAt: 0, dir: "",
  manifest: { schema: "mini.app/v1", id, name: id, version: "1.0.0", publisher: { id: "t", name: "t" }, entry: {}, views: [], actions: [],
    capabilities: [{ id: "shell.sidebar", ...(privacy ? { privacy } : {}) }] },
} as unknown as InstalledApp);
const row = (appId: string, over: Partial<SbEntry> = {}): SbEntry => ({ appId, id: "n1", kind: "item", title: "Salary review", subtitle: "pinned note", ...over });
afterEach(() => vi.restoreAllMocks());

beforeEach(() => {
  presenting.value = false;
  protection.value = null;
  widgetsWhenLocked.value = "redact";
  apps.value = [app("dev.mini.notes", "private"), app("dev.mini.browser"), app("dev.mini.terminal", "private")];
  sidebarEntries.value = [
    row("dev.mini.notes", { id: "pinned", pinned: true }),
    row("dev.mini.notes", { id: "shop", title: "Shopping list", private: false }),
    row("dev.mini.browser", { id: "t1", kind: "tab", title: "Docs", url: "https://example.com/docs" }),
    row("dev.mini.browser", { id: "t2", kind: "tab", title: "Bank", url: "https://bank.test", private: true, thumbnail: "data:image/png;base64,AA==" }),
  ];
});

describe("the sidebar's rows while Presenting", () => {
  it("shows everything to the person as usual", () => {
    expect(entries.value.map((e) => e.title)).toEqual(["Salary review", "Shopping list", "Docs", "Bank"]);
  });
  it("replaces the unmarked rows of an app that declares private data, and marked rows, by neutral placeholders", () => {
    presenting.value = true;
    expect(entries.value.map((e) => e.title)).toEqual(["Private item", "Shopping list", "Docs", "Private tab"]);
    const hidden = JSON.stringify(entries.value.filter((e) => e.redacted));
    for (const leaked of ["Salary", "pinned note", "bank.test", "base64", "Bank"]) expect(hidden).not.toContain(leaked);
  });
  it("keeps whose row it is, so a click still reaches the right app", () => {
    presenting.value = true;
    const r = entries.value[0]!;
    expect({ appId: r.appId, id: r.id, pinned: r.pinned, redacted: r.redacted }).toEqual({ appId: "dev.mini.notes", id: "pinned", pinned: true, redacted: true });
  });
  it("leaves an app that declares nothing alone unless the row is marked", () => {
    presenting.value = true;
    expect(entries.value.find((e) => e.id === "t1")?.title).toBe("Docs");
  });
  it("goes back to normal when Presenting ends", () => {
    presenting.value = true;
    expect(entries.value[0]!.title).toBe("Private item");
    presenting.value = false;
    expect(entries.value[0]!.title).toBe("Salary review");
  });
  it("does the same on a locked Mini, and hides private rows when the person chose to show nothing there", () => {
    protection.value = { state: "locked" } as never;
    expect(entries.value.map((e) => e.title)).toEqual(["Private item", "Shopping list", "Docs", "Private tab"]);
    widgetsWhenLocked.value = "hide";
    expect(entries.value.map((e) => e.title)).toEqual(["Shopping list", "Docs"]);
    widgetsWhenLocked.value = "show";
    expect(entries.value.map((e) => e.title)).toEqual(["Salary review", "Shopping list", "Docs", "Bank"]);
    protection.value = null;
  });
});

describe("sidebar transport", () => {
  it("shows an immediate reopen even when the host skips the intermediate close snapshot", async () => {
    const tab = row("dev.mini.browser", { kind: "tab", id: "t1", openedAt: 20 });
    vi.spyOn(client, "req").mockResolvedValueOnce({ entries: [{ ...tab, lastActiveAt: 50 }] })
      .mockResolvedValueOnce({ entries: [{ ...tab, openedAt: 10 }] })
      .mockResolvedValueOnce({ entries: [{ ...tab, openedAt: 60 }] });
    hideOptimistically(tab);
    await refreshSidebar();
    expect(entries.value).toHaveLength(0);
    await refreshSidebar();
    expect(entries.value).toHaveLength(0);
    await refreshSidebar();
    expect(entries.value.map(e => e.openedAt)).toEqual([60]);
  });

  it("keeps a closing tab out of stale snapshots but allows a confirmed reopen", async () => {
    const tab = row("dev.mini.browser", { kind: "tab", id: "t1" });
    vi.spyOn(client, "req").mockResolvedValueOnce({ entries: [tab] })
      .mockResolvedValueOnce({ entries: [] }).mockResolvedValueOnce({ entries: [tab] });
    hideOptimistically(tab);
    await refreshSidebar();
    expect(entries.value).toHaveLength(0);
    await refreshSidebar();
    await refreshSidebar();
    expect(entries.value.map(e => e.id)).toEqual(["t1"]);
  });

  it("restores a tab when close fails without another event", () => {
    vi.useFakeTimers();
    try {
      hideOptimistically(row("dev.mini.browser", { kind: "tab", id: "t1" }));
      expect(entries.value.some(e => e.id === "t1")).toBe(false);
      vi.advanceTimersByTime(1500);
      expect(entries.value.some(e => e.id === "t1")).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it("reads entries through the shared Relay-aware client", async () => {
    const expected = row("dev.mini.notes");
    const read = vi.spyOn(client, "req").mockResolvedValue({ entries: [expected] });
    const direct = vi.spyOn(globalThis, "fetch");
    await refreshSidebar();
    expect(read).toHaveBeenCalledWith("GET", "/api/v1/sidebar?context=current");
    expect(direct).not.toHaveBeenCalled();
    expect(sidebarEntries.value).toEqual([expected]);
    expect(sidebarLoaded.value).toBe(true);
  });

  it("keeps the latest entries when an older read completes later", async () => {
    let finish!: (value: { entries: SbEntry[] }) => void;
    vi.spyOn(client, "req").mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }))
      .mockResolvedValueOnce({ entries: [row("dev.mini.notes", { title: "Latest" })] });
    const older = refreshSidebar();
    await refreshSidebar();
    finish({ entries: [row("dev.mini.notes", { title: "Old" })] });
    await older;
    expect(sidebarEntries.value[0]?.title).toBe("Latest");
  });

  it("keeps visible entries if the transport fails", async () => {
    const before = sidebarEntries.value;
    vi.spyOn(client, "req").mockRejectedValue(new Error("offline"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await refreshSidebar();
    expect(sidebarEntries.value).toBe(before);
    expect(sidebarLoaded.value).toBe(true);
  });
});
