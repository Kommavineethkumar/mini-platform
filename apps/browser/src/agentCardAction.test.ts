// The agent suggests a live card (browser.card.suggest.v1): it opens a filled-in draft for the person and keeps nothing itself.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { signal } from "@preact/signals";
import { MiniApiError } from "@mini/sdk";

const tabs = signal<{ tabs: Record<string, unknown>[]; activeId: string }>({ tabs: [], activeId: "t" });
const siteCardsOn = signal(true), cardShown = signal(false);
const pickTab = vi.fn(async (i: { tabId?: string }) => tabs.value.tabs.find((t) => t.id === i.tabId)), assertNotStopped = vi.fn(async () => {});
const suggestCardDraft = vi.fn<(...a: unknown[]) => Promise<unknown>>(), quietToast = vi.fn();
vi.mock("./state", () => ({ tabs }));
vi.mock("./live", () => ({ quietToast }));
vi.mock("./agentGuard", () => ({ pickTab, assertNotStopped, assertNotBlocked: vi.fn(), ensureLive: vi.fn(async () => {}) }));
vi.mock("./siteCards", () => ({ siteCardsOn, cardShown, mayHaveCard: (t?: { private?: boolean; agent?: unknown }) => !!t && !t.private && !t.agent }));
vi.mock("./siteCardEdit", () => ({ suggestCardDraft }));
const { suggestCardAction } = await import("./agentCardAction");

const parts = [{ label: "Status", text: "On the way" }, { label: "Due", text: "Friday" }];
beforeEach(() => {
  vi.clearAllMocks(); siteCardsOn.value = true; cardShown.value = false;
  tabs.value = { tabs: [{ id: "t" }, { id: "a", agent: {} }], activeId: "t" };
  suggestCardDraft.mockResolvedValue({ state: "shown", found: [true, false] });
});

it("shows the card and says it is not saved, with only the agent's own labels in the answer", async () => {
  expect(await suggestCardAction({ tabId: "t", name: "My order", parts })).toEqual({
    shown: true, saved: false, parts: [{ label: "Status", found: true }, { label: "Due", found: false }], note: expect.stringContaining("decides whether to save"),
  });
  expect(suggestCardDraft).toHaveBeenCalledWith("t", "My order", parts, {}, "page");
  await suggestCardAction({ tabId: "t", parts: [{ label: "Tracking", text: "On the way", to: "Friday" }], look: "facts" });
  expect(suggestCardDraft).toHaveBeenLastCalledWith("t", "", [{ label: "Tracking", text: "On the way", to: "Friday" }], {}, "facts");
  expect(cardShown.value).toBe(true);
  expect(quietToast).not.toHaveBeenCalled();
});
it("tells the person when the tab is not in front", async () => {
  tabs.value = { ...tabs.value, activeId: "a" };
  await suggestCardAction({ tabId: "t", parts });
  expect(quietToast).toHaveBeenCalledWith("The agent suggested a live card. Open that tab to check it.");
});

describe("what it refuses before the page is touched", () => {
  const refused = async (input: Parameters<typeof suggestCardAction>[0], code: string) => { await expect(suggestCardAction(input)).rejects.toMatchObject({ code }); expect(suggestCardDraft).not.toHaveBeenCalled(); };
  it("with the lab off", async () => { siteCardsOn.value = false; await refused({ tabId: "t", parts }, "forbidden"); expect(pickTab).not.toHaveBeenCalled(); });
  it("with no parts, too many, or none with words", async () => {
    await refused({ tabId: "t" }, "invalid_input");
    await refused({ tabId: "t", parts: [{ label: "x", text: " " }] }, "invalid_input");
    await refused({ tabId: "t", parts: Array.from({ length: 5 }, () => parts[0]) }, "invalid_input");
  });
  it("with no tab named, or an agent's tab", async () => { await refused({ parts }, "invalid_input"); await refused({ tabId: "a", parts }, "forbidden"); });
  it("when the person says no to their tab, or pressed Stop", async () => {
    pickTab.mockRejectedValueOnce(new MiniApiError("request_denied", "No."));
    await refused({ tabId: "t", parts }, "request_denied");
    assertNotStopped.mockRejectedValueOnce(new MiniApiError("request_denied", "Stopped."));
    await refused({ tabId: "t", parts }, "request_denied");
  });
});
it.each([["busy", "conflict"], ["none", "not_found"], ["unavailable", "conflict"]])("says why when the card is %s", async (state, code) => {
  suggestCardDraft.mockResolvedValue({ state });
  await expect(suggestCardAction({ tabId: "t", parts })).rejects.toMatchObject({ code });
  expect(cardShown.value).toBe(false);
});
