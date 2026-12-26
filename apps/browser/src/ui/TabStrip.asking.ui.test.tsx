// @vitest-environment happy-dom
// Labs, Ask from where it asked, round forty-six: the Browser's own tab strip carries the calm mark on a background tab whose
// permission card waits, from the real queue and the real switch (askPulse.ts, askWhere.ts, live.ts). Only the page, sidebar and
// host plumbing around the strip are stubbed. It only shows: nothing here answers a request.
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
vi.mock("../pages", () => ({ pages: signal({}), audible: signal(new Set()), tabMuteStatus: signal({}), owners: signal({}), setTabMuted: vi.fn(), retryTabMute: vi.fn(), engineOfTab: () => undefined }));
vi.mock("../sidebar", () => ({ handleSidebarCommand: vi.fn(async () => {}) }));
vi.mock("../tabDrag", () => ({ allowTabDrop: vi.fn(), dropTab: vi.fn(), endTabDrag: vi.fn(), startTabDrag: vi.fn() }));
vi.mock("../engines/registry", () => ({ engines: signal([]), menuCtx: vi.fn() }));
const activate = vi.fn(async () => {});
vi.mock("../tabActions", () => ({ activate, closeTab: vi.fn(), newTab: vi.fn() }));

const S = await import("../state");
const Live = await import("../live");
const { TabStrip } = await import("./TabStrip");

let root: HTMLDivElement;
const tab = (id: string, extra: Record<string, unknown> = {}) => ({ id, url: `https://${id}.news.example/watch`, title: id.toUpperCase(), private: false, agent: false, lastActive: 1, ...extra });
const ask = (tabId: string, extra: Record<string, unknown> = {}) => ({ kind: "permission", requestId: `r-${tabId}`, wvId: "w1", tabId, at: Date.now(), origin: `https://${tabId}.news.example`, permission: "camera", ...extra });
const chip = (id: string) => [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) => el.textContent?.includes(id.toUpperCase()));
const markOf = (id: string) => chip(id)?.querySelector<HTMLElement>("[data-asking]") ?? null;
const show = async () => { await act(async () => render(h(TabStrip, {}), root)); };
const setOn = (on: boolean) => { S.settings.value = { ...S.settings.value, labsAskWhere: on }; };

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  setOn(true);
  S.tabs.value = { tabs: [tab("a"), tab("b"), tab("c", { private: true })] as Tab[], groups: [], activeId: "a", rev: 0 };
  Live.prompts.value = [];
  activate.mockClear();
});
afterEach(() => { render(null, root); root.remove(); Live.prompts.value = []; setOn(false); });

describe("the tab strip shows a background tab's waiting card", () => {
  it("marks the waiting tab that is not in front, with the card's sentence", async () => {
    Live.prompts.value = [ask("b")] as Prompt[];
    await show();
    expect(markOf("b")?.getAttribute("aria-label")).toBe("news.example is asking to use your camera");
    expect(markOf("a")).toBeNull();
  });

  it("names no site for a private tab", async () => {
    Live.prompts.value = [ask("c")] as Prompt[];
    await show();
    const priv = root.querySelector<HTMLElement>(".br-chip.private [data-asking]");
    expect(priv?.getAttribute("aria-label")).toBe("Asking to use your camera");
  });

  it("not for the tab in front, nor for a request on an agent's tab it has not handed over", async () => {
    S.tabs.value = { ...S.tabs.value, tabs: [tab("a"), tab("b", { agent: true })] as Tab[] };
    Live.prompts.value = [ask("a"), ask("b", { agent: true })] as Prompt[];
    await show();
    expect(markOf("a")).toBeNull();
    expect(markOf("b")).toBeNull();
    await act(async () => { Live.prompts.value = [ask("b", { agent: true, waiting: { run: "r", label: "Book the room", since: 1 } })] as Prompt[]; });
    expect(markOf("b")?.getAttribute("aria-label")).toBe("news.example is asking to use your camera");
  });

  it("goes when the request leaves the queue, and with the switch off", async () => {
    Live.prompts.value = [ask("b")] as Prompt[];
    await show();
    expect(markOf("b")).toBeTruthy();
    await act(async () => { setOn(false); });
    expect(markOf("b")).toBeNull();
    await act(async () => { setOn(true); });
    expect(markOf("b")).toBeTruthy();
    await act(async () => { Live.prompts.value = []; });
    expect(markOf("b")).toBeNull();
  });

  it("answers nothing: the request stays queued until the person answers its card", async () => {
    Live.prompts.value = [ask("b")] as Prompt[];
    await show();
    const mark = markOf("b"); if (!mark) throw new Error("no asking mark on b");
    await act(async () => { mark.click(); });
    expect(activate).toHaveBeenCalledWith("b");
    expect(Live.prompts.value).toHaveLength(1);
  });
});
