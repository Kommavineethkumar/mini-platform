// @vitest-environment happy-dom
// Messages about a saved view of Activity: what matches is said, together and not too often, and nothing listens without a view.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActivityEvent, MiniEvent } from "@mini/types";
import { SAVED_KEY, storeSaved, type SavedView } from "../pages/activity/views";
import { EVERY_MS, GATHER_MS, startActivityTell, tellWords } from "./activityTell";
import { eventTaps, toasts } from "./store";

const view = (o: Partial<SavedView> = {}): SavedView => ({ id: "v1", name: "Trouble", actor: "all", app: "", q: "", range: "30d", result: "failed", tell: true, ...o });
let n = 0;
const log = (o: Partial<ActivityEvent> = {}) => {
  const activity: ActivityEvent = { id: `e${++n}`, at: Date.now(), actor: { kind: "app", appId: "dev.mini.reader" }, appId: "dev.mini.reader", kind: "action.invoke", action: "a", summary: "Refresh feeds", result: "error", detail: {}, ...o };
  for (const tap of [...eventTaps]) tap({ type: "activity.appended", at: activity.at, activity } as MiniEvent);
};
const said = () => toasts.value.map((t) => t.text);
let taps = 0, stop: () => void = () => {};
const start = async (views: SavedView[]) => {
  localStorage.setItem(SAVED_KEY, JSON.stringify(views));
  taps = eventTaps.size;
  stop = startActivityTell();
  if (views.some((v) => v.tell)) await vi.waitFor(() => expect(eventTaps.size).toBe(taps + 1), 20_000);
};
beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); toasts.value = []; });
afterEach(() => { stop(); vi.useRealTimers(); localStorage.clear(); toasts.value = []; });

describe("Tell me about new ones", () => {
  it("does not listen while no view asks", async () => {
    await start([view({ tell: undefined })]);
    expect(eventTaps.size).toBe(taps);
  });
  it("says what matched, and only that: not what went well, not what the person did", async () => {
    await start([view()]);
    log({ result: "ok" }); log({ actor: { kind: "user" } }); log();
    vi.advanceTimersByTime(GATHER_MS);
    expect(said()).toEqual(["Trouble: Refresh feeds"]);
    expect(toasts.value[0]?.action).toBe("Show");
  });
  it("says several together, and speaks at most once a minute", async () => {
    await start([view()]);
    log(); log(); log();
    vi.advanceTimersByTime(GATHER_MS);
    expect(said()).toEqual(["Trouble: 3 new"]);
    toasts.value = [];
    log(); vi.advanceTimersByTime(10_000); log();
    vi.advanceTimersByTime(EVERY_MS - 11_000);
    expect(said()).toEqual([]);
    vi.advanceTimersByTime(2000);
    expect(said()).toEqual(["Trouble: 2 new"]);
  });
  it("goes quiet when the view is told to, or is removed, before it spoke", async () => {
    await start([view()]);
    log();
    storeSaved([view({ tell: undefined })]);
    vi.advanceTimersByTime(EVERY_MS * 2);
    expect(said()).toEqual([]);
    expect(eventTaps.size).toBe(taps);
  });
  it("has the thing in its words when there is one", () => { expect(tellWords("A", [{ summary: "x" } as ActivityEvent], (e) => e.summary)).toBe("A: x"); });
});
