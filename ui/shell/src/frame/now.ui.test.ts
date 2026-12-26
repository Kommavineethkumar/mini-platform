// @vitest-environment happy-dom
// "Right now" on the screen (NowBar.tsx, NowPanel.tsx): the bar says what runs in the person's order, the panel has a control for each
// entry that does the real thing, and what is chosen there changes the bar at once and is kept on this device.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { NowBar } from "./NowBar";
import { NOW_COMMANDS, NOW_PALETTE_COMMANDS } from "./nowCommands";
import { api } from "../api/client";
import { protection } from "../state/lock";
import { activityNow, activityState, receiveActivity, shellActivities } from "../state/islandActivities";
import { closeNow, nowOpen, nowPrefs, resetNow, setKept, setNow, setNowForTests } from "../state/now";
import { NOW_DEFAULT } from "../state/nowModel";
import { statusItems } from "../state/status";
import { apps, eventTaps, islands, pendingRequests, reviewRequestId } from "../state/store";
import { emptyActivities } from "@mini/sdk/activities";
import { must } from "../testSupport";

const commands = vi.hoisted(() => ({ sidebar: vi.fn(async () => ({ ok: true })), app: vi.fn(async () => true) }));
vi.mock("./sidebar/commands", () => ({ sidebarCommand: commands.sidebar }));
vi.mock("./appCommand", () => ({ appCommand: commands.app }));

const app = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, surface: "pane" }], ...extra } });
const FILES = "dev.test.files", SYNC = "dev.test.sync";
const start = (appId: string, id: string, activity: Record<string, unknown>) => receiveActivity({ v: 1, op: "start", appId, id, activity: { id, priority: "normal", ...activity } });

let root: HTMLElement;
const mount = (taken = 0) => act(() => render(h(NowBar, { taken }), root));
const bar = () => [...root.querySelectorAll<HTMLElement>(".tb-now-it")].map((b) => b.getAttribute("aria-label"));
const button = () => must(root.querySelector<HTMLButtonElement>('[data-testid="now-button"]'), "the button");
const panel = () => must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Right now"]'), "the panel");
const press = async (label: string | RegExp, from: ParentNode = document) => {
  const b = [...from.querySelectorAll<HTMLButtonElement>("button, [role=menuitem], [role=switch], [role=radio]")].find((x) => { const n = x.getAttribute("aria-label") ?? x.textContent ?? ""; return typeof label === "string" ? n === label || x.textContent === label : label.test(n); });
  await act(async () => { must(b, String(label)).click(); });
};

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(api, "actions").mockResolvedValue([]);
  vi.spyOn(api, "saveCoreSettings").mockResolvedValue(undefined as never);
  vi.spyOn(api, "coreSettings").mockResolvedValue({} as never);
  apps.value = [app(FILES, "Files", { actions: [{ id: "files.pause.v1", title: "Pause", sideEffect: "local" }] }), app(SYNC, "Sync")] as never;
  root = document.createElement("div"); document.body.append(root);
});
afterEach(() => {
  act(() => { closeNow(); render(null, root); });
  root.remove(); document.getElementById("mini-overlay-root")?.remove();
  act(() => { activityState.value = emptyActivities(); statusItems.value = {}; pendingRequests.value = []; islands.value = {}; reviewRequestId.value = null; resetNow(); setNowForTests({ coming: [], ended: [] }); apps.value = []; });
  vi.restoreAllMocks(); commands.sidebar.mockClear(); commands.app.mockClear();
});

