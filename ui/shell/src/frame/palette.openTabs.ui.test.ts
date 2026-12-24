// @vitest-environment happy-dom
// An open tab whose title is what was typed is near the top of the palette, however many commands also match a little.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest } from "@mini/types";
import { apps, contexts, layout, paletteOpen, paletteSeed, toasts } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { usageInfo } from "../state/usage";
import { Palette } from "./Palette";

const A = (id: string, appId: string, appName: string, title = id, description = "") => ({ id, appId, appName, title, description, sideEffect: "none", input: { type: "object", properties: {} } });
// What a real catalog is like: long descriptions hold most short words' letters in order.
const MANY = Array.from({ length: 150 }, (_, i) => A(`tools.job${i}.v1`, "dev.mini.tools", "Tools", `Job ${i}`, "Look up one entry, count what changed and hand it over to the next step for good measure"));
let extra: ReturnType<typeof A>[] = [];
let tabs: { id: string; title: string; url: string }[] = [];
const invoke = async (r: InvokeRequest) => ({ status: "ok", invocation: "i", output: r.action === "browser.tabs.list.v1" ? { tabs } : {} });
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [A("browser.tabs.list.v1", "dev.mini.browser", "Browser", "List tabs"), ...extra, ...MANY], coreSettings: async () => ({}), invoke: (r: InvokeRequest) => invoke(r), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "browser", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;

let root: HTMLElement;
const options = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')];
const titles = () => options().map((o) => o.querySelector(".a")!.textContent);
const place = (title: string) => titles().indexOf(title) + 1;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function search(text: string) {
  act(() => render(h(Palette, {}), root)); await flush();
  const el = root.querySelector<HTMLInputElement>('[role="combobox"]')!; el.value = text;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); await flush(240);
}
const tab = (id: string, title: string, url = `https://${id}.test/`) => ({ id, title, url });

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  extra = []; tabs = [];
  apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.tools", "Tools")];
  contexts.value = { local: [{ id: "ws-a", name: "A" }], accounts: [], active: { workspace: "ws-a" } } as never;
  layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteSeed.value = ""; apps.value = []; contexts.value = null; layout.value = { mode: 1, items: [] }; vi.unstubAllGlobals(); });

describe("an open tab, among many commands", () => {
  it("whose title starts with what was typed comes first when nothing else is named by it", async () => {
    tabs = [tab("t1", "Lunch menu")];
    await search("lunch");
    expect(options().length).toBeGreaterThan(120);
    expect(place("Lunch menu")).toBe(1);
  });

  it("with exactly the title typed comes first, before one that only starts with it", async () => {
    tabs = [tab("t1", "Lunch menu for next week"), tab("t2", "Lunch menu")];
    await search("lunch menu");
    expect(titles().slice(0, 2)).toEqual(["Lunch menu", "Lunch menu for next week"]);
  });

  it("comes right after a command that is named as well, and Return still runs the command", async () => {
    extra = [A("tools.lunch.v1", "dev.mini.tools", "Tools", "Lunch order"), A("tools.lunch2.v1", "dev.mini.tools", "Tools", "Lunch bill")];
    tabs = [tab("t1", "Lunch menu")];
    await search("lunch");
    expect(titles()[0]).toMatch(/^Lunch (order|bill)$/);
    expect(place("Lunch menu")).toBe(2);
    expect(options()[0]!.getAttribute("aria-selected")).toBe("true");
  });

  it("with exactly the title typed beats a command that only starts with it", async () => {
    extra = [A("tools.lunch.v1", "dev.mini.tools", "Tools", "Lunch order")];
    tabs = [tab("t1", "Lunch")];
    await search("lunch");
    expect(place("Lunch")).toBe(1);
  });

  it("is found by the words of its title in any order", async () => {
    tabs = [tab("t1", "The lunch menu - Cafe")];
    await search("menu lunch");
    expect(place("The lunch menu - Cafe")).toBe(1);
  });

  it("leaves a page named in full first: Settings opens Settings", async () => {
    tabs = [tab("t1", "Settings")];
    await search("settings");
    expect(options()[0]!.id).toContain("page");
    expect(titles().slice(0, 3).filter((t) => t === "Settings").length).toBeGreaterThanOrEqual(2);
  });

  it("matched only by its address stays below, and every row is listed once", async () => {
    tabs = [tab("t1", "Cafe", "https://lunch.test/")];
    await search("lunch");
    expect(place("Cafe")).toBeGreaterThan(100);
    const ids = options().map((o) => o.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("is not lost behind five tabs that only have the word in their address", async () => {
    tabs = [...Array.from({ length: 6 }, (_, i) => tab(`u${i}`, `Page ${i}`, `https://x.test/lunch/${i}`)), tab("t1", "Lunch")];
    await search("lunch");
    expect(place("Lunch")).toBe(1);
  });
});
