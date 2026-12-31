import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({
  get: vi.fn<(key: string) => Promise<unknown>>(),
  invalidate: vi.fn(),
  boot: vi.fn(async (_options: { wipePrivate: boolean }) => {}),
  list: vi.fn(async (): Promise<{ webviews: { id: string }[] }> => ({ webviews: [] })), owners: {} as Record<string, unknown>,
  set: vi.fn(), remove: vi.fn(), onViewParams: vi.fn(), start: vi.fn(),
  context: { account: "fixture-account", workspace: "fixture/workspace", project: "fixture-project" },
  listeners: new Set<() => void>(),
  view: { slot: "pane", resume: false },
}));
vi.mock("./mini", () => ({
  mini: {
    context: fx.context,
    kv: { get: fx.get, invalidate: fx.invalidate, set: fx.set, delete: fx.remove },
    on: (event: string, cb: () => void) => {
      if (event === "context") fx.listeners.add(cb);
      return () => fx.listeners.delete(cb);
    },
  },
  ready: async () => ({ view: { id: "main", instance: "fixture-main", ...fx.view } }),
  viewSlot: () => fx.view.slot,
  viewInstance: () => "fixture-main",
  onViewParams: fx.onViewParams,
}));
vi.mock("./state", () => ({ boot: fx.boot, refreshTabs: vi.fn(), tabs: { value: { tabs: [] } } }));
vi.mock("./ui/Main", () => ({ Main: () => <div>Browser started</div>, mainMounted: Promise.resolve() }));
vi.mock("./agent", () => ({ registerAgentActions: fx.start }));
vi.mock("./viewHandoff", () => ({ handleViewParams: vi.fn() }));
vi.mock("./live", () => ({ quietToast: vi.fn() }));
vi.mock("./pages", () => ({ anchorIn: vi.fn(), evalIn: vi.fn(), owners: { value: {} }, pages: { value: {} } }));
vi.mock("./webview", () => ({ wv: { list: fx.list } }));
vi.mock("./handoffClaim", () => ({ storedOwners: async () => fx.owners }));
vi.mock("./engines/registry", () => ({ loadAlways: vi.fn(), loadEngines: vi.fn(), loadRules: vi.fn() }));
vi.mock("./orgPolicy", () => ({ loadOrgPolicy: vi.fn(), startOrgPolicy: vi.fn() }));
vi.mock("./siteLayoutLive", () => ({ setRuntimeSource: vi.fn(), startSiteLayout: vi.fn() }));
vi.mock("./profiles", () => ({ loadProfiles: vi.fn() }));
vi.mock("./seams", () => ({ placeSeams: vi.fn(), seamTabNote: vi.fn(), watchSeams: vi.fn() }));
vi.mock("./seamPassage", () => ({ goToPassage: vi.fn(), passageParams: vi.fn(), seamPassages: {} }));
vi.mock("./pointParts", () => ({ watchPointParts: vi.fn() }));
vi.mock("./xrayHold", () => ({ startXrayHold: vi.fn() }));
vi.mock("./xrayCuts", () => ({ startXrayCuts: vi.fn() }));
vi.mock("./xrayKeep", () => ({ startXrayKeep: vi.fn() }));
vi.mock("./askArm", () => ({ startAskArm: vi.fn() }));
vi.mock("./askEarly", () => ({ startAskEarly: vi.fn() }));
vi.mock("./askAuth", () => ({ startAskAuth: vi.fn() }));
vi.mock("./askDialog", () => ({ startAskDialog: vi.fn() }));
vi.mock("./highlightsLive", () => ({ startHighlightsLive: vi.fn() }));
vi.mock("./duplicate", () => ({ startDuplicate: vi.fn() }));
vi.mock("./windowMemory", () => ({ startWindowMemory: vi.fn() }));
vi.mock("./paneFront", () => ({ startPaneFront: vi.fn(), frontBefore: async () => "t_had" })); // paneFront.test.ts has its own reads
vi.mock("./pdfLinks", () => ({ startPdfLinks: vi.fn() }));
vi.mock("./openPdf", () => ({ startOpenPdf: vi.fn() }));
vi.mock("./tellRecipes", () => ({ startTellingRecipes: vi.fn() }));
vi.mock("./loginOffer", () => ({ startLoginOffer: vi.fn() }));
vi.mock("./loginSave", () => ({ startLoginSave: vi.fn() }));
vi.mock("./articles", () => ({ startArticles: vi.fn() }));
vi.mock("./pageDates", () => ({ startPageDates: vi.fn() }));
vi.mock("./pageLinks", () => ({ startPageLinks: vi.fn() }));
vi.mock("./premended", () => ({ watchPremended: vi.fn() }));
vi.mock("./closedTabsLab", () => ({ watchClosedTabs: vi.fn() }));
vi.mock("./siteCards", () => ({ watchSiteCards: vi.fn() }));
vi.mock("./gravity", () => ({ gravityOn: { value: false }, watchGravity: vi.fn() }));
vi.mock("./placeMarks", () => ({ watchPlaceMarks: vi.fn() }));
vi.mock("./shell", () => ({ postShell: vi.fn() }));
vi.mock("./pagePlaceRun", () => ({ watchPagePlaceUndo: vi.fn() }));
vi.mock("./kinPage", () => ({ watchKinPage: vi.fn() }));
vi.mock("./pagecheck/actions", () => ({ registerPageChecks: vi.fn() }));
vi.mock("./noticesLab", () => ({ watchNotices: vi.fn() }));

