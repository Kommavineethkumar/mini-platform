// @vitest-environment happy-dom
// Hide, don't break (SYN-17): at phone widths with the phone shell on (labs.phoneshell), the command bar leaves out the
// commands, views and app rows of an app that needs a computer (the manifest's `needsComputer`), and says so in one line under
// the list; the sidebar leaves the app out too. Nothing is greyed. With the lab off or a wider window nothing changes. The apps
// here are made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ActionInfo } from "@mini/types";
import { labPhoneShell } from "../state/labs";
import { leftOutLine, offeredHere } from "../state/phoneShell";
import { apps, contexts, layout, paletteOpen, paletteSeed, phoneMode, toasts, winW } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { usageInfo } from "../state/usage";
import { Palette, buildItems, phoneLeftOut } from "./Palette";
import { Sidebar } from "./Sidebar";
import { sidebarLayout } from "../state/sidebar";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const action = (id: string, appId: string, appName: string): ActionInfo =>
  ({ id, title: `${appName} ${id}`, sideEffect: "none", handler: "worker", appId, appName, input: { type: "object", properties: {} } }) as unknown as ActionInfo;
const ACTIONS = [action("lathe.turn.v1", "dev.test.lathe", "Lathe"), action("notes.new.v1", "dev.test.notes", "Notes")];
const app = (id: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ id, kind: "app", enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, actions: [], views: [{ id: "main", title: name }, { id: "side", title: "Side" }], ...extra } }) as never;
const LINE = "Lathe needs a computer, so its commands are left out here. Make the window wider, or open Mini on a computer, to use it.";

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const ids = () => buildItems(ACTIONS).map((i) => i.id);
const note = () => root.querySelector<HTMLElement>(".pal-left-out");

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  labPhoneShell.value = false;
  winW.value = 390;
  apps.value = [app("dev.test.lathe", "Lathe", { needsComputer: true }), app("dev.test.notes", "Notes")];
  contexts.value = null; layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteSeed.value = ""; labPhoneShell.value = false; vi.unstubAllGlobals(); });

describe("the pure part", () => {
  it("keeps everything off the mode, and rows with no app in it", () => {
    const rows = [{ app: "a" }, { app: "b" }, { app: undefined }];
    expect(offeredHere(rows, (r) => r.app, (id) => id === "a", false)).toEqual(rows);
    expect(offeredHere(rows, (r) => r.app, (id) => id === "a", true)).toEqual([{ app: "b" }, { app: undefined }]);
  });
  it("names the apps once, with an and", () => {
    expect(leftOutLine([])).toBe("");
    expect(leftOutLine(["Lathe", "Lathe"])).toBe(LINE);
    expect(leftOutLine(["Lathe", "Loom", "Kiln"])).toBe("Lathe, Loom and Kiln need a computer, so their commands are left out here. Make the window wider, or open Mini on a computer, to use them.");
  });
});

describe("the command bar at phone widths", () => {
  it("offers everything with the lab off, even at a phone width", () => {
    expect(phoneMode.value).toBe(false);
    expect(ids()).toEqual(expect.arrayContaining(["action:lathe.turn.v1", "app:dev.test.lathe", "view:dev.test.lathe/side", "action:notes.new.v1"]));
    expect(phoneLeftOut()).toEqual([]);
  });

  it("leaves out the commands, views and row of an app that needs a computer, and only those", () => {
    labPhoneShell.value = true;
    expect(phoneMode.value).toBe(true);
    const list = ids();
    expect(list.filter((id) => id.includes("lathe"))).toEqual([]);
    expect(list).toEqual(expect.arrayContaining(["action:notes.new.v1", "app:dev.test.notes", "view:dev.test.notes/side"]));
    expect(phoneLeftOut()).toEqual(["Lathe"]);
  });

  it("keeps them in a window 520 px or wider", () => {
    labPhoneShell.value = true;
    winW.value = 800;
    expect(phoneMode.value).toBe(false);
    expect(ids()).toContain("action:lathe.turn.v1");
    expect(phoneLeftOut()).toEqual([]);
  });

  it("says under the list which app was left out and why, and nothing when none was", async () => {
    labPhoneShell.value = true;
    act(() => render(h(Palette, {}), root)); await flush();
    expect(note()?.getAttribute("role")).toBe("note");
    expect(note()?.textContent).toBe(LINE);
    expect(root.querySelector(".pal-list")?.textContent ?? "").not.toContain("Lathe");
    act(() => render(null, root));
    labPhoneShell.value = false;
    act(() => render(h(Palette, {}), root)); await flush();
    expect(note()).toBeNull();
  });

  it("says nothing when no installed app needs a computer", async () => {
    labPhoneShell.value = true;
    apps.value = [app("dev.test.notes", "Notes")];
    act(() => render(h(Palette, {}), root)); await flush();
    expect(note()).toBeNull();
  });
});

describe("the sidebar at phone widths", () => {
  const appButtons = () => [...root.querySelectorAll<HTMLElement>(".app-btn[aria-label]")].map((b) => b.getAttribute("aria-label"));
  afterEach(() => { sidebarLayout.value = "browser"; });

  it("leaves the app out of the sheet with the lab on, and keeps it with the lab off", () => {
    sidebarLayout.value = "browser";
    act(() => render(h(Sidebar, { sheet: true }), root));
    expect(appButtons()).toEqual(expect.arrayContaining(["Lathe", "Notes"]));
    act(() => { labPhoneShell.value = true; });
    expect(appButtons()).toContain("Notes");
    expect(appButtons()).not.toContain("Lathe");
    act(() => { winW.value = 900; });
    expect(appButtons()).toEqual(expect.arrayContaining(["Lathe", "Notes"]));
  });
});
