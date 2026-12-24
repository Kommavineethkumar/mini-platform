// @vitest-environment happy-dom
// The pages the team shares in the Browser, in the launcher (state/teamPageHits.ts): found with who shared them, and opened as pages.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest } from "@mini/types";
import { apps, contexts, layout, paletteOpen, paletteScoped, titles, toasts } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { openedList, openedOn } from "../state/openedLately";
import { usageInfo } from "../state/usage";
import { must } from "../testSupport";
import { Palette } from "./Palette";

const B = "dev.mini.browser";
let team: object[] = [];
let effect = "none";
const invoke = vi.fn(async (r: InvokeRequest) => ({ status: "ok", invocation: "i", output: r.action === "browser.team.pages.v1" ? { pages: team } : { entries: [] } }));
const opened = vi.hoisted(() => vi.fn());
vi.mock("../state/openUrl", async (orig) => ({ ...(await orig<object>()), openUrl: opened }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const one = (id: string, sideEffect = "none") => ({ id, appId: B, appName: "Browser", title: id, sideEffect, input: { type: "object", properties: {} } });
  const actions = async () => [one("browser.team.pages.v1", effect), one("browser.history.search.v1"), one("browser.bookmark.add.v1", "write")];
  return { ...m, req: () => new Promise(() => {}), api: { ...m.api, actions, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), invoke: (r: InvokeRequest) => invoke(r), usage: async () => ({ enabled: false }) } };
});

let root: HTMLElement;
const group = (name: string) => [...root.querySelectorAll<HTMLElement>('#pal-list [role="group"]')].find((g) => g.getAttribute("aria-label") === name);
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "the field");
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function open(query: string) {
  act(() => render(h(Palette, {}), root));
  await flush();
  field().value = query;
  await act(async () => { field().dispatchEvent(new Event("input", { bubbles: true })); });
  await flush(260);
}
beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear(); openedOn.value = true; openedList.value = []; effect = "none";
  team = [{ url: "https://tides.example/", title: "Tide tables", sharedBy: "Ben", why: "For Friday" }, { url: "https://boats.example/", title: "Boats", sharedBy: "you" }];
  apps.value = [{ id: B, enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Browser" }] } }] as never;
  contexts.value = { local: [{ id: "ws-a", name: "A" }], accounts: [], active: { workspace: "ws-a" } } as never;
  layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteScoped.value = false; apps.value = []; contexts.value = null; layout.value = { mode: 1, items: [] }; toasts.value = []; titles.value = {};
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

describe("the team's pages in the launcher", () => {
  it("are listed under their own heading with who shared them and why, and open as pages", async () => {
    await open("tide");
    const row = must(group("Team pages")?.querySelector<HTMLElement>('[role="option"]'), "the row");
    expect(row.textContent).toContain("Tide tables");
    expect(row.textContent).toContain("tides.example · Ben: For Friday");
    await act(async () => { row.click(); });
    expect(opened).toHaveBeenCalledWith("https://tides.example/", B);
  });
  it("are found by who shared them, and offer what fits a page", async () => {
    await open("ben");
    expect(group("Team pages")?.textContent).toContain("Tide tables");
    await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true })); });
    await flush(20);
    expect(root.textContent).toContain("Copy its address");
    expect(root.textContent).toContain("Bookmark it");
    expect(root.textContent).not.toContain("Remove");
  });
  it("are the only thing looked for after “in team”", async () => {
    await open("in team boats");
    expect(root.querySelector("#pal-place")?.textContent).toContain("Only in Team pages");
    expect(group("Team pages")?.textContent).toContain("Boats");
    expect(invoke.mock.calls.map(([r]) => r.action)).not.toContain("browser.history.search.v1");
  });
  it("are not asked for while the action would change something", async () => {
    effect = "write";
    await open("tide");
    expect(invoke.mock.calls.map(([r]) => r.action)).not.toContain("browser.team.pages.v1");
  });
});
