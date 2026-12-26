// @vitest-environment happy-dom
// An app found by what it is for: one that is here opens, one that is not is offered as "Get …" and opens in the Library.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest } from "@mini/types";
import { apps, contexts, layout, paletteOpen, paletteScoped, paletteSeed, toasts } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { dispatchPalettePayload, paletteSession } from "../state/desktopBridge";
import { labBar } from "../state/labs";
import { usageInfo } from "../state/usage";
import { must } from "../testSupport";
import { Palette } from "./Palette";
import { forgetCatalogueForTest } from "./palette/useFoundApps";

const A = (id: string, appId: string, appName: string) => ({ id, appId, appName, title: id, sideEffect: "none", input: { type: "object", properties: {} } });
const ACTIONS = [
  A("notes.search.v1", "dev.mini.notes", "Notes"), A("notes.list.v1", "dev.mini.notes", "Notes"), A("files.search.v1", "dev.mini.files", "Files"),
  A("browser.tabs.list.v1", "dev.mini.browser", "Browser"), A("browser.history.search.v1", "dev.mini.browser", "Browser"), A("agent.conversations.search.v1", "dev.mini.agent", "Agent"), A("agent.conversations.list.v1", "dev.mini.agent", "Agent"),
];
let out: Record<string, unknown> = {};
const invoke = vi.fn(async (r: InvokeRequest) => {
  const o = out[r.action];
  if (o instanceof Error) throw o;
  return { status: "ok", invocation: "i", output: o ?? {} };
});
const entry = (key: string, name: string, description: string) => ({ packageId: `dev.mini.${key}`, name, description, version: "1.0.0", kind: "app", source: "local", installed: false, icon: `/icon/${key}` });
const catalogue = vi.fn(async (_o?: { localOnly?: boolean }) => ({ entries: [entry("spending", "Spending", "Write down what you spend."), entry("keepintouch", "Keep in touch", "Remembers the people who matter to you."), entry("notes", "Notes", "Your notes.")] }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), invoke: (r: InvokeRequest) => invoke(r), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "", catalogWithStatus: (o?: { localOnly?: boolean }) => catalogue(o) } };
});
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn() }));
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: id.endsWith("agent") ? "agent" : "productivity", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }] } }) as never;
const INSTALLED = [app("dev.mini.notes", "Notes"), app("dev.mini.files", "Files"), app("dev.mini.browser", "Browser"), app("dev.mini.agent", "Agent")];
const tree = (ws: string) => ({ local: [{ id: "ws-a", name: "A" }, { id: "ws-b", name: "B" }], accounts: [], active: { workspace: ws } }) as never;

let root: HTMLElement;
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'), "the field");
const options = () => [...root.querySelectorAll<HTMLElement>('[id="pal-list"] [role="option"]')];
const option = (text: string) => options().find((o) => o.textContent?.includes(text));
const group = (name: string) => [...root.querySelectorAll<HTMLElement>('#pal-list [role="group"]')].find((g) => g.getAttribute("aria-label") === name);
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function type(text: string) { const el = field(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
const key = async (k: string, more: KeyboardEventInit = {}) => { await act(async () => { (document.activeElement ?? field()).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await flush(); };
const at = () => { const i = layout.value.items.find((x) => x.appId === "core"); return i && { view: i.viewId, params: i.params }; };
async function open(query?: string, standalone = false) {
  act(() => render(h(Palette, { standalone }), root));
  await flush();
  if (query !== undefined) { await type(query); await flush(240); }
}
const shut = () => act(() => render(null, root));

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear(); forgetCatalogueForTest(); catalogue.mockClear();
  out = {};
  apps.value = INSTALLED; contexts.value = tree("ws-a");
  layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  shut(); root.remove(); paletteOpen.value = false; paletteScoped.value = false; paletteSeed.value = ""; apps.value = []; contexts.value = null; layout.value = { mode: 1, items: [] };
  labBar.value = false; vi.unstubAllGlobals(); vi.clearAllMocks();
});

const GROUP = "In the Library";
const offered = () => [...(group(GROUP)?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])].map((o) => o.querySelector(".a")?.textContent);

describe("an app that is not here", () => {
  it("is offered by what it helps with, leads when nothing here is about it, and opens in the Library", async () => {
    await open("write down expenses");
    expect(offered()).toEqual(["Get Spending"]);
    expect(options()[0]?.textContent).toContain("Get Spending");
    expect(catalogue).toHaveBeenCalledWith({ localOnly: true });
    await key("Enter");
    expect(at()).toMatchObject({ view: "library", params: { sub: "show/dev.mini.spending" } });
    expect(invoke.mock.calls.filter(([r]) => !/search|list/.test(r.action))).toEqual([]);
  });
  it("is something found: the line that says nothing matches stays away", async () => {
    labBar.value = true;
    await open("write down expenses");
    expect(offered()).toEqual(["Get Spending"]);
    expect(root.querySelector(".pal-nomatch")).toBeNull();
    await type("zzqx flurble"); await flush(240);
    expect(root.querySelector(".pal-nomatch")?.textContent).toContain("zzqx flurble");
  });
  it("goes to the main window from the floating launcher", async () => {
    await open("birthday", true);
    await key("Enter");
    expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "route", route: "library/show/dev.mini.keepintouch" });
  });
  it("is not offered once it is here, nor while Mini is locked, and nothing is read before something is typed", async () => {
    await open();
    expect(catalogue).not.toHaveBeenCalled();
    await type("notes"); await flush(20);
    expect(offered()).toEqual([]);
    expect(catalogue).toHaveBeenCalledTimes(1);
    shut();
    paletteSession.value = { ...paletteSession.value, locked: true };
    await open("birthday", true);
    expect(offered()).toEqual([]);
    paletteSession.value = { ...paletteSession.value, locked: false };
  });
  it("a catalogue that cannot be read offers nothing and says nothing", async () => {
    catalogue.mockRejectedValueOnce(new Error("offline"));
    await open("birthday");
    expect(offered()).toEqual([]);
    expect(option("Ask the agent")).toBeTruthy();
  });
});

describe("an app that is here", () => {
  it("is found by a whole sentence about what it is for", async () => {
    apps.value = [...INSTALLED, app("dev.mini.spending", "Spending")];
    await open("where does my money go");
    // What it is for leads (sdk/types/startGoals.ts), and the app itself is right under it.
    expect(options()[0]?.textContent).toContain("See where my money goes");
    expect(options()[1]?.textContent).toContain("Spending");
    expect(offered()).toEqual([]);
    await type("remember a birthday"); await flush(20);
    expect(offered()).toEqual(["Get Keep in touch"]);
  });
});
