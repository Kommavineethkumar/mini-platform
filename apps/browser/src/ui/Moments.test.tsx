// Moments of a video (Labs), what a person sees and does in the rail: keeping, writing, going back, moving, removing, and what a private
// tab, a live video and Clear data change. The page's player is a stand-in that answers the real script's shape.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({ evalIn: vi.fn(), show: vi.fn(async () => "there"), copy: vi.fn(async () => true), toast: vi.fn() }));
vi.mock("../pages", async (orig) => ({ ...(await orig<typeof import("../pages")>()), evalIn: fx.evalIn }));
vi.mock("../momentOpen", () => ({ showMoment: fx.show }));
vi.mock("../clipboardRich", () => ({ copyRich: fx.copy }));
vi.mock("../live", async (orig) => ({ ...(await orig<typeof import("../live")>()), quietToast: fx.toast }));

import { KV, type Tab } from "../core/types";
import { momentPageKey, parseMoments } from "../core/moments";
import { mini, ready } from "../mini";
import { SAY, forgetMoments, keep, loadMoments, momentsOf } from "../moments";
import { momentsRail, offersMoments } from "../momentsOpen";
import { audible } from "../pageAudio";
import { activeTab, dispatch, settings, tabs } from "../state";
import { wv } from "../webview";
import { forgetSite } from "./ClearData";
import { MomentsRail } from "./Moments";

const originalUi = mini.ui, openView = vi.fn();
const URL_ = "https://films.example/watch";
let root: HTMLElement, player: Record<string, unknown> | null;
const settle = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const tab = (id: string, more: Partial<Tab> = {}): Tab => ({ id, url: URL_, title: "Harbour", pinned: false, private: false, agent: false, lastActive: 1, ...more });
const View = () => { const t = activeTab.value; return t && momentsRail.value === t.id ? h(MomentsRail, { tab: t }) : h("p", null, "page"); };
const show = async (...list: Tab[]) => { await dispatch({ type: "replace", state: { tabs: list, groups: [], activeId: list[0]?.id ?? null, rev: tabs.peek().rev + 1 } }); await act(async () => { render(h(View, {}), root); }); };
const names = () => [...document.querySelectorAll<HTMLElement>("button,[role=menuitem],input")].map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "");
const by = (name: string) => { const b = [...document.querySelectorAll<HTMLElement>("button,[role=menuitem],input")].find((x) => (x.getAttribute("aria-label") ?? x.textContent ?? "").trim() === name); if (!b) throw new Error(`no "${name}" in ${names().join(" | ")}`); return b; };
const press = async (name: string) => { await act(async () => { by(name).click(); }); await settle(); };
const key = async (el: HTMLElement, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const type = async (name: string, text: string) => { const i = by(name) as HTMLInputElement; await act(async () => { i.focus(); i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); }); return i; };
const stored = async () => parseMoments(await mini.kv.get(KV.moments));
const times = () => [...document.querySelectorAll(".vm-time")].map((x) => x.textContent);

beforeEach(async () => {
  await ready(); vi.clearAllMocks(); localStorage.clear(); await mini.kv.delete(KV.moments); await loadMoments(true);
  settings.value = { ...settings.value, labsMoments: true }; momentsRail.value = null;
  player = { found: true, at: 73.4, length: 900, live: false, on: true, said: "The tide turns" };
  fx.evalIn.mockImplementation(async (_id: string, s: string) => (s.includes("var to=-1") ? player : { state: "none" }));
  mini.ui = { ...originalUi, openView };
  root = document.createElement("div"); document.body.append(root);
  await show(tab("a"));
});
afterEach(async () => { await act(async () => render(null, root)); document.body.innerHTML = ""; mini.ui = originalUi; settings.value = { ...settings.value, labsMoments: false }; });

