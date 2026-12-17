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