describe("in the bar", () => {
  it("rests with nothing to say, and is there for the keyboard", () => {
    mount();
    expect(button().dataset.rest).toBe("hover");
    expect(button().getAttribute("aria-label")).toBe("Right now");
    expect(bar()).toEqual([]);
  });

  it("shows what the island does not say, and counts the rest", () => {
    act(() => {
      start(FILES, "a", { kind: "download", title: "Photos.zip", progress: 0.25 });
      start(FILES, "b", { kind: "download", title: "Film.mov", progress: 0.5 });
      start(SYNC, "c", { kind: "progress", title: "Syncing notes" });
      start(FILES, "d", { kind: "download", title: "Book.pdf", progress: 0.75 });
    });
    mount();
    // The island has Photos.zip; two fit; one more is counted.
    expect(bar()).toEqual(["Files: Film.mov, 50%", "Sync: Syncing notes"]);
    expect(button().getAttribute("aria-label")).toBe("Right now: 4 running. 1 more");
    expect(button().dataset.rest).toBeUndefined();
    mount(1);
    expect(bar()).toHaveLength(1);
  });

  it("keeps doing what an app's own item says: its menu, or its click", async () => {
    act(() => { statusItems.value = { [SYNC]: { appId: SYNC, at: 1, icon: "cloud", text: "Synced", menu: [{ id: "again", label: "Sync again" }] }, [FILES]: { appId: FILES, at: 2, icon: "folder", text: "3 new" } } as never; });
    mount();
    await press("Files, 3 new", root);
    expect(commands.app).toHaveBeenCalledWith(FILES, "status.click", {});
    await press("Sync, Synced", root);
    await press("Sync again");
    expect(commands.app).toHaveBeenCalledWith(SYNC, "status.menu", { id: "again" });
  });
});

describe("the panel", () => {
  it("opens on the entry that was pressed, and its buttons do the real thing", async () => {
    const asked = vi.spyOn(api, "invoke").mockResolvedValue({ status: "ok", output: {} } as never);
    act(() => {
      start(SYNC, "s", { kind: "progress", title: "Syncing", priority: "high" });
      start(FILES, "a", { kind: "download", title: "Photos.zip", progress: 0.25, actions: [{ id: "pause", label: "Pause", action: "files.pause.v1", input: { id: "a" } }, { id: "cancel", label: "Cancel" }] });
    });
    mount();
    await press("Files: Photos.zip, 25%", root);
    expect(nowOpen.value?.at).toBe(`${FILES}/a`);
    await press("Pause: Photos.zip", panel());
    expect(asked).toHaveBeenCalledWith({ action: "files.pause.v1", input: { id: "a" } });
    expect(nowOpen.value).not.toBeNull();
    // A button only the app itself can answer opens it, so the panel makes way.
    await press("Cancel: Photos.zip", panel());
    expect(commands.app).toHaveBeenCalledWith(FILES, "activity.action", { id: "a", action: "cancel" }, { open: true, sayIfUnheard: true });
    expect(nowOpen.value).toBeNull();
  });

  it("stops a timer of Mini's own without leaving", async () => {
    const did = vi.fn();
    shellActivities.set("core.timer", did);
    act(() => { start("core.timer", "t1", { kind: "timer", title: "Tea", startedAt: Date.now() - 60_000, endsAt: Date.now() + 240_000, actions: [{ id: "pause", label: "Pause" }] }); });
    mount();
    await press(/^Right now/, root);
    expect(panel().querySelector(".now-n")?.textContent).toMatch(/^[34]:\d\d$/);
    await press("Pause: Tea", panel());
    expect(did).toHaveBeenCalledWith("action", "pause", "t1");
    expect(nowOpen.value).not.toBeNull();
    shellActivities.delete("core.timer");
  });

  it("opens a request for its answer", async () => {
    act(() => { pendingRequests.value = [{ id: "r1", appId: FILES, kind: "action", summary: "Delete a file", createdAt: Date.now() }] as never; });
    mount();
    await press(/^Right now/, root);
    await press("Review", panel());
    expect(reviewRequestId.value).toBe("r1");
    expect(nowOpen.value).toBeNull();
  });

  it("keeps a line for what has just ended", async () => {
    act(() => { start(FILES, "a", { kind: "download", title: "Photos.zip", progress: 0.9 }); });
    mount();
    act(() => { receiveActivity({ v: 1, op: "end", appId: FILES, id: "a", final: { title: "Photos.zip is here" }, dismissAfterMs: 0 + 5000 }); });
    act(() => { activityState.value = emptyActivities(); activityNow.value = Date.now(); });
    await press(/^Right now/, root);
    const old = must(panel().querySelector<HTMLElement>('[aria-label="Just ended"]'), "Just ended");
    expect(old.textContent).toContain("Photos.zip is here");
    // Written down on this device, so it is there again after Mini was closed.
    expect(localStorage.getItem("mini.now.ended.v1")).toContain("Photos.zip is here");
    await press("Clear", old);
    expect(localStorage.getItem("mini.now.ended.v1")).toBeNull();
    expect(panel().querySelector('[aria-label="Just ended"]')).toBeNull();
    expect(panel().textContent).toContain("All quiet");
  });
});

