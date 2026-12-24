// An app's own room in the person's other places (state/elsewhereStore.ts): the two messages the shell reads for it, checked strictly.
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
