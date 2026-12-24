import { beforeEach, expect, it, vi } from "vitest";

const openView = vi.hoisted(() => vi.fn());
vi.mock("./mini", () => ({ mini: { ui: { openView } } }));
const { canWatch, offerWatch } = await import("./watchOffer");
const tab = (extra: Record<string, unknown> = {}) => ({ id: "t", url: "https://a.example/x", title: "A page", private: false, agent: false, ...extra }) as never;
beforeEach(() => openView.mockClear());

it("hands the page to Recipes, where the watch is set up", () => {
  expect(offerWatch(tab())).toBe(true);
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.recipes", view: "main", slot: "pane", params: { tab: "routines", watch: { url: "https://a.example/x", title: "A page", at: expect.any(Number) } } });
});

it("refuses a private tab, an agent's tab and anything that is not a web page", () => {
  for (const t of [tab({ private: true }), tab({ agent: true }), tab({ peek: true }), tab({ url: "mini://newtab" }), undefined]) {
    expect(canWatch(t)).toBe(false);
    expect(offerWatch(t)).toBe(false);
  }
  expect(openView).not.toHaveBeenCalled();
});
