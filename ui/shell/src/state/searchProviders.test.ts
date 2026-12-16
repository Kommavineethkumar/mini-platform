// @vitest-environment happy-dom
// The per-app switch for search providers (security review M4): which apps the person told Mini not to ask when they
// type in Mini's search. One core setting, a list of app ids.
import { describe, expect, it } from "vitest";
import { SEARCH_OFF_KEY, searchOffFrom, withSearchProvider } from "./searchProviders";

describe("the apps switched off for Mini's search", () => {
  it("are read from the core setting, and anything that is not a list of ids reads as none", () => {
    expect([...searchOffFrom({ [SEARCH_OFF_KEY]: ["com.acme.wiki", "com.acme.wiki", 7, "", "x".repeat(300)] })]).toEqual(["com.acme.wiki"]);
    for (const bad of [undefined, null, "com.acme.wiki", { a: 1 }]) expect(searchOffFrom({ [SEARCH_OFF_KEY]: bad }).size).toBe(0);
    expect(searchOffFrom(null).size).toBe(0);
  });

  it("change one app at a time and stay a sorted list without repeats", () => {
    expect(withSearchProvider(new Set(["b.app"]), "a.app", false)).toEqual(["a.app", "b.app"]);
    expect(withSearchProvider(new Set(["a.app", "b.app"]), "a.app", true)).toEqual(["b.app"]);
    expect(withSearchProvider(new Set(["a.app"]), "a.app", false)).toEqual(["a.app"]);
  });
});
