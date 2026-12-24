import { describe, expect, it } from "vitest";
import {
  PAGE_LINKS_LIMITS, findPageLinksProviders, isPageLinksActor, pageAddress, pageLinksCollector, pagesIn, parsePageLinks, parsePageLinksItem,
} from "../src/pageLinks";

const open = { view: "main", params: { id: "t1" } };
const item = (over: Record<string, unknown> = {}) => ({ id: "t1", title: "Fix the form", open, pages: ["https://example.com/a"], ...over });

describe("page.links: addresses in text", () => {
  it("finds addresses as a person writes them, once each and without the sentence around them", () => {
    expect(pagesIn("See (https://example.com/a_(b)), then https://example.com/a_(b). And [spec](https://docs.example.com/x?y=1#z), www.example.org/p!"))
      .toEqual(["https://example.com/a_(b)", "https://docs.example.com/x?y=1#z", "https://www.example.org/p"]);
  });
  it("leaves an address inside another one alone", () => {
    expect(pagesIn("https://a.example/go?u=https://b.example/x")).toEqual(["https://a.example/go?u=https://b.example/x"]);
  });
  it("never keeps a user name, another scheme or something that is not text", () => {
    expect(pagesIn("https://sam:secret@example.com/ ftp://example.com file:///etc/passwd mailto:sam@example.com javascript:alert(1)")).toEqual([]);
    expect(pagesIn(42)).toEqual([]);
    expect(pageAddress("https://sam@example.com/")).toBeNull();
    expect(pageAddress(`https://example.com/${"x".repeat(PAGE_LINKS_LIMITS.address)}`)).toBeNull();
  });
  it("stops at the most it was asked for", () => {
    expect(pagesIn(Array.from({ length: 90 }, (_, i) => `https://example.com/${i}`).join(" "))).toHaveLength(PAGE_LINKS_LIMITS.pagesPerItem);
  });
});

describe("page.links: who may ask", () => {
  it("answers the Browser acting for the person, and nobody else", () => {
    expect(isPageLinksActor({ kind: "app", appId: "dev.mini.browser" })).toBe(true);
    expect(isPageLinksActor({ kind: "app", appId: "dev.mini.browser" }, "run_1")).toBe(false);
    expect(isPageLinksActor({ kind: "agent", appId: "dev.mini.browser" })).toBe(false);
    expect(isPageLinksActor({ kind: "app", appId: "dev.mini.notes" })).toBe(false);
    expect(isPageLinksActor({ kind: "user" })).toBe(false);
    expect(isPageLinksActor(undefined)).toBe(false);
  });
});

describe("page.links: a provider's answer", () => {
  it("leaves out what names no page and puts the newest first", () => {
    const c = pageLinksCollector();
    c.add({ id: "a", title: "Old", open, updatedAt: 1 }, ["https://example.com/a", "https://example.com/a", "not an address"]);
    c.add({ id: "b", title: "No page", open, updatedAt: 9 }, []);
    c.add({ id: "c", title: "New", open, updatedAt: 5 }, ["https://example.com/c"]);
    expect(c.answer()).toEqual({ items: [
      { id: "c", title: "New", open, updatedAt: 5, pages: ["https://example.com/c"] },
      { id: "a", title: "Old", open, updatedAt: 1, pages: ["https://example.com/a"] },
    ] });
  });
  it("says when there was more than fits", () => {
    const c = pageLinksCollector();
    for (let i = 0; i <= PAGE_LINKS_LIMITS.items; i++) c.add({ id: `i${i}`, title: "x", open }, ["https://example.com/a"]);
    const out = c.answer();
    expect(out.items).toHaveLength(PAGE_LINKS_LIMITS.items);
    expect(out.more).toBe(true);
    expect(parsePageLinks(out)).toEqual(out);
  });
});

describe("page.links: reading an answer", () => {
  it("keeps only what the shape names", () => {
    expect(parsePageLinks({ items: [item({ kind: "Task", sub: "In progress", updatedAt: 5.5, secret: "x" })], token: "y" }))
      .toEqual({ items: [{ id: "t1", title: "Fix the form", open, pages: ["https://example.com/a"], kind: "Task", sub: "In progress", updatedAt: 5 }] });
  });
  it("drops a thing it cannot open, name or match, and a repeated one", () => {
    expect(parsePageLinksItem(item({ open: { view: "../x" } }))).toBeNull();
    expect(parsePageLinksItem(item({ title: "  " }))).toBeNull();
    expect(parsePageLinksItem(item({ id: "a\nb" }))).toBeNull();
    expect(parsePageLinksItem(item({ pages: ["javascript:alert(1)"] }))).toBeNull();
    expect(parsePageLinksItem(item({ pages: "https://example.com/a" }))).toBeNull();
    expect(parsePageLinks({ items: [item(), item({ title: "Again" })] })?.items).toHaveLength(1);
  });
  it("never throws on nonsense", () => {
    for (const v of [null, 1, "x", [], {}, { items: 3 }, { get items() { throw new Error("no"); } }]) expect(parsePageLinks(v)).toBeNull();
  });
});

describe("page.links: which apps answer", () => {
  const a = (over: Record<string, unknown>) => ({ appId: "dev.mini.notes", appName: "Notes", id: "notes.page.links.v1", sideEffect: "none", handler: "worker", ...over });
  it("finds read-only worker actions by their id, by app name", () => {
    expect(findPageLinksProviders({ actions: [a({}), a({ appId: "dev.mini.teamboard", appName: "Board", id: "teamboard.page.links.v1" }), a({ id: "notes.list.v1" })] })).toEqual([
      { appId: "dev.mini.teamboard", appName: "Board", action: "teamboard.page.links.v1" },
      { appId: "dev.mini.notes", appName: "Notes", action: "notes.page.links.v1" },
    ]);
  });
  it("leaves out one that changes something, one a view answers and the asker itself", () => {
    expect(findPageLinksProviders([a({ sideEffect: "local" }), a({ handler: "ui" }), a({ appId: "dev.mini.browser" })], { exclude: "dev.mini.browser" })).toEqual([]);
    expect(findPageLinksProviders(null)).toEqual([]);
  });
});
