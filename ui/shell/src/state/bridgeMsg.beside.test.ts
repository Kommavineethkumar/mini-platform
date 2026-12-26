// What sits beside the Agent's view (state/besideViews.ts): the two messages the shell reads for it, checked strictly.
import { describe, expect, it } from "vitest";
import { parseAppMessage } from "./bridgeMsg";

const win = {};
const ok = (data: unknown) => parseAppMessage({ data, source: win, origin: "null" }, win, "http://127.0.0.1:7410");

describe("beside.list", () => {
  it("needs an id, because the answer is matched by it", () => {
    expect(ok({ mini: 1, type: "beside.list", id: "b1" })).toEqual({ type: "beside.list", id: "b1" });
    expect(ok({ mini: 1, type: "beside.list" })).toBeNull();
  });
});

describe("beside.note", () => {
  it("accepts a note id with its title, or null for no open note", () => {
    expect(ok({ mini: 1, type: "beside.note", note: { id: "n1", title: "Quarterly plan" } })).toEqual({ type: "beside.note", note: { id: "n1", title: "Quarterly plan" } });
    expect(ok({ mini: 1, type: "beside.note", note: null })).toEqual({ type: "beside.note", note: null });
  });
  it("refuses a missing, empty or malformed note", () => {
    expect(ok({ mini: 1, type: "beside.note" })).toBeNull();
    expect(ok({ mini: 1, type: "beside.note", note: { id: "", title: "x" } })).toBeNull();
    expect(ok({ mini: 1, type: "beside.note", note: { id: "n1", title: 5 } })).toBeNull();
    expect(ok({ mini: 1, type: "beside.note", note: "n1" })).toBeNull();
  });
  it("refuses control characters and long ids, and carries no payload beyond id and title", () => {
    expect(ok({ mini: 1, type: "beside.note", note: { id: "n\u0000", title: "x" } })).toBeNull();
    expect(ok({ mini: 1, type: "beside.note", note: { id: "n".repeat(201), title: "x" } })).toBeNull();
    expect(ok({ mini: 1, type: "beside.note", note: { id: "n1", title: "x", body: "secret" } })).toEqual({ type: "beside.note", note: { id: "n1", title: "x" } });
  });
});

describe("beside.item", () => {
  it("accepts a thing by its kind, ids and title, or null for none", () => {
    for (const item of [{ kind: "task", id: "t_1", title: "Call the plumber" }, { kind: "event", id: "e1", day: "2026-12-28", title: "Design review" }, { kind: "document", path: "papers/lease.pdf", title: "Lease" }, { kind: "file", path: "plan.md" }, { kind: "app", id: "p1", title: "Plant diary" }])
      expect(ok({ mini: 1, type: "beside.item", item })).toEqual({ type: "beside.item", item });
    expect(ok({ mini: 1, type: "beside.item", item: null })).toEqual({ type: "beside.item", item: null });
  });
  it("keeps none of its words, and one bounded line of a title", () => {
    expect(ok({ mini: 1, type: "beside.item", item: { kind: "task", id: "t_1", title: "  Call\nthe plumber ", quote: "secret", notes: "secret", place: { workspace: "w" } } }))
      .toEqual({ type: "beside.item", item: { kind: "task", id: "t_1", title: "Call the plumber" } });
    expect((ok({ mini: 1, type: "beside.item", item: { kind: "task", id: "t_1", title: "x".repeat(900) } }) as { item: { title: string } }).item.title).toHaveLength(120);
  });
  it("refuses a page, a note, a chat, a path out of the workspace and what does not read", () => {
    for (const item of [undefined, "t_1", {}, { kind: "page", url: "https://example.com" }, { kind: "note", id: "n1" }, { kind: "chat", id: "c1" }, { kind: "file", path: "../secret" }, { kind: "event", id: "e1" }, { kind: "task", id: "t\u0000" }])
      expect(ok({ mini: 1, type: "beside.item", item })).toBeNull();
  });
});
