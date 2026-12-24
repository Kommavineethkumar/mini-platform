// @vitest-environment happy-dom
// "Look for … in your other workspaces" in the palette (labs.pagesacross): nothing leaves the workspace in front until its row is
// pressed, what it finds stands under each workspace's name, and Return goes there and shows it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Context, InvokeRequest } from "@mini/types";
import { labGlance, labPagesAcross } from "../state/labSignals";
import { setGlanceAudience } from "../state/glanceSafeStore";
import { loadOtherApps, resetOtherWorkspaceForTests } from "../state/otherWorkspace";
import { activeContext, apps, contexts, layout, paletteOpen, paletteScoped, toasts } from "../state/store";
import { layoutMode } from "../state/layoutModeModel";
import { usageInfo } from "../state/usage";
import { Palette } from "./Palette";

const B = "dev.mini.browser";
const READ0 = "browser.tabs.list.v1", READ1 = "browser.bookmarks.list.v1", READ2 = "browser.history.search.v1", READS = [READ0, READ1, READ2];
const ACTIONS = READS.map((id) => ({ id, appId: B, appName: "Browser", title: id, sideEffect: "none", input: { type: "object", properties: {} } }));
const HERE: Context = { workspace: "local:me" }, WORK: Context = { workspace: "acc/work", account: "acc", org: "org" }, HOME: Context = { workspace: "local:home" };
let data: Record<string, Record<string, unknown>> = {};
let hold: Promise<void> | null = null, allowExport = true;
const invoke = vi.fn(async (r: InvokeRequest) => {
  const at = r.context?.workspace ?? "";
  if (hold && at !== HERE.workspace) await hold;
  const out = data[at]?.[r.action];
  if (out instanceof Error) throw out;
  return { status: "ok", invocation: "i", output: out ?? {} };
});
const browser = () => ({ id: B, enabled: true, scope: { kind: "local" }, manifest: { name: "Browser", category: "browser", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: "Browser", slots: ["pane"] }], actions: ACTIONS } }) as never;
let setCtx: (c: Context) => void = () => {};
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => ACTIONS, coreSettings: async () => ({}), invoke: (r: InvokeRequest) => invoke(r), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "",
    shellApps: async () => [browser()], policyIn: async () => ({ org: "org", policy: { data: { allowExport } } }), layout: async () => ({ mode: 1, items: [] }), putLayout: async () => ({}), contexts: async () => contexts.peek(), setContext: async (c: Context) => { setCtx(c); return contexts.peek(); } } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
vi.mock("../state/store", async (orig) => {
  const m = await orig<typeof import("../state/store")>();
  return { ...m, switchContext: vi.fn(async (c: Context) => { setCtx(c); }) };
});

const tree = (active: Context) => ({ local: [{ id: "local:me", name: "Personal" }, { id: "local:home", name: "Home" }], accounts: [{ id: "acc", portalUrl: "https://portal.example", user: { id: "u", name: "Asha", email: "a@example.com" }, orgs: [{ id: "org", name: "Acme", workspaces: [{ id: WORK.workspace, name: "Work", projects: [] }] }] }], active }) as never;
const full = () => ({
  "local:me": { [READ0]: { tabs: [{ id: "a1", title: "Invoice here", url: "https://here.test/1" }] } },
  "acc/work": {
    [READ0]: { tabs: [{ id: "w1", title: "Invoice March", url: "https://bills.test/march" }, { id: "wp", title: "Invoice secret", url: "https://p.test", private: true }] },
    [READ1]: { bookmarks: [{ id: "wb", title: "Invoice template", url: "https://bills.test/template" }] },
  },
  "local:home": { [READ2]: { entries: [{ url: "https://me:pw@shop.test/invoice", title: "Invoice shop", visitedAt: 1, by: "you" }, { url: "https://p.test/invoice", title: "Invoice project", visitedAt: 1, by: "you", profile: "project-acme" }] } },
});

