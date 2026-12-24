import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
const tabs = signal<any>({ tabs: [{ id: "a", url: "https://a.example/" }] });
const owners = signal<any>({}), pages = signal<any>({});
const reopenClosedTab = vi.fn(async (): Promise<unknown> => ({ url: "https://back.example/" }));
const activate = vi.fn(), openTab = vi.fn(), takePage = vi.fn(), openBrowserView = vi.fn();
const control = vi.fn();
vi.mock("./pages", () => ({ control, owners, pages, takePageCommitted: takePage }));
const refreshTabs = vi.fn(async () => {});
vi.mock("./state", () => ({ tabs, refreshTabs }));
vi.mock("./tabActions", () => ({ activate, openTab, reopenClosedTab }));
let currentInstance = "main";
/** The view's ledger of applied hand-off ids: off (unreadable, as without app KV) unless a test turns it on. */
const ledger = new Map<string, unknown>();
let ledgerOn = false;
const mini = { kv: {
  async get(k: string) { if (!ledgerOn) throw new Error("no app KV"); return structuredClone(ledger.get(k)); },
  async set(k: string, v: unknown) { if (!ledgerOn) throw new Error("no app KV"); ledger.set(k, structuredClone(v)); },
} };
vi.mock("./mini", () => ({ mini, openBrowserView, viewInstance: () => currentInstance }));
/** The lazily loaded element code: counts loads, and the next load can be made to fail (a chunk that did not arrive). */
const pop = { loads: 0, failNext: false, show: vi.fn() };
vi.mock("./elementPop", () => {
  pop.loads++;
  if (pop.failNext) { pop.failNext = false; throw new Error("chunk failed"); }
  return { showElementOnly: pop.show };
});
const { handleViewParams, setHandoffKvForTests } = await import("./viewHandoff");
const { recordKey } = await import("./handoffClaim");
const { elementView } = await import("./elementView");
const siteCardsModule = await import("./siteCards");
import type { Transition } from "./handoffClaim";
import { recentPagesWidget, tabsWidget } from "./widgets";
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
it("reloads a page that is open already only when asked, as a watched page's message does", async () => {
  await handleViewParams({ url: "https://a.example/", reload: true });
  expect(control).not.toHaveBeenCalled(); // made just now: it is new already
  pages.value = { a: { wvId: "w" } };
  await handleViewParams({ url: "https://a.example/" });
  expect(control).not.toHaveBeenCalled();
  await handleViewParams({ url: "https://a.example/", reload: true });
  expect(control).toHaveBeenCalledExactlyOnceWith("a", "reload");
  owners.value = { a: { instance: "other", at: Date.now() } }; pages.value = {};
  await handleViewParams({ url: "https://a.example/", reload: true });
  expect(openBrowserView).toHaveBeenCalledWith(expect.objectContaining({ params: { tabId: "a", routedTo: "other", reload: true }, instance: "other" }));
});
it("reopens the last closed tab for the Open tabs widget, once, and says when there is none", async () => {
  const link = tabsWidget({ tabs: [], activeId: null }, 1, true).footer.open.params;
  const say = vi.fn();
  await handleViewParams({ ...link }, { say });
  expect(reopenClosedTab).toHaveBeenCalledOnce();
  expect(say).not.toHaveBeenCalled();
  await handleViewParams({ ...link }, { resume: true, say });
  expect(reopenClosedTab).toHaveBeenCalledOnce();
  reopenClosedTab.mockResolvedValueOnce(null);
  await handleViewParams({ ...link }, { say });
  expect(say).toHaveBeenCalledWith("There is no closed tab to bring back.");
  expect(openTab).not.toHaveBeenCalled();
});
it("refuses an explicit move when a refreshed tab list no longer has its id", async () => {
  const before = tabs.peek();
  const url = "https://same-address.fixture.invalid/";
  const requested = { id: "closed-tab", url };
  const decoy = { id: "same-address-neighbor", url };
  tabs.value = { tabs: [requested, decoy] };
  owners.value = { [decoy.id]: { instance: "other", at: Date.now() } };
  const beforeOwners = owners.peek();
  ledger.clear();
  ledgerOn = true;
  refreshTabs.mockImplementationOnce(async () => { tabs.value = { tabs: [decoy] }; });
  try {
    await expect(handleViewParams({
      tabId: requested.id, url, moveTab: true, reportMissingMove: true, adoptFrom: "other",
    }, { id: "closed-split" })).rejects.toThrow("That tab is no longer available to move.");
    expect(refreshTabs).toHaveBeenCalledOnce();
    expect(tabs.peek().tabs).toEqual([decoy]);
    expect(owners.peek()).toEqual(beforeOwners);
    expect(activate).not.toHaveBeenCalled();
    expect(openTab).not.toHaveBeenCalled();
    expect(takePage).not.toHaveBeenCalled();
    expect(openBrowserView).not.toHaveBeenCalled();
    expect(records.size).toBe(0);
    expect(ledger.size).toBe(0);
  } finally {
    tabs.value = before;
    ledger.clear();
    ledgerOn = false;
  }
});

