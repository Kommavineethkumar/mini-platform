// @vitest-environment happy-dom
// A layout Mini no longer has (Sites, taken out on 2026-12-24) must not leave anyone with a broken or empty sidebar: whoever saved it,
// in a window, on the device or in the settings file, gets Classic, and a choice made afterwards sticks.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LAYOUTS } from "./sidebarModel";

const WINDOW = "mini.sidebar.layout";
const DEVICE = "mini.sidebar.layoutDefault";
let core: Record<string, unknown>;

beforeEach(() => { vi.resetModules(); core = {}; });
afterEach(() => { sessionStorage.clear(); localStorage.clear(); vi.restoreAllMocks(); });

/** The sidebar's state as a new window loads it. */
async function load() {
  const { api } = await import("../api/client");
  const read = vi.spyOn(api, "coreSettings").mockImplementation(async () => core as never);
  const save = vi.spyOn(api, "saveCoreSettings").mockImplementation(async () => ({}) as never);
  return { ...(await import("./sidebar")), save, read };
}

it("offers the six layouts, without Sites", () => {
  expect(LAYOUTS.map((l) => l.label)).toEqual(["Classic", "Rooms", "Browser", "Day", "Groups", "To do"]);
});

it("shows Classic where this window or this device saved Sites", async () => {
  sessionStorage.setItem(WINDOW, JSON.stringify("sites"));
  localStorage.setItem(DEVICE, JSON.stringify("sites"));
  expect((await load()).sidebarLayout.value).toBe("thread");
});

it("still shows a layout that is here", async () => {
  localStorage.setItem(DEVICE, JSON.stringify("zero"));
  expect((await load()).sidebarLayout.value).toBe("zero");
});

it("stays on Classic when the settings file still says Sites, and keeps what is picked next", async () => {
  core = { "sidebar.layout": "sites" };
  const { sidebarLayout, setSidebarLayout, wireSidebar, save } = await load();
  wireSidebar();
  await vi.waitFor(async () => { const { api } = await import("../api/client"); expect(api.coreSettings).toHaveBeenCalled(); });
  await Promise.resolve();
  expect(sidebarLayout.value).toBe("thread");
  setSidebarLayout("day");
  expect(save).toHaveBeenCalledWith({ "sidebar.layout": "day" });
  expect(JSON.parse(localStorage.getItem(DEVICE) ?? "null")).toBe("day");
});


it("keeps the latest local default choice when a prior settings read arrives", async () => {
  const { sidebarLayout, setSidebarLayout, wireSidebar, read } = await load();
  let finish!: (settings: never) => void;
  read.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  wireSidebar();
  expect(read).toHaveBeenCalledTimes(1);

  setSidebarLayout("day", "default");
  finish({ "sidebar.layout": "rooms" } as never);
  await Promise.resolve();

  expect(sidebarLayout.value).toBe("day");
  expect(JSON.parse(localStorage.getItem(DEVICE) ?? "null")).toBe("day");
});

it("accepts a newer default read without undoing it when the older read arrives", async () => {
  const { sidebarLayout, wireSidebar, read } = await load();
  const { eventTaps } = await import("./store");
  let finish!: (settings: never) => void;
  read.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  wireSidebar();
  expect(read).toHaveBeenCalledTimes(1);

  core = { "sidebar.layout": "day" };
  for (const tap of [...eventTaps]) tap({ type: "settings.changed", keys: ["sidebar.layout"] } as never);
  expect(read).toHaveBeenCalledTimes(2);
  await Promise.resolve();
  expect(sidebarLayout.value).toBe("day");

  finish({ "sidebar.layout": "rooms" } as never);
  await Promise.resolve();
  expect(sidebarLayout.value).toBe("day");
  expect(JSON.parse(localStorage.getItem(DEVICE) ?? "null")).toBe("day");
});
