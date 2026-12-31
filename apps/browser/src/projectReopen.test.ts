// A project's pages closed and opened again (Labs: Projects): each comes back as it was, only one in front, in one step with one Undo.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as browser from "./mini";
import { owners, restoreScrollOnLoad, waitingScroll } from "./pages";
import { boot, clearHistory, clearHistorySince, dispatch, tabs } from "./state";
import { changeRing, closeTab, closeUnpinnedTabs, openTab, readRing, reopenClosedTab } from "./tabActions";
import { heldTabs, holdIfProfileMissing, profiles } from "./profileState";
import { keptProjectTabs, projectTabIds, watchProjectTabs } from "./projectTabs";
import { openPages, PUT_AWAY } from "./projectReopen";
import { clearProfile } from "./profiles";
import { forgetSite } from "./ui/ClearData";
import { wv } from "./webview";
import { handleSidebarCommand } from "./sidebar";
import { OPEN_PAGES_ACTION } from "./core/sidebar";
import { KV } from "./core/types";

const { mini } = browser;
const WS = "local:standalone";
const toast = vi.fn<(text: string, action?: string) => void>();
beforeEach(async () => {
  localStorage.clear();
  await browser.ready();
  await boot({ wipePrivate: false });
  await changeRing(() => []);
  owners.value = {}; profiles.value = []; heldTabs.value = {};
  toast.mockClear();
  vi.spyOn(mini, "ui", "get").mockReturnValue({ toast, toastError: vi.fn(), focus: vi.fn() } as never);
});
afterEach(() => { vi.restoreAllMocks(); projectTabIds.value = null; });

const host = (u: string) => new URL(u).hostname.split(".")[0];
const names = () => tabs.peek().tabs.map((t) => host(t.url)).join(" ");
const make = async (list: string) => { const ids: Record<string, string> = {}; for (const n of list.split(" ")) ids[n] = await openTab(`https://${n}.example/`); return ids; };
const inProject = (...ids: string[]) => { projectTabIds.value = new Set(ids); };
const page = (id: string, n: string) => ({ id, url: `https://${n}.example/`, title: n });
const ask = (t: Record<string, string>, list: string, front?: string) => ({ workspace: WS, pages: list.split(" ").map((n) => page(t[n] ?? "", n)), ...(front ? { front: t[front] } : {}) });
const rows = () => tabs.peek().tabs.map(({ id, url, group, pinned, name, profile, muted }) => ({ id, url, group: group ?? null, pinned, name, profile, muted }));
const stored = () => JSON.parse(localStorage.getItem(`mini.browser.dev.${KV.projectTabs}`) ?? "null") as { v: number; tabs: { tabId: string }[] } | null;
/** Press the button of the last toast, as the shell sends it back. */
const press = () => {
  const label = toast.mock.calls.at(-1)?.[1];
  for (const fn of listeners) fn({ name: "toast.action", args: { action: label } });
};
const listeners: ((c: { name: string; args?: unknown }) => void)[] = [];
const on = mini.on.bind(mini);
mini.on = ((ev: never, fn: never) => { if (ev === "command") listeners.push(fn); return on(ev, fn); }) as typeof mini.on;

describe("closing a project's pages and opening them again", () => {
  it("restores ids, groups, order, pins, names, mute, profiles and the place on the page, exactly", async () => {
    const t = await make("a b");
    await dispatch({ type: "createGroup", id: "g1", name: "Trip", color: "#123456", tabId: t.b });
    t.c = await openTab("https://c.example/", { group: "g1" }); t.d = await openTab("https://d.example/");
    t.e = await openTab("https://e.example/", { profile: "project-birch" }); t.f = await openTab("https://f.example/");
    await dispatch({ type: "pin", id: t.a, pinned: true }, { type: "rename", id: t.d, name: "Tickets" }, { type: "update", id: t.e, patch: { muted: true } });
    await dispatch({ type: "activate", id: t.c, now: Date.now() + 5 });
    const was = rows();
    expect(was).toMatchObject([{ pinned: true }, { group: "g1" }, { group: "g1" }, { name: "Tickets" }, { profile: "project-birch", muted: true }, {}]);
    restoreScrollOnLoad(t.d, { x: 0, y: 420 });
    inProject(t.a, t.b, t.c, t.d, t.e);
    for (const n of "a b d e c".split(" ")) expect(await closeTab(t[n])).toBe(true); // the one in front last, as the sidebar does
    await dispatch({ type: "removeGroup", id: "g1" });
    expect(names()).toBe("f");
    const done = await openPages(ask(t, "e d c b a"));
    expect(done.opened).toBe(5);
    expect(rows()).toEqual(was);
    expect(tabs.peek().groups).toMatchObject([{ id: "g1", name: "Trip", color: "#123456" }]);
    expect(tabs.peek().activeId).toBe(t.c);
    expect(waitingScroll(t.d)).toEqual({ x: 0, y: 420 });
    expect(await keptProjectTabs()).toEqual([]);
    expect(await readRing()).toEqual([]);
  });

  it("still does so for more pages than recently closed tabs hold, with other tabs around them", async () => {
    const list = Array.from({ length: 34 }, (_, i) => (i % 7 === 3 ? `x${i}` : `p${i}`));
    const t = await make(list.join(" "));
    const mine = list.filter((n) => n.startsWith("p"));
    inProject(...mine.map((n) => t[n]));
    for (const n of mine) await closeTab(t[n]);
    for (const n of list.filter((x) => x.startsWith("x"))) expect(names()).toContain(n);
    await openPages({ workspace: WS, pages: mine.map((n) => page(t[n], n)).reverse() });
    expect(names()).toBe(list.join(" "));
  });

  it("puts one page back near its place when the rest stay closed", async () => {
    const list = ["x", ...Array.from({ length: 25 }, (_, i) => `p${i}`), "y"];
    const t = await make(list.join(" "));
    inProject(...Object.values(t));
    for (let i = 0; i < 25; i++) await closeTab(t[`p${i}`]);
    await openPages(ask(t, "p24", "p24"));
    expect(names()).toBe("x p24 y");
    expect(tabs.peek().activeId).toBe(t.p24);
    expect(toast).not.toHaveBeenCalled(); // one page pressed: it is in front, there is nothing to say
  });

  it("keeps them past recently closed tabs, and for a batch close", async () => {
    const t = await make("a b z");
    inProject(t.a, t.b);
    await closeUnpinnedTabs([t.a, t.b]);
    await changeRing(() => []);
    await openPages(ask(t, "a b"));
    expect(names()).toBe("a b z");
  });
});