it("keeps passive resume and other missing-tab transfers as no-ops", async () => {
  await expect(handleViewParams({ tabId: "absent", moveTab: true, reportMissingMove: true }, { resume: true })).resolves.toBeUndefined();
  await expect(handleViewParams({ tabId: "absent", moveTab: true, adoptFrom: "other" })).resolves.toBeUndefined();
  await expect(handleViewParams({ tabId: "absent", adoptFrom: "other" })).resolves.toBeUndefined();
  expect(activate).not.toHaveBeenCalled();
  expect(openTab).not.toHaveBeenCalled();
  expect(takePage).not.toHaveBeenCalled();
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

// Kin, round two hundred and twenty-five: the row stamped params name (the Agent chat a cited page was found by) goes on the new tab.
it("keeps the row stamped params name on the tab it opens, and nothing else", async () => {
  const kinFrom = { id: "c1", appId: "dev.mini.agent" };
  await handleViewParams({ url: "https://new.example/", kinFrom });
  expect(openTab).toHaveBeenLastCalledWith("https://new.example/", { openedBy: { appId: "dev.mini.agent", id: "c1" } });
  await handleViewParams({ url: "https://new.example/", kinFrom: "c1" }); // a bare id names nobody's row
  expect(openTab).toHaveBeenLastCalledWith("https://new.example/");
  await handleViewParams({ url: "https://new.example/", kinFrom: { id: "t1", appId: "dev.mini.browser" } }); // never its own row
  expect(openTab).toHaveBeenLastCalledWith("https://new.example/");
  await handleViewParams({ url: "https://new.example/", kinFrom, historyProfile: null });
  expect(openTab).toHaveBeenLastCalledWith("https://new.example/", { profile: null, openedBy: { appId: "dev.mini.agent", id: "c1" } });
  openTab.mockClear();
  // A tab that already shows the address is brought forward as it was; a resume opens nothing.
  await handleViewParams({ url: "https://a.example/", kinFrom });
  expect(activate).toHaveBeenCalledWith("a");
  await handleViewParams({ url: "https://new.example/", kinFrom }, { resume: true });
  expect(openTab).not.toHaveBeenCalled();
});

it.each(["open", "reuse", "resume", "explicit"] as const)("honors the snooze when processing a URL hand-off (%s)", async mode => {
  const before = tabs.peek();
  const url = "https://fixture.example/later";
  const later = { id: "later", url, snoozedUntil: Date.now() + 60_000 };
  tabs.value = { tabs: [later, ...(mode === "reuse" ? [{ id: "visible", url }] : [])] };
  try {
    await handleViewParams(mode === "explicit" ? { tabId: later.id } : { url }, { resume: mode === "resume" });
    if (mode === "explicit" || mode === "reuse") {
      expect(activate).toHaveBeenCalledExactlyOnceWith(mode === "explicit" ? later.id : "visible");
    } else expect(activate).not.toHaveBeenCalled();
    if (mode === "open") expect(openTab).toHaveBeenCalledExactlyOnceWith(url);
    else expect(openTab).not.toHaveBeenCalled();
  } finally { tabs.value = before; }
});

it("adopts when the recorded owner has expired", async () => {
  owners.value = { a: { instance: "gone", at: Date.now() - 9000 } };
  await handleViewParams({ tabId: "a" });
  expect(takePage).toHaveBeenCalledWith("a"); expect(openBrowserView).not.toHaveBeenCalled();
});

it("opens Passing paper's copy: a tab nobody holds, with no page yet, is taken by the pane its params reach", async () => {
  await handleViewParams({ tabId: "a" });
  expect(activate).toHaveBeenCalledWith("a"); expect(takePage).toHaveBeenCalledWith("a");
  expect(openBrowserView).not.toHaveBeenCalled(); expect(openTab).not.toHaveBeenCalled();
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

describe("a window opened to show one element (elementPop.ts)", () => {
  const el = { url: "https://a.example/", popElement: "#player" };
  let n = 0;
  const opened = () => {
    const id = `el${++n}`;
    tabs.value = { tabs: [...tabs.value.tabs, { id, url: el.url }] };
    owners.value = { ...owners.value, [id]: { instance: currentInstance, at: Date.now() } };
    return id;
  };
  beforeEach(() => {
    tabs.value = { tabs: [{ id: "a", url: "https://a.example/" }] };
    elementView.value = false; ledger.clear(); ledgerOn = true;
    openTab.mockImplementation(async () => opened());
  });
  afterEach(() => { ledgerOn = false; openTab.mockReset(); });

  // Runs first: the module cache would hide a load from a later test.
  it("ordinary hand-offs and params that fail the checks fetch no element code and keep the bars", async () => {
    await handleViewParams({ url: "https://a.example/" });
    await handleViewParams({ tabId: "a", moveTab: true }, { id: "m1" });
    await handleViewParams({ url: "https://b.example/", popElement: "div, script" }); // not a path the picker makes: a plain URL
    await handleViewParams({ url: "javascript:alert(1)", popElement: "#player" });
    expect(openTab).toHaveBeenCalledTimes(1); expect(openTab).toHaveBeenCalledWith("https://b.example/");
    expect(pop.loads).toBe(0); expect(elementView.value).toBe(false);
  });

  it("a load that fails opens no tab, brings the bars back, is not recorded, and a redelivery applies it", async () => {
    pop.failNext = true;
    await expect(handleViewParams(el, { id: "e1" })).rejects.toThrow(); // vitest wraps the factory's error
    expect(openTab).not.toHaveBeenCalled(); expect(elementView.value).toBe(false);
    expect(ledger.get("browser.handoffs.main")).toBeUndefined();
    await handleViewParams(el, { id: "e1", redelivered: true });
    expect(openTab).toHaveBeenCalledTimes(1); expect(pop.show).toHaveBeenCalledWith(`el${n}`, "#player");
    expect(elementView.value).toBe(true); expect(ledger.get("browser.handoffs.main")).toEqual(["e1"]);
  });

  it("first delivery: the bars stay hidden while its tab opens; the id is recorded only once the element is shown", async () => {
    let release!: () => void;
    openTab.mockImplementationOnce(() => new Promise((r) => { release = () => r(opened()); }));
    const p = handleViewParams(el, { id: "e2" });
    await vi.waitFor(() => expect(openTab).toHaveBeenCalledWith(el.url));
    expect(elementView.value).toBe(true); expect(pop.show).not.toHaveBeenCalled();
    expect(ledger.get("browser.handoffs.main")).toBeUndefined();
    release(); await p;
    expect(pop.show).toHaveBeenCalledWith(`el${n}`, "#player"); expect(ledger.get("browser.handoffs.main")).toEqual(["e2"]);
  });

  it("a redelivery arriving while the first is in flight re-shows the same tab instead of opening another", async () => {
    let release!: () => void;
    openTab.mockImplementationOnce(() => new Promise((r) => { release = () => r(opened()); }));
    const first = handleViewParams(el, { id: "e3" });
    const again = handleViewParams(el, { id: "e3", redelivered: true });
    await vi.waitFor(() => expect(openTab).toHaveBeenCalled());
    release(); await Promise.all([first, again]);
    const id = `el${n}`;
    expect(openTab).toHaveBeenCalledTimes(1); expect(activate).toHaveBeenCalledWith(id);
    expect(pop.show.mock.calls).toEqual([[id, "#player"], [id, "#player"]]);
    expect(ledger.get("browser.handoffs.main")).toEqual(["e3"]);
  });

  it("a tab that cannot be opened brings the bars back, but an element already shown keeps them hidden", async () => {
    openTab.mockRejectedValueOnce(new Error("no tab"));
    await expect(handleViewParams(el, { id: "e4" })).rejects.toThrow("no tab");
    expect(elementView.value).toBe(false); expect(ledger.get("browser.handoffs.main")).toBeUndefined();
    elementView.value = true;
    openTab.mockRejectedValueOnce(new Error("no tab"));
    await expect(handleViewParams(el, { id: "e5" })).rejects.toThrow("no tab");
    expect(elementView.value).toBe(true);
  });
});

describe("a view of its own for an address (`fresh: true`, the shell's Fork the moment)", () => {
  const url = "https://a.example/";
  beforeEach(() => { tabs.value = { tabs: [{ id: "a", url }] }; ledgerOn = false; ledger.clear(); });

  it("opens an independent start page for Open beside and never duplicates it on resume", async () => {
    owners.value = { a: { instance: "other", at: Date.now() } };
    await handleViewParams({ fresh: true });
    await handleViewParams({ fresh: true }, { resume: true });
    expect(openTab).toHaveBeenCalledExactlyOnceWith("mini://newtab");
    expect(takePage).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
    expect(openBrowserView).not.toHaveBeenCalled();
  });

  it("opens a new tab even when a tab elsewhere has that address, and never takes, focuses or routes to that tab", async () => {
    owners.value = { a: { instance: "other", at: Date.now() } };
    await handleViewParams({ url, fresh: true });
    expect(openTab).toHaveBeenCalledWith(url); expect(openTab).toHaveBeenCalledTimes(1);
    expect(activate).not.toHaveBeenCalled(); expect(takePage).not.toHaveBeenCalled(); expect(openBrowserView).not.toHaveBeenCalled();
    // Nobody holds the tab and it has no page: without `fresh` this view would take it; with it, it still opens its own.
    vi.clearAllMocks(); owners.value = {};
    await handleViewParams({ url, fresh: true });
    expect(openTab).toHaveBeenCalledWith(url); expect(activate).not.toHaveBeenCalled(); expect(takePage).not.toHaveBeenCalled();
  });

  it("without it, the same address still goes to the tab that has it", async () => {
    owners.value = { a: { instance: "other", at: Date.now() } };
    await handleViewParams({ url });
    expect(openTab).not.toHaveBeenCalled(); expect(activate).toHaveBeenCalledWith("a");
    expect(openBrowserView).toHaveBeenCalledWith({ view: "main", instance: "other", params: { tabId: "a", routedTo: "other" } });
  });

  it("a later document of the view re-shows its own tab for the address and opens nothing again", async () => {
    currentInstance = "fork_view";
    tabs.value = { tabs: [{ id: "a", url }, { id: "mine", url }] };
    owners.value = { a: { instance: "other", at: Date.now() }, mine: { instance: "fork_view", at: Date.now() } };
    await handleViewParams({ url, fresh: true }, { resume: true });
    expect(activate).toHaveBeenCalledWith("mine"); expect(takePage).toHaveBeenCalledWith("mine");
    expect(activate).not.toHaveBeenCalledWith("a"); expect(openTab).not.toHaveBeenCalled();
    // Its tab already has a page: shown, not taken again. Only another view's tab has the address: nothing happens.
    vi.clearAllMocks(); pages.value = { mine: { wvId: "w1" } };
    await handleViewParams({ url, fresh: true }, { resume: true });
    expect(activate).toHaveBeenCalledWith("mine"); expect(takePage).not.toHaveBeenCalled();
    vi.clearAllMocks(); tabs.value = { tabs: [{ id: "a", url }] };
    await handleViewParams({ url, fresh: true }, { resume: true });
    expect(activate).not.toHaveBeenCalled(); expect(takePage).not.toHaveBeenCalled(); expect(openTab).not.toHaveBeenCalled(); expect(openBrowserView).not.toHaveBeenCalled();
  });

  it.each(["only a snoozed tab", "another awake copy"] as const)(
    "keeps the snooze on Fork resume with %s", async match => {
      currentInstance = "fork_view";
      const at = Date.now();
      const snoozedUntil = at + 60_000;
      const later = { id: "later", url, snoozedUntil };
      const awake = { id: "awake", url };
      tabs.value = { tabs: match === "only a snoozed tab" ? [later] : [later, awake] };
      owners.value = { later: { instance: "fork_view", at }, awake: { instance: "fork_view", at } };

      await handleViewParams({ url, fresh: true }, { resume: true });

      expect(activate).not.toHaveBeenCalledWith("later");
      expect(takePage).not.toHaveBeenCalledWith("later");
      expect(openTab).not.toHaveBeenCalled();
      if (match === "another awake copy") {
        expect(activate).toHaveBeenCalledExactlyOnceWith("awake");
        expect(takePage).toHaveBeenCalledExactlyOnceWith("awake");
      } else {
        expect(activate).not.toHaveBeenCalled();
        expect(takePage).not.toHaveBeenCalled();
      }
    },
  );

  it("a redelivered hand-off with an id it already applied opens no second tab", async () => {
    ledgerOn = true;
    await handleViewParams({ url, fresh: true }, { id: "f1" });
    expect(openTab).toHaveBeenCalledTimes(1);
    await handleViewParams({ url, fresh: true }, { id: "f1", redelivered: true });
    expect(openTab).toHaveBeenCalledTimes(1);
    ledgerOn = false;
  });

  it("is narrow: a `tabId` still names the tab, and an address that is not a web page opens nothing", async () => {
    owners.value = {};
    await handleViewParams({ tabId: "a", url, fresh: true });
    expect(openTab).not.toHaveBeenCalled(); expect(activate).toHaveBeenCalledWith("a");
    vi.clearAllMocks();
    await handleViewParams({ url: "file:///etc/hosts", fresh: true });
    expect(openTab).not.toHaveBeenCalled(); expect(activate).not.toHaveBeenCalled();
  });
});

it.each([
  { profile: "project-fixture", available: true, expected: "project" },
  { profile: null, available: true, expected: "personal" },
  { profile: "project-fixture", available: false, expected: null },
])("reopens a recent visit in its own Browser profile ($profile, existing=$available)", async ({ profile, available, expected }) => {
  const before = tabs.peek();
  const url = "https://fixture.example/same-page";
  const copies = [{ id: "personal", url }, { id: "project", url, profile: "project-fixture" }];
  tabs.value = { tabs: available ? (profile === null ? [...copies].reverse() : copies) : [copies[0]] };
  try {
    await handleViewParams({ url, historyProfile: profile });
    if (expected === null) {
      expect(activate).not.toHaveBeenCalled();
      expect(openTab).toHaveBeenCalledExactlyOnceWith(url, { profile });
    } else {
      expect(activate).toHaveBeenCalledExactlyOnceWith(expected);
      expect(openTab).not.toHaveBeenCalled();
    }
  } finally { tabs.value = before; }
});

it.each([
  { profile: "project-fixture", fallback: false },
  { profile: null, fallback: true },
] as const)("routes a Recent Pages visit without selecting in the receiving pane (profile=$profile, fallback=$fallback)", async ({ profile, fallback }) => {
  const before = tabs.peek();
  const url = "https://recent-pages.fixture.invalid/visit";
  const current = { id: "current", url: "https://local.fixture.invalid/" };
  const exact = { id: "exact-visit", url, ...(profile ? { profile } : {}) };
  const decoy = { id: "same-address", url, ...(!profile ? { profile: "project-fixture" } : {}) };
  const selected = new Map([["main", current.id], ["other", "other-previous"]]);
  activate.mockImplementation(async (id: string) => { selected.set(currentInstance, id); });
  tabs.value = { tabs: [current, decoy, exact] };
  owners.value = { [current.id]: { instance: "main", at: Date.now() }, [exact.id]: { instance: "other", at: Date.now() } };
  pages.value = { [current.id]: { wvId: "local-current" } };
  try {
    const widget = recentPagesWidget([{ url, title: "Synthetic visit", visitedAt: 1, by: "you", ...(profile ? { profile } : {}) }]);
    if (widget.kind !== "list") throw new Error("No ordinary Recent Pages row");
    const request = widget.items[0]?.open.params;
    if (!request) throw new Error("No Recent Pages open parameters");
    expect(request).toEqual({ url, historyProfile: profile });

    await handleViewParams(request);
    expect(selected.get("main")).toBe(current.id);
    expect(selected.get("other")).toBe("other-previous");
    expect(activate).not.toHaveBeenCalled();
    expect(openTab).not.toHaveBeenCalled();
    expect(takePage).not.toHaveBeenCalled();
    expect(openBrowserView).toHaveBeenCalledExactlyOnceWith({
      view: "main", instance: "other", params: { tabId: exact.id, routedTo: "other" },
    });

    const onward = openBrowserView.mock.calls[0]?.[0].params;
    if (fallback) await handleViewParams({ ...onward, routedFallback: true });
    else {
      currentInstance = "other";
      await handleViewParams(onward);
    }
    expect(activate).toHaveBeenCalledExactlyOnceWith(exact.id);
    expect(takePage).toHaveBeenCalledExactlyOnceWith(exact.id);
    expect(selected.get("main")).toBe(fallback ? exact.id : current.id);
    expect(selected.get("other")).toBe(fallback ? "other-previous" : exact.id);
    expect(openTab).not.toHaveBeenCalled();
    expect(openBrowserView).toHaveBeenCalledOnce();
  } finally {
    tabs.value = before;
    activate.mockReset();
  }
});

describe("a live card asked for in Builder", () => {
  const ask = { url: "https://a.example/", liveCard: "order status" };
  const { cardEditAsked, siteCardsOn } = siteCardsModule;
  beforeEach(() => { cardEditAsked.value = null; siteCardsOn.value = true; tabs.value = { tabs: [{ id: "a", url: "https://a.example/orders", lastActive: 1 }], activeId: "a" }; });
  afterEach(() => { cardEditAsked.value = null; siteCardsOn.value = false; tabs.value = { tabs: [{ id: "a", url: "https://a.example/" }] }; });
  it("uses the tab open on that site, and opens the card's dialog with the words", async () => {
    await handleViewParams(ask);
    expect(activate).toHaveBeenCalledWith("a"); expect(openTab).not.toHaveBeenCalled();
    expect(cardEditAsked.value).toEqual({ tabId: "a", want: "order status" });
  });
  it("opens the page when none is", async () => {
    openTab.mockImplementationOnce(async () => { tabs.value = { ...tabs.value, activeId: "new" }; return "new"; });
    await handleViewParams({ url: "https://b.example/", liveCard: "" });
    expect(openTab).toHaveBeenCalledWith("https://b.example/");
    expect(cardEditAsked.value).toEqual({ tabId: "new" });
  });
  it("only opens the page while the lab is off, and does nothing again on a resume", async () => {
    siteCardsOn.value = false; await handleViewParams(ask); expect(cardEditAsked.value).toBeNull(); expect(openTab).toHaveBeenCalledWith("https://a.example/");
    siteCardsOn.value = true; await handleViewParams(ask, { resume: true }); expect(cardEditAsked.value).toBeNull();
  });
});
