// Labs, A link goes to the page you already have open: the view params, the `open.url` intent and the toast's button.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { createLinkNotice } from "./linkNotice";
import type { Identity } from "./core/identity";

type T = Record<string, unknown> & { id: string; url: string };
const tabs = signal<{ tabs: T[]; activeId: string | null }>({ tabs: [], activeId: null });
const owners = signal<Record<string, unknown>>({}), pages = signal<Record<string, unknown>>({});
const audible = signal<ReadonlySet<string>>(new Set());
const activate = vi.fn(async (id: string) => { tabs.value = { ...tabs.value, activeId: id }; });
const openTab = vi.fn(async (..._a: unknown[]) => "new"), openBrowserView = vi.fn(), showPassage = vi.fn(async () => "found");
const formIsClean = vi.fn(async (_id: string) => true), navigate = vi.fn(async (_id: string, _url: string) => {}), isClosing = vi.fn((_id: string) => false);
/** Making or taking the page puts it in this view, as pages.ts does. */
const takePageCommitted = vi.fn(async (id: string) => { pages.value = { ...pages.value, [id]: { wvId: `w-${id}` } }; });
vi.mock("./pages", () => ({ owners, pages, audible, formIsClean, navigate, takePageCommitted }));
vi.mock("./state", () => ({ tabs, refreshTabs: async () => {} }));
vi.mock("./tabActions", () => ({ activate, openTab, isClosing }));
vi.mock("./passageOpen", () => ({ showPassage }));
vi.mock("./mini", () => ({ mini: { kv: { async get() { throw new Error("none"); }, async set() {} } }, openBrowserView, viewInstance: () => "main" }));
const { goToOpenPage, handleViewParams } = await import("./viewHandoff");
const { handleOpenUrlIntent } = await import("./openUrlIntent");
const { newTabIdentity } = await import("./profileState");
const { siteCardsOn } = await import("./siteCards");

const url = "https://a.example/post";
const at = "https://www.a.example/post?utm_source=x";
let press: (label: string) => void = () => {};
const toast = vi.fn();
const notice = createLinkNotice({ toast, on: (fn) => { press = (label) => fn({ name: "toast.action", args: { action: label } }); return () => {}; } });
const open = (params: Record<string, unknown>, more = {}) => handleViewParams(params, { sameTab: true, say: notice.say, ...more });
/** What follows the hand-off is not waited on by it. */
const settle = () => new Promise((r) => setTimeout(r, 0));
const have = (...list: T[]) => { tabs.value = { tabs: [{ id: "front", url: "https://front.example/" }, ...list], activeId: "front" }; };

beforeEach(() => {
  vi.clearAllMocks();
  owners.value = {}; pages.value = { a: { wvId: "w-a" } }; audible.value = new Set();
  newTabIdentity.value = { kind: "personal" };
  siteCardsOn.value = false;
  have({ id: "a", url: at });
});

describe("the Bookmarks page as view params", () => {
  it("opens it once, shows it when it is open already, and leaves it alone when the window only comes back", async () => {
    await open({ open: "bookmarks" }); await settle();
    expect(openTab).toHaveBeenCalledExactlyOnceWith("mini://bookmarks");
    have({ id: "b", url: "mini://bookmarks" });
    await open({ open: "bookmarks" }); await settle();
    expect(activate).toHaveBeenCalledExactlyOnceWith("b");
    await open({ open: "bookmarks" }, { resume: true }); await settle();
    expect(openTab).toHaveBeenCalledTimes(1);
    expect(activate).toHaveBeenCalledTimes(1);
  });
});

