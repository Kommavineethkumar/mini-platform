// The Browser's half of "Add to project…" and of "Keep pages I open here" (Labs: Projects): a page keeps its project profile, and only a tab
// the person opened here themselves is named to Mini.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setCanAddToProject } from "@mini/kit";

const postShell = vi.hoisted(() => vi.fn());
vi.mock("./shell", async (o) => ({ ...(await o<object>()), postShell }));
const browser = await import("./mini");
const { owners } = await import("./pages");
const { boot, dispatch, tabs } = await import("./state");
const { newTab, openTab, openToolTab } = await import("./tabActions");
const { keptProjectTabs, projectTabIds, watchProjectTabs } = await import("./projectTabs");
const { openPages } = await import("./projectReopen");
const { handleViewParams } = await import("./viewHandoff");
const { openAction } = await import("./agent");
const { addPages, personOpened, setProjectKeeps, watchProjectKeep } = await import("./toProject");
const { KV } = await import("./core/types");

const { mini } = browser, WS = "local:standalone";
const said = vi.fn();
const real = Object.getOwnPropertyDescriptor(window, "parent");
let shell: (c: { name: string; args?: unknown }) => void = () => {};
beforeEach(async () => {
  localStorage.clear();
  await browser.ready(); await boot({ wipePrivate: false });
  owners.value = {}; postShell.mockClear(); said.mockClear();
  Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: said } });
  vi.spyOn(mini, "ui", "get").mockReturnValue({ toast: vi.fn(), toastError: vi.fn(), focus: vi.fn() } as never);
  const fns: (typeof shell)[] = [], src = { on: (_: "command", fn: typeof shell) => { fns.push(fn); return () => {}; } };
  watchProjectTabs(src); watchProjectKeep(src);
  shell = (c) => { for (const fn of fns) fn(c); };
  setCanAddToProject(true);
});
afterEach(() => { setCanAddToProject(false); setProjectKeeps(false); projectTabIds.value = null; vi.restoreAllMocks(); if (real) Object.defineProperty(window, "parent", real); });
const opened = () => postShell.mock.calls.map(([m]) => m).filter((m) => m.type === "project.opened").map((m) => m.id);
const settle = () => new Promise((r) => setTimeout(r, 30));

describe("a page of a project profile", () => {
  const url = "https://a.test/tram", id = `page:${url}`, profile = "project-birch";
  it("is kept with its profile once Mini says it is in a project, and opens there again", async () => {
    addPages([{ url: `${url}?token=s3`, title: "Tram", profile }]);
    expect(said.mock.calls[0]?.[0]).toMatchObject({ type: "project.pick", items: [{ url, title: "Tram" }] });
    // Which profile it is from stays in the Browser.
    expect(JSON.stringify(said.mock.calls)).not.toMatch(/birch|s3/);
    await settle();
    expect(await keptProjectTabs()).toEqual([]);
    shell({ name: "labs.projectPages", args: { ids: [id] } });
    await settle();
    expect(await keptProjectTabs()).toMatchObject([{ tabId: id, url, title: "Tram", profile }]);
    await openPages({ workspace: WS, pages: [{ id, url, title: "Tram" }], front: id });
    expect(tabs.peek().tabs.find((t) => t.url === url)).toMatchObject({ profile, title: "Tram" });
    expect(await keptProjectTabs()).toEqual([]);
  });
  it("is not kept when the person picked no project, nor is a page of the personal profile", async () => {
    addPages([{ url, title: "Tram", profile }]);
    shell({ name: "labs.projectPages", args: { ids: ["t1"] } });
    addPages([{ url: "https://b.test/", title: "B" }]);
    shell({ name: "labs.projectPages", args: { ids: ["t1", id, "page:https://b.test/"] } });
    await settle();
    expect(localStorage.getItem(`mini.browser.dev.${KV.projectTabs}`)).toBeNull();
  });
  it("reads back only a page's own clean address as such an id", async () => {
    await mini.kv.set(KV.projectTabs, { v: 1, tabs: ["page:https://a.test/?token=1", "page:mini://history", "page:", id].map((tabId) => ({ url, title: "Tram", closedAt: 5, tabId })) });
    expect((await keptProjectTabs()).map((r) => r.tabId)).toEqual([id]);
  });
});

describe("naming the tabs a person opens", () => {
  it("says nothing until Mini asks for it, and then only the id", async () => {
    await openTab("https://a.test/");
    expect(opened()).toEqual([]);
    shell({ name: "labs.projects.keep", args: { on: true } });
    const t = await openTab("https://b.test/?token=s3"), n = await newTab();
    expect(opened()).toEqual([t, n]);
    expect(postShell.mock.calls.every(([m]) => Object.keys(m).join() === "type,id")).toBe(true);
    shell({ name: "labs.projects.keep", args: { on: false } });
    await openTab("https://c.test/");
    expect(opened()).toEqual([t, n]);
  });
  it("never names a private or an agent's tab, or one another app, a link from elsewhere or an action opened", async () => {
    setProjectKeeps(true);
    await openTab("https://a.test/", { private: true });
    personOpened({ id: "g", agent: true }); personOpened({ id: "p", private: true });
    await openTab("https://b.test/", { openedBy: { appId: "dev.mini.terminal", id: "s1" } });
    await handleViewParams({ url: "https://c.test/" });
    await handleViewParams({ url: "https://d.test/", fresh: true });
    await openAction({ url: "https://e.test/" });
    await dispatch({ type: "open", id: "run", url: "https://f.test/", agent: true, now: Date.now() });
    expect(tabs.peek().tabs.length).toBeGreaterThanOrEqual(6);
    expect(opened()).toEqual([]);
    const tool = await openToolTab("mini://history"); // has no address, so Mini never puts it in
    expect(opened()).toEqual([tool]);
  });
});
