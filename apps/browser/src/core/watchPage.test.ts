import { expect, it } from "vitest";
import { pageName, watchIdOf } from "./watchPage";

it("gives the same page the same id, whatever part of it is linked to, and never one a caller could type", () => {
  expect(watchIdOf("https://a.example/news#top")).toBe(watchIdOf(" https://a.example/news "));
  expect(watchIdOf("https://a.example/news")).not.toBe(watchIdOf("https://a.example/news?page=2"));
  expect(watchIdOf("https://a.example/")).toMatch(/^url:[0-9a-f]{32}$/);
});

it("names a page by its host and path, without what may be private in the rest", () => {
  expect(pageName("https://www.a.example/news/?token=abc#x")).toMatch(/a\.example\/news$/);
  expect(pageName("not an address")).toBe("The page");
  expect(pageName(`https://a.example/${"x".repeat(200)}`)).toHaveLength(80);
});
