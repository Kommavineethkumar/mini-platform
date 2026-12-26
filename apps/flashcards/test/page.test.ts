import { expect, it } from "vitest";
import { pageFrom, pageOf, pageProblem, siteOf, webAddress } from "../src/page";

it("keeps an address of the web, and only that", () => {
  expect(webAddress(" https://Example.com/a?b=1#c ")).toBe("https://example.com/a?b=1");
  expect(webAddress("example.com/a")).toBe("https://example.com/a");
  expect(webAddress("example.com:8080/a")).toBe("https://example.com:8080/a");
  expect(webAddress("http://localhost:3000/")).toBe("http://localhost:3000/");
  for (const bad of ["", "two words", "word", "javascript:alert(1)", "file:///etc/passwd", "mini://open", "data:text/html,x", "https://me:secret@example.com/", "https://", `https://example.com/${"x".repeat(1000)}`, 5, null]) expect(webAddress(bad), String(bad)).toBeNull();
  expect(siteOf("https://www.example.com/a")).toBe("example.com");
});
it("reads the page another app sends along", () => {
  expect(pageFrom({ url: "https://example.com/#x", sourceTitle: " Two\n lines ", title: "Not this" })).toEqual({ url: "https://example.com/", title: "Two lines" });
  expect(pageFrom({ url: "https://example.com/" })).toEqual({ url: "https://example.com/", title: "" });
  for (const none of [undefined, {}, { url: "notes" }, { sourceTitle: "x" }]) expect(pageFrom(none)).toBeUndefined();
});
it("refuses what this app would not write", () => {
  const good = { url: "https://example.com/", title: "Counting", who: "Asha" };
  expect(pageProblem("s:card00", good)).toBeNull(); expect(pageOf([{ id: "s:card00", by: "asha", value: good }], "card00")).toEqual({ ...good, by: "asha" });
  for (const bad of [{ ...good, url: "javascript:x" }, { ...good, url: "https://example.com" }, { ...good, title: "a\u202Eb" }, { ...good, title: "x".repeat(121) }, { ...good, who: undefined }, null]) expect(pageProblem("s:card00", bad), JSON.stringify(bad)).not.toBeNull();
  expect(pageProblem("s:", good)).not.toBeNull();
});
