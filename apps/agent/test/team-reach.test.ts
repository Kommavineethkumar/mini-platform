import { describe, expect, it } from "vitest";
import { reachesOf } from "../src/core/team/reach";
import type { ConvItem } from "../src/core/types";

const chat = (...ids: string[]) => ids.map((id) => ({ id, kind: id[0] === "u" ? "user" : id[0] === "n" ? "note" : "run", runId: id, text: id, at: 1 })) as ConvItem[];
const sent = (ids: string[], kept: string[] = []) => ({ s1: { chat: "c1", sent: ids, kept } });

describe("how far the team can read", () => {
  it("is after the last message that was there, with how many were left out", () => {
    expect(reachesOf(chat("u1", "r1", "u2", "r2", "u3"), sent(["u1", "r2"], ["r1", "u2"]))).toEqual([{ share: "s1", after: "r2", went: 2, without: 2 }]);
    expect(reachesOf(chat("u1", "r1", "u2", "r2"), sent(["u1"], ["r1"]))).toEqual([{ share: "s1", after: "r1", went: 1, without: 1 }]);
  });
  it("is not said when nothing came after, or only a line of the chat's own", () => {
    expect(reachesOf(chat("u1", "r1"), sent(["u1", "r1"]))).toEqual([]);
    expect(reachesOf(chat("u1", "r1", "n1"), sent(["u1", "r1"]))).toEqual([]);
    expect(reachesOf([], sent(["u1"]))).toEqual([]);
  });
  it("is not said in a version of the chat that holds none of what was shared", () => {
    expect(reachesOf(chat("u7", "r7"), sent(["u1", "r1"]))).toEqual([]);
    expect(reachesOf(chat("u1", "r1", "u2"), sent(["r9"], ["u1"]))).toEqual([]);
  });
});