it("keeps the time with what is said there, and the person's own words, on this device", async () => {
  await act(async () => { expect(await keep("a")).toBe(true); }); await settle();
  expect(times()).toEqual(["1:13"]); expect(document.querySelector(".vm-said")?.textContent).toBe("The tide turns");
  expect(document.activeElement).toBe(by("Your words for 1:13"));
  await key(await type("Your words for 1:13", " Ask Rosa "), "Enter");
  expect(document.activeElement?.textContent).toBe("Keep this moment");
  expect(Object.values(await stored())).toMatchObject([{ url: URL_, items: [{ at: 73, said: "The tide turns", note: "Ask Rosa" }] }]);
  // The same second again is the same moment; Escape leaves the words as they were.
  await press("Keep this moment"); expect(times()).toEqual(["1:13"]);
  await key(await type("Your words for 1:13", "no"), "Escape");
  expect((by("Your words for 1:13") as HTMLInputElement).value).toBe("Ask Rosa");
});
it("goes to a moment, moves it by five seconds, and gives a removed one back", async () => {
  await act(async () => { await keep("a"); }); await settle();
  await press("Go to 1:13"); expect(fx.show).toHaveBeenCalledExactlyOnceWith("a", 73);
  await key(by("Go to 1:13"), "ArrowLeft"); expect(times()).toEqual(["1:08"]);
  await press("More for 1:08"); await press("5 seconds later"); expect(times()).toEqual(["1:13"]);
  await press("More for 1:13"); await press("Remove");
  expect(times()).toEqual([]); expect(document.querySelector(".vm-gone")?.textContent).toContain("Removed 1:13"); expect(await stored()).toEqual({});
  await press("Undo"); expect(times()).toEqual(["1:13"]); expect(document.querySelector(".vm-gone")).toBeNull();
});
it("sends the list to Notes as links, and copies it", async () => {
  await act(async () => { await keep("a"); }); await settle();
  await press("Save to Notes");
  expect(openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ app: "dev.mini.notes", view: "capture", params: expect.objectContaining({ capture: expect.objectContaining({ url: URL_, title: "Harbour", quoted: true, selection: `- [1:13](${URL_}#t=73) The tide turns` }) }) }));
  await press("Copy all moments"); expect(fx.copy).toHaveBeenCalledWith({ text: `- [1:13](${URL_}#t=73) The tide turns`, html: `<ul><li><a href="${URL_}#t=73">1:13</a> The tide turns</li></ul>` });
});
it("keeps a private tab's in memory only, hands them to no app, and drops them with the tab", async () => {
  await show(tab("p", { private: true }));
  await act(async () => { await keep("p"); }); await settle();
  expect(times()).toEqual(["1:13"]); expect(names()).not.toContain("Save to Notes"); expect(document.querySelector(".vm-private")?.textContent).toContain("private");
  expect(await mini.kv.get(KV.moments)).toBeFalsy();
  await show(tab("a")); await show(tab("p", { private: true })); await settle();
  expect(momentsOf(tab("p", { private: true }))).toEqual([]);
});
it("says why there is nothing to keep, and never asks an agent's tab", async () => {
  const no = async (p: typeof player) => { player = p; await act(async () => { expect(await keep("a")).toBe(false); }); return fx.toast.mock.lastCall?.[0]; };
  expect(await no({ found: false })).toBe(SAY.none); expect(await no({ found: true, at: 5, live: true })).toBe(SAY.live); expect(await no(null)).toBe(SAY.unread);
  expect(momentsRail.value).toBeNull(); expect(await stored()).toEqual({});
  await show(tab("g", { agent: true })); fx.evalIn.mockClear();
  expect(await keep("g")).toBe(false); expect(fx.evalIn).not.toHaveBeenCalled();
  audible.value = new Set(["a", "g"]);
  expect([offersMoments(tab("a")), offersMoments(tab("g", { agent: true })), offersMoments(tab("quiet")), offersMoments(tab("a", { url: "mini://history" }))]).toEqual([true, false, false, false]);
  settings.value = { ...settings.value, labsMoments: false }; expect(offersMoments(tab("a"))).toBe(false); expect(await keep("a")).toBe(false);
  audible.value = new Set();
});
it("goes with the site's data", async () => {
  await act(async () => { await keep("a"); });
  await forgetMoments({ origins: ["https://other.example"] }); expect(Object.keys(await stored())).toEqual([momentPageKey(URL_)]);
  // "Forget this site" in Site information takes them too.
  const clear = vi.spyOn(wv, "clearData").mockResolvedValue(undefined as never);
  await act(async () => { expect((await forgetSite(tab("a"))).ok).toBe(true); }); clear.mockRestore(); expect(await stored()).toEqual({}); expect(times()).toEqual([]);
});