let root: HTMLDivElement;
// Reading main.tsx and all it uses for the first time takes seconds on a busy computer: no test's own time should pay for it.
beforeAll(async () => {
  root = document.body.appendChild(document.createElement("div"));
  root.id = "app";
  fx.get.mockResolvedValue(undefined);
  await import("./main");
  await vi.waitFor(() => expect(root.textContent).toContain("Browser started"));
  root.remove();
}, 60_000);
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  fx.get.mockReset();
  fx.boot.mockReset().mockResolvedValue(undefined);
  fx.list.mockReset().mockResolvedValue({ webviews: [] });
  fx.owners = {};
  fx.context.workspace = "fixture/workspace";
  fx.listeners.clear();
  root = document.body.appendChild(document.createElement("div"));
  root.id = "app";
});
afterEach(() => root.remove());
const tryAgain = () => [...root.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent?.trim() === "Try again");
const mustTryAgain = () => { const button = tryAgain(); if (!button) throw new Error("the Try again button is not there"); return button; };
const hint = () => ({ instance: "other-pane", at: Date.now() });
const noWrites = () => { expect(fx.set).not.toHaveBeenCalled(); expect(fx.remove).not.toHaveBeenCalled(); };
const heldRead = () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise<unknown>(resolve => { finish = resolve; });
  fx.get.mockReturnValueOnce(pending);
  return finish;
};

it("lets a transient failure retry only the Browser session hint, then starts once without a reset", async () => {
  const { MiniApiError } = await import("@mini/sdk");
  fx.get.mockRejectedValueOnce(new MiniApiError("network_error", "Fake local transport break"));
  const finish = heldRead();
  await import("./main");
  await vi.waitFor(() => expect(tryAgain()).toBeDefined());
  expect(fx.boot).not.toHaveBeenCalled();
  const button = mustTryAgain();
  button.click(); button.click();
  expect(fx.get.mock.calls).toEqual([["browser.focus"], ["browser.focus"]]);
  expect(fx.boot).not.toHaveBeenCalled();
  noWrites();
  finish(hint());
  await vi.waitFor(() => expect(root.textContent).toContain("Browser started"));
  button.click();
  expect(fx.boot).toHaveBeenCalledExactlyOnceWith({ wipePrivate: false });
  expect(fx.get).toHaveBeenCalledTimes(2);
  expect(fx.onViewParams).toHaveBeenCalledOnce();
  expect(fx.start).toHaveBeenCalledOnce();
  expect(fx.listeners.size).toBe(0);
  noWrites();
});

it("retires a held session hint if the Browser context changes and then returns", async () => {
  const { MiniApiError } = await import("@mini/sdk");
  fx.get.mockRejectedValueOnce(new MiniApiError("timeout", "Fake local read timeout"));
  const finish = heldRead();
  await import("./main");
  await vi.waitFor(() => expect(tryAgain()).toBeDefined());
  mustTryAgain().click();
  for (const workspace of ["fixture/different", "fixture/workspace"]) {
    fx.context.workspace = workspace;
    for (const listener of fx.listeners) listener();
  }
  finish(undefined);
  await vi.waitFor(() => expect(root.textContent).toContain("Reopen Browser"));
  expect(fx.get).toHaveBeenCalledTimes(2);
  expect(fx.boot).not.toHaveBeenCalled();
  expect(fx.start).not.toHaveBeenCalled();
  expect(tryAgain()).toBeUndefined();
  noWrites();
});

it.each([
  { missing: "time", stored: () => ({ instance: "other-pane" }) },
  { missing: "pane identity", stored: () => ({ at: Date.now() }) },
])("does not start Browser from a session hint missing its $missing", async ({ stored }) => {
  fx.get.mockResolvedValueOnce(stored());
  const finish = heldRead();
  try {
    await import("./main");
    await vi.waitFor(() => expect(fx.get).toHaveBeenCalledOnce());
    expect(fx.boot).not.toHaveBeenCalled();
    const button = tryAgain();
    if (!button) throw new Error("Missing session hint Retry");
    expect(fx.invalidate).not.toHaveBeenCalled();
    button.click(); button.click();
    expect(fx.invalidate).toHaveBeenCalledExactlyOnceWith("browser.focus");
    expect(fx.get.mock.calls).toEqual([["browser.focus"], ["browser.focus"]]);
    expect(fx.boot).not.toHaveBeenCalled();
    expect(fx.start).not.toHaveBeenCalled();
    noWrites();

    finish(hint());
    await vi.waitFor(() => expect(root.textContent).toContain("Browser started"));
    expect(fx.boot).toHaveBeenCalledExactlyOnceWith({ wipePrivate: false });
    expect(fx.start).toHaveBeenCalledOnce();
    expect(fx.get).toHaveBeenCalledTimes(2);
    noWrites();
  } finally { finish(undefined); }
});

