import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { Tab } from "../core/types";

const openIn = vi.hoisted(() => vi.fn<typeof import("../profiles").openIn>());
const closeTab = vi.hoisted(() => vi.fn<typeof import("../tabActions").closeTab>());
const movePage = vi.hoisted(() => vi.fn<(id: string) => Promise<void>>());
vi.mock("../profiles", async (orig) => ({ ...(await orig<typeof import("../profiles")>()), openIn }));
vi.mock("../tabActions", async (orig) => ({ ...(await orig<typeof import("../tabActions")>()), closeTab }));
vi.mock("../pages", async (orig) => ({
  ...(await orig<typeof import("../pages")>()), startPageEffects: () => [],
  takePage: (id: string) => movePage(id).catch(() => {}), takePageCommitted: movePage,
}));

import { Main } from "./Main";
import { mini, ready as init } from "../mini";
import { pages } from "../pages";
import { heldTabs } from "../profileState";
import { tabs } from "../state";

const source: Tab = {
  id: "old-tab", url: "https://held.fixture.invalid/page", title: "Fixture project page",
  pinned: false, private: false, agent: false, lastActive: 1, profile: "project-missing-fixture",
};
const replacement: Tab = { ...source, id: "new-tab", profile: undefined };
const showNewTab = (original = source) => {
  tabs.value = { ...tabs.peek(), tabs: [original, replacement], activeId: replacement.id };
};
const control = () => {
  const button = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Open in Personal");
  if (!button) throw new Error("No Personal recovery control for the held tab");
  return button;
};

const personalStatus = () => [...root.querySelectorAll('[role="status"]')]
  .find(status => status.textContent === "Checking the new Personal tab…");

let root: HTMLDivElement;
beforeEach(async () => {
  await init();
  root = document.createElement("div");
  document.body.append(root);
  openIn.mockReset();
  closeTab.mockReset().mockResolvedValue(true);
  movePage.mockReset().mockResolvedValue(undefined);
  tabs.value = { ...tabs.peek(), tabs: [source], activeId: source.id };
  heldTabs.value = { [source.id]: "The fixture has no project profile." };
  pages.value = {};
  await act(() => { render(h(Main, {}), root); });
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  heldTabs.value = {};
  pages.value = {};
});

it("leaves the held tab when the requested replacement cannot be confirmed", async () => {
  let fail!: (err: Error) => void;
  const opening = new Promise<string>((_, reject) => { fail = reject; });
  void opening.catch(() => {});
  openIn.mockReturnValueOnce(opening);
  try {
    expect(personalStatus()).toBeUndefined();
    await act(() => { control().click(); control().click(); });
    expect(personalStatus()).toBeDefined();
    expect(openIn).toHaveBeenCalledTimes(1);
    expect(closeTab).not.toHaveBeenCalled();
    await act(async () => { fail(new Error("Synthetic tab creation refusal")); await opening.catch(() => {}); });
    expect(personalStatus()).toBeUndefined();
    expect(closeTab).not.toHaveBeenCalled();
    expect(tabs.peek().tabs).toEqual([source]);
    expect(root.textContent).toContain("Couldn’t confirm opening in Personal");
    expect(control().isConnected).toBe(true);
    const other = { ...source, id: "different-after-failure", url: "https://other.fixture.invalid/" };
    await act(() => {
      heldTabs.value = { ...heldTabs.peek(), [other.id]: "The other fixture is held too." };
      tabs.value = { ...tabs.peek(), tabs: [source, other], activeId: other.id };
    });
    expect(root.textContent).not.toContain("Couldn’t confirm opening in Personal");
  } finally { fail(new Error("Fixture ended")); }
});

it.each(["another held tab", "another visit"] as const)("does not show a pending Personal recovery on %s", async (change) => {
  let fail!: (err: Error) => void;
  const opening = new Promise<string>((_, reject) => { fail = reject; });
  void opening.catch(() => {});
  openIn.mockReturnValueOnce(opening);
  try {
    await act(() => { control().click(); });
    expect(personalStatus()).toBeDefined();
    const other = { ...source, id: change === "another held tab" ? "unrelated-tab" : source.id, url: "https://held.fixture.invalid/other" };
    await act(() => {
      heldTabs.value = { ...heldTabs.peek(), [other.id]: heldTabs.peek()[source.id] };
      tabs.value = { ...tabs.peek(), tabs: change === "another held tab" ? [source, other] : [other], activeId: other.id };
    });
    expect(personalStatus()).toBeUndefined();
    expect(control().isConnected).toBe(true);
    expect(openIn).toHaveBeenCalledTimes(1);
    expect(closeTab).not.toHaveBeenCalled();
  } finally {
    await act(async () => { fail(new Error("Synthetic tab creation refusal")); await opening.catch(() => {}); });
  }
  expect(personalStatus()).toBeUndefined();
  expect(root.textContent).not.toContain("Couldn’t confirm opening in Personal");
  expect(closeTab).not.toHaveBeenCalled();
});