let root: HTMLElement;
const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("missing"); return x; };
const field = () => must(root.querySelector<HTMLInputElement>('[role="combobox"]'));
const options = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')];
const option = (text: string) => options().find((o) => o.textContent?.includes(text));
const chosen = () => root.querySelector('[role="option"][aria-selected="true"]')?.textContent ?? "";
const groups = () => [...root.querySelectorAll<HTMLElement>('[role="group"]')].map((g) => g.getAttribute("aria-label"));
const heard = () => root.querySelector('[role="status"].sr-only')?.textContent ?? "";
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function type(text: string) { const el = field(); el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
const key = async (k: string, o: KeyboardEventInit = {}) => { await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); };
async function open(query = "invoice") { act(() => render(h(Palette, {}), root)); await flush(); await type(query); await flush(240); }
const press = async (text: string) => { await act(async () => { must(option(text)).click(); }); await flush(); };
const LOOK = "Look for “invoice” in your other workspaces";
const elsewhereCalls = () => invoke.mock.calls.filter(([r]) => r.context?.workspace !== "local:me").map(([r]) => r);
const shown = () => layout.value.items.find((i) => i.appId === B)?.params;

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  data = full(); hold = null; allowExport = true;
  setCtx = (c) => { contexts.value = tree(c); };
  apps.value = [browser()]; contexts.value = tree(HERE);
  layout.value = { mode: 1, items: [] }; layoutMode.value = "shell"; usageInfo.value = null; toasts.value = [];
  resetOtherWorkspaceForTests();
  labPagesAcross.value = true;
  await loadOtherApps(WORK); await loadOtherApps(HOME);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); labPagesAcross.value = false; setGlanceAudience("you"); labGlance.value = false; paletteOpen.value = false; paletteScoped.value = false; apps.value = []; contexts.value = null; layout.value = { mode: 1, items: [] }; vi.unstubAllGlobals(); vi.clearAllMocks(); });

describe("the row that looks in other workspaces", () => {
  it("comes last, and typing alone asks no other workspace anything", async () => {
    await open();
    expect(options().at(-1)?.textContent).toContain(LOOK);
    expect(option("Invoice March")).toBeUndefined();
    expect(elsewhereCalls()).toEqual([]);
  });
  it("is not there with the lab off, with too little typed, or with no other workspace", async () => {
    await open("i");
    expect(option("other workspaces")).toBeUndefined();
    act(() => { labPagesAcross.value = false; });
    await type("invoice"); await flush(240);
    expect(option("other workspaces")).toBeUndefined();
    act(() => { labPagesAcross.value = true; contexts.value = { local: [{ id: "local:me", name: "Personal" }], accounts: [], active: HERE } as never; });
    await flush(240);
    expect(option("other workspaces")).toBeUndefined();
  });
  it("is not there while someone is beside the person, and what was found goes when they come", async () => {
    await open();
    await press(LOOK);
    expect(option("Invoice March")).toBeDefined();
    act(() => { labGlance.value = true; setGlanceAudience("beside"); });
    await flush();
    expect(option("Invoice March")).toBeUndefined();
    expect(option("other workspaces")).toBeUndefined();
  });
  it("asks each other workspace's Browser once, read-only, and groups the pages by workspace", async () => {
    await open();
    await press(LOOK);
    expect(elsewhereCalls().map((r) => `${r.context?.workspace} ${r.action}`).sort()).toEqual([WORK, HOME].flatMap((c) => READS.map((a) => `${c.workspace} ${a}`)).sort());
    expect(groups().slice(-2)).toEqual(["Pages in Home", "Pages in Work · Acme"]);
    expect(option("Invoice March")?.textContent).toContain("Open · bills.test");
    expect(option("Invoice template")?.textContent).toContain("Bookmarked · bills.test");
    expect(option("Invoice shop")?.textContent).toContain("Visited");
    expect(option("Invoice secret")).toBeUndefined();
    expect(option("Look for")).toBeUndefined();
    expect(heard()).toContain("Found 2 pages in Home and 2 in Work · Acme.");
  });
  it("works from the keyboard: the first page found is selected in place of the row, and the field keeps the focus", async () => {
    await open();
    for (let i = 1; i < options().length; i++) await key("ArrowDown");
    expect(chosen()).toContain(LOOK);
    let go: () => void = () => {};
    hold = new Promise((r) => { go = r; });
    await key("Enter");
    expect(chosen()).toContain("Looking in your other workspaces…");
    expect(heard()).toContain("Looking in your other workspaces.");
    await key("Enter"); // already looking: nothing is asked twice
    go(); hold = null;
    await flush(20);
    expect(elsewhereCalls()).toHaveLength(6);
    expect(chosen()).toContain("Invoice shop");
    expect(document.activeElement).toBe(field());
  });
  it("forgets what it found when the words change, and drops an answer to the old ones", async () => {
    await open();
    let go: () => void = () => {};
    hold = new Promise((r) => { go = r; });
    await press(LOOK);
    await type("invoice shop");
    go(); hold = null;
    await flush(240);
    expect(option("Invoice March")).toBeUndefined();
    expect(options().at(-1)?.textContent).toContain("Look for “invoice shop”");
  });
  it("says when there is nothing, and which workspace did not answer", async () => {
    data = { "local:me": full()["local:me"], "acc/work": { [READ0]: new Error("off") } };
    await open();
    await press(LOOK);
    expect(option("Nothing for “invoice” in your other workspaces")?.textContent).toContain("Work · Acme did not answer in full, so there may be more.");
    expect(heard()).toContain("Nothing found in your other workspaces.");
  });
  it("says under the pages who did not answer in full", async () => {
    must(data["local:home"])[READ0] = new Error("off");
    await open();
    await press(LOOK);
    expect(option("Invoice March")).toBeDefined();
    expect(root.querySelector(".pal-notice")?.textContent).toBe("Home did not answer in full, so there may be more.");
  });
  it("stands under the words for no result in the search of one workspace", async () => {
    data["local:me"] = {};
    paletteScoped.value = true;
    await open();
    expect(options()).toHaveLength(1);
    expect(option(LOOK)).toBeDefined();
    expect(root.querySelector(".pal-empty")?.textContent).toContain("invoice");
  });
});

