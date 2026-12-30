// Open links together: another app's `open.links`, from the hand-off to the tabs, through the real state and storage.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openLinksLab } from "@mini/kit/src/openLinksLab";
import * as browser from "./mini";
import { goBackFrom, groupBackWords, watchOpenLinks } from "./groupBack";
import { toasts } from "./live";
import { handleOpenLinksIntent } from "./openLinksIntent";
import { NO_POLICY, blockFor, orgPolicy } from "./orgPolicy";
import { owners } from "./pages";
import { boot, dispatch, tabs } from "./state";
import { closeGroupTabs, openTab, reopenClosed } from "./tabActions";

const NOTES = "dev.mini.notes", back = { view: "main", params: { noteId: "n_1", at: { a: 1, b: 2 } } };
const u = (n: number) => `https://p${n}.example/`;
const links = (...n: number[]) => n.map((x) => ({ url: u(x), title: `Page ${x}` }));
const press = (data: Record<string, unknown>, from: unknown = NOTES) => handleOpenLinksIntent({ intent: "open.links", data: { title: "Trip plan", links: links(1, 2, 3), back, ...data }, from });
const group = (name = "Trip plan") => tabs.value.groups.find((g) => g.name === name);
const inGroup = (name?: string) => tabs.value.tabs.filter((t) => t.group === group(name)?.id);
const urls = (name?: string) => inGroup(name).map((t) => t.url);
const front = () => tabs.value.tabs.find((t) => t.id === tabs.value.activeId);
const said = () => toasts.value.map((t) => t.text);
const undo = async () => { toasts.value.at(-1)?.action?.run(); await vi.waitFor(() => expect(toasts.value.length).toBeGreaterThan(0)); await new Promise((r) => setTimeout(r, 80)); };
const openView = vi.fn(), ui = browser.mini.ui; // the preview outside Mini has no openView of its own

beforeEach(async () => {
  localStorage.clear();
  await browser.ready();
  await boot({ wipePrivate: false });
  await dispatch({ type: "replace", state: { tabs: [], groups: [], activeId: null, rev: tabs.peek().rev } });
  owners.value = {}; toasts.value = []; orgPolicy.value = NO_POLICY;
  openLinksLab.set(true);
  openView.mockClear();
  Object.defineProperty(browser.mini, "ui", { configurable: true, writable: true, value: { ...ui, openView } });
});
afterEach(() => { openLinksLab.set(false); orgPolicy.value = NO_POLICY; Object.defineProperty(browser.mini, "ui", { configurable: true, writable: true, value: ui }); });

describe("the first press", () => {
  it("opens one group named after the thing: the first page in front, the others asleep, each titled", async () => {
    const before = await openTab("https://before.example/");
    await press({});
    expect(urls()).toEqual([u(1), u(2), u(3)]);
    expect(front()?.url).toBe(u(1));
    expect(inGroup().map((t) => !!t.sleeping)).toEqual([false, true, true]);
    expect(inGroup().map((t) => t.title)).toEqual(["Page 1", "Page 2", "Page 3"]);
    expect(inGroup().every((t) => !t.private && !t.agent)).toBe(true);
    expect(tabs.value.tabs.find((t) => t.id === before)?.group ?? null).toBeNull();
    expect(said()).toEqual(["Opened 3 pages in Trip plan. The “…” menu takes you back."]);
    expect(group()?.from).toMatchObject({ appId: NOTES, view: "main", params: back.params, title: "Trip plan" });
  });
  it("leaves a tab that already shows one of the pages, a private tab in front and an agent's tab alone", async () => {
    const mine = await openTab(u(1));
    await dispatch({ type: "open", id: "bot", url: u(2), agent: true, now: 1 });
    await openTab("https://hush.example/", { private: true });
    await press({});
    expect(urls()).toEqual([u(1), u(2), u(3)]);
    expect(tabs.value.tabs.find((t) => t.id === mine)?.group ?? null).toBeNull();
    expect(tabs.value.tabs.find((t) => t.id === "bot")).toMatchObject({ agent: true, group: null });
    expect(inGroup().some((t) => t.private)).toBe(false);
  });
  it("opens a single link as an ordinary tab", async () => {
    await press({ links: links(1) });
    expect(tabs.value.groups).toEqual([]);
    expect(front()).toMatchObject({ url: u(1), group: null });
  });
  it("opens 20 of 25 and says how many it left out", async () => {
    await press({ links: links(...Array.from({ length: 25 }, (_, i) => i)) });
    expect(inGroup()).toHaveLength(20);
    expect(said()).toEqual(["Opened 20 pages in Trip plan. 5 more links were left out: at most 20 open at once."]);
  });
  it("opens nothing for data without a web link, and says so", async () => {
    await press({ links: [{ url: "javascript:alert(1)" }, { url: "mini://history" }] });
    expect(tabs.value.tabs).toEqual([]);
    expect(said()).toEqual(["There were no web links to open."]);
    await handleOpenLinksIntent({ intent: "open.url", data: { links: links(1, 2) } });
    expect(tabs.value.tabs).toEqual([]);
  });
  it("keeps an address the organisation blocks as any tab does: the tab is there, and its page is stopped", async () => {
    orgPolicy.value = { ...NO_POLICY, org: "Acme", blockedDomains: ["p1.example"] };
    await press({});
    expect(urls()).toEqual([u(1), u(2), u(3)]);
    expect(blockFor(front()?.url ?? "")?.why).toBe("blocked_domain");
  });
});

