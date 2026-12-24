// @vitest-environment happy-dom
// Presenting indicator: a tab whose page shares the screen shows the share mark where its site icon (or the private eye) goes.
// The mark is not a button and the tab keeps its title, order and keys.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import type { Tab } from "../core/types";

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
const Sh = await import("../pageSharing");
const { TabStrip } = await import("./TabStrip");

let root: HTMLDivElement;
const tab = (id: string, extra: Record<string, unknown> = {}) => ({ id, url: `https://${id}.meet.example/room`, title: id.toUpperCase(), private: false, agent: false, lastActive: 1, ...extra });
const chip = (id: string) => root.querySelector<HTMLElement>(`[role="tab"][data-tab-id="${id}"]`);
const markOf = (id: string) => chip(id)?.querySelector<HTMLElement>("[data-sharing]") ?? null;
const show = async () => { await act(async () => render(h(TabStrip, {}), root)); };

beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  S.tabs.value = { tabs: [tab("a"), tab("b"), tab("c", { private: true })] as Tab[], groups: [], activeId: "a", rev: 0 };
});
afterEach(() => { render(null, root); root.remove(); for (const id of ["w1", "w2"]) Sh.forgetPageSharing(id); });

describe("the tab strip shows which tab shares the screen", () => {
  it("shows the mark on the sharing tab only, named for a screen reader", async () => {
    await show();
    expect(markOf("b")).toBeNull();
    await act(async () => { Sh.handleSharing("w1", "b", { sharing: true }); });
    const m = markOf("b");
    expect(m?.getAttribute("aria-label")).toBe("Sharing your screen");
    expect(m?.getAttribute("role")).toBe("img");
    expect(markOf("a")).toBeNull();
    expect(chip("b")?.querySelector(".t")?.textContent).toBe("B");
  });

  it("takes the mark away when the page stops sharing", async () => {
    await show();
    await act(async () => { Sh.handleSharing("w1", "b", { sharing: true }); });
    await act(async () => { Sh.handleSharing("w1", "b", { sharing: false }); });
    expect(markOf("b")).toBeNull();
  });

  it("shows it on a private tab too, and the tab still says Private tab", async () => {
    await act(async () => { Sh.handleSharing("w2", "c", { sharing: true }); });
    await show();
    expect(markOf("c")).not.toBeNull();
    expect(chip("c")?.querySelector(".t")?.textContent).toBe("Private tab");
  });

  it("is not a button: no control carries it", async () => {
    await act(async () => { Sh.handleSharing("w1", "b", { sharing: true }); });
    await show();
    expect(markOf("b")?.closest("button")).toBeNull();
    expect(markOf("b")?.getAttribute("tabindex")).toBeNull();
  });
});
