// Passive recently-closed metadata through a fictional local transport. No tab is opened or closed.
import { beforeEach, expect, it, vi } from "vitest";
import type { ClosedTab } from "./core/closed";
const context = { account: "a", workspace: "w1" };
const get = vi.fn(async (_key: string): Promise<unknown> => []);
const set = vi.fn(async () => {});
const wv = { onEvent: () => () => {}, create: vi.fn(), close: vi.fn(), navigate: vi.fn(), setBounds: vi.fn(), show: vi.fn(), hide: vi.fn(), zoom: vi.fn(), eval: vi.fn(), capture: vi.fn() };
vi.mock("./webview", () => ({ wv }));
// This passive test needs only the real ring decoder/queue. Fence every unrelated action dependency,
// so importing tabActions cannot accidentally start a page lifecycle or background host listener.
vi.mock("./pages", () => ({
  closePage: wv.close, hidePageNow: wv.hide, navigate: wv.navigate, preconnectUrl: vi.fn(),
  restoreScrollOnLoad: vi.fn(), scrollOf: vi.fn(), sleepTab: vi.fn(), owners: { peek: () => ({}) }, waitingScroll: { value: {} },
}));
vi.mock("./state", () => ({
  tabs: { peek: () => ({ tabs: [], groups: [], activeId: null }) }, allHistory: { peek: () => [] }, bookmarks: { peek: () => ({ items: [], folders: [] }) },
  dispatch: vi.fn(), homeUrl: () => "mini://newtab", noteSnoozed: vi.fn(), refreshTabs: vi.fn(), uid: () => "t_fixture",
}));
vi.mock("./projectTabs", () => ({ projectTabIds: { peek: () => null }, rememberProjectTabs: vi.fn() }));
vi.mock("./profileState", () => ({ newTabIdentity: { value: null } }));
vi.mock("./clipboard", () => ({ copyText: vi.fn() }));
vi.mock("./lookAgain", () => ({ readBeforeClose: vi.fn() }));
vi.mock("./closeTiming", () => ({ startCloseTimer: vi.fn() }));
vi.mock("./snoozeRuns", () => ({ ensureWakeSchedule: vi.fn() }));
vi.mock("./windowMemory", () => ({ dropWindowRecords: vi.fn(), listWindowRecords: vi.fn(), putWindowRecordBack: vi.fn(), takeWindowRecord: vi.fn() }));
vi.mock("./handoffClaim", () => ({ storedOwners: vi.fn() }));
vi.mock("./shell", () => ({ occlude: vi.fn() }));
vi.mock("./mini", () => ({
  openBrowserView: vi.fn(), standalone: false, isVisible: () => true, iframeRect: async () => null, refreshRect: async () => null,
  hostRole: async () => "server", viewId: () => "main", viewInstance: () => "i1", viewParams: () => ({}), ready: async () => ({}),
  mini: { context, app: { id: "dev.mini.browser" }, on: () => () => {}, handle: () => {}, kv: { get, set, list: async () => [], delete: vi.fn() },
    ui: { toast: vi.fn(), toastError: vi.fn(), openView: vi.fn() }, cap: vi.fn(async () => ({})) },
}));
const M = await import("./tabActions");
const row = (title: string): ClosedTab => ({ url: "https://fictional.invalid/", title, closedAt: 1 });
beforeEach(() => {
  context.workspace = "w1"; get.mockReset().mockResolvedValue([]); set.mockClear();
  M.closedList.value = []; M.closedCount.value = 0;
});
const turn = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

it("does not publish or dispatch queued history reads after their workspace retires", async () => {
  let finish!: (value: unknown) => void;
  get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const old = M.loadClosed(); await turn();
  expect(get).toHaveBeenCalledTimes(1);
  const queued = M.loadClosed();
  context.workspace = "w2";
  finish([row("retired")]); await Promise.all([old, queued]);
  expect(get).toHaveBeenCalledTimes(1);
  expect(M.closedList.peek()).toEqual([]);
  expect(M.closedCount.peek()).toBe(0);
  expect(set).not.toHaveBeenCalled();
});

it("distinguishes an earlier A visit from A after an intervening workspace read", async () => {
  let finish!: (value: unknown) => void, fresh!: (value: unknown) => void;
  get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
    .mockImplementationOnce(() => new Promise(resolve => { fresh = resolve; }));
  const old = M.loadClosed(); await turn();
  context.workspace = "w2"; const away = M.loadClosed();
  context.workspace = "w1"; const back = M.loadClosed();
  finish([row("retired")]);
  await vi.waitFor(() => expect(fresh).toBeTypeOf("function"));
  const between = [...M.closedList.peek()];
  // On stock, the second read belongs to B and A's third read follows after it; resolve both without hanging either version.
  get.mockResolvedValue([row("current")]);
  fresh?.([row("current")]);
  await Promise.all([old, away, back]);
  expect(between).toEqual([]);
  expect(M.closedList.peek().map(x => x.title)).toEqual(["current"]);
  expect(M.closedCount.peek()).toBe(1);
  expect(wv.create).not.toHaveBeenCalled();
  expect(wv.close).not.toHaveBeenCalled();
  expect(wv.navigate).not.toHaveBeenCalled();
});
