// An app's own room in the person's other places (state/elsewhereStore.ts): the messages the shell reads for it, checked strictly.
import { describe, expect, it } from "vitest";
import { parseAppMessage } from "./bridgeMsg";

const win = {};
const ok = (data: Record<string, unknown>) => parseAppMessage({ data: { mini: 1, ...data }, source: win, origin: "null" }, win, "http://127.0.0.1:7410");

describe("places.count and places.read", () => {
  it("need an id, because the answer is matched by it", () => {
    expect(ok({ type: "places.count", id: "p1" })).toEqual({ type: "places.count", id: "p1" });
    expect(ok({ type: "places.count" })).toBeNull();
    expect(ok({ type: "places.read", room: "sessions" })).toBeNull();
    expect(ok({ type: "places.read", id: "", room: "sessions" })).toBeNull();
  });
  it("read takes a plain room name only, and carries nothing else", () => {
    expect(ok({ type: "places.read", id: "p1", room: "sessions", context: { workspace: "x" }, app: "dev.mini.notes" })).toEqual({ type: "places.read", id: "p1", room: "sessions" });
    for (const room of [undefined, null, 5, "", "Sessions", "1a", "a/b", "../x", "a b", "a?b", "a%2f", "a\n", "a".repeat(41), ["sessions"]]) expect(ok({ type: "places.read", id: "p1", room })).toBeNull();
  });
});

describe("places.look", () => {
  const ASK = { type: "places.look", id: "p1", context: { workspace: "acc/w", account: "acc", org: "o", project: "p" }, room: "s.abc" };
  it("carries the place and the room, and nothing else", () => {
    expect(ok(ASK)).toEqual(ASK);
    expect(ok({ ...ASK, context: { ...ASK.context, role: "owner" }, app: "dev.mini.notes" })).toEqual(ASK);
  });
  it("is dropped without an id, a whole place or a plain room name", () => {
    for (const bad of [{ id: undefined }, { context: undefined }, { context: null }, { context: {} }, { context: { workspace: 5 } }, { context: { workspace: "w", org: 7 } }, { context: "w" },
      ...[undefined, "", "S.a", "s/a", "../s", "s a", "s.a?x", "s.a\n", `s.${"a".repeat(63)}`, ["s.a"]].map((room) => ({ room }))]) expect(ok({ ...ASK, ...bad })).toBeNull();
  });
});

describe("places.take", () => {
  const ASK = { type: "places.take", id: "p1", view: "main", params: { carry: { v: 1 } }, carries: "words", what: { title: "Names", lines: ["One", "Two"], count: 2 } };
  it("passes what it is made of and nothing else", () => {
    expect(ok({ ...ASK, context: { workspace: "x" }, app: "dev.mini.notes", what: { ...ASK.what, by: "u" } })).toEqual(ASK);
    expect(ok({ ...ASK, carries: "shape", what: { title: "Names" } })).toEqual({ ...ASK, carries: "shape", what: { title: "Names" } });
  });
  it("needs an id, a short view, one of the two kinds and a title", () => {
    for (const over of [{ id: "" }, { id: undefined }, { view: "" }, { view: "a/b" }, { view: "a b" }, { view: "a".repeat(41) }, { view: 5 }, { carries: "both" }, { carries: undefined }, { what: undefined }, { what: "Names" }, { what: {} }, { what: { title: " " } }, { what: { title: 5 } }]) expect(ok({ ...ASK, ...over })).toBeNull();
  });
  it("takes a plain object of at most 64 KB of JSON as params", () => {
    const loop: Record<string, unknown> = {}; loop.me = loop;
    for (const params of [undefined, null, "x", [], new Map(), new Date(), loop, { n: 1n }, { t: "é".repeat(33_000) }, { t: "a".repeat(65_536) }]) expect(ok({ ...ASK, params })).toBeNull();
    expect(ok({ ...ASK, params: { t: "a".repeat(65_000), gone: undefined } })).toMatchObject({ params: { t: "a".repeat(65_000) } });
  });
  it("takes at most 1 KB for a shape, which may leave the organisation", () => {
    expect(ok({ ...ASK, carries: "shape", params: { t: "a".repeat(1000) } })).toBeTruthy();
    expect(ok({ ...ASK, carries: "shape", params: { t: "a".repeat(1024) } })).toBeNull();
  });
  it("takes the names a shape has beside it, up to 4 KB, and never with words", () => {
    const withWords = { t: "a".repeat(2000) };
    expect(ok({ ...ASK, carries: "shape", withWords })).toMatchObject({ params: ASK.params, withWords });
    for (const over of [{ withWords }, { carries: "shape", withWords: { t: "a".repeat(4096) } }, { carries: "shape", withWords: "x" }, { carries: "shape", withWords: null }]) expect(ok({ ...ASK, ...over })).toBeNull();
  });
  it("cuts what the dialog shows, and drops control and direction characters", () => {
    expect(ok({ ...ASK, what: { title: `A\n\u202eB${"x".repeat(200)}`, lines: ["y".repeat(200), "", "b", "c"] } })).toMatchObject({ what: { title: `A B${"x".repeat(117)}`, lines: ["y".repeat(140), "b"] } });
    for (const what of [{ title: "N", lines: "x" }, { title: "N", lines: [1] }, { title: "N", count: -1 }, { title: "N", count: 1.5 }, { title: "N", count: "2" }]) expect(ok({ ...ASK, what })).toBeNull();
  });
});
