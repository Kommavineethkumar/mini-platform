// Closing the tab in front: the next tab is shown at once, and the close finishes after the slow scroll read.
import { beforeEach, expect, it, vi } from "vitest";

const gate = vi.hoisted(() => ({ release: null as null | (() => void), order: [] as string[] }));
const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock("./mini", () => ({
  standalone: false, isVisible: () => true,
  iframeRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }), refreshRect: async () => ({ x: 0, y: 0, w: 900, h: 700 }),
  hostRole: async () => null, viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}),
  ready: async () => ({ view: { id: "main", instance: "i1", slot: "pane" }, settings: {} }),
  mini: {
    handle: () => {}, on: () => () => {},
    kv: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, JSON.parse(JSON.stringify(v))); }, delete: async (k: string) => { store.delete(k); }, list: async () => [] },
    ui: { toast: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})),
  },
}));
vi.mock("./pages", async (orig) => ({
  ...(await orig<typeof import("./pages")>()),
  hidePageNow: () => {},
  scrollOf: () => new Promise<number>((r) => { gate.order.push("read"); gate.release = () => r(120); }),
  closePage: async (id: string) => { gate.order.push(`page-close:${id}`); },
}));

import { dispatch, tabs } from "./state";
import { closePrivateTabs, closeTab, closedList, showAnotherTab } from "./tabActions";
import { owners } from "./pages";
import { CLOSE_MEASURE } from "./closeTiming";

const open = (id: string, now: number, extra: Record<string, unknown> = {}) =>
  dispatch({ type: "open", id, url: `https://${id}.example/`, now, ...extra } as Parameters<typeof dispatch>[0]);
const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(async () => {
  gate.release = null; gate.order = []; store.clear();
  tabs.value = { tabs: [], groups: [], activeId: null, rev: 0 };
  closedList.value = [];
  performance.clearMeasures(CLOSE_MEASURE);
});

it("shows the next tab before the scroll read finishes", async () => {
  await open("a", 1000); await open("b", 2000);
  expect(tabs.peek().activeId).toBe("b");
  const closing = closeTab("b");
  await vi.waitFor(() => expect(tabs.peek().activeId).toBe("a"));
  expect(gate.release).toBeTypeOf("function");
  expect(tabs.peek().tabs.map((t) => t.id)).toContain("b"); // still waiting for the read
  expect(gate.order).not.toContain("page-close:b");
  gate.release?.();
  expect(await closing).toBe(true);
  expect(tabs.peek().tabs.map((t) => t.id)).toEqual(["a"]);
  expect(tabs.peek().activeId).toBe("a");
  expect(gate.order).toEqual(["read", "page-close:b"]);
  expect(closedList.value[0]?.tabId).toBe("b");
});

it("keeps the choice when the person switches again during the read", async () => {
  await open("a", 1000); await open("b", 2000); await open("c", 3000);
  const closing = closeTab("c");
  await vi.waitFor(() => expect(tabs.peek().activeId).toBe("b"));
  await dispatch({ type: "activate", id: "a", now: 4000 });
  gate.release?.();
  await closing;
  expect(tabs.peek().activeId).toBe("a");
  expect(tabs.peek().tabs.map((t) => t.id)).toEqual(["a", "b"]);
});

it("leaves a background tab's close as it was: no early change of the tab in front", async () => {
  await open("a", 1000); await open("b", 2000);
  const closing = closeTab("a");
  await tick();
  expect(tabs.peek().activeId).toBe("b");
  gate.release?.();
  await closing;
  expect(tabs.peek().tabs.map((t) => t.id)).toEqual(["b"]);
});

it("records the mini:tab-close measure when the next tab is published, not when storage answers", async () => {
  await open("a", 1000); await open("b", 2000);
  const closing = closeTab("b");
  expect(tabs.peek().activeId).toBe("a");
  expect(performance.getEntriesByName(CLOSE_MEASURE).length).toBe(1);
  gate.release?.();
  await closing;
});

it("records a mini:tab-close measure saying whether a next tab was shown", async () => {
  await open("a", 1000); await open("b", 2000);
  const closing = closeTab("b");
  await vi.waitFor(() => expect(tabs.peek().activeId).toBe("a"));
  await vi.waitFor(() => expect(performance.getEntriesByName(CLOSE_MEASURE).length).toBe(1));
  expect((performance.getEntriesByName(CLOSE_MEASURE)[0] as PerformanceMeasure).detail).toEqual({ next: "activated" });
  gate.release?.();
  await closing;
  await open("solo-a", 5000);
  tabs.value = { ...tabs.peek(), tabs: tabs.peek().tabs.filter((t) => t.id === "solo-a"), activeId: "solo-a" };
  const last = closeTab("solo-a");
  await tick(); gate.release?.(); await last;
  await vi.waitFor(() => expect((performance.getEntriesByName(CLOSE_MEASURE).at(-1) as PerformanceMeasure | undefined)?.detail).toEqual({ next: "none" }));
});

it("shows an ordinary tab of this window when another window closed the one in front, not its own page or a private one", async () => {
  await open("mine", 1000); await open("theirs", 3000); await open("secret", 4000, { private: true });
  owners.value = { theirs: { instance: "i2", at: Date.now() } };
  try {
    tabs.value = { ...tabs.peek(), activeId: null };
    await showAnotherTab();
    expect(tabs.peek().activeId).toBe("mine");
    // Nothing of this window is left: a start page, not the card that says the page is open elsewhere.
    tabs.value = { ...tabs.peek(), tabs: tabs.peek().tabs.filter((t) => t.id !== "mine"), activeId: null };
    store.clear();
    await showAnotherTab();
    expect(tabs.peek().tabs.find((t) => t.id === tabs.peek().activeId)).toMatchObject({ url: "mini://newtab", private: false });
  } finally { owners.value = {}; }
});

it("goes from the last private tab to a page of this window when all private tabs are closed", async () => {
  await open("mine", 1000); await open("theirs", 3000); await open("secret", 4000, { private: true });
  owners.value = { theirs: { instance: "i2", at: Date.now() } };
  try {
    await closePrivateTabs();
    expect(tabs.peek().tabs.map((t) => t.id)).toEqual(["mine", "theirs"]);
    expect(tabs.peek().activeId).toBe("mine");
  } finally { owners.value = {}; }
});
