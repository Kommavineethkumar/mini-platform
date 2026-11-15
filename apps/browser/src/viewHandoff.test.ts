import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
const tabs = signal<any>({ tabs: [{ id: "a", url: "https://a.example/" }] });
const owners = signal<any>({}), pages = signal<any>({});
const activate = vi.fn(), openTab = vi.fn(), takePage = vi.fn(), openBrowserView = vi.fn();
vi.mock("./pages", () => ({ owners, pages, takePageCommitted: takePage }));
vi.mock("./state", () => ({ tabs, refreshTabs: async () => {} }));
vi.mock("./tabActions", () => ({ activate, openTab }));
let currentInstance = "main";
vi.mock("./mini", () => ({ openBrowserView, viewInstance: () => currentInstance }));
const { handleViewParams, setHandoffKvForTests } = await import("./viewHandoff");
const { recordKey } = await import("./handoffClaim");
import type { Transition } from "./handoffClaim";
/** App KV for the move transaction: the owners map is the test's `owners`, records live here. */
const records = new Map<string, unknown>();
let kvDown = false;
setHandoffKvForTests({
  async get(k) { if (kvDown) throw new Error("storage offline"); return k === "browser.owners" ? structuredClone(owners.value) : structuredClone(records.get(k)); },
  async compareExchange(k, expected, replacement) {
    if (kvDown) throw new Error("storage offline");
    if (JSON.stringify(records.get(k)) !== JSON.stringify(expected)) return false;
    if (replacement === undefined) records.delete(k); else records.set(k, structuredClone(replacement));
    return true;
  },
});
beforeEach(() => { vi.clearAllMocks(); owners.value = {}; pages.value = {}; currentInstance = "main"; records.clear(); kvDown = false; });
it.each([{ tabId: "a", moveTab: true }, { tabId: "a", adoptFrom: "other" }])("adopts a warm handoff %j", async (params) => {
  await handleViewParams(params); expect(activate).toHaveBeenCalledWith("a"); expect(takePage).toHaveBeenCalledWith("a");
});
it("focuses the owning pane on a normal agent return", async () => {
  owners.value = { a: { instance: "other", at: Date.now() } };
  await handleViewParams({ tabId: "a" });
  expect(openBrowserView).toHaveBeenCalledWith({ view: "main", instance: "other", params: { tabId: "a", routedTo: "other" } });
  expect(takePage).not.toHaveBeenCalled();
});
it("focuses an existing URL or opens a new personal tab", async () => {
  await handleViewParams({ url: "https://a.example/" }); expect(activate).toHaveBeenCalledWith("a");
  await handleViewParams({ url: "https://new.example/" }); expect(openTab).toHaveBeenCalledWith("https://new.example/");
});

it("adopts when the recorded owner has expired", async () => {
  owners.value = { a: { instance: "gone", at: Date.now() - 9000 } };
  await handleViewParams({ tabId: "a" });
  expect(takePage).toHaveBeenCalledWith("a"); expect(openBrowserView).not.toHaveBeenCalled();
});

it("takes the tab after the shell falls back from a missing target, without re-routing forever", async () => {
  owners.value = { a: { instance: "gone", at: Date.now() } };
  await handleViewParams({ tabId: "a", routedTo: "gone", routedFallback: true });
  expect(takePage).toHaveBeenCalledWith("a"); expect(openBrowserView).not.toHaveBeenCalled();
});

it("does not steal a live pop-out window's tab if routed params reach another pane without fallback", async () => {
  owners.value = { a: { instance: "pop_win_2", at: Date.now() } };
  await handleViewParams({ tabId: "a", routedTo: "pop_win_2" });
  expect(takePage).not.toHaveBeenCalled(); expect(openBrowserView).not.toHaveBeenCalled();
});

it("a resumed document does not replay a move: a tab another live view owns stays there", async () => {
  currentInstance = "pop_win_2";
  owners.value = { a: { instance: "main", at: Date.now() } };
  await handleViewParams({ tabId: "a", moveTab: true, adoptFrom: "main" }, { resume: true });
  expect(takePage).not.toHaveBeenCalled(); expect(activate).not.toHaveBeenCalled(); expect(openBrowserView).not.toHaveBeenCalled();
  await handleViewParams({ tabId: "a", moveTab: true, adoptFrom: "main" });
  expect(takePage).toHaveBeenCalledWith("a"); // the same params as a fresh handoff do move it
});

it("a resumed document re-shows a tab it owns or nobody owns, and opens no URL again", async () => {
  currentInstance = "pop_win_2";
  owners.value = { a: { instance: "pop_win_2", at: Date.now() } };
  await handleViewParams({ tabId: "a", moveTab: true }, { resume: true });
  expect(activate).toHaveBeenCalledWith("a"); expect(takePage).toHaveBeenCalledWith("a");
  vi.clearAllMocks(); owners.value = {}; pages.value = { a: { wvId: "w1" } };
  await handleViewParams({ tabId: "a", routedTo: "pop_win_2" }, { resume: true });
  expect(activate).toHaveBeenCalledWith("a"); expect(takePage).not.toHaveBeenCalled();
  await handleViewParams({ url: "https://new.example/" }, { resume: true });
  expect(openTab).not.toHaveBeenCalled();
});