describe("a link as view params", () => {
  it("shows the tab already on that page, says so once, and its button opens a copy", async () => {
    await open({ url, kinFrom: { id: "n1", appId: "dev.mini.notes" } }); await settle();
    expect(activate).toHaveBeenCalledExactlyOnceWith("a");
    expect(openTab).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledExactlyOnceWith("This page was already open", "Open another copy");
    expect(tabs.value.tabs.find((t) => t.id === "a")).toEqual({ id: "a", url: at }); // no `openedBy` is claimed for it
    press("Open another copy"); press("Open another copy");
    expect(openTab).toHaveBeenCalledExactlyOnceWith(url, { profile: null, openedBy: { appId: "dev.mini.notes", id: "n1" } });
  });

  it("says nothing when that tab was the one in front", async () => {
    tabs.value = { ...tabs.value, activeId: "a" };
    await open({ url }); await settle();
    expect(openTab).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("with the switch off, matches letter by letter as before and says nothing", async () => {
    await handleViewParams({ url }, { say: notice.say }); await settle();
    expect(openTab).toHaveBeenCalledExactlyOnceWith(url);
    await handleViewParams({ url: at }, { say: notice.say }); await settle();
    expect(activate).toHaveBeenCalledExactlyOnceWith("a");
    await handleViewParams({ tabId: "a", pageLink: `${url}#two` }, { say: notice.say }); await settle();
    expect(navigate).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it.each([{ private: true }, { agent: true }, { snoozedUntil: 5 }, { peek: true }, { profile: "project-work" }])("opens a tab of its own when the page is only in one it may not use (%j)", async (more) => {
    have({ id: "a", url, ...more });
    await open({ url }); await settle();
    expect(activate).not.toHaveBeenCalled();
    expect(openTab).toHaveBeenCalledExactlyOnceWith(url);
    expect(toast).not.toHaveBeenCalled();
  });

  it("looks in the profile new tabs open in, and opens the copy there", async () => {
    newTabIdentity.value = { kind: "project", key: "work" };
    have({ id: "a", url }, { id: "w", url, profile: "project-work" });
    await open({ url }); await settle();
    expect(activate).toHaveBeenCalledExactlyOnceWith("w");
    press("Open another copy");
    expect(openTab).toHaveBeenCalledExactlyOnceWith(url, { profile: "project-work" });
  });

  it("does not go to a tab the person is closing", async () => {
    isClosing.mockImplementation((id) => id === "a");
    await open({ url });
    isClosing.mockImplementation(() => false);
    expect(openTab).toHaveBeenCalledExactlyOnceWith(url);
  });

  it("leaves fresh links, the Browser's own links and visits from its history as they were", async () => {
    await open({ url, fresh: true });
    await open({ url, inside: true });
    await open({ url, historyProfile: null }); await settle();
    expect(activate).not.toHaveBeenCalled();
    expect(openTab.mock.calls).toEqual([[url], [url], [url, { profile: null }]]);
    expect(toast).not.toHaveBeenCalled();
  });

  it("opens the page for a live card in this pane, as before", async () => {
    siteCardsOn.value = true;
    await open({ url, liveCard: "the price" });
    expect(openTab).toHaveBeenCalledExactlyOnceWith(url);
  });

  it("wakes a sleeping tab, and shows it again without a word when the view starts over", async () => {
    pages.value = {};
    have({ id: "a", url: at, sleeping: true });
    await open({ url }); await settle();
    expect(takePageCommitted).toHaveBeenCalledExactlyOnceWith("a");
    expect(toast).toHaveBeenCalledOnce();
    await open({ url }, { resume: true }); await settle();
    expect(activate).toHaveBeenCalledTimes(2);
    expect(toast).toHaveBeenCalledOnce();
  });

  it("brings the tab to the words a link asks for, and does not move the page under them", async () => {
    await open({ url: `${url}#two`, quote: "the words" }); await settle();
    expect(showPassage).toHaveBeenCalledExactlyOnceWith("a", "the words");
    expect(navigate).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledExactlyOnceWith("This page was already open", "Open another copy");
  });
});

describe("where the link points", () => {
  const link = `${url}#two`;
  const offered = () => expect(toast).toHaveBeenCalledExactlyOnceWith("This page was already open, at another address", "Open the link itself");

  it("moves within the page for a section, keeping the tab's own address before it", async () => {
    await open({ url: link }); await settle();
    expect(formIsClean).toHaveBeenCalledWith("a");
    expect(navigate).toHaveBeenCalledExactlyOnceWith("a", `${at}#two`);
    expect(toast).toHaveBeenCalledExactlyOnceWith("This page was already open", "Open another copy");
  });

  it("leaves the page as it is, and offers the link, when a form holds something or the page does not answer", async () => {
    formIsClean.mockResolvedValueOnce(false);
    await open({ url: link }); await settle();
    expect(navigate).not.toHaveBeenCalled();
    offered();
    press("Open the link itself");
    expect(openTab).toHaveBeenCalledExactlyOnceWith(link, { profile: null });
  });

  it("leaves a page that plays sound as it is", async () => {
    audible.value = new Set(["a"]);
    await open({ url: link }); await settle();
    expect(navigate).not.toHaveBeenCalled();
    offered();
  });

  it("asks nothing of a page that was asleep: nothing in it can be lost", async () => {
    pages.value = {};
    have({ id: "a", url: at, sleeping: true });
    await open({ url: link }); await settle();
    expect(formIsClean).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledExactlyOnceWith("a", `${at}#two`);
  });

  it("does not move a tab that went to another page while its form was looked at", async () => {
    formIsClean.mockImplementationOnce(async () => { have({ id: "a", url: "https://b.example/" }); return true; });
    await open({ url: link }); await settle();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("offers the link when moving within the page fails", async () => {
    navigate.mockRejectedValueOnce(new Error("no"));
    await open({ url: link }); await settle();
    offered();
  });

  it("shows another sub page as it is and offers the link, also when that tab was in front", async () => {
    const pr = "https://github.com/acme/app/pull/12";
    have({ id: "a", url: `${pr}/files` });
    tabs.value = { ...tabs.value, activeId: "a" };
    await open({ url: pr }); await settle();
    expect(openTab).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    offered();
  });
});

describe("a tab another pane shows", () => {
  it("is brought forward there and never taken; this pane keeps its tab and says nothing", async () => {
    owners.value = { a: { instance: "other", at: Date.now() } }; pages.value = {};
    await open({ url: `${url}#two` }); await settle();
    expect(openBrowserView).toHaveBeenCalledExactlyOnceWith({ view: "main", instance: "other", params: { tabId: "a", routedTo: "other", pageLink: `${url}#two` } });
    expect(activate).not.toHaveBeenCalled();
    expect(takePageCommitted).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it("finishes the link in the pane that shows it", async () => {
    owners.value = { a: { instance: "main", at: Date.now() } };
    await open({ tabId: "a", routedTo: "main", pageLink: `${url}#two` }); await settle();
    expect(activate).toHaveBeenCalledExactlyOnceWith("a");
    expect(navigate).toHaveBeenCalledExactlyOnceWith("a", `${at}#two`);
    expect(toast).toHaveBeenCalledOnce();
  });

  it("does not follow a link handed over with a tab on another page or a private one", async () => {
    await open({ tabId: "a", pageLink: "https://b.example/#two" });
    have({ id: "a", url: at, private: true });
    await open({ tabId: "a", pageLink: `${url}#two` }); await settle();
    expect(navigate).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });
});

describe("a link as the open.url intent", () => {
  const APP = "dev.mini.browser";
  const openIn = vi.fn(async () => "new"), peekFromIntent = vi.fn(async () => false), ask = vi.fn();
  const send = async (data: Record<string, unknown> = {}, o: { id?: Identity; on?: boolean; from?: string } = {}) => {
    await handleOpenUrlIntent({ intent: "open.url", data: { url, ...data }, from: o.from ?? "dev.mini.notes" } as never, {
      appId: APP, planFor: () => ({ open: o.id ?? { kind: "personal" }, why: "x" }), openIn, peekFromIntent, ask,
      ...(o.on === false ? {} : { goToOpen: (u: string, id: Identity, by) => goToOpenPage(u, id, by, notice.say) }),
    });
    await settle();
  };

  it("shows the open tab, and opens a copy on the button's press", async () => {
    await send({ kinFrom: "n1" });
    expect(activate).toHaveBeenCalledExactlyOnceWith("a");
    expect(openIn).not.toHaveBeenCalled();
    press("Open another copy");
    expect(openTab).toHaveBeenCalledExactlyOnceWith(url, { profile: null, openedBy: { appId: "dev.mini.notes", id: "n1" } });
  });

  it("looks only in the profile the link opens in", async () => {
    await send({}, { id: { kind: "project", key: "work" } });
    expect(openIn).toHaveBeenLastCalledWith(url, { kind: "project", key: "work" });
    have({ id: "a", url }, { id: "w", url, profile: "project-work" });
    await send({}, { id: { kind: "project", key: "work" } });
    expect(activate).toHaveBeenCalledExactlyOnceWith("w");
    expect(await goToOpenPage(url, { kind: "private" }, undefined, notice.say)).toBe(false);
  });

  it("opens a tab as before with the switch off, for a preview, for the Browser's own link and when the tab cannot be shown", async () => {
    await send({}, { on: false });
    await send({ peek: true });
    await send({}, { from: APP });
    expect(activate).not.toHaveBeenCalled();
    activate.mockRejectedValueOnce(new Error("no"));
    await send();
    expect(openIn).toHaveBeenCalledTimes(4);
    expect(toast).not.toHaveBeenCalled();
  });
});
