// @vitest-environment happy-dom
// History shows "Recently closed groups" above the days: one row per group, a Reopen each, at most 5, and none in a private or Agent tab.
// (header copied from Pages.test.tsx so History renders against the same fake host)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const store = new Map<string, unknown>();
const startCall = vi.hoisted(() => vi.fn());
const context: { workspace?: string; account?: string; org?: string; project?: string } = {};
const frameContextListeners = new Set<() => void>();
vi.mock("../mini", () => ({
  standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null, hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    context,
    call: (...a: unknown[]) => startCall(...a), audience: {}, redactWidget: (data: unknown) => ({ level: "full", data, interactive: false }),
    on: (event: string, receive: () => void) => {
      if (event === "context") frameContextListeners.add(receive);
      return () => { frameContextListeners.delete(receive); };
    },
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})), request: vi.fn(async () => ({})),
  },
}));

const S = await import("../state");
const P = await import("./Pages");

const { mini } = await import("../mini");
const root = document.createElement("div");
const q = <T extends HTMLElement = HTMLElement>(sel: string) => root.querySelector<T>(sel);
const must = <T,>(v: T | undefined | null): T => { if (v == null) throw new Error("missing value"); return v; };
const grp = (n: number, count = 3) => ({ id: `g${n}`, name: `Trip ${n}`, color: "#336699", count, closedAt: new Date(2026, 11, 16, 10, n).getTime() });
const onOpen = vi.fn();
const mount = async (props: Record<string, unknown>) => { await act(() => { render(<P.HistoryPage onOpen={onOpen} {...props} />, root); }); };
const reopenButtons = () => [...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent === "Reopen");

beforeEach(() => { document.body.append(root); S.history.value = []; S.hostHistory.value = []; vi.mocked(mini.ui.toast).mockClear(); });
afterEach(() => { render(null, root); root.remove(); });

describe("Recently closed groups on History", () => {
  it("lists each group with its name, tab count and a Reopen button", async () => {
    await mount({ closedGroups: [grp(1), grp(2, 2)], onReopenGroup: async () => {} });
    const section = q("section[aria-label='Recently closed groups']");
    expect(section?.textContent).toContain("Trip 1 · 3 tabs");
    expect(section?.textContent).toContain("Trip 2 · 2 tabs");
    expect(reopenButtons().map((b) => b.getAttribute("aria-label"))).toEqual(["Reopen group Trip 1, 3 tabs", "Reopen group Trip 2, 2 tabs"]);
  });

  it("shows at most 5 rows", async () => {
    await mount({ closedGroups: [1, 2, 3, 4, 5, 6, 7].map((n) => grp(n)), onReopenGroup: async () => {} });
    expect(reopenButtons()).toHaveLength(5);
    expect(root.textContent).not.toContain("Trip 6");
  });

  it("shows nothing when no group was closed today", async () => {
    await mount({ closedGroups: [], onReopenGroup: async () => {} });
    expect(q("section[aria-label='Recently closed groups']")).toBeNull();
  });

  it("is hidden in a private tab and in an Agent tab", async () => {
    await mount({ closedGroups: [grp(1)], onReopenGroup: async () => {}, viewer: { private: true, agent: false } });
    expect(root.textContent).not.toContain("Recently closed groups");
    await mount({ closedGroups: [grp(1)], onReopenGroup: async () => {}, viewer: { private: false, agent: true } });
    expect(root.textContent).not.toContain("Recently closed groups");
  });

  it("is hidden while a search or the You/Agent filter narrows the list", async () => {
    S.history.value = [ { url: "https://agent.example/", title: "Agent page", visitedAt: Date.now(), by: "agent" }];
    await mount({ closedGroups: [grp(1)], onReopenGroup: async () => {} });
    const search = must(q<HTMLInputElement>('input[placeholder="Search history"]'));
    await act(() => { search.value = "docs"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.textContent).not.toContain("Recently closed groups");
    await act(() => { search.value = ""; search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(root.textContent).toContain("Recently closed groups");
    await act(() => { must([...root.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === "You")).click(); });
    expect(root.textContent).not.toContain("Recently closed groups");
  });

  it("pressing Reopen asks for that group once, and the row stays disabled until it is done", async () => {
    let done = () => {};
    const onReopenGroup = vi.fn(() => new Promise<void>((resolve) => { done = resolve; }));
    await mount({ closedGroups: [grp(1), grp(2)], onReopenGroup });
    await act(() => { must(reopenButtons()[1]).click(); });
    await act(() => { must(reopenButtons()[1]).click(); });
    expect(onReopenGroup).toHaveBeenCalledTimes(1);
    expect(onReopenGroup).toHaveBeenCalledWith("g2");
    expect(reopenButtons()[0]?.disabled).toBe(true);
    await act(async () => { done(); });
    expect(reopenButtons().every((b) => !b.disabled)).toBe(true);
  });

  it("two presses in the same moment reopen the group once", async () => {
    const onReopenGroup = vi.fn(async () => {});
    await mount({ closedGroups: [grp(1)], onReopenGroup });
    await act(() => { const b = must(reopenButtons()[0]); b.click(); b.click(); });
    expect(onReopenGroup).toHaveBeenCalledTimes(1);
  });

  it("asks the host to re-read the closed tabs once when the page opens", async () => {
    const onShown = vi.fn();
    await mount({ closedGroups: [], onReopenGroup: async () => {}, onShown });
    await mount({ closedGroups: [grp(1)], onReopenGroup: async () => {}, onShown });
    expect(onShown).toHaveBeenCalledTimes(1);
  });

  it("shows no list when the page is given no way to reopen", async () => {
    await mount({ closedGroups: [grp(1)] });
    expect(root.textContent).not.toContain("Recently closed groups");
  });
});
