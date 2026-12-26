import { describe, expect, it } from "vitest";
import { resolveCommit } from "./omnibox";
import type { Suggestion } from "./suggest";
import { searchUrl } from "./url";

const row = (kind: Suggestion["kind"], url: string, extra: Partial<Suggestion> = {}): Suggestion => ({ kind, title: url, url, label: "", score: 1, ...extra });

describe("resolveCommit with Shift", () => {
  it("searches text that looks like an address", () => {
    expect(resolveCommit("github.com", undefined, { shift: true }, "duckduckgo")).toEqual({ kind: "open", url: searchUrl("github.com", "duckduckgo"), beside: false, forced: true });
  });

  it("searches words with the chosen engine", () => {
    expect(resolveCommit("mini roadmap", undefined, { shift: true }, "google")).toEqual({ kind: "open", url: searchUrl("mini roadmap", "google"), beside: false, forced: true });
  });

  it("ignores a highlighted suggestion: the text in the field is what is searched", () => {
    const c = resolveCommit("git", row("history", "https://github.com/"), { shift: true }, "duckduckgo");
    expect(c).toEqual({ kind: "open", url: searchUrl("git", "duckduckgo"), beside: false, forced: true });
  });

  it("does not switch to a tab row", () => {
    const c = resolveCommit("mail", row("tab", "https://mail.example/", { tabId: "t2" }), { shift: true }, "duckduckgo", "t1");
    expect(c).toEqual({ kind: "open", url: searchUrl("mail", "duckduckgo"), beside: false, forced: true });
  });

  it("opens beside with Alt", () => {
    expect(resolveCommit("github.com", undefined, { shift: true, alt: true }, "duckduckgo")).toMatchObject({ kind: "open", beside: true, forced: true });
  });

  it("makes it a job in the background when the command key is also held", () => {
    expect(resolveCommit("what is this", undefined, { shift: true, meta: true }, "duckduckgo")).toEqual({ kind: "job", query: "what is this" });
  });

  it("keeps the Ask Mini row", () => {
    expect(resolveCommit("what is this", row("ask", "ask:what is this"), { shift: true }, "duckduckgo")).toEqual({ kind: "ask", query: "what is this" });
  });

  it("does nothing for empty text", () => {
    expect(resolveCommit("   ", undefined, { shift: true }, "duckduckgo")).toBeNull();
  });

  it("leaves a tab search alone", () => {
    expect(resolveCommit("@tabs mail", undefined, { shift: true }, "duckduckgo")).toBeNull();
    expect(resolveCommit("@tabs mail", row("tab", "https://mail.example/", { tabId: "t2" }), { shift: true }, "duckduckgo", "t1")).toEqual({ kind: "switch", tabId: "t2" });
  });

  it("is unchanged without Shift", () => {
    expect(resolveCommit("github.com", undefined, {}, "duckduckgo")).toEqual({ kind: "open", url: "https://github.com/", beside: false });
  });
});
