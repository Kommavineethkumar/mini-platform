// "Went to" (labs): what an app may ask for, what is refused, and what comes back.
import { describe, expect, it, vi } from "vitest";
import { backIds, parseLinkAnswers, parseLinkOpen, parseLinksOf } from "@mini/types/links";
import { makeLinks } from "../src/links";

describe("the ids of a way back", () => {
  it("are the item's own, not where in it to look", () => {
    expect(backIds({ view: "main", params: { event: "e1", day: "2026-12-28", quote: "words", list: ["x"], n: 4 } })).toEqual(["4", "e1"]);
    expect(backIds({ view: "main", params: {} })).toEqual([]);
    expect(backIds("e1")).toEqual([]);
    expect(backIds({ params: { a: "x".repeat(201) } })).toEqual([]);
  });
});

describe("messages", () => {
  it("links.of needs its id and one to six short texts", () => {
    expect(parseLinksOf("a1", { ids: ["n1"], extra: 1 })).toEqual({ id: "a1", ids: ["n1"] });
    for (const [id, raw] of [[undefined, { ids: ["n1"] }], ["", { ids: ["n1"] }], ["a1", {}], ["a1", { ids: [] }], ["a1", { ids: "n1" }], ["a1", { ids: [1] }], ["a1", { ids: [" "] }], ["a1", { ids: ["x".repeat(201)] }], ["a1", { ids: Array(7).fill("n") }], ["a1", null]] as const) expect(parseLinksOf(id, raw)).toBeNull();
  });
  it("links.open takes only a handle", () => {
    expect(parseLinkOpen({ handle: "0f1e2d3c-aaaa" })).toBe("0f1e2d3c-aaaa");
    for (const raw of [{}, { handle: "short" }, { handle: "dev.mini.notes/x" }, { handle: 4 }, { handle: "x".repeat(65) }, null]) expect(parseLinkOpen(raw)).toBeNull();
  });
  it("an answer that is not one is left out", () => {
    expect(parseLinkAnswers([{ app: "Board", kind: "task", at: 5, handle: "12345678", params: { a: 1 } }, { app: "", at: 5, handle: "12345678" }, { app: "X", at: 5, handle: "no" }, 3])).toEqual([{ app: "Board", kind: "task", at: 5, handle: "12345678" }]);
    expect(parseLinkAnswers(undefined)).toEqual([]);
  });
});

describe("mini.links.of", () => {
  it("asks by id only and opens by handle", async () => {
    const request = vi.fn(async () => ({ links: [{ app: "Board", kind: "task", at: 5, handle: "12345678" }] })), post = vi.fn();
    const [link] = await makeLinks(request, post).of({ view: "main", params: { noteId: "n1", quote: "private words" } });
    expect(request).toHaveBeenCalledWith("links.of", { ids: ["n1"] }, expect.any(Number));
    expect(link).toMatchObject({ app: "Board", kind: "task", at: 5 });
    expect(link).not.toHaveProperty("handle");
    link?.open();
    expect(post).toHaveBeenCalledWith({ handle: "12345678" });
  });
  it("is empty, never an error, when the shell does not know it or there is nothing to ask by", async () => {
    const request = vi.fn(async () => { throw new Error("no"); });
    expect(await makeLinks(request, vi.fn()).of({ view: "main", params: { noteId: "n1" } })).toEqual([]);
    expect(await makeLinks(request, vi.fn()).of({ view: "main", params: {} })).toEqual([]);
    expect(request).toHaveBeenCalledTimes(1);
  });
});
