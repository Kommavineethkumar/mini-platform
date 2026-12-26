// @vitest-environment happy-dom
// X-ray (Labs), the shield's quick view (BRW-20): a press on the address field's shield shows what the cuts stopped on
// this page by kind and one switch for this site's cuts. Nothing changes until a press; Reload is its own press; with the
// Labs switch off it shows nothing and closes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings } from "../core/types";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const activeTab = signal<{ id: string; url: string } | null>(null);
vi.mock("../state", () => ({ settings, activeTab }));
const pages = signal<Record<string, { wvId?: string; loading?: boolean; loadCompletion?: number; progress?: number }>>({});
vi.mock("../pages", () => ({ pages }));
const origins = vi.fn();
vi.mock("../webview", () => ({ wv: { origins } }));
const cutState = vi.hoisted(() => ({ page: "news.test", sites: [] as string[], everywhere: [] as string[], paused: false, pausedOutside: false, pauses: [] as [string, boolean][], reloads: [] as string[], noted: [] as string[] }));
const reloadReply = vi.hoisted(() => vi.fn<(id: string) => Promise<void>>(async () => {}));
vi.mock("../xrayCuts", async () => {
  const { signal: sig } = await import("@preact/signals");
  return {
    cuts: sig({}), privateCuts: sig({}), paused: sig([]), privatePaused: sig([]), everywhere: sig([]), privateEverywhere: sig([]), letThrough: sig({}), privateLetThrough: sig({}),
    cutUnsupported: sig(new Set<string>()),
    cutsForPage: () => ({ page: cutState.page, sites: cutState.sites, isPrivate: false, paused: cutState.paused, pausedOutside: cutState.pausedOutside, everywhere: cutState.everywhere, everywhereOutside: [], spared: [], letThrough: [], letThroughOutside: [] }),
    blockedHostsFor: (now: { paused: boolean; sites: string[]; everywhere: string[] }) => (now.paused ? [] : [...new Set([...now.sites, ...now.everywhere])].sort()),
    noteStopped: (id: string) => { cutState.noted.push(id); },
    setPaused: (id: string, on: boolean) => { cutState.pauses.push([id, on]); cutState.paused = on; },
    reloadPage: async (id: string) => { cutState.reloads.push(id); await reloadReply(id); },
  };
});
const mocked = (await import("../xrayCuts")) as unknown as { paused: { value: string[] }; cutUnsupported: { value: Set<string> } };
const { CutQuick } = await import("./CutQuick");

let root: HTMLElement;
let closed = 0;
let more = 0;
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async (url = "https://news.test/a") => {
  const tab = { id: "t1", url };
  await act(async () => { activeTab.value = tab; render(h(CutQuick, { tab, x: 10, y: 10, onClose: () => { closed++; }, onMore: () => { more++; } }), root); });
  await settle();
};
const text = () => document.body.textContent ?? "";
const kinds = () => [...document.querySelectorAll(".xray-quick-kind")].map((li) => li.textContent);
const box = () => document.querySelector<HTMLInputElement>(".xray-quick-switch input[type=checkbox]");
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === label);
const o = (origin: string, count: number, failed: number) => ({ origin, count, failed, kinds: ["script"] });

beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  settings.value = { ...DEFAULT_SETTINGS, labsXray: true };
  pages.value = { t1: { wvId: "wv_1" } };
  Object.assign(cutState, { page: "news.test", sites: ["doubleclick.net", "adnxs.com", "mystery.test"], everywhere: ["google-analytics.com"], paused: false, pausedOutside: false, pauses: [], reloads: [], noted: [] });
  mocked.cutUnsupported.value = new Set();
  origins.mockReset().mockResolvedValue({ top: "https://news.test", other: 0, since: 1, complete: true, origins: [
    o("https://securepubads.g.doubleclick.net", 5, 5), o("https://ib.adnxs.com", 2, 2), o("https://www.google-analytics.com", 3, 3), o("https://cdn.mystery.test", 1, 1), o("https://fonts.example", 4, 0),
  ] });
  reloadReply.mockReset().mockResolvedValue(undefined);
  closed = 0;
  more = 0;
});
afterEach(() => { render(null, root); root.remove(); });

