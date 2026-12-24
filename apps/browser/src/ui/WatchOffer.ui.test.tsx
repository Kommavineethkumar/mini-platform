// @vitest-environment happy-dom
// The line that offers to watch a page: what it says for each reason, and its three answers.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WATCH_WORDS, type WatchWhy } from "../core/watchOffer";

const h = vi.hoisted(() => ({ take: vi.fn(), refuse: vi.fn(), stop: vi.fn(async () => {}) }));
vi.mock("../watchOffer", () => ({ takeWatchOffer: h.take, refuseWatchOffer: h.refuse, stopWatchOffers: h.stop }));
const { WatchOffer } = await import("./WatchOffer");
const { watchOffer } = await import("../watchOfferNow");

const root = document.body.appendChild(document.createElement("div"));
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name);
const show = (why: WatchWhy) => act(async () => { watchOffer.value = { tabId: "t", url: "https://shop.example/lamp", title: "Lamp", why, mark: "m", workspace: "w" }; });
beforeEach(async () => { vi.clearAllMocks(); watchOffer.value = null; await act(() => render(<WatchOffer />, root)); });
afterEach(async () => { await act(() => render(null, root)); });

it("is not there without an offer", () => { expect(root.textContent).toBe(""); });
it("says each reason in one line, politely announced, with why behind it", async () => {
  for (const why of Object.keys(WATCH_WORDS) as WatchWhy[]) {
    await show(why);
    expect(root.querySelector("[aria-live]")?.getAttribute("aria-live")).toBe("polite");
    expect(root.querySelector("[aria-live]")?.textContent).toBe(WATCH_WORDS[why].ask);
    expect(root.querySelector(`[title^="${WATCH_WORDS[why].why}"]`)).not.toBeNull();
  }
});
it("has one yes, one no for this page and one no for all", async () => {
  await show("soldout");
  expect(root.querySelectorAll("button")).toHaveLength(3);
  await act(async () => { button("Watch this page…")?.click(); button("Not for this page")?.click(); button("Stop offering")?.click(); });
  for (const fn of [h.take, h.refuse, h.stop]) expect(fn).toHaveBeenCalledTimes(1);
});