describe("what is kept", () => {
  it("is nothing before the shell said which tabs are in a project, nor with the switch off", async () => {
    const t = await make("a b");
    await closeTab(t.a);
    expect(stored()).toBeNull();
    let say = (_: { name: string; args?: unknown }) => {};
    watchProjectTabs({ on: (_e, fn) => { say = fn; return () => {}; } });
    say({ name: "labs.projectPages", args: { ids: [t.b] } });
    expect(projectTabIds.value?.has(t.b)).toBe(true);
    say({ name: "labs.projectPages", args: {} });
    expect(projectTabIds.value).toBeNull();
    await closeTab(t.b);
    expect(stored()).toBeNull();
  });

  it("is never a private or an Agent's tab, even when it is named", async () => {
    await make("a");
    const p = await openTab("https://secret.example/", { private: true });
    await dispatch({ type: "open", id: "t_bot", url: "https://bot.example/", agent: true, now: Date.now() });
    inProject(p, "t_bot");
    await closeTab(p); await closeTab("t_bot");
    expect(stored()).toBeNull();
    expect(localStorage.getItem(`mini.browser.dev.${KV.projectTabs}`)).toBeNull();
  });

  it("goes with history, a time of it, or one site; a newer Mini's is never written over", async () => {
    const t = await make("a b c");
    inProject(t.a, t.b);
    await closeTab(t.a); await closeTab(t.b);
    await clearHistory((h) => h.url === "https://a.example/");
    expect((await keptProjectTabs()).map((r) => r.tabId)).toEqual([t.b]);
    await clearHistorySince(Date.now() + 1000);
    expect(await keptProjectTabs()).toHaveLength(1);
    const answer = vi.spyOn(mini, "request").mockResolvedValue({ host: 0 } as never);
    const cleared = await clearHistorySince(0);
    answer.mockRestore();
    expect(await keptProjectTabs()).toEqual([]);
    await cleared.closed?.();
    expect((await keptProjectTabs()).map((r) => r.tabId)).toEqual([t.b]);
    await clearHistorySince(0);
    const newer = JSON.stringify({ v: 9, tabs: "?" });
    localStorage.setItem(`mini.browser.dev.${KV.projectTabs}`, newer);
    mini.kv.invalidate?.(KV.projectTabs);
    inProject(t.c);
    await closeTab(t.c);
    expect(localStorage.getItem(`mini.browser.dev.${KV.projectTabs}`)).toBe(newer);
  });
});

it("Forget this site forgets its closed pages in that profile only, and clearing a profile forgets that profile's", async () => {
  const t = await make("a b");
  t.p = await openTab("https://a.example/work", { profile: "project-birch" });
  inProject(t.a, t.b, t.p);
  for (const n of ["a", "b", "p"]) await closeTab(t[n]);
  vi.spyOn(wv, "clearData").mockResolvedValue({ cleared: true } as never);
  expect((await forgetSite({ id: "x", url: "https://a.example/", private: false, agent: false })).ok).toBe(true);
  expect((await keptProjectTabs()).map((r) => r.tabId).sort()).toEqual([t.b, t.p].sort());
  vi.spyOn(mini, "cap").mockImplementation((async (c: string, op: string) => { if (c === "storage.kv") throw Object.assign(new Error("atomic storage is unavailable"), { code: "invalid_input" }); return op === "clearStore.check" ? {} : undefined; }) as never);
  vi.spyOn(wv, "clearStore").mockResolvedValue({ cleared: ["system"] } as never);
  await clearProfile("birch");
  expect((await keptProjectTabs()).map((r) => r.tabId)).toEqual([t.b]);
});