describe("a page found elsewhere", () => {
  it("goes to its workspace and brings the open tab to the front there", async () => {
    await open(); await press(LOOK); await press("Invoice March");
    expect(activeContext.value).toEqual(WORK);
    expect(shown()).toEqual({ tabId: "w1" });
  });
  it("opens a visit there in the profile it was made in", async () => {
    await open(); await press(LOOK); await press("Invoice project");
    expect(activeContext.value).toEqual(HOME);
    expect(shown()).toEqual({ url: "https://p.test/invoice", historyProfile: "project-acme" });
  });
  it("says a tab closed since is gone, and stays here", async () => {
    await open(); await press(LOOK);
    must(data["acc/work"])[READ0] = { tabs: [] };
    await press("Invoice March");
    expect(toasts.value.at(-1)?.text).toBe('"Invoice March" is no longer available. The tab was closed.');
    expect(activeContext.value).toEqual(HERE);
    expect(shown()).toBeUndefined();
  });
  it("is not kept as something opened lately in this workspace", async () => {
    await open(); await press(LOOK); await press("Invoice March");
    for (let i = 0; i < localStorage.length; i++) expect(localStorage.getItem(localStorage.key(i) ?? "")).not.toMatch(/bills\.test|Invoice March/);
  });
  const menuOf = async (text: string) => {
    for (let i = 0; i < options().length && !chosen().includes(text); i++) await key("ArrowDown");
    expect(chosen()).toContain(text);
    await key("k", { ctrlKey: true, code: "KeyK" }); await flush();
    const row = (words: string) => [...root.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent?.startsWith(words));
    expect(row("Go there")).toBeDefined(); // the menu is open
    return () => row("Open here");
  };
  it("offers Open here for a personal visit, by its address without the sign-in, in the personal profile", async () => {
    await open(); await press(LOOK);
    const here = await menuOf("Invoice shop");
    await act(async () => { must(here()).click(); });
    await flush();
    expect(activeContext.value).toEqual(HERE);
    expect(shown()).toEqual({ url: "https://shop.test/invoice", historyProfile: null });
  });
  it("does not offer it for a tab or a page of a project's profile", async () => {
    await open(); await press(LOOK);
    expect((await menuOf("Invoice March"))()).toBeUndefined();
    act(() => render(null, root));
    await open(); await press(LOOK);
    expect((await menuOf("Invoice project"))()).toBeUndefined();
  });
  it("does not offer it when the team's organisation keeps its data in its apps", async () => {
    allowExport = false;
    await open(); await press(LOOK);
    expect((await menuOf("Invoice template"))()).toBeUndefined();
  });
});
