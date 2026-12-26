// @vitest-environment happy-dom
// Events, PDFs, notebook pages, Capital, terminal sessions and routines in the launcher (state/crossSources.ts): each has its
// own heading and opens exactly, one that is gone says so, the scoped search files them under their app, and the floating
// launcher hands them to the window.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, contexts, layout, openWorkspaceSearch, paletteOpen, paletteScoped, toasts } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { usageInfo } from "../state/usage";
import { Palette } from "./Palette";
import { must } from "../testSupport";

const A = (id: string, app: string, appName: string) => ({ id, appId: `dev.mini.${app}`, appName, title: id, sideEffect: "none", input: { type: "object", properties: {} } });
const ACTIONS = [
  A("schedule.events.list.v1", "schedule", "Schedule"), A("reader.library.list.v1", "reader", "Reader"), A("moldable.pages.list.v1", "moldable", "Moldable"),
  A("capital.backlog.list.v1", "capital", "Capital"), A("capital.project.list.v1", "capital", "Capital"), A("capital.usualday.list.v1", "capital", "Capital"), A("terminal.sessions.v1", "terminal", "Terminal"), A("recipes.routines.list.v1", "recipes", "Recipes"),
];
const pad = (n: number) => String(n).padStart(2, "0");
const d = new Date(Date.now() + 86_400_000);
const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const full = (): Record<string, unknown> => ({
  "schedule.events.list.v1": { events: [{ id: "e1", title: "Atlas review", start: `${day}T10:00`, end: `${day}T11:00`, day }] },
  "reader.library.list.v1": { documents: [{ path: "atlas.pdf", title: "Atlas brief", page: 2, pages: 9 }] },
  "moldable.pages.list.v1": { pages: [{ id: "p1", title: "Atlas numbers" }] },
  "capital.backlog.list.v1": { backlog: [{ id: "b1", title: "Atlas pitch", status: "open" }] },
  "capital.project.list.v1": { projects: [{ id: "p9", name: "Zephyr site", hoursClosed: 3, finished: false }] }, "capital.usualday.list.v1": { days: [{ id: "u9", name: "Zephyr day", hours: [{}] }] },
  "terminal.sessions.v1": { sessions: [{ id: "s1", title: "atlas server", cwd: "~/atlas", status: "running" }] },
  "recipes.routines.list.v1": { routines: [{ id: "r1", label: "Atlas digest", enabled: false }] },
});
let out = full();
const invoke = vi.fn(async (r: { action: string }) => ({ status: "ok", invocation: "i", output: out[r.action] ?? {} }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), invoke: (r: { action: string }) => invoke(r), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
const sent = vi.hoisted(() => vi.fn());
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<object>()), dispatchPalettePayload: sent }));

const app = (id: string, name: string) => ({ id: `dev.mini.${id}`, enabled: true, scope: { kind: "local" }, manifest: { name, category: "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
let root: HTMLElement;
const option = (text: string) => must([...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.includes(text)), `the row ${text}`);
const groups = () => [...root.querySelectorAll<HTMLElement>('[role="group"]')].map((g) => g.getAttribute("aria-label"));
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function open(query: string, props: { standalone?: boolean } = {}) {
  act(() => render(h(Palette, props), root));
  await flush();
  const field = must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "the search field");
  field.value = query;
  await act(async () => { field.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush(260);
}
const press = async (text: string) => { await act(async () => { option(text).click(); }); await flush(); };

beforeEach(() => {
  out = full();
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  apps.value = [app("schedule", "Schedule"), app("reader", "Reader"), app("moldable", "Moldable"), app("capital", "Capital"), app("terminal", "Terminal"), app("recipes", "Recipes")];
  contexts.value = { local: [{ id: "ws-a", name: "Design" }], accounts: [], active: { workspace: "ws-a" } } as never;
  layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteScoped.value = false; apps.value = []; contexts.value = null; layout.value = { mode: 1, items: [] }; toasts.value = []; vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("more of what the apps hold", () => {
  it("is listed under plain headings, and the detail says what Return does", async () => {
    await open("atlas");
    expect(groups()).toEqual(expect.arrayContaining(["Events", "Recent PDFs", "Moldable pages", "Capital", "Terminal sessions", "Routines"]));
    expect(option("Atlas review").textContent).toContain("Tomorrow at");
    act(() => { option("Atlas brief").dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); });
    expect(root.querySelector(".pal-detail")?.textContent).toContain("Opens this PDF in Reader, at the page where you stopped.");
  });

  it.each([
    ["Atlas review", "schedule", { eventId: "e1", day }], ["Atlas brief", "reader", { path: "atlas.pdf", page: 2 }], ["Atlas numbers", "moldable", { page: "p1" }],
    ["Atlas pitch", "capital", { backlogId: "b1" }], ["atlas server", "terminal", { sessionId: "s1" }], ["Atlas digest", "recipes", { tab: "routines", routineId: "r1" }],
  ])("opens %s in %s at that exact thing", async (title, id, params) => {
    await open("atlas");
    await press(title);
    expect(layout.value.items.map((i) => [i.appId, i.params])).toEqual([[`dev.mini.${id}`, params]]);
  });

  it.each([["Zephyr site", { project: "p9" }], ["Zephyr day", { usualDay: "u9" }]])("opens Capital at %s", async (title, params) => {
    await open("zephyr");
    await press(title);
    expect(layout.value.items.map((i) => [i.appId, i.params])).toEqual([["dev.mini.capital", params]]);
  });

  it("says that one is gone, and opens nothing", async () => {
    await open("atlas");
    out["terminal.sessions.v1"] = { sessions: [] };
    await press("atlas server");
    expect(layout.value.items).toEqual([]);
    expect(toasts.value.map((t) => (t as { text?: string }).text ?? JSON.stringify(t)).join(" ")).toContain("The terminal session");
  });

  it("is filed under its app in the search of this workspace", async () => {
    act(() => { openWorkspaceSearch("", true); });
    await open("atlas");
    expect(groups()).toEqual(expect.arrayContaining(["Schedule, 1 result", "Reader, 1 result", "Moldable, 1 result", "Capital, 1 result", "Terminal, 1 result", "Recipes, 1 result"]));
  });

  it("goes to the window from the floating launcher", async () => {
    await open("atlas", { standalone: true });
    await press("Atlas review");
    expect(sent).toHaveBeenCalledWith({ kind: "view", appId: "dev.mini.schedule", params: { eventId: "e1", day } });
    expect(layout.value.items).toEqual([]);
  });
});
