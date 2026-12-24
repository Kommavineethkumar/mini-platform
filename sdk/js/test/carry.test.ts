// What a view answers when the person takes it along on their phone: the shape of a send, and nothing more of it.
import { describe, expect, it, vi } from "vitest";
import { VIEW_CARRY, answerCarry, parseCarry } from "../src/carry";

describe("taking along what a view shows", () => {
  it("keeps a page, words, a way back or a reason, and drops the rest", () => {
    const back = { view: "main", params: { noteId: "n1" } };
    expect(parseCarry({ intent: "share.text", data: { title: " Trip\nplan ", text: "a\nb", back, people: ["x"] }, app: "x" })).toEqual({ intent: "share.text", data: { title: "Trip plan", text: "a\nb", back } });
    expect(parseCarry({ intent: "share.url", data: { url: "https://a.example/", excerpt: "secret" } })).toEqual({ intent: "share.url", data: { url: "https://a.example/" } });
    expect(parseCarry({ no: "This is a private page, so it stays here." })).toEqual({ no: "This is a private page, so it stays here." });
  });
  it("is nothing for anything else", () => {
    for (const bad of [null, "x", {}, { intent: "share.file", data: { path: "/etc" } }, { intent: "share.text", data: { text: "  " } }, { intent: "share.url", data: { url: "x".repeat(9000) } }, { intent: "share.text" }]) expect(parseCarry(bad)).toBeNull();
    expect(parseCarry({ intent: "share.text", data: { text: "x".repeat(300_000), back: { view: "", params: {} } } })).toEqual({ intent: "share.text", data: { text: "x".repeat(200_000) } });
  });
  it("is answered when the shell asks, and an older host is left alone", async () => {
    const off = vi.fn(), handle = vi.fn((_name: string, _fn: (i: unknown) => unknown) => off);
    expect(answerCarry({ handle }, () => ({ intent: "share.text", data: { text: "a" } }))).toBe(off);
    expect(handle.mock.calls[0]?.[0]).toBe(VIEW_CARRY);
    expect(await handle.mock.calls[0]?.[1]({})).toEqual({ intent: "share.text", data: { text: "a" } });
    expect(answerCarry({}, () => null)).toBeTypeOf("function");
    expect(answerCarry({ handle: () => { throw new Error("no"); } }, () => null)).toBeTypeOf("function");
  });
});
