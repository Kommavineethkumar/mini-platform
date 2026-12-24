// "Tell me" on the offer to watch a page: what the page watcher is asked for, and what the person hears of it.
import { beforeEach, expect, it, vi } from "vitest";
import type { WatchAsk } from "./watchOfferNow";

const call = vi.fn<(action: string, input: Record<string, unknown>, opts?: unknown) => Promise<unknown>>();
const toastError = vi.fn<(text: string) => void>(), sayWatch = vi.fn<(text: string, action?: { label: string; run: () => void }) => void>();
const offerWatches = vi.fn((_w: { on(): boolean; has(url: string): Promise<boolean> }) => () => {});
vi.mock("./mini", () => ({ mini: { call, ui: { toastError } } }));
vi.mock("./watchOffer", () => ({ offerWatches, sayWatch }));
const { startWatchOffers, watchPage } = await import("./watchOfferLink");

const CREATE = "browser.watch.create.v1", REMOVE = "browser.watch.remove.v1", LIST = "browser.watch.list.v1";
const ASK: WatchAsk = { tabId: "t", url: "https://shop.example/lamp", title: "Lamp", why: "soldout" };
let made: Record<string, unknown>[] = [];
const watch = (more: Record<string, unknown> = {}, rest: Record<string, unknown> = {}) => ({ watch: { id: "w1", status: "on", ...more }, created: true, alreadyTrue: false, ...rest });
const asks = () => call.mock.calls.filter(([a]) => a === CREATE).map(([, i]) => i.ask), removed = () => call.mock.calls.filter(([a]) => a === REMOVE).map(([, i]) => i.id);
const last = () => sayWatch.mock.calls[sayWatch.mock.calls.length - 1];
beforeEach(() => { vi.clearAllMocks(); made = [watch()]; call.mockImplementation(async (action) => (action === CREATE ? made.shift() : action === REMOVE ? { removed: true } : { watches: [] })); });

it("waits for the page's own words to go, and Stop watching takes the watch away", async () => {
  await watchPage({ ...ASK, words: "sold out" });
  expect(call.mock.calls[0]?.slice(0, 2)).toEqual([CREATE, { url: ASK.url, tabId: "t", title: "Lamp", ask: 'when it no longer says "sold out"', tell: "notice" }]);
  expect(last()?.[0]).toBe("Mini will tell you when this page no longer says “sold out”.");
  last()?.[1]?.run();
  expect(removed()).toEqual(["w1"]);
  await vi.waitFor(() => expect(last()?.[0]).toBe("Mini stopped watching this page."));
});
it("says that it is looking when the first look takes a while", async () => {
  vi.useFakeTimers();
  let done: (v: unknown) => void = () => {};
  call.mockImplementation(() => new Promise((r) => { done = r; }));
  const set = watchPage(ASK);
  vi.advanceTimersByTime(2_000);
  expect(sayWatch.mock.calls.map(([t]) => t)).toEqual(["Mini is taking a first look at this page."]);
  done(watch()); await set;
  vi.useRealTimers();
  expect(sayWatch).toHaveBeenCalledTimes(2);
});
it("tells of any change when the page has no words to wait for", async () => {
  await watchPage({ ...ASK, why: "checking" });
  expect(asks()).toEqual([""]);
  expect(call.mock.calls[0]?.[1]).not.toHaveProperty("tell"); // the summary
  expect(last()?.[0]).toBe("Mini will tell you when something on this page changes.");
});
it("tells of any change when Mini, signed in nowhere, doesn't see those words", async () => {
  made = [watch({}, { alreadyTrue: true }), watch({ id: "w2" })];
  await watchPage({ ...ASK, words: "sold out" });
  expect(removed()).toEqual(["w1"]);
  expect(asks()).toEqual(['when it no longer says "sold out"', ""]);
  expect(last()?.[0]).toBe("Mini will tell you when something on this page changes.");
});
it("says at once that a page can't be watched, and leaves no watch behind", async () => {
  made = [watch({ problem: { code: "refused" }, problemSays: "The site doesn't let Mini read this page." })];
  await watchPage(ASK);
  expect(removed()).toEqual(["w1"]);
  expect(toastError).toHaveBeenCalledWith("Mini can't watch this page. The site doesn't let Mini read this page.");
});
it("keeps watching a page that only didn't answer this time", async () => {
  made = [watch({ problem: { code: "offline" } })];
  await watchPage(ASK);
  expect(removed()).toEqual([]); expect(toastError).not.toHaveBeenCalled();
});
it("leaves a watch that was there before alone, and says what went wrong", async () => {
  made = [watch({}, { created: false })];
  await watchPage(ASK);
  expect(last()?.[1]).toBeUndefined();
  call.mockImplementation(async () => { throw new Error("Mini can watch 100 pages at a time. Remove one first."); });
  await watchPage(ASK);
  expect(toastError).toHaveBeenCalledWith("Mini can watch 100 pages at a time. Remove one first.");
});
it("counts a page as watched while its watch runs or is paused", async () => {
  startWatchOffers();
  const link = offerWatches.mock.calls[0]?.[0];
  for (const [status, has] of [["on", true], ["paused", true], ["done", false], ["ended", false]] as const) {
    call.mockImplementation(async (action) => (action === LIST ? { watches: [{ id: "w", status }] } : null));
    expect(await link?.has(ASK.url), status).toBe(has);
  }
});