it("runs overlapping hand-offs one at a time, in arrival order, and a failed one does not block the next", async () => {
  tabs.value = { tabs: [{ id: "a", url: "https://a.example/" }, { id: "b", url: "https://b.example/" }] };
  const log: string[] = [];
  let releaseA!: () => void;
  takePage.mockImplementationOnce((id: string) => new Promise<void>((r) => { log.push(`start ${id}`); releaseA = () => { log.push(`end ${id}`); r(); }; }));
  takePage.mockImplementationOnce(async (id: string) => { log.push(`start ${id}`); throw new Error("engine down"); });
  takePage.mockImplementation(async (id: string) => { log.push(`take ${id}`); });
  // The init params (a resume) and two quick moves arrive together, as when a pop-out drains its queue after init.
  const init = handleViewParams({ tabId: "a" }, { resume: true });
  const moveB = handleViewParams({ tabId: "b", moveTab: true });
  const moveA = handleViewParams({ tabId: "a", moveTab: true });
  await new Promise((r) => setTimeout(r, 0));
  expect(log).toEqual(["start a"]); // the second waits for the first to finish
  releaseA();
  await init;
  await expect(moveB).rejects.toThrow("engine down");
  await moveA;
  expect(log).toEqual(["start a", "end a", "start b", "take a"]);
  expect(activate.mock.calls.map((c) => c[0])).toEqual(["a", "b", "a"]);
  takePage.mockReset();
  tabs.value = { tabs: [{ id: "a", url: "https://a.example/" }] };
});

describe("moves with a hand-off id (pop-out windows)", () => {
  const ME = "pop_win_2";
  const move = { tabId: "a", moveTab: true, adoptFrom: "main" };
  beforeEach(() => {
    currentInstance = ME;
    owners.value = { a: { instance: "main", at: Date.now() } };
    // The page layer's take: place the page, then commit the record's transaction (pages.ts does both).
    takePage.mockImplementation(async (id: string, o?: { txn?: Transition }) => {
      owners.value = { ...owners.value, [id]: { instance: ME, at: Date.now() } };
      if (o?.txn && !(await o.txn.commit())) { owners.value = { ...owners.value, [id]: { instance: "main", at: Date.now() } }; throw new Error("fenced"); }
    });
  });
  afterEach(() => { takePage.mockReset(); });

  it("records the id only once the move committed, so a redelivery after the tab went back is not applied again", async () => {
    await handleViewParams(move, { id: "h7" });
    expect(takePage).toHaveBeenCalledTimes(1);
    expect(records.get(recordKey("a"))).toEqual({ v: 2, epoch: 2, holder: ME, applied: ["h7"] });
    owners.value = { a: { instance: "main", at: Date.now() } }; // moved back to the main window since
    await handleViewParams(move, { id: "h7", redelivered: true }); // the view's own ledger was lost (no app KV here)
    expect(takePage).toHaveBeenCalledTimes(1);
  });

  it("a move whose page could not be created rejects, is not recorded, and applies on a later delivery", async () => {
    takePage.mockImplementationOnce(async () => { throw new Error("The page could not be created."); });
    await expect(handleViewParams(move, { id: "h8" })).rejects.toThrow("The page could not be created.");
    expect(records.get(recordKey("a"))).toEqual({ v: 2, epoch: 2, applied: [] }); // aborted: no holder change, nothing recorded
    expect(owners.value.a.instance).toBe("main");
    await handleViewParams(move, { id: "h8", redelivered: true });
    expect(owners.value.a.instance).toBe(ME);
    expect(records.get(recordKey("a"))).toMatchObject({ v: 2, holder: ME, applied: ["h8"] });
  });

  it("waits for another view's live lease, then leaves a tab that view took", async () => {
    records.set(recordKey("a"), { v: 1, applied: [], pending: { id: "hOther", by: "pop_win_9", until: Date.now() + 60_000 } });
    const p = handleViewParams(move, { id: "h9" });
    await new Promise((r) => setTimeout(r, 30));
    expect(takePage).not.toHaveBeenCalled();
    owners.value = { a: { instance: "pop_win_9", at: Date.now() } };
    records.set(recordKey("a"), { v: 1, applied: ["hOther"] });
    await p;
    expect(takePage).not.toHaveBeenCalled();
    expect(owners.value.a.instance).toBe("pop_win_9");
  });

  it("a move preempted while it ran (another view's explicit take) is fenced: it rejects, is not recorded, and its redelivery is superseded", async () => {
    takePage.mockImplementationOnce(async (id: string, o?: { txn?: Transition }) => {
      // Mid-move, the person takes the tab in another view: only the record decides (a fresh transaction, committed).
      const rec = records.get(recordKey(id)) as any;
      records.set(recordKey(id), { v: 2, epoch: rec.epoch + 2, holder: "pop_win_9", applied: rec.applied });
      owners.value = { ...owners.value, [id]: { instance: "pop_win_9", at: Date.now() } };
      if (o?.txn && !(await o.txn.commit())) throw new Error("fenced");
    });
    await expect(handleViewParams(move, { id: "h11" })).rejects.toThrow("fenced");
    expect(records.get(recordKey("a"))).toMatchObject({ holder: "pop_win_9", applied: [] });
    await handleViewParams(move, { id: "h11", redelivered: true });
    expect(takePage).toHaveBeenCalledTimes(1); // superseded: the tab stays where the person put it
    expect(records.get(recordKey("a"))).toMatchObject({ holder: "pop_win_9" });
  });

  it("storage loss fails closed: nothing moves and the hand-off is reported failed (the next document retries)", async () => {
    kvDown = true;
    await expect(handleViewParams(move, { id: "h10" })).rejects.toThrow("storage offline");
    expect(takePage).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
  });
});
