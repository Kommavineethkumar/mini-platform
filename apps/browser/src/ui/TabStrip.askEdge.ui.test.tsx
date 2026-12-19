// @vitest-environment happy-dom
// Labs, Ask from where it asked, round forty-eight: a pointer at the edge of the Browser's own tab strip for an asking chip
// scrolled out of view, from the real queue and the real switch (askPulse.ts, live.ts). The strip's layout is faked (happy-dom
// lays nothing out): the strip is 300 px wide and each chip 200 px, moved by the strip's scroll. A press only scrolls and moves
// focus: it never activates the tab, and the request stays queued for its card.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import type { Tab } from "../core/types";
import type { Prompt } from "../core/prompts";

vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true,
  iframeRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }), refreshRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }),
  hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    app: { id: "dev.mini.browser" }, handle: () => {}, on: () => () => {}, cap: vi.fn(async () => ({})), vault: { list: async () => [] },
    kv: { get: async () => undefined, set: async () => {}, delete: async () => {}, list: async () => [] }, ui: { toast: vi.fn(), openView: vi.fn() },
  },
}));
vi.mock("../webview", () => ({ wv: {} }));
vi.mock("../pages", () => ({ audible: signal(new Set()), tabMuteStatus: signal({}), owners: signal({}), setTabMuted: vi.fn(), retryTabMute: vi.fn(), engineOfTab: () => undefined }));
vi.mock("../sidebar", () => ({ handleSidebarCommand: vi.fn(async () => {}) }));
vi.mock("../tabDrag", () => ({ allowTabDrop: vi.fn(), dropTab: vi.fn(), endTabDrag: vi.fn(), startTabDrag: vi.fn() }));
vi.mock("../engines/registry", () => ({ engines: signal([]), menuCtx: vi.fn() }));
const activate = vi.fn(async () => {});
vi.mock("../tabActions", () => ({ activate, closeTab: vi.fn(), newTab: vi.fn() }));

const S = await import("../state");
const Live = await import("../live");
const { TabStrip, VIRTUAL_TAB_THRESHOLD } = await import("./TabStrip");

const STRIP_W = 300, CHIP_W = 200;
const ids = ["a", "b", "c", "d", "e"];
let root: HTMLDivElement;
let scroll = 0;
const realRect = HTMLElement.prototype.getBoundingClientRect;
const box = (left: number, width: number) => ({ left, right: left + width, x: left, width, top: 0, bottom: 24, y: 0, height: 24, toJSON: () => ({}) }) as DOMRect;

const tab = (id: string, extra: Record<string, unknown> = {}) => ({ id, url: `https://${id}.news.example/watch`, title: id.toUpperCase(), private: false, agent: false, lastActive: 1, ...extra });
const ask = (tabId: string, extra: Record<string, unknown> = {}) => ({ kind: "permission", requestId: `r-${tabId}`, wvId: "w1", tabId, at: Date.now(), origin: `https://${tabId}.news.example`, permission: "camera", ...extra });
const strip = () => root.querySelector(".br-strip") as HTMLElement;
const edge = (side: "left" | "right") => root.querySelector<HTMLElement>(`[data-ask-edge="${side}"] button`);
const chip = (id: string) => root.querySelector(`[data-tab-id="${id}"]`) as HTMLElement;
const show = async () => { await act(async () => render(h(TabStrip, {}), root)); };
const scrollTo = async (x: number) => { scroll = x; await act(async () => { strip().dispatchEvent(new Event("scroll")); }); };
const setOn = (on: boolean) => { S.settings.value = { ...S.settings.value, labsAskWhere: on }; };

beforeEach(() => {
  scroll = 0;
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.classList.contains("br-strip")) return box(0, STRIP_W);
    const id = this.dataset.tabId;
    if (id) return box(ids.indexOf(id) * CHIP_W - scroll, CHIP_W);
    return box(0, 0);
  };
  root = document.createElement("div"); document.body.append(root);
  setOn(true);
  S.tabs.value = { tabs: ids.map((id) => tab(id, id === "e" ? { private: true } : {})) as Tab[], groups: [], activeId: "a", rev: 0 };
  Live.prompts.value = [];
  activate.mockClear();
});
afterEach(() => {
  render(null, root); root.remove(); Live.prompts.value = []; setOn(false);
  HTMLElement.prototype.getBoundingClientRect = realRect;
});

