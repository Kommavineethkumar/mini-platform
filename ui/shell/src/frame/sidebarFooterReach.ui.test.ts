// @vitest-environment happy-dom
// The sidebar's bottom stays calm and loses nothing (docs/dev/SIMPLE_FIRST.md): the account menu has one row for accounts and
// organisations, the computers row and Sign out; the status lines show only the top one, and its quiet "N more" pop-up lists
// every other line.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { closeAllPopups } from "@mini/kit";
import type { AppSurfaces, SurfaceInfo } from "@mini/types";

const STATUS: Record<string, { text: string; progress?: number; menu?: { id: string; label: string; view: string }[] }> = {
  cpu: { text: "CPU 12%" },
  disk: { text: "Disk 40%", menu: [{ id: "clean", label: "Clean up", view: "clean" }] },
  net: { text: "Net 3 MB/s" },
  scan: { text: "Scanning", progress: 0.406 },
  update: { text: "Updating", progress: 0.25, menu: [{ id: "details", label: "Update details", view: "details" }] },
  indexed: { text: "Indexing 75%", progress: 0.75 },
  idle: { text: "Idle" },
  pending: { text: "Pending", progress: 0 },
  malformed: { text: "Bad progress", progress: 1.9 },
};

// What the host answers for the list of surfaces (wireSurfaces asks it once).
const host = vi.hoisted(() => ({ list: [] as unknown[] }));

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return {
    ...m,
    api: {
      ...m.api,
      surfaces: async () => host.list,
      surfaceStatus: async (_app: string, sid: string) => ({ data: STATUS[sid], cached: false }),
    },
  };
});
vi.mock("../state/environments", async (orig) => {
  const m = await orig<typeof import("../state/environments")>();
  const { signal } = await import("@preact/signals");
  return { ...m, environmentsAvailable: signal(true) };
});

import { contexts } from "../state/store";
import { surfaces } from "../state/surfaces";
import { labCairn, labTape } from "../state/labs";
import { AccountMenu } from "./sidebar/AccountMenu";
import { SidebarStatus } from "./SidebarStatus";
import { must } from "../testSupport";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => {
  act(() => { closeAllPopups(); render(null, root); });
  root.remove();
  document.getElementById("mini-overlay-root")?.remove();
  contexts.value = null;
  surfaces.value = [];
  host.list = [];
});

const flush = async () => { await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); }); };
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((e) => e.textContent ?? "");

describe("account menu", () => {
  it("has the merged accounts row, the computers row and Sign out", () => {
    contexts.value = {
      local: [{ id: "w1", name: "Home" }],
      accounts: [{ id: "a1", portalUrl: "https://example.test", user: { id: "u1", email: "ada@example.test", name: "Ada" }, orgs: [] }],
      active: { workspace: "w1" },
    } as never;
    act(() => { render(h(AccountMenu, { x: 10, y: 500, onClose: () => {} }), root); });
    const all = rows();
    expect(all.some((r) => r.includes("Account and organisations…"))).toBe(true);
    expect(all.some((r) => r.includes("Join an organisation"))).toBe(false);
    expect(all.some((r) => r.includes("Account settings"))).toBe(false);
    expect(all.some((r) => r.includes("Open Mini on another computer…") || r.includes("Computer: "))).toBe(true);
    expect(all.some((r) => r.includes("Sign out"))).toBe(true);
    // No organisation to choose instead: Personal is not offered as a choice.
    expect(all.some((r) => r.includes("Personal"))).toBe(false);
  });
});

