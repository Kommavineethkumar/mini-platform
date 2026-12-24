import { describe, expect, it } from "vitest";
import { snoozeLink, unsnoozeLink } from "./snoozeLink";
import { emptyTabs, tabsReducer } from "./tabs";

const NOW = Date.UTC(2026, 11, 24, 11), HOUR = 3_600_000, URL_ = "https://example.com/plans";
const open = () => tabsReducer(emptyTabs(), { type: "open", id: "front", url: "https://front.example/", activate: true, now: NOW - HOUR });

describe("a link put away from its address", () => {
  it("is a snoozed tab of the person's own, and the tab in front stays in front", () => {
    const { state, result } = snoozeLink(open(), { id: "t1", url: URL_, until: NOW + HOUR, now: NOW });
    expect(result).toEqual({ tabId: "t1", was: null, wasRepeat: null });
    expect(state.activeId).toBe("front");
    expect(state.tabs.find((t) => t.id === "t1")).toMatchObject({ url: URL_, private: false, agent: false, pinned: false, group: null, snoozedUntil: NOW + HOUR });
  });
  it("comes back by the same wake as any other", () => {
    const { state } = snoozeLink(open(), { id: "t1", url: URL_, until: NOW + HOUR, now: NOW });
    expect(tabsReducer(state, { type: "wakeDue", now: NOW + HOUR }).tabs.find((t) => t.id === "t1")?.snoozedUntil).toBeNull();
  });
  it("moves the time of a page that waits already, in the same profile only", () => {
    const first = snoozeLink(open(), { id: "t1", url: URL_, until: NOW + HOUR, now: NOW }).state;
    const again = snoozeLink(first, { id: "t2", url: URL_, until: NOW + 5 * HOUR, now: NOW });
    expect(again.result).toEqual({ tabId: "t1", was: NOW + HOUR, wasRepeat: null });
    expect(again.state.tabs).toHaveLength(2);
    const other = snoozeLink(first, { id: "t2", url: URL_, until: NOW + 5 * HOUR, now: NOW, profile: "project-acme" });
    expect(other.result).toEqual({ tabId: "t2", was: null, wasRepeat: null });
    expect(other.state.tabs.find((t) => t.id === "t2")?.profile).toBe("project-acme");
  });
  it("leaves a page that waits for a change waiting, and puts the link away beside it", () => {
    const waits = tabsReducer(tabsReducer(open(), { type: "open", id: "w", url: URL_, activate: false, now: NOW }), { type: "snooze", id: "w", until: NOW + 9 * HOUR, now: NOW, change: { latest: true } });
    const { state, result } = snoozeLink(waits, { id: "t1", url: URL_, until: NOW + HOUR, now: NOW });
    expect(result).toEqual({ tabId: "t1", was: null, wasRepeat: null });
    expect(state.tabs.find((t) => t.id === "w")).toMatchObject({ snoozedUntil: NOW + 9 * HOUR, snoozeChange: { latest: true } });
  });
  it("leaves an open tab at that address, a private one and the agent's alone", () => {
    let s = tabsReducer(open(), { type: "open", id: "same", url: URL_, activate: false, now: NOW });
    s = tabsReducer(s, { type: "open", id: "priv", url: URL_, private: true, activate: false, now: NOW });
    s = tabsReducer(s, { type: "snooze", id: "priv", until: NOW + HOUR, now: NOW });
    const { state, result } = snoozeLink(s, { id: "t1", url: URL_, until: NOW + 2 * HOUR, now: NOW });
    expect(result.tabId).toBe("t1");
    expect(state.tabs.find((t) => t.id === "same")?.snoozedUntil ?? null).toBeNull();
    expect(state.tabs.find((t) => t.id === "priv")?.snoozedUntil).toBe(NOW + HOUR);
  });
});

describe("a link that comes back again and again", () => {
  const daily = { at: "09:00" }, monday = { at: "09:00", days: [1] };
  const page = (s: ReturnType<typeof open>) => s.tabs.find((t) => t.id === "t1");
  it("keeps its rule, also when it is put off once", () => {
    const { state } = snoozeLink(open(), { id: "t1", url: URL_, until: NOW + HOUR, now: NOW, repeat: daily });
    expect(page(state)).toMatchObject({ snoozedUntil: NOW + HOUR, snoozeRepeat: daily });
    expect(page(snoozeLink(state, { id: "x", url: URL_, until: NOW + 2 * HOUR, now: NOW }).state)).toMatchObject({ snoozedUntil: NOW + 2 * HOUR, snoozeRepeat: daily });
  });
  it("gets its earlier rule back, or none", () => {
    const first = snoozeLink(open(), { id: "t1", url: URL_, until: NOW + HOUR, now: NOW, repeat: daily }).state;
    const next = snoozeLink(first, { id: "x", url: URL_, until: NOW + 5 * HOUR, now: NOW, repeat: monday });
    expect(next.result).toEqual({ tabId: "t1", was: NOW + HOUR, wasRepeat: daily });
    expect(page(unsnoozeLink(next.state, { ...next.result, until: NOW + 5 * HOUR, now: NOW }).state)).toMatchObject({ snoozedUntil: NOW + HOUR, snoozeRepeat: daily });
    const once = snoozeLink(open(), { id: "t1", url: URL_, until: NOW + HOUR, now: NOW }).state, ruled = snoozeLink(once, { id: "x", url: URL_, until: NOW + 5 * HOUR, now: NOW, repeat: monday });
    expect(page(unsnoozeLink(ruled.state, { ...ruled.result, until: NOW + 5 * HOUR, now: NOW }).state)?.snoozeRepeat ?? null).toBeNull();
  });
});

describe("taking it back", () => {
  const first = snoozeLink(open(), { id: "t1", url: URL_, until: NOW + HOUR, now: NOW }).state;
  it("removes the page, or gives it its earlier time", () => {
    expect(unsnoozeLink(first, { tabId: "t1", until: NOW + HOUR, was: null, now: NOW })).toMatchObject({ result: true, state: { tabs: [{ id: "front" }] } });
    const moved = snoozeLink(first, { id: "x", url: URL_, until: NOW + 5 * HOUR, now: NOW }).state;
    expect(unsnoozeLink(moved, { tabId: "t1", until: NOW + 5 * HOUR, was: NOW + HOUR, now: NOW }).state.tabs.find((t) => t.id === "t1")?.snoozedUntil).toBe(NOW + HOUR);
  });
  it("does nothing once the page came back, was moved, or is not one of these", () => {
    for (const a of [{ tabId: "t1", until: NOW + 2 * HOUR }, { tabId: "front", until: NOW + HOUR }, { tabId: "gone", until: NOW + HOUR }]) expect(unsnoozeLink(first, { ...a, was: null, now: NOW })).toEqual({ state: first, result: false });
    const woken = tabsReducer(first, { type: "wakeDue", now: NOW + HOUR });
    expect(unsnoozeLink(woken, { tabId: "t1", until: NOW + HOUR, was: null, now: NOW + HOUR }).result).toBe(false);
  });
});