describe("opening", () => {
  it("opens a page with no record by its address, in the personal profile, under the id the project has", async () => {
    await make("z");
    await openPages(ask({ a: "t_gone", b: "https://b.example/" }, "a b"));
    const [, a, b] = tabs.peek().tabs;
    expect(a).toMatchObject({ id: "t_gone", url: "https://a.example/", title: "a" });
    expect(a?.profile).toBeUndefined();
    expect(b?.id).toMatch(/^t/); // an address is no tab id
  });

  it("never swaps a profile: one that is gone waits, and the same address in another one is another page", async () => {
    const t = await make("z");
    t.a = await openTab("https://a.example/", { profile: "project-gone" });
    inProject(t.a);
    await closeTab(t.a);
    const twin = await openTab("https://a.example/");
    await openPages(ask(t, "a", "a"));
    const back = tabs.peek().tabs.find((x) => x.id === t.a);
    expect(back?.profile).toBe("project-gone");
    expect(tabs.peek().activeId).toBe(t.a);
    expect(tabs.peek().tabs.some((x) => x.id === twin)).toBe(true);
    expect(back && holdIfProfileMissing(back)).toBe(true);
    expect(heldTabs.value[t.a]).toContain("not on this computer");
  });

  it("opens nothing twice: pressed twice at once, open already, or brought back by Shift Cmd T", async () => {
    const t = await make("a b c z");
    inProject(t.a, t.b, t.c);
    for (const n of ["a", "b", "c"]) await closeTab(t[n]);
    await reopenClosedTab(); // c
    const [one, two] = await Promise.all([openPages(ask(t, "a b c")), openPages(ask(t, "a b c"))]);
    expect([one.opened, two.opened]).toEqual([2, 0]);
    expect(two.tabs).toEqual({ [t.a]: t.a, [t.b]: t.b, [t.c]: t.c });
    expect(names()).toBe("a b c z");
  });

  it("another pane that wrote first keeps its tab, and this one does not count it", async () => {
    const t = await make("a b z");
    inProject(t.a, t.b);
    await closeTab(t.a); await closeTab(t.b);
    const key = `mini.browser.dev.${KV.tabs}`;
    const step = openPages(ask(t, "a b"));
    // Written behind this pane's back while it reads what is kept.
    const saved = JSON.parse(localStorage.getItem(key) ?? "{}") as { tabs: Record<string, unknown>[] };
    saved.tabs.push({ ...saved.tabs[0], id: t.a, url: "https://a.example/", openedAt: 5 });
    localStorage.setItem(key, JSON.stringify(saved));
    mini.kv.invalidate?.(KV.tabs);
    await step;
    expect(tabs.peek().tabs.filter((x) => x.id === t.a)).toHaveLength(1);
    expect(tabs.peek().tabs.filter((x) => x.id === t.b)).toHaveLength(1);
  });

  it("opens none of them in another workspace, and the sidebar's command answers that it did not", async () => {
    const t = await make("a z");
    inProject(t.a);
    await closeTab(t.a);
    const cmd = (workspace: string) => handleSidebarCommand("sidebar.action", { id: t.a, action: OPEN_PAGES_ACTION, workspace, pages: [page(t.a, "a")], front: t.a });
    expect(await cmd("local:other")).toEqual({ ok: true, done: false });
    expect(names()).toBe("z");
    expect(await cmd(WS)).toEqual({ ok: true, done: true });
    expect(names()).toBe("a z");
    await expect(handleSidebarCommand("sidebar.action", { id: t.a, action: OPEN_PAGES_ACTION, workspace: WS, pages: [{ id: "x", url: "file:///etc/passwd" }] })).rejects.toMatchObject({ code: "invalid_input" });
  });
});

it("Undo closes exactly the tabs that press opened, goes back to the tab in front, and they can come back again", async () => {
  const t = await make("a b c z");
  await dispatch({ type: "createGroup", id: "g1", name: "Trip", tabId: t.b });
  restoreScrollOnLoad(t.a, { x: 0, y: 90 });
  inProject(t.a, t.b, t.c);
  await closeTab(t.a); await closeTab(t.b);
  const ring = (await readRing()).map((r) => r.tabId);
  await dispatch({ type: "activate", id: t.z, now: Date.now() }, { type: "removeGroup", id: "g1" });
  await openPages(ask(t, "a b c"));
  expect(toast).toHaveBeenCalledExactlyOnceWith("Opened 2 pages.", PUT_AWAY);
  expect(names()).toBe("a b c z");
  press();
  await vi.waitFor(() => { expect(names()).toBe("c z"); });
  await vi.waitFor(() => { expect(tabs.peek().activeId).toBe(t.z); expect(tabs.peek().groups).toEqual([]); });
  await vi.waitFor(async () => { expect((await readRing()).map((r) => r.tabId)).toEqual(ring); });
  press(); // the button works once
  await openPages(ask(t, "a b c"));
  expect(names()).toBe("a b c z");
  expect(tabs.peek().tabs[1]?.group).toBe("g1");
  expect(waitingScroll(t.a)).toEqual({ x: 0, y: 90 });
});