describe("choosing what the bar shows", () => {
  it("is kept by the host for every window and device, without what is pinned here", async () => {
    act(() => { setKept("run:x", true); });
    expect(api.saveCoreSettings).not.toHaveBeenCalled();
    act(() => { setNow({ most: 3 }); });
    const { pins: _, ...rest } = NOW_DEFAULT;
    expect(api.saveCoreSettings).toHaveBeenCalledExactlyOnceWith({ "topbar.now": { ...rest, most: 3 } });
    // Another device changed it.
    await act(async () => { await Promise.resolve(); });
    mount();
    vi.spyOn(api, "coreSettings").mockResolvedValue({ "topbar.now": { ...rest, most: 1, off: ["timers"] } } as never);
    await act(async () => { for (const tap of eventTaps) tap({ type: "settings.changed", keys: ["topbar.now"] } as never); await new Promise((r) => setTimeout(r, 0)); });
    expect(nowPrefs.value).toMatchObject({ most: 1, off: ["timers"], pins: ["run:x"] });
    act(() => { setKept("run:x", false); });
  });

  const two = () => { start(SYNC, "s", { kind: "progress", title: "Syncing", priority: "high" }); start(FILES, "a", { kind: "download", title: "Photos.zip" }); start(SYNC, "m", { kind: "media", title: "A song" }); };
  it("moves a group with the arrow keys, turns one off, and keeps both on this device", async () => {
    act(two);
    mount();
    expect(bar()).toEqual(["Files: Photos.zip", "Sync: A song"]);
    act(() => must(NOW_COMMANDS["now.choose"], "command")());
    const grip = () => must([...panel().querySelectorAll<HTMLButtonElement>(".now-grip")].find((b) => b.getAttribute("aria-label")?.startsWith("Move Playing")), "grip");
    act(() => { grip().dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })); });
    expect(bar()).toEqual(["Sync: A song", "Files: Photos.zip"]);
    await press("Show Downloads in the bar", panel());
    expect(bar()).toEqual(["Sync: A song"]);
    const saved = JSON.parse(localStorage.getItem("mini.now.v1") ?? "{}");
    expect(saved.order[0]).toBe("playing");
    expect(saved.off).toContain("downloads");
    await press("Reset to default", panel());
    expect(nowPrefs.value).toEqual(NOW_DEFAULT);
  });
  it("hides one app from the bar and lists it, to be shown again", async () => {
    act(two);
    mount();
    act(() => { root.querySelector<HTMLElement>(".tb-now-it")?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    await press("Hide Files from the top bar");
    expect(bar()).toEqual(["Sync: A song"]);
    act(() => must(NOW_COMMANDS["now.choose"], "command")());
    await press("Show Files again", panel());
    expect(bar()).toEqual(["Files: Photos.zip", "Sync: A song"]);
  });
  it("is found in the command bar by everyday words", () => {
    expect(NOW_PALETTE_COMMANDS.map((c) => c.title)).toEqual(["Right now", "Choose what the top bar shows", "Quiet time…"]);
    expect(NOW_PALETTE_COMMANDS.every((c) => c.available())).toBe(true);
  });
});

it("says nothing while Mini is locked", () => {
  act(() => { start(FILES, "a", { kind: "download", title: "Photos.zip" }); start(FILES, "b", { kind: "download", title: "Film.mov" }); });
  mount();
  expect(bar()).toHaveLength(1);
  act(() => { protection.value = { state: "locked" } as never; });
  expect(root.textContent).not.toContain("Film");
  act(() => { NOW_COMMANDS["now.open"]?.(); });
  expect(nowOpen.value).toBeNull();
  act(() => { protection.value = null; });
});
