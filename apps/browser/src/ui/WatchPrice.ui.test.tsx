// @vitest-environment happy-dom
// The price in the form for a watch: choosing which one is meant by keyboard, saving it, and the history of one that is watched.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { htmlOf } from "../test-support/shopPages";
import { readHtml } from "../watch/core/page";

const h = vi.hoisted(() => ({ page: null as unknown, prices: [] as unknown[], calls: [] as { action: string; input: any }[] }));
const { mini } = await import("../mini");
vi.spyOn(mini, "call").mockImplementation((async (action: string, input: unknown) => {
  h.calls.push({ action, input });
  if (action.includes(".try.")) return { means: "", title: "", met: null, page: h.page };
  if (action.includes(".results.")) return { checks: [], prices: h.prices };
  if (action.includes(".create.")) return { watch: { id: "w", url: "https://shop.example/k", title: "Kettle", every: 60 }, created: true };
  return { watches: [], watch: {} };
}) as never);
vi.spyOn(mini, "settings", "get").mockReturnValue({ get: () => undefined, set: async () => {}, on: () => () => {} } as never);
const { WatchDialog } = await import("./WatchDialog");
const { watchAsk } = await import("../watchPages");

const URL_ = "https://shop.example/in/kettle", root = document.body.appendChild(document.createElement("div"));
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 420)); });
const button = (name: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === name);
beforeEach(() => { h.calls = []; h.prices = []; h.page = readHtml(htmlOf({ name: "", url: URL_, title: "Kettle", body: "<h1>Copper Kettle</h1><p>With lid ₹1,299</p><p>Without lid ₹999</p><button>Add to cart</button>", price: "", stock: "in" }), URL_); });
afterEach(async () => { await act(() => { watchAsk.value = null; render(null, root); }); });

it("waits for a choice between prices, gives the keyboard back, and saves the one chosen", async () => {
  await act(() => { watchAsk.value = { url: URL_, title: "Kettle", ask: "When the price drops" }; render(<WatchDialog />, root); });
  await settle();
  expect((button("Watch page") as HTMLButtonElement).disabled).toBe(true);
  const choices = [...document.querySelectorAll<HTMLButtonElement>(".wd-choices button")];
  expect(choices.map((c) => c.textContent)).toEqual(["₹1,299With lid", "₹999Without lid"]);
  choices[1]?.focus();
  await act(async () => { choices[1]?.click(); });
  await settle();
  expect(document.activeElement?.tagName).toBe("TEXTAREA");
  expect(document.querySelector(".wd-now")?.textContent).toContain("It costs ₹999 now.");
  await act(async () => { button("Watch page")?.click(); });
  await settle();
  expect(h.calls.find((c) => c.action.includes(".create."))?.input.shop.pick).toMatchObject({ shape: "without lid 0", u: "INR" });
});
it("shows how a watched price has moved, also in words", async () => {
  const now = Date.now(), DAY = 86_400_000;
  h.prices = [{ at: now - 9 * DAY, n: 1299, u: "INR" }, { at: now - 4 * DAY, n: 999, u: "INR" }];
  await act(() => { watchAsk.value = { url: URL_, watch: { id: "w", url: URL_, title: "Kettle", ask: "When it costs ₹900 or less", rule: { kind: "price", below: 900, u: "INR" }, every: 60, once: true, until: now + 80 * DAY, lastAt: now, lastOkAt: now, owner: { kind: "person" }, status: "on" } as never }; render(<WatchDialog />, root); });
  await settle();
  const section = document.querySelector('section[aria-label="Price so far"]');
  expect(section?.querySelector("p")?.textContent).toMatch(/^₹999 The lowest since /);
  expect(section?.querySelector(".wd-trail")?.getAttribute("aria-hidden")).toBe("true");
  expect(section?.querySelectorAll(".sr-only li")).toHaveLength(2);
  expect(section?.textContent).toContain("Your target");
});
