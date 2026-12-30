// @vitest-environment happy-dom
// Lanes by pane (flow TAB-19; state/paneLanes.ts, Rooms.tsx, lanesCommands.ts), part of labs.lanes: the room you are in
// as one lane per pane, each that pane's own trail, newest first, zipped into one timeline marked by pane, and back.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { labLanes, resetLabsForTest } from "../../state/labs";
import { paneLanesMode } from "../../state/lanesStore";
import { paneLaneName, paneLanes, zipLanes } from "../../state/paneLanes";
import { __resetRoomsForTests, saveAsRoom } from "../../state/roomsStore";
import type { RoomRow } from "../../state/rooms";
import { folded, sidebarEntries, sidebarLayout } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, winW } from "../../state/store";
import { LANES_PANES, LANES_PANES_OFF, LANES_ZIP, lanesPaletteCommands, runLanesCommand } from "../lanesCommands";
import { RoomsList } from "./Rooms";

/** The value, or a failed test that says what was missing (no non-null assertions: the Biome ratchet). */
function must<T>(v: T | null | undefined, what = "a value"): T {
  if (v === null || v === undefined) throw new Error(`missing ${what}`);
  return v;
}

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));

const B = "dev.mini.browser";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const e = (appId: string, id: string, t: number, extra: Partial<SbEntry> = {}): SbEntry => ({ appId, id, kind: "tab", title: id, lastActiveAt: t, ...extra });

describe("paneLanes", () => {
  const rows: RoomRow[] = [
    { entry: e(B, "a", 1), pane: "c0" }, { entry: e(B, "b", 5), pane: "c0" },
    { entry: e("editor", "f", 3), pane: "c1" }, { entry: e("notes", "n", 4), pane: null },
  ];
  it("one lane per pane in screen order, each newest first, then the rows no pane shows", () => {
    expect(paneLanes(rows).map((l) => [l.pane, l.rows.map((r) => r.entry.id)])).toEqual([["c0", ["b", "a"]], ["c1", ["f"]], [null, ["n"]]]);
  });
  it("zips into one timeline, newest first, each row keeping its pane", () => {
    expect(zipLanes(paneLanes(rows)).map((r) => [r.entry.id, r.pane])).toEqual([["b", "c0"], ["n", null], ["f", "c1"], ["a", "c0"]]);
  });
  it("names a lane by where the pane stands and its app", () => {
    expect(paneLaneName("c0", 2, "Browser")).toBe("Left pane · Browser");
    expect(paneLaneName("c1", 2, "Editor")).toBe("Right pane · Editor");
    expect(paneLaneName("c1", 3, "Editor")).toBe("Middle pane · Editor");
    expect(paneLaneName("c0", 1, "Browser")).toBe("Pane · Browser");
    expect(paneLaneName("dock", 2, "Terminal")).toBe("Dock · Terminal");
    expect(paneLaneName(null, 2, "")).toBe("Also in this room");
  });
});

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("editor", "Editor")];
  sidebarEntries.value = [
    e(B, "Spec", 5, { ownerInstance: "b", state: { active: true } }),
    e("editor", "audit.rs", 9, { ownerInstance: "e", state: { active: true } }),
  ];
  folded.value = new Set();
  layout.value = { mode: 2, items: [v("b", B), v("e", "editor")] };
  focusedId.value = "b";
  sidebarLayout.value = "rooms";
  resetLabsForTest();
  __resetRoomsForTests("");
});
afterEach(() => { act(() => render(null, root)); root.remove(); resetLabsForTest(); __resetRoomsForTests(""); });
const draw = () => act(() => render(h(RoomsList, { onMenu: () => {} }), root));

describe("By pane in the Rooms sidebar", () => {
  it("is not offered with the lab off", () => {
    saveAsRoom({ name: "Write" });
    draw();
    expect(root.querySelector(".rm-panes-tgl")).toBeNull();
    expect(root.querySelector(".rm-plane")).toBeNull();
  });

  it("is not offered in a room of one pane, which has nothing to split", () => {
    labLanes.value = true;
    layout.value = { mode: 1, items: [v("b", B)] };
    saveAsRoom({ name: "Write" });
    draw();
    expect(root.querySelector(".rm-lanes-tgl")).not.toBeNull();
    expect(root.querySelector(".rm-panes-tgl")).toBeNull();
  });

  it("splits the room into a lane per pane, zips them into one timeline marked by pane, and goes back to the list", () => {
    labLanes.value = true;
    saveAsRoom({ name: "Write" });
    draw();
    const tgl = must(root.querySelector<HTMLButtonElement>(".rm-panes-tgl"));
    expect(tgl.getAttribute("aria-pressed")).toBe("false");
    act(() => tgl.click());
    expect(paneLanesMode.value).toBe("lanes");
    const lanes = [...root.querySelectorAll<HTMLElement>(".rm-plane-lane")];
    expect(lanes.map((l) => l.getAttribute("aria-label"))).toEqual(["Left pane · Browser, 1 item", "Right pane · Editor, 1 item"]);
    expect(lanes.map((l) => l.querySelector("[data-entry]")?.getAttribute("data-entry")?.split("\u001f")[1])).toEqual(["Spec", "audit.rs"]);

    act(() => root.querySelector<HTMLButtonElement>(".rm-zip")?.click());
    expect(paneLanesMode.value).toBe("zip");
    expect(root.querySelector(".rm-plane-lane")).toBeNull();
    const zipped = must(root.querySelector<HTMLElement>('.rm-plane [role="group"][aria-label="Write, newest first"]'));
    expect([...zipped.querySelectorAll("[data-entry]")].map((x) => x.getAttribute("data-entry")?.split("\u001f")[1])).toEqual(["audit.rs", "Spec"]);
    expect([...zipped.querySelectorAll(".th-pane")].map((x) => x.getAttribute("aria-label"))).toEqual(["In right pane", "In left pane"]);

    act(() => root.querySelector<HTMLButtonElement>(".rm-zip")?.click());
    expect(paneLanesMode.value).toBe("lanes");
    act(() => root.querySelector<HTMLButtonElement>(".rm-panes-tgl")?.click());
    expect(paneLanesMode.value).toBe("off");
    expect(root.querySelector(".rm-plane")).toBeNull();
  });

  it("the palette shows the room by pane, zips and goes back; turning the lab off puts the list back", () => {
    labLanes.value = true;
    saveAsRoom({ name: "Write" });
    expect(runLanesCommand(LANES_PANES)).toBe(true);
    expect(paneLanesMode.value).toBe("lanes");
    expect(lanesPaletteCommands().map((r) => r.name)).toContain(LANES_ZIP);
    expect(runLanesCommand(LANES_ZIP)).toBe(true);
    expect(paneLanesMode.value).toBe("zip");
    expect(runLanesCommand(LANES_PANES_OFF)).toBe(true);
    expect(paneLanesMode.value).toBe("off");
    expect(runLanesCommand(LANES_ZIP)).toBe(true);
    labLanes.value = false;
    expect(paneLanesMode.value).toBe("off");
  });
});

// Fail if fixture setup or a rendered panel unexpectedly tries to contact a host.
const offlineTransportAudit = vi.spyOn(globalThis, "fetch");
afterAll(() => {
  try { expect(offlineTransportAudit).not.toHaveBeenCalled(); }
  finally { offlineTransportAudit.mockRestore(); }
});
