import { describe, expect, it } from "vitest";
import type { Need } from "../src/shelf/asks";
import { discussLabel, discussWords, isNewNeed, isNews, newsWords, note, shareKeyOf } from "../src/shelf/look";
import { markOf, type SharedFile } from "../src/shelf/shelf";

const ID = "a".repeat(24), amy = { id: "u-amy", name: "Amy" };
const shared = (over: Partial<SharedFile> = {}): SharedFile => ({ v: 1, id: ID, name: "plan.md", size: 10, by: amy, at: 1000, updatedAt: 1000, version: 1, sha256: "0".repeat(64), pieces: 1, copy: "b".repeat(24), ...over });
const need = (over: Partial<Need> = {}): Need => ({ ask: { v: 1, kind: "ask", id: ID, what: "The budget", by: amy, at: 1 }, files: [], mine: false, forMe: false, sending: false, ...over });

describe("a teammate's key", () => {
  it("is the id of a share and nothing else", () => {
    expect(shareKeyOf(ID)).toBe(ID);
    for (const key of ["", "a", "docs/plan.md", "../plan.md", "/etc/passwd", `${ID}\n`, ` ${ID}`, ID.toUpperCase(), "a".repeat(41), "constructor", null, 7, { toString: () => ID }]) expect(shareKeyOf(key)).toBeUndefined();
  });
});

describe("what is new", () => {
  it("is what somebody else shared or updated since it was open, or saved", () => {
    const none = { seen: {}, saved: {} };
    expect(isNews(shared(), none, "me")).toBe(true);
    expect(isNews(shared(), none, "u-amy")).toBe(false);
    expect(isNews(shared({ version: 2 }), { seen: { [ID]: 1 }, saved: {} }, "me")).toBe(true);
    expect(markOf(shared({ version: 2 }), { seen: { [ID]: 1 }, saved: {} }, "me")).toBe("Updated");
    expect(isNews(shared({ version: 2 }), { seen: { [ID]: 1 }, saved: { [ID]: 2 } }, "me")).toBe(false);
    // Looked at, but the copy on the person's disk is still the old one: said in the list, not counted as new.
    expect(isNews(shared({ version: 2 }), { seen: { [ID]: 2 }, saved: { [ID]: 1 } }, "me")).toBe(false);
    expect(markOf(shared({ version: 2 }), { seen: { [ID]: 2 }, saved: { [ID]: 1 } }, "me")).toBe("Updated since you saved a copy");
  });
  it("counts a request that is open, somebody else's and was not on screen yet", () => {
    expect(isNewNeed(need(), {})).toBe(true);
    expect(isNewNeed(need(), { [ID]: 1 })).toBe(false);
    expect(isNewNeed(need({ mine: true }), {})).toBe(false);
    expect(isNewNeed(need({ files: [shared()] }), {})).toBe(false);
  });
  it("notes what was looked at, and forgets what is gone only when the whole list is known", () => {
    const kept: Record<string, number> = { a: 1, b: 2 };
    note(kept, [["c", 3]]);
    expect(kept).toEqual({ a: 1, b: 2, c: 3 });
    note(kept, [["a", 4]], new Set(["a", "c"]));
    expect(kept).toEqual({ a: 4, c: 3 });
  });
});

it("says it in plain words", () => {
  expect(newsWords(0, 0)).toBe("");
  expect(newsWords(1, 0)).toBe("1 new shared file");
  expect(newsWords(2, 2)).toBe("2 new shared files and 2 new requests for a file");
  expect(discussWords({ comments: 0, unread: 0, resolved: false })).toBe("Discuss");
  expect(discussWords({ comments: 3, unread: 1, resolved: true })).toBe("Discuss · 3, 1 new");
  expect(discussWords({ comments: 3, unread: 0, resolved: true })).toBe("Discuss · 3, resolved");
  expect(discussLabel("plan.md", { comments: 1, unread: 1, resolved: false })).toBe("Discuss plan.md, 1 comment, 1 new");
});
