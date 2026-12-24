// @vitest-environment happy-dom
// "Pick up again": with nothing typed, the launcher lists the last things opened from it, and opens each once its app says it
// is still there.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InvokeRequest } from "@mini/types";
import { apps, contexts, layout, paletteOpen, paletteScoped, paletteSeed, toasts } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { keepOpened, openedList, openedOn } from "../state/openedLately";
import { dispatchPalettePayload, paletteSession } from "../state/desktopBridge";
import { usageInfo } from "../state/usage";
import { must } from "../testSupport";
import { Palette } from "./Palette";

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
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), saveCoreSettings: async () => ({}), invoke: (r: InvokeRequest) => invoke(r), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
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
const opened = (appId: string) => layout.value.items.find((i) => i.appId === appId);
async function open(query?: string, standalone = false) {
  act(() => render(h(Palette, { standalone }), root));
  await flush();
  if (query !== undefined) { await type(query); await flush(240); }
}
const shut = () => act(() => render(null, root));

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear(); openedOn.value = true; openedList.value = [];
  out = {
    "notes.search.v1": { notes: Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, title: `Budget ${i}`, text: "private words" })) },
    "files.search.v1": { results: [{ path: "docs/budget.md", kind: "file" }] },
    "browser.tabs.list.v1": { tabs: [{ id: "t1", title: "Budget site", url: "https://money.test/budget" }] },
    "browser.history.search.v1": { entries: [{ title: "Budget news", url: "https://news.test/budget" }] },
  };
  apps.value = INSTALLED; contexts.value = tree("ws-a");
  layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  shut(); root.remove(); paletteOpen.value = false; paletteScoped.value = false; paletteSeed.value = ""; apps.value = []; contexts.value = null; layout.value = { mode: 1, items: [] };
  vi.unstubAllGlobals(); vi.clearAllMocks();
});

const TITLE = "Pick up again";
const rows = () => [...(group(TITLE)?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
const names = () => rows().map((o) => o.querySelector(".a")?.textContent);
/** Search for it and open it, as a person does. */
async function openFrom(query: string, title: string) {
  await open(query);
  await act(async () => { must(option(title), title).click(); });
  await flush(); shut();
}
const pressFirst = async () => { await act(async () => { must(rows()[0], "its row").click(); }); await flush(); };

describe("Pick up again", () => {
  it("lists nothing until something was opened from here, then that thing first, one Return away", async () => {
    await open();
    expect(group(TITLE)).toBeUndefined();
    shut();
    await openFrom("budget", "Budget 3");
    layout.value = { mode: 1, items: [] };
    await open();
    expect(names()).toEqual(["Budget 3"]);
    expect(options()[0]).toBe(rows()[0]);
    // The app it is in, never the words that are in it.
    expect(rows()[0]?.querySelector(".b")?.textContent).toBe("Notes");
    expect(localStorage.getItem("mini.palette.opened")).not.toContain("private words");
    await key("Enter"); await flush();
    expect(opened("dev.mini.notes")?.params).toEqual({ noteId: "n3" });
  });
  it("shows at most four, the last opened first, and none of them once something is typed", async () => {
    for (const n of [0, 1, 2, 3, 4]) await openFrom("budget", `Budget ${n}`);
    await open();
    expect(names()).toEqual(["Budget 4", "Budget 3", "Budget 2", "Budget 1"]);
    await type("zzz");
    expect(group(TITLE)).toBeUndefined();
  });
  it("says a thing that has gone is gone, opens nothing, and drops it", async () => {
    await openFrom("budget", "Budget 3");
    out["notes.search.v1"] = { notes: [] };
    layout.value = { mode: 1, items: [] };
    await open();
    await pressFirst(); shut();
    expect(toasts.value.at(-1)?.text).toBe('"Budget 3" is no longer there. The note was moved or deleted.');
    expect(opened("dev.mini.notes")).toBeUndefined();
    await open();
    expect(group(TITLE)).toBeUndefined();
  });
  it("keeps a thing it could not check", async () => {
    await openFrom("budget", "Budget 3");
    out["notes.search.v1"] = new Error("down");
    await open();
    await pressFirst(); shut();
    expect(toasts.value.at(-1)?.text).toContain("couldn't check");
    await open();
    expect(names()).toEqual(["Budget 3"]);
  });
  it("opens a page from history again by its address", async () => {
    await openFrom("budget", "Budget news");
    layout.value = { mode: 1, items: [] };
    await open();
    expect(rows()[0]?.querySelector(".b")?.textContent).toBe("news.test");
    await pressFirst();
    expect(JSON.stringify(opened("dev.mini.browser")?.params)).toContain("https://news.test/budget");
  });
  it("takes one off the list from its Actions menu, and stays open", async () => {
    await openFrom("budget", "Budget 3"); await openFrom("budget", "Budget 4");
    await open();
    await act(async () => { must([...root.querySelectorAll<HTMLElement>(".pal-foot button")].find((b) => b.textContent?.startsWith("Actions")), "Actions").click(); });
    const remove = [...root.querySelectorAll<HTMLElement>(".lp-act")].find((a) => a.textContent?.includes("Remove from this list"));
    await act(async () => { must(remove, "Remove from this list").click(); }); await flush();
    expect(names()).toEqual(["Budget 3"]);
    expect(document.activeElement).toBe(field());
  });
  it("belongs to its workspace, and to an app that is in Mini", async () => {
    await openFrom("budget", "Budget 3");
    contexts.value = tree("ws-b");
    await open(); expect(group(TITLE)).toBeUndefined(); shut();
    contexts.value = tree("ws-a");
    apps.value = INSTALLED.slice(1);
    await open(); expect(group(TITLE)).toBeUndefined();
  });
  it("lists only a place's own things while that place is on", async () => {
    await openFrom("budget", "Budget 3"); await openFrom("budget", "Budget news");
    await open("in notes ");
    expect(names()).toEqual(["Budget 3"]);
  });
  it("keeps and shows nothing once turned off", async () => {
    await openFrom("budget", "Budget 3");
    keepOpened(false);
    await openFrom("budget", "Budget 4");
    await open();
    expect(group(TITLE)).toBeUndefined();
    expect(localStorage.getItem("mini.palette.opened")).toBeNull();
  });
  it("lifts a thing opened often over others its name matches as well", async () => {
    await openFrom("budget", "Budget 4"); await openFrom("budget", "Budget 4");
    await open("budget");
    expect(group("Notes")?.querySelector(".a")?.textContent).toBe("Budget 4");
  });
  it("asks the main window to open it from the floating launcher, and shows nothing while Mini is locked", async () => {
    await openFrom("budget", "Budget 3");
    await open(undefined, true);
    await pressFirst();
    expect(dispatchPalettePayload).toHaveBeenCalledWith({ kind: "view", appId: "dev.mini.notes", params: { noteId: "n3" } });
    const was = paletteSession.value;
    await act(async () => { paletteSession.value = { ...was, locked: true }; }); await flush();
    expect(group(TITLE)).toBeUndefined();
    expect(root.textContent).not.toContain("Budget 3");
    paletteSession.value = was;
  });
});
