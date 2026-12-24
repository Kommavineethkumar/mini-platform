import { expect, it } from "vitest";
import { MAX_WISH, cardWish, openTabOfSite } from "./cardWish";

it("reads the words of a card asked for elsewhere, as one short line", () => {
  expect(cardWish({ url: "https://a.example/", liveCard: "  order\nstatus\u202e " })).toBe("order status");
  expect(cardWish({ url: "https://a.example/", liveCard: "" })).toBe("");
  expect(cardWish({ url: "https://a.example/", liveCard: "x".repeat(900) })).toHaveLength(MAX_WISH);
  for (const p of [{}, { url: "https://a.example/" }, { liveCard: "x" }, { url: "https://a.example/", liveCard: 3 }, { url: "https://a.example/", tabId: "t", liveCard: "x" }]) expect(cardWish(p)).toBeNull();
});
it("goes to the tab used last when only a site was named", () => {
  const t = (id: string, url: string, lastActive: number, over = {}) => ({ id, url, lastActive, private: false, agent: false, ...over }) as never;
  const tabs = [t("a", "https://shop.example/orders", 1), t("b", "https://www.shop.example/cart", 5), t("p", "https://shop.example/", 9, { private: true }), t("g", "https://shop.example/", 9, { agent: true }), t("o", "https://other.example/", 9)];
  expect(openTabOfSite("https://shop.example/", tabs)).toBe("b");
  expect(openTabOfSite("https://shop.example", tabs)).toBe("b");
  expect(openTabOfSite("https://shop.example/orders", tabs)).toBeNull();
  expect(openTabOfSite("https://none.example/", tabs)).toBeNull();
  expect(openTabOfSite("not one", tabs)).toBeNull();
});