describe("a pointer to an asking chip scrolled out of the strip", () => {
  it("shows at the edge the chip is hidden past, naming it", async () => {
    Live.prompts.value = [ask("d")] as Prompt[];
    await show();
    expect(edge("left")).toBeNull();
    expect(edge("right")?.getAttribute("aria-label")).toBe("Show the asking tab to the right: news.example is asking to use your camera");
  });

  it("counts several on one side and names no site for a private tab", async () => {
    Live.prompts.value = [ask("d"), ask("e")] as Prompt[];
    await show();
    expect(edge("right")?.getAttribute("aria-label")).toBe("Show the nearest of 2 asking tabs to the right");
    expect(edge("right")?.textContent).toContain("2");
    Live.prompts.value = [ask("e")] as Prompt[];
    await act(async () => {});
    expect(edge("right")?.getAttribute("aria-label")).toBe("Show the asking tab to the right: Asking to use your camera");
  });

  it("follows the strip's scroll, and none for a chip in view", async () => {
    Live.prompts.value = [ask("b")] as Prompt[];
    await show();
    expect(edge("right")).toBeTruthy(); // b runs 200 to 400, past the 300 px strip
    await scrollTo(150);
    expect(edge("right")).toBeNull();
    expect(edge("left")).toBeNull();
    await scrollTo(500);
    expect(edge("left")?.getAttribute("aria-label")).toContain("news.example is asking");
  });

  it("never for the tab in front, nor for an agent's tab it has not handed over", async () => {
    S.tabs.value = { ...S.tabs.value, activeId: "d", tabs: S.tabs.value.tabs.map((t) => (t.id === "c" ? { ...t, agent: true } : t)) };
    Live.prompts.value = [ask("d"), ask("c", { agent: true })] as Prompt[];
    await show();
    expect(edge("right")).toBeNull();
  });

  it("a press scrolls the chip into view and focuses it, and answers nothing", async () => {
    Live.prompts.value = [ask("d")] as Prompt[];
    await show();
    const by = vi.fn((o: ScrollToOptions) => { scroll += o.left ?? 0; });
    strip().scrollBy = by as unknown as HTMLElement["scrollBy"];
    await act(async () => { edge("right")?.click(); });
    expect(by).toHaveBeenCalledTimes(1);
    expect(by.mock.calls[0]?.[0].left).toBe(4 * CHIP_W - STRIP_W + 32);
    expect(document.activeElement).toBe(chip("d"));
    expect(activate).not.toHaveBeenCalled();
    expect(Live.prompts.value).toHaveLength(1);
    await act(async () => { strip().dispatchEvent(new Event("scroll")); });
    expect(edge("right")).toBeNull();
  });

  it("shows the asking edge for a background tab outside the virtual chip window", async () => {
    const virtualIds = Array.from({ length: VIRTUAL_TAB_THRESHOLD + 4 }, (_, index) => `virtual-${index}`);
    const targetIndex = virtualIds.length - 5;
    const targetId = `virtual-${targetIndex}`;
    const currentId = "virtual-0";
    const virtualWidth = 160;
    const record = ask(targetId, { origin: "https://calendar.example", permission: "notifications" }) as Prompt;
    const expectedLine = "calendar.example is asking to show notifications";
    S.tabs.value = { tabs: virtualIds.map(id => tab(id)) as Tab[], groups: [], activeId: currentId, rev: 0 };
    Live.prompts.value = [record];

    const fixtureRect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const id = this.dataset.tabId;
      const index = id ? virtualIds.indexOf(id) : -1;
      return index < 0 ? fixtureRect.call(this) : box(index * virtualWidth - scroll, virtualWidth);
    };
    await show();
    expect(root.querySelectorAll("[data-tab-id]").length).toBeLessThan(virtualIds.length);
    expect(edge("left")).toBeNull();
    const beforeScroll = edge("right")?.getAttribute("aria-label");

    // The same inert record becomes a normal, visible chip pulse after a local scroll. No permission control is mounted or pressed.
    const scroller = strip();
    Object.defineProperty(scroller, "clientWidth", { configurable: true, value: STRIP_W });
    await act(async () => {
      scroll = targetIndex * virtualWidth - 24;
      scroller.scrollLeft = scroll;
      scroller.dispatchEvent(new Event("scroll"));
    });
    expect(chip(targetId)?.querySelector("[data-asking]")?.getAttribute("aria-label")).toBe(expectedLine);
    expect(edge("right")).toBeNull();
    expect(edge("left")).toBeNull();
    expect(S.tabs.peek().activeId).toBe(currentId);
    expect(Live.prompts.peek()).toEqual([record]);
    expect(activate).not.toHaveBeenCalled();
    expect(beforeScroll).toBe(`Show the asking tab to the right: ${expectedLine}`);
  });

  it("reveals and focuses an asking virtual chip without activating it", async () => {
    const virtualIds = Array.from({ length: VIRTUAL_TAB_THRESHOLD + 4 }, (_, i) => `reveal-${i}`);
    const index = virtualIds.length - 5;
    const id = `reveal-${index}`;
    const current = "reveal-0";
    const width = 160;
    S.tabs.value = { tabs: virtualIds.map((key, i) => tab(key, { openedAt: i + 1 })) as Tab[], groups: [], activeId: current, rev: 0 };
    const record = ask(id, { origin: "https://calendar.example", permission: "notifications" }) as Prompt;
    Live.prompts.value = [record];
    const priorGrants = Live.sitePerms.peek();
    const { mini } = await import("../mini");
    const api = vi.mocked(mini.cap);
    const open = vi.mocked(mini.ui.openView);
    api.mockClear();
    open.mockClear();

    const rect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const at = this.dataset.tabId ? virtualIds.indexOf(this.dataset.tabId) : -1;
      return at < 0 ? rect.call(this) : box(at * width - scroll, width);
    };
    await show();
    expect(chip(id)).toBeNull();
    const scroller = strip();
    Object.defineProperty(scroller, "clientWidth", { configurable: true, value: STRIP_W });
    const by = vi.fn((options: ScrollToOptions) => {
      scroll += options.left ?? 0;
      scroller.scrollLeft = scroll;
    });
    scroller.scrollBy = by as unknown as HTMLElement["scrollBy"];
    const pointer = edge("right");
    if (!pointer) throw new Error("Expected the local reveal pointer");
    pointer.focus();
    await act(() => pointer.click());

    expect(by).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ left: (index + 1) * width - STRIP_W + 32 }));
    expect(document.activeElement).toBe(chip(id));
    expect(root.querySelectorAll("[data-tab-id]").length).toBeLessThan(virtualIds.length);
    expect(S.tabs.peek().activeId).toBe(current);
    expect(Live.prompts.peek()).toEqual([record]);
    expect(Live.sitePerms.peek()).toBe(priorGrants);
    expect(activate).not.toHaveBeenCalled();
    expect(api).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();

    // Complete the ordinary local scroll event; the chip is already safe to focus and nothing else is activated.
    await act(() => { scroller.dispatchEvent(new Event("scroll")); });
    expect(edge("right")).toBeNull();
    expect(document.activeElement).toBe(chip(id));
  });

  it("goes with the request and with the switch off", async () => {
    Live.prompts.value = [ask("d")] as Prompt[];
    await show();
    expect(edge("right")).toBeTruthy();
    await act(async () => { setOn(false); });
    expect(edge("right")).toBeNull();
    await act(async () => { setOn(true); });
    expect(edge("right")).toBeTruthy();
    await act(async () => { Live.prompts.value = []; });
    expect(edge("right")).toBeNull();
  });
});