describe("status lines", () => {
  const surface = (id: string): SurfaceInfo => ({
    id, type: "status", title: id, privacy: "private", refreshSec: 60, placements: ["sidebar-footer"], placement: "sidebar-footer",
    on: true, defaultOn: true, placed: true, needs: [],
  }) as SurfaceInfo;
  const app: AppSurfaces = { appId: "dev.test.monitor", name: "Monitor", surfaces: [surface("cpu"), surface("disk"), surface("net")] };

  it("shows the top line and a quiet N more that lists every other line with its menu", async () => {
    host.list = [app];
    surfaces.value = [app];
    act(() => { render(h(SidebarStatus, { rail: false }), root); });
    await flush();
    const shown = [...root.querySelectorAll('[data-testid="sidebar-status"]')];
    expect(shown).toHaveLength(1);
    expect(shown[0]?.textContent).toContain("CPU 12%");
    const more = must(root.querySelector<HTMLButtonElement>('[data-testid="sidebar-status-more"]'));
    expect(more.textContent).toBe("2 more");
    expect(more.querySelector(".quiet-n")).not.toBeNull();
    act(() => { more.click(); });
    await flush();
    const all = rows();
    expect(all.some((r) => r.includes("Monitor: Disk 40%"))).toBe(true);
    expect(all.some((r) => r.includes("Clean up"))).toBe(true);
    expect(all.some((r) => r.includes("Monitor: Net 3 MB/s"))).toBe(true);
  });

  it("keeps the actual progress of rows behind N more", async () => {
    const monitoring = { ...app, surfaces: ["scan", "update", "indexed", "idle", "pending", "malformed"].map(surface) };
    host.list = [monitoring];
    surfaces.value = [monitoring];
    act(() => { render(h(SidebarStatus, { rail: false }), root); });
    await flush();
    const top = must(root.querySelector('[data-testid="sidebar-status"]'));
    expect(top.getAttribute("aria-label")).toBe("Monitor: Scanning, 41% done");
    expect(top.textContent).toBe("Scanning");
    act(() => { must(root.querySelector<HTMLButtonElement>('[data-testid="sidebar-status-more"]')).click(); });
    await flush();
    expect(rows()).toEqual([
      "Monitor: Updating, 25% done", "Update details", "Monitor: Indexing 75%", "Monitor: Idle",
      "Monitor: Pending, 0% done", "Monitor: Bad progress",
    ]);
  });

  it("shows a dot instead of the words in the rail", async () => {
    host.list = [app];
    surfaces.value = [app];
    act(() => { render(h(SidebarStatus, { rail: true }), root); });
    await flush();
    const more = must(root.querySelector<HTMLButtonElement>('[data-testid="sidebar-status-more"]'));
    expect(more.querySelector(".quiet-dot")).not.toBeNull();
    expect(more.getAttribute("aria-label")).toBe("2 more status lines");
  });

  it("lists a live lab once: the chips keep Stones, Rehearsal and the Meeting plan, the rail's menu carries the Tape", async () => {
    host.list = [app];
    surfaces.value = [app];
    labTape.value = true;
    labCairn.value = true;
    try {
      act(() => { render(h(SidebarStatus, { rail: false }), root); });
      await flush();
      act(() => { must(root.querySelector<HTMLButtonElement>('[data-testid="sidebar-status-more"]')).click(); });
      // The time ribbon draws the Tape beside the list, so the menu does not name it again; nor any chip's lab.
      expect(rows().some((r) => r.includes("Desk history") || r.includes("Pane notes") || r.includes("Getting started") || r.includes("Meeting plan"))).toBe(false);
      act(() => { closeAllPopups(); render(null, root); });
      act(() => { render(h(SidebarStatus, { rail: true }), root); });
      await flush();
      act(() => { must(root.querySelector<HTMLButtonElement>('[data-testid="sidebar-status-more"]')).click(); });
      expect(rows().filter((r) => r.includes("Desk history"))).toHaveLength(1);
    } finally {
      labTape.value = false;
      labCairn.value = false;
    }
  });

  it("has no N more with a single line", async () => {
    const one = { ...app, surfaces: [surface("cpu")] };
    host.list = [one];
    surfaces.value = [one];
    act(() => { render(h(SidebarStatus, { rail: false }), root); });
    await flush();
    expect(root.querySelector('[data-testid="sidebar-status-more"]')).toBeNull();
  });
});