it("keeps first-pane startup when a complete hint is old", async () => {
  fx.get.mockResolvedValueOnce({ instance: "old-pane", at: Date.now() - 60_000 });
  await import("./main");
  await vi.waitFor(() => expect(root.textContent).toContain("Browser started"));
  expect(fx.boot).toHaveBeenCalledExactlyOnceWith({ wipePrivate: true });
  expect(fx.invalidate).not.toHaveBeenCalled();
  expect(tryAgain()).toBeUndefined();
  noWrites();
});

it("keeps the private tabs of a view that is out of sight: its page is still open", async () => {
  fx.get.mockResolvedValueOnce({ instance: "hidden-window", at: Date.now() - 60_000 });
  fx.owners = { t1: { instance: "hidden-window", at: Date.now() - 60_000, wvId: "wv_7" } };
  fx.list.mockResolvedValue({ webviews: [{ id: "wv_7" }] });
  await import("./main");
  await vi.waitFor(() => expect(root.textContent).toContain("Browser started"));
  expect(fx.boot).toHaveBeenCalledExactlyOnceWith({ wipePrivate: false });
});

it.each([
  ["Mini was closed since, so the page is gone", "hidden-window", [{ id: "wv_1" }]],
  ["the page is this view's own", "fixture-main", [{ id: "wv_7" }]],
] as const)("clears the last session's private tabs when %s", async (_why, instance, webviews) => {
  fx.get.mockResolvedValueOnce({ instance, at: Date.now() - 60_000 });
  fx.owners = { t1: { instance, at: Date.now(), wvId: "wv_7" } };
  fx.list.mockResolvedValue({ webviews: [...webviews] });
  await import("./main");
  await vi.waitFor(() => expect(root.textContent).toContain("Browser started"));
  expect(fx.boot).toHaveBeenCalledExactlyOnceWith({ wipePrivate: true });
});

it("does not treat a storage refusal as a missing session", async () => {
  const { MiniApiError } = await import("@mini/sdk");
  fx.get.mockRejectedValueOnce(new MiniApiError("forbidden", "Fixture cannot read the session hint", 403));
  await import("./main");
  await vi.waitFor(() => expect(root.textContent).toContain("Fixture cannot read the session hint"));
  expect(tryAgain()).toBeUndefined();
  expect(fx.get).toHaveBeenCalledExactlyOnceWith("browser.focus");
  expect(fx.boot).not.toHaveBeenCalled();
  noWrites();
});

it("preserves ordinary first-session startup after a successful missing hint", async () => {
  fx.get.mockResolvedValueOnce(undefined);
  await import("./main");
  await vi.waitFor(() => expect(root.textContent).toContain("Browser started"));
  expect(fx.boot).toHaveBeenCalledExactlyOnceWith({ wipePrivate: true });
  expect(fx.get).toHaveBeenCalledExactlyOnceWith("browser.focus");
  expect(tryAgain()).toBeUndefined();
  noWrites();
});

it("does not retry a later boot failure implicitly", async () => {
  fx.get.mockResolvedValueOnce(hint());
  fx.boot.mockRejectedValueOnce(new Error("Fixture later boot error"));
  await import("./main");
  await vi.waitFor(() => expect(root.textContent).toContain("Fixture later boot error"));
  expect(fx.boot).toHaveBeenCalledExactlyOnceWith({ wipePrivate: false });
  expect(fx.get).toHaveBeenCalledExactlyOnceWith("browser.focus");
  expect(tryAgain()).toBeUndefined();
  noWrites();
});

it("a pane that starts again starts on the tab it had, a window and a new pane do not ask for one", async () => {
  try {
    for (const [slot, resume, front] of [["pane", true, { front: "t_had" }], ["window", true, {}], ["pane", false, {}]] as const) {
      vi.resetModules(); fx.boot.mockClear(); fx.view = { slot, resume };
      fx.get.mockResolvedValueOnce(undefined);
      await import("./main");
      await vi.waitFor(() => expect(fx.boot).toHaveBeenCalledExactlyOnceWith({ wipePrivate: true, ...front }));
    }
  } finally { fx.view = { slot: "pane", resume: false }; }
});