describe("the shield's quick view", () => {
  it("reads the page's counts once and shows what the cuts stopped, by kind", async () => {
    await show();
    expect(origins).toHaveBeenCalledTimes(1);
    expect(origins).toHaveBeenCalledWith("wv_1");
    expect(cutState.noted, "the shield's own count follows the same read").toEqual(["wv_1"]);
    expect(text()).toContain("Cuts on news.test");
    expect(text()).toContain("11 requests to cut sites didn't go through on this page.");
    expect(kinds()).toEqual(["Ads7doubleclick.net, adnxs.com", "Analytics3google-analytics.com", "Sites Mini doesn't know1mystery.test"]);
    expect(text()).toContain("4 sites cut here, 1 of them on every site.");
    expect(text(), "no address, only sites").not.toContain("securepubads");
    expect(cutState.pauses, "opening changes nothing").toEqual([]);
  });

  it("turns the cuts off for this site only on a press, then offers Reload as a press of its own", async () => {
    await show();
    const b = box();
    expect(b?.checked).toBe(true);
    expect(text()).toContain("Cuts on for news.test");
    await act(async () => { b?.click(); });
    mocked.paused.value = ["news.test"];
    await settle();
    expect(cutState.pauses).toEqual([["wv_1", true]]);
    expect(cutState.reloads, "no reload without a press").toEqual([]);
    expect(text()).toContain("Cuts are off on news.test");
    expect(text()).toContain("Turned off for this site only. Reload");
    expect(kinds(), "no stopped counts while the cuts are off").toEqual([]);
    await act(async () => { button("Reload")?.click(); });
    expect(cutState.reloads).toEqual(["wv_1"]);
    await act(async () => { box()?.click(); });
    mocked.paused.value = [];
    await settle();
    expect(cutState.pauses).toEqual([["wv_1", true], ["wv_1", false]]);
    expect(text()).toContain("Cuts are on again. Reload");
  });

  it("explains an unconfirmed explicit reload and allows one deliberate retry", async () => {
    let fail!: (error: Error) => void;
    const pending = new Promise<void>((_, reject) => { fail = reject; });
    void pending.catch(() => {});
    reloadReply.mockReturnValueOnce(pending);
    await show();
    await act(() => { box()?.click(); });
    const reload = button("Reload");
    if (!reload) throw new Error("No explicit Reload");
    try {
      await act(() => { reload.click(); reload.click(); });
      expect(cutState.reloads).toEqual(["wv_1"]);
      expect(button("Reloading…")?.getAttribute("aria-busy")).toBe("true");
      await act(async () => { fail(new Error("Synthetic reload refusal")); await pending.catch(() => {}); });
      expect(document.querySelector(".xray-quick [role=alert]")?.textContent).toContain("Couldn’t confirm the page reloaded");
      const retry = button("Reload");
      if (!retry) throw new Error("No deliberate Reload retry");
      await act(async () => { retry.click(); retry.click(); });
      expect(cutState.reloads).toEqual(["wv_1", "wv_1"]);
      expect(cutState.pauses).toEqual([["wv_1", true]]);
      expect(document.querySelector(".xray-quick [role=alert]")).toBeNull();
    } finally { fail(new Error("Fixture ended")); }
  });

  it.each(["move to Site information", "navigate before repaint"] as const)("does not run the retired Reload when you %s", async (exit) => {
    await show();
    await act(() => { box()?.click(); });
    const reload = button("Reload");
    if (!reload) throw new Error("No explicit Reload");
    await act(() => {
      if (exit === "move to Site information") button("Site information")?.click();
      else activeTab.value = { id: "t1", url: "https://different.fixture.invalid/" };
      reload.click();
    });
    expect(cutState.reloads).toEqual([]);
  });

  it("does not show an older reload refusal after switching pages", async () => {
    let fail!: (error: Error) => void;
    const pending = new Promise<void>((_, reject) => { fail = reject; });
    void pending.catch(() => {});
    reloadReply.mockReturnValueOnce(pending);
    try {
      await show();
      await act(() => { box()?.click(); });
      await act(() => { button("Reload")?.click(); });
      expect(cutState.reloads).toEqual(["wv_1"]);
      await show("https://different.fixture.invalid/");
      await act(async () => { fail(new Error("Synthetic old refusal")); await pending.catch(() => {}); });
      expect(document.querySelector(".xray-quick [role=alert]")).toBeNull();
      expect(button("Reload")).toBeUndefined();
    } finally { fail(new Error("Fixture ended")); }
  });

  it("rereads cuts and clears the old reload offer after the same WebView navigates", async () => {
    await show();
    await act(() => { box()?.click(); });
    expect(button("Reload")).toBeDefined();
    expect(origins).toHaveBeenCalledTimes(1);
    cutState.page = "next.test";
    cutState.paused = false;
    origins.mockResolvedValueOnce({ top: "https://next.test", other: 0, since: 2, complete: true, origins: [] });
    await show("https://next.test/b");
    expect(origins).toHaveBeenCalledTimes(2);
    expect(origins).toHaveBeenLastCalledWith("wv_1");
    expect(text()).toContain("Cuts on next.test");
    expect(kinds()).toEqual([]);
    expect(button("Reload")).toBeUndefined();
  });

  it("retires the displayed counts when the same address reloads, then reads only the replacement", async () => {
    pages.value = { t1: { wvId: "wv_1", loading: false, loadCompletion: 1 } };
    await show();
    expect(text()).toContain("11 requests to cut sites");
    expect(origins).toHaveBeenCalledTimes(1);
    await act(() => { pages.value = { t1: { wvId: "wv_1", loading: true, loadCompletion: 1 } }; });
    await settle();
    expect(kinds()).toEqual([]);
    expect(text()).not.toContain("11 requests to cut sites");
    expect(origins).toHaveBeenCalledTimes(1); // no counts for the old document while the next is loading
    origins.mockResolvedValueOnce({ top: "https://news.test", other: 0, since: 2, complete: true, origins: [o("https://ib.adnxs.com", 2, 2)] });
    await act(() => { pages.value = { t1: { wvId: "wv_1", loading: false, loadCompletion: 2 } }; });
    await settle();
    expect(origins).toHaveBeenCalledTimes(2);
    expect(kinds()).toEqual(["Ads2adnxs.com"]);
    await act(() => { pages.value = { t1: { ...pages.peek().t1, progress: 1 } }; });
    await settle();
    expect(origins).toHaveBeenCalledTimes(2); // an ordinary page-info paint is not a document change
    expect(kinds()).toEqual(["Ads2adnxs.com"]);
    expect(cutState.pauses).toEqual([]);
    expect(cutState.reloads).toEqual([]);
  });

  it.each(["load started", "completion only"] as const)("ignores a delayed old document's counts on the same address (%s)", async (change) => {
    const old = { top: "https://news.test", other: 0, since: 1, complete: true, origins: [o("https://cdn.mystery.test", 9, 9)] };
    let release!: (value: typeof old) => void;
    const held = new Promise<typeof old>(resolve => { release = resolve; });
    origins.mockReturnValueOnce(held);
    pages.value = { t1: { wvId: "wv_1", loading: false, loadCompletion: 1 } };
    try {
      await show();
      expect(origins).toHaveBeenCalledTimes(1);
      if (change === "load started") {
        await act(() => { pages.value = { t1: { wvId: "wv_1", loading: true, loadCompletion: 1 } }; });
        await act(async () => { release(old); await held; });
        expect(cutState.noted).toEqual([]);
        expect(kinds()).toEqual([]);
      }
      origins.mockResolvedValueOnce({ top: "https://news.test", other: 0, since: 2, complete: true, origins: [o("https://ib.adnxs.com", 2, 2)] });
      await act(() => { pages.value = { t1: { wvId: "wv_1", loading: false, loadCompletion: 2 } }; });
      await settle();
      expect(origins).toHaveBeenCalledTimes(2);
      expect(kinds()).toEqual(["Ads2adnxs.com"]);
      await act(async () => { release(old); await held; });
      expect(cutState.noted).toEqual(["wv_1"]);
      expect(kinds()).toEqual(["Ads2adnxs.com"]);
      expect(cutState.pauses).toEqual([]);
      expect(cutState.reloads).toEqual([]);
    } finally { release(old); }
  });

  it("can't turn back on here what a regular tab turned off, and says so", async () => {
    cutState.paused = true;
    cutState.pausedOutside = true;
    await show();
    expect(box()?.disabled).toBe(true);
    expect(text()).toContain("Turned off from a regular tab. Turn it back on there.");
  });

  it("has no switch where the engine can't cut, and says so", async () => {
    mocked.cutUnsupported.value = new Set(["wv_1"]);
    await show();
    expect(box()).toBeNull();
    expect(text()).toContain("This computer's engine can't cut sites yet.");
  });

  it("says when the counts can't be read, and still leads on to site information", async () => {
    origins.mockReset().mockRejectedValue({ code: "failed" });
    await show();
    expect(text()).toContain("Couldn't read this page's requests just now.");
    expect(kinds()).toEqual([]);
    await act(async () => { button("Site information")?.click(); });
    expect(more).toBe(1);
  });

  it("shows nothing, reads nothing and closes with the switch off", async () => {
    settings.value = { ...DEFAULT_SETTINGS, labsXray: false };
    await show();
    expect(origins).not.toHaveBeenCalled();
    expect(document.querySelector(".xray-quick")).toBeNull();
    expect(closed).toBe(1);
  });
});

it("retries a temporary counts read failure without closing Quick View", async () => {
  origins.mockRejectedValueOnce({ code: "failed" });
  await show();
  const retry = button("Retry counts");
  expect(retry).toBeDefined();
  await act(async () => { retry?.click(); });
  await settle();
  expect(origins).toHaveBeenCalledTimes(2);
  expect(origins).toHaveBeenLastCalledWith("wv_1");
  expect(text()).not.toContain("Couldn't read");
  expect(kinds().length).toBeGreaterThan(0);
  expect(closed).toBe(0);
});