describe("the same place again", () => {
  it("brings the group forward and opens only the links that are new, asleep at its end", async () => {
    await press({});
    const id = group()?.id, second = inGroup()[1]?.id ?? "";
    await dispatch({ type: "activate", id: second, now: Date.now() + 5 });
    await openTab("https://elsewhere.example/");
    toasts.value = [];
    // The same params in another order are the same place.
    await press({ title: "Trip plan, May", links: links(1, 2, 4, 3, 5), back: { view: "main", params: { at: { b: 2, a: 1 }, noteId: "n_1" } } });
    expect(tabs.value.groups).toHaveLength(1);
    expect(group()?.id).toBe(id);
    expect(urls()).toEqual([u(1), u(2), u(3), u(4), u(5)]);
    expect(tabs.value.tabs.at(-1)?.url).toBe("https://elsewhere.example/"); // the new pages are beside their group
    expect(inGroup().slice(-2).every((t) => t.sleeping)).toBe(true);
    expect(front()?.id).toBe(second);
    expect(said()).toEqual(["Added 2 pages to Trip plan."]);
    expect(group()?.from?.title).toBe("Trip plan, May");
  });
  it("says nothing when none are new, also after a page sent its tab on to another address", async () => {
    await press({});
    await dispatch({ type: "update", id: inGroup()[0]?.id ?? "", patch: { url: "https://www.p1.example/home" } });
    toasts.value = [];
    await press({});
    expect(inGroup()).toHaveLength(3);
    expect(said()).toEqual([]);
  });
  it("keeps the name the person gave the group", async () => {
    await press({});
    await dispatch({ type: "renameGroup", id: group()?.id ?? "", name: "Lake" });
    await press({ links: links(1, 2, 3, 4) });
    expect(tabs.value.groups.map((g) => g.name)).toEqual(["Lake"]);
    expect(said().at(-1)).toBe("Added 1 page to Lake.");
    expect(groupBackWords(front())).toBe("Back to Trip plan");
  });
  it("makes two presses in a row one group, and another place its own", async () => {
    await Promise.all([press({}), press({})]);
    expect(tabs.value.groups).toHaveLength(1);
    expect(inGroup()).toHaveLength(3);
    await press({ back: { view: "main", params: { noteId: "n_2" } } });
    await press({}, "dev.mini.schedule");
    expect(tabs.value.groups.map((g) => g.name)).toEqual(["Trip plan", "Trip plan 2", "Trip plan 3"]);
  });
  it("opens them all again in the same group when every tab of it was closed", async () => {
    await press({});
    const id = group()?.id;
    for (const t of inGroup()) await dispatch({ type: "close", id: t.id });
    await press({});
    expect(tabs.value.groups.map((g) => g.id)).toEqual([id]);
    expect(front()?.url).toBe(u(1));
  });
});

describe("without the lab, or a sender Mini does not name", () => {
  it("still opens the links as a plain group", async () => {
    openLinksLab.set(false);
    await press({});
    expect(urls()).toEqual([u(1), u(2), u(3)]);
    expect(group()).not.toHaveProperty("from");
    openLinksLab.set(true);
    for (const from of [null, 7, "", "not an app", "dev.mini.browser"]) await press({}, from);
    await press({ back: { view: "main" } });
    expect(tabs.value.groups.some((g) => g.from)).toBe(false);
    expect(tabs.value.groups).toHaveLength(7);
  });
  it("follows only the shell's word", () => {
    openLinksLab.set(false);
    let tell: (c: { name: string; args?: unknown }) => void = () => {};
    const off = watchOpenLinks({ on: (_e, fn) => { tell = fn; return () => { tell = () => {}; }; } });
    tell({ name: "labs.openlinks", args: { on: "yes" } }); expect(openLinksLab.on).toBe(false);
    tell({ name: "labs.other", args: { on: true } }); expect(openLinksLab.on).toBe(false);
    tell({ name: "labs.openlinks", args: { on: true } }); expect(openLinksLab.on).toBe(true);
    off();
  });
});

