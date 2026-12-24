// Pages dropped on a view (`mini.pages`, CONTRACT § 5 "Pages dropped on a view").
import { describe, expect, it } from "vitest";
import { PAGES_MAX, parsePagesAnswer, parsePagesInto, parsePagesTaken, parseTakenPage, REASON_MAX } from "../src/pages";
import { readyMini, tick } from "./harness";

describe("the checks (shared with the shell)", () => {
  it("keeps an address as every source is kept, with one plain title line", () => {
    expect(parseTakenPage({ url: "https://me:pw@tides.example/a?v=1&token=abc&utm_source=x#top", title: "Tides\n and\u202e harbours", tabId: "t1", private: false }))
      .toEqual({ url: "https://tides.example/a?v=1", title: "Tides and harbours", tabId: "t1" });
    for (const url of ["", "mini://newtab", "javascript:alert(1)", "file:///etc/passwd", "about:blank", 4, null, undefined]) expect(parseTakenPage({ url, title: "x" })).toBeNull();
    // Not loaded yet: the Browser names the tab by its address, and the part left out of the address must not come back in the title.
    expect(parseTakenPage({ url: "https://www.a.example/x?token=abc", title: "a.example/x?token=abc" })).toEqual({ url: "https://www.a.example/x" });
    expect(parseTakenPage({ url: "https://a.example/", tabId: "t\n1" })).toEqual({ url: "https://a.example/" });
  });
  it("takes each page once, a point only when both numbers are real, and nothing when no page is left", () => {
    expect(parsePagesTaken({ pages: [{ url: "https://a.example/" }, { url: "https://a.example/#b" }, { url: "mini://x" }], at: { x: 4, y: Number.NaN }, extra: 1 })).toEqual({ pages: [{ url: "https://a.example/" }] });
    expect(parsePagesTaken({ pages: [{ url: "https://a.example/" }], at: { x: 4, y: 9, z: 1 } })?.at).toEqual({ x: 4, y: 9 });
    for (const bad of [null, {}, { pages: [] }, { pages: "x" }, { pages: [{ url: "" }] }, { pages: Array(PAGES_MAX + 1).fill({ url: "https://a.example/" }) }]) expect(parsePagesTaken(bad)).toBeNull();
  });
  it("reads anything but a plain yes as a no, in one line of words", () => {
    expect(parsePagesAnswer({ ok: true, reason: "x" })).toEqual({ ok: true });
    expect(parsePagesAnswer({ ok: "true" })).toEqual({ ok: false, reason: "" });
    expect(parsePagesAnswer({ ok: false, reason: " View\nonly\u202e. " })).toEqual({ ok: false, reason: "View only ." });
    expect(parsePagesAnswer({ ok: false, reason: "a".repeat(900) })).toEqual({ ok: false, reason: "a".repeat(REASON_MAX) });
    expect(parsePagesAnswer(undefined)).toEqual({ ok: false, reason: "" });
  });
  it("knows three places a page can go", () => {
    expect(["board", "note", "chat", "dashboard", "file", null, 1].map(parsePagesInto)).toEqual(["board", "note", "chat", "dashboard", null, null, null]);
  });
});

describe("mini.pages over the bridge", () => {
  it("says what the view shows takes once per change, and null for nothing", async () => {
    const { mini, shell } = await readyMini();
    for (const what of [null, "note", "note", "board", null] as const) mini.pages.into(what);
    await tick(5);
    expect(shell.fromApp.filter((m) => m.type === "pages.into").map((m) => m.into)).toEqual(["note", "board", null]);
  });

  it("gives the app checked pages and answers with its words", async () => {
    const { mini, shell } = await readyMini();
    const got: unknown[] = [];
    mini.pages.onTake((taken) => { got.push(taken); return got.length > 1 ? { ok: false, reason: "This note is view only." } : { ok: true }; });
    shell.send({ type: "command", name: "pages.take", id: "p1", args: { pages: [{ url: "https://a.example/?token=x", title: "A" }], at: { x: 1, y: 2 } } });
    shell.send({ type: "command", name: "pages.take", id: "p2", args: { pages: [{ url: "https://b.example/" }] } });
    shell.send({ type: "command", name: "pages.take", id: "p3", args: { pages: [{ url: "" }] } });
    await tick(20);
    const answer = (id: string) => shell.fromApp.find((m) => m.type === "commandResult" && m.re === id)?.output;
    expect(got).toEqual([{ pages: [{ url: "https://a.example/", title: "A" }], at: { x: 1, y: 2 } }, { pages: [{ url: "https://b.example/" }] }]);
    expect(answer("p1")).toEqual({ ok: true });
    expect(answer("p2")).toEqual({ ok: false, reason: "This note is view only." });
    expect(answer("p3")).toMatchObject({ ok: false });
  });
});
