// @vitest-environment happy-dom
// A slip in what is typed, seen in the palette: the list for the word that was meant with one quiet line that says so, never
// beside a thing that has the words as typed, and mere mentions gone once something is called what was typed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, layout, paletteOpen } from "../state/store";
import { usageInfo } from "../state/usage";
import { must } from "../testSupport";
import { Palette } from "./Palette";

const A = (id: string, appId: string, title: string, description = "") => ({ id, appId, appName: appId, title, description, sideEffect: "none", input: { type: "object", properties: {} } });
const ACTIONS = [
  A("browser.tabs.list.v1", "dev.mini.browser", "List tabs"), A("notes.search.v1", "dev.mini.notes", "Search notes"),
  A("platform.day.plan.v1", "dev.mini.platform", "Plan an hour", "Puts an hour on the day, with a budget for each part of it."),
];
let notes: unknown[] = [];
const OUT: Record<string, () => unknown> = {
  "browser.tabs.list.v1": () => ({ tabs: [{ id: "t1", title: "Kitchen budget", url: "https://sheets.test/1" }, { id: "t2", title: "Kitchen secret", url: "https://secret.test", private: true }] }),
  "notes.search.v1": () => ({ notes }),
};
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), invoke: async (r: { action: string }) => ({ status: "ok", invocation: "i", output: OUT[r.action]?.() ?? {} }), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
let root: HTMLElement;
const options = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')].map((o) => o.querySelector(".a")?.textContent ?? "");
const line = () => root.querySelector(".pal-instead")?.textContent ?? null;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function search(text: string) {
  const el = must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
  el.value = text;
  await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush(240);
}

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  notes = [];
  apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.notes", "Notes"), app("dev.mini.schedule", "Schedule")];
  layout.value = { mode: 1, items: [] }; usageInfo.value = null; paletteOpen.value = true;
  root = document.createElement("div"); document.body.appendChild(root);
  act(() => render(h(Palette, {}), root));
  await flush();
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; vi.unstubAllGlobals(); });

describe("a slip in the launcher", () => {
  it("lists what was meant, on top, and says so once", async () => {
    await search("setings");
    expect(line()).toBe("Showing results for settings");
    expect(options()[0]).toBe("Settings");
    await search("broswer");
    expect(line()).toBe("Showing results for browser");
    expect(options()[0]).toBe("Browser");
  });
  it("says nothing when the word is right, or stands for a thing by another name", async () => {
    await search("settings");
    expect(line()).toBeNull();
    await search("calendar");
    expect(line()).toBeNull();
    expect(options()[0]).toBe("Schedule");
  });
  it("finds an open tab by a slip, and never a private one", async () => {
    await search("kitchn budgte");
    expect(options()).toContain("Kitchen budget");
    expect(line()).toBe("Showing results for kitchen budget");
    await search("kitchen secrte");
    expect(options()).not.toContain("Kitchen secret");
    expect(line()).toBeNull();
  });
  it("gives way to a thing that has the words as typed", async () => {
    notes = [{ id: "n1", title: "Setings of the old lamp", text: "" }];
    await search("setings");
    expect(options()).toContain("Setings of the old lamp");
    expect(options()).not.toContain("Settings");
    expect(line()).toBeNull();
  });
  it("drops an action that only mentions the word once something is called that", async () => {
    await search("budget");
    expect(options()).toContain("Kitchen budget");
    expect(options()).not.toContain("Plan an hour");
  });
});