describe("Undo", () => {
  it("closes just the tabs it opened, and the group it made", async () => {
    const before = await openTab("https://before.example/");
    await press({});
    await undo();
    expect(tabs.value.tabs.map((t) => t.id)).toEqual([before]);
    expect(tabs.value.groups).toEqual([]);
  });
  it("leaves a tab that was pinned or moved out since, and one the person added", async () => {
    await press({});
    const [a, b] = inGroup();
    const extra = await openTab("https://extra.example/", { group: group()?.id });
    await dispatch({ type: "pin", id: a?.id ?? "", pinned: true }, { type: "setGroup", id: b?.id ?? "", group: null });
    await undo();
    expect(tabs.value.tabs.map((t) => t.id).sort()).toEqual([a?.id, b?.id, extra].sort());
    expect(group()).toBeTruthy();
  });
  it("takes back only the added pages of a group that was there", async () => {
    await press({});
    await press({ links: links(1, 2, 3, 4) });
    await undo();
    expect(urls()).toEqual([u(1), u(2), u(3)]);
  });
});

describe("the way back", () => {
  it("opens the thing in the app Mini named, never one the data names", async () => {
    await press({ back: { ...back, app: "dev.evil" }, from: "dev.evil" });
    expect(groupBackWords(front())).toBe("Back to Trip plan");
    await goBackFrom(front()?.id);
    expect(openView).toHaveBeenCalledExactlyOnceWith({ app: NOTES, view: "main", params: back.params });
  });
  it("is not offered with the lab off, outside such a group, or on a private or agent tab", async () => {
    await press({});
    const t = front();
    openLinksLab.set(false);
    expect(groupBackWords(t)).toBeUndefined();
    await expect(goBackFrom(t?.id)).rejects.toThrow("This tab is not in a group that was opened from another app.");
    openLinksLab.set(true);
    expect(groupBackWords(t)).toBe("Back to Trip plan");
    expect(groupBackWords(t && { ...t, agent: true })).toBeUndefined();
    expect(groupBackWords(t && { ...t, private: true })).toBeUndefined();
    expect(groupBackWords(undefined)).toBeUndefined();
    await expect(goBackFrom(undefined)).rejects.toThrow();
    expect(openView).not.toHaveBeenCalled();
  });
  it("says in one sentence that the app is off or gone, and still tries when Mini cannot say", async () => {
    await press({});
    const said = vi.fn(), had = browser.mini.request;
    const list = (v: unknown) => { Object.defineProperty(browser.mini, "request", { configurable: true, writable: true, value: vi.fn(async () => { if (v instanceof Error) throw v; return v; }) }); };
    Object.defineProperty(browser.mini, "ui", { configurable: true, writable: true, value: { ...ui, openView, toastError: said } });
    list([{ id: NOTES, enabled: false, manifest: { name: "Notes" } }]);
    await goBackFrom(front()?.id);
    expect(said).toHaveBeenLastCalledWith("Notes is turned off. Turn it on in the Library.");
    list([{ id: "dev.other", enabled: true }]);
    await goBackFrom(front()?.id);
    expect(said).toHaveBeenLastCalledWith("The app these links came from is not installed here any more.");
    expect(openView).not.toHaveBeenCalled();
    for (const v of [[{ id: NOTES, enabled: true }], null, new Error("busy")]) { list(v); await goBackFrom(front()?.id); }
    expect(openView).toHaveBeenCalledTimes(3);
    Object.defineProperty(browser.mini, "request", { configurable: true, writable: true, value: had });
  });
  it.each(["left group", "new source", "Off-On"] as const)("does not open a retired way back while the app list was pending (%s)", async (why) => {
    await press({});
    const id = front()?.id, g = group(), oldRequest = browser.mini.request;
    const from = g?.from;
    if (!id || !g || !from) throw new Error("fixture group missing");
    let finish!: (value: unknown) => void;
    const request = vi.fn(() => new Promise<unknown>(resolve => { finish = resolve; }));
    Object.defineProperty(browser.mini, "request", { configurable: true, writable: true, value: request });
    try {
      const old = goBackFrom(id);
      expect(request).toHaveBeenCalledOnce();
      if (why === "left group") await dispatch({ type: "setGroup", id, group: null });
      else if (why === "new source") await dispatch({ type: "setGroupFrom", id: g.id, from: { ...from, params: { noteId: "replacement" } } });
      else { openLinksLab.set(false); openLinksLab.set(true); }
      finish([{ id: NOTES, enabled: true }]);
      await old;
      expect(openView).not.toHaveBeenCalled();
    } finally {
      finish?.([{ id: NOTES, enabled: true }]);
      Object.defineProperty(browser.mini, "request", { configurable: true, writable: true, value: oldRequest });
    }
  });

  it("is still known after a restart, and after the group was closed and brought back", async () => {
    await press({});
    const from = group()?.from, id = group()?.id ?? "";
    await boot({ wipePrivate: false });
    expect(group()?.from).toEqual(from);
    const { closed } = await closeGroupTabs(id)(inGroup().map((t) => t.id));
    await dispatch({ type: "removeGroup", id });
    expect(tabs.value.groups).toEqual([]);
    await reopenClosed(closed);
    expect(group()?.from).toEqual(from);
    toasts.value = [];
    await press({});
    expect(tabs.value.groups).toHaveLength(1);
    expect(inGroup()).toHaveLength(3);
  });
});
