import { expect, it } from "vitest";
import { passageQuote, quoteTries, tabShowing } from "./openQuote";
import type { Tab } from "./types";

const tab = (id: string, url: string, more: Partial<Tab> = {}) => ({ id, url, title: "", private: false, agent: false, ...more }) as Tab;

it("reads the words only beside a web page or a tab", () => {
  expect(passageQuote({ url: "https://a.example/", quote: "  the \n words " })).toBe("the words");
  expect(passageQuote({ tabId: "t1", quote: "words" })).toBe("words");
  expect(passageQuote({ url: "file:///etc/passwd", quote: "root" })).toBe("");
  expect(passageQuote({ url: "mini://history", quote: "x" })).toBe("");
  expect(passageQuote({ url: "https://a.example/", quote: { a: 1 } })).toBe("");
  expect(passageQuote({ url: "https://a.example/", quote: "word ".repeat(400) }).length).toBeLessThanOrEqual(600);
});

it("finds the tab that shows the page by the shared rule, and never a private, agent or snoozed one", () => {
  const url = "https://a.example/post?id=4";
  expect(tabShowing(url, [tab("x", "https://a.example/post?id=5"), tab("y", "https://a.example/post?id=4&utm_source=z&token=s#part-2")])?.id).toBe("y");
  expect(tabShowing(url, [tab("p", url, { private: true }), tab("a", url, { agent: true }), tab("s", url, { snoozedUntil: 5 })])).toBeUndefined();
  expect(tabShowing(url, [tab("w", url, { profile: "store:work" })], null)).toBeUndefined();
  expect(tabShowing("mini://history", [tab("h", "mini://history")])).toBeUndefined();
});

it("tries the whole quote, then for a long one its start in whole words", () => {
  expect(quoteTries("short words…")).toEqual(["short words"]);
  const long = "A long sentence that was kept from an article and that goes on for quite a while, past the limit of a line.";
  const [whole, start] = quoteTries(long);
  expect(whole).toBe(long);
  expect(long.startsWith(`${start} `)).toBe(true);
  expect(quoteTries("  ")).toEqual([]);
});