it.each(["same source", "changed source"] as const)("closes at most one held tab after Personal creation (%s)", async (review) => {
  let finish!: (id: string) => void;
  const opening = new Promise<string>(resolve => { finish = resolve; });
  openIn.mockReturnValue(opening);
  try {
    const button = control();
    await act(() => { button.click(); button.click(); });
    expect(closeTab).not.toHaveBeenCalled();
    expect(openIn).toHaveBeenCalledExactlyOnceWith(source.url, { kind: "personal" }, { after: source.id });
    await act(async () => {
      showNewTab(review === "same source" ? source : { ...source, url: "https://held.fixture.invalid/changed" });
      finish(replacement.id);
      await opening;
    });
    if (review === "same source") expect(closeTab).toHaveBeenCalledExactlyOnceWith(source.id);
    else expect(closeTab).not.toHaveBeenCalled();
  } finally { finish(replacement.id); }
});

const remoteTab: Tab = { ...source, profile: undefined, openedAt: 3, url: "https://elsewhere.fixture.invalid/page" };
const showElsewhere = (tab = remoteTab) => {
  heldTabs.value = {};
  tabs.value = { ...tabs.peek(), tabs: [tab], activeId: tab.id };
  pages.value = { [tab.id]: { elsewhere: true, loading: false, loadStart: 1 } };
};
const moveButton = () => [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Show it here");
const moveNotice = () => [...root.querySelectorAll('[role="status"], [role="alert"]')].find(node =>
  node.textContent?.includes("the move"));
const pendingMove = () => {
  let complete!: () => void, fail!: (err: Error) => void;
  const promise = new Promise<void>((resolve, reject) => { complete = resolve; fail = reject; });
  movePage.mockImplementationOnce(() => promise);
  return { complete, fail, promise };
};

it("Show it here makes one pending move and explains that this exact move is unconfirmed", async () => {
  await act(() => showElsewhere());
  const button = moveButton()!;
  const attempt = pendingMove();
  // Even the old fire-and-forget wrapper consumes the failure; no real move or host API runs here.
  try {
    button.focus();
    await act(() => { button.click(); button.click(); });
    expect(movePage).toHaveBeenCalledExactlyOnceWith(remoteTab.id);
    expect(moveNotice()?.textContent).toBe("Checking the move to this Browser view…");
    expect(document.activeElement).toBe(button);
    await act(async () => { attempt.fail(new Error("raw synthetic owner error")); await attempt.promise.catch(() => {}); });
    expect(moveNotice()?.textContent).toBe("Couldn’t confirm the move. Check your Browser views before trying again.");
    expect(root.textContent).not.toContain("raw synthetic owner error");
    expect(movePage).toHaveBeenCalledTimes(1);
    expect(moveButton()).toBe(button);
    expect(document.activeElement).toBe(button);
    await act(async () => { button.click(); await Promise.resolve(); });
    expect(movePage).toHaveBeenCalledTimes(2);
    expect(moveNotice()).toBeUndefined(); // A resolved no-op is not proof of arrival.
    expect(moveButton()).toBe(button);
  } finally { attempt.complete(); }
});

it.each(["other tab", "same-address replacement", "project switch"] as const)("Show it here ignores the still-painted action after %s", async change => {
  const context = mini.context;
  const scope = vi.spyOn(mini, "context", "get").mockReturnValue(context);
  try {
    await act(() => showElsewhere());
    const button = moveButton()!;
    await act(() => {
      if (change === "project switch") scope.mockReturnValue({ ...context, project: "new-move-fixture-project" });
      else showElsewhere({ ...remoteTab, id: change === "other tab" ? "new-move-fixture-tab" : remoteTab.id, openedAt: 8 });
      button.click();
    });
    expect(movePage).not.toHaveBeenCalled();
    expect(moveNotice()).toBeUndefined();
  } finally { scope.mockRestore(); }
});

it("Show it here hides an old failure after leaving and returning to the tab", async () => {
  await act(() => showElsewhere());
  const attempt = pendingMove();
  try {
    await act(() => moveButton()!.click());
    await act(() => showElsewhere({ ...remoteTab, id: "different-remote-tab" }));
    await act(() => showElsewhere());
    await act(async () => { attempt.fail(new Error("synthetic old move")); await attempt.promise.catch(() => {}); });
    expect(moveNotice()).toBeUndefined();
    expect(moveButton()).toBeDefined();
    expect(movePage).toHaveBeenCalledExactlyOnceWith(remoteTab.id);
  } finally { attempt.complete(); }
});

it("Show it here lets the ordinary page replace the card without claiming success", async () => {
  await act(() => showElsewhere());
  const attempt = pendingMove();
  try {
    await act(() => moveButton()!.click());
    await act(async () => {
      pages.value = { [remoteTab.id]: { wvId: "mock-ready-page", loading: false, loadStart: 2 } };
      attempt.complete();
      await attempt.promise;
    });
    expect(moveButton()).toBeUndefined();
    expect(moveNotice()).toBeUndefined();
    expect(movePage).toHaveBeenCalledExactlyOnceWith(remoteTab.id);
  } finally { attempt.complete(); }
});
