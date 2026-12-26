import { describe, expect, it } from "vitest";
import { bareId, pageBody, parseBody, parseShares, shareKind, shareOf, type ShareBody, type TeamShare } from "./projectShare";

const snap = (x: object = {}) => ({ id: "snap_1", kind: "note", title: "Plan", projectId: "p1", createdBy: { id: "u1", name: "Ana" }, createdAt: 1000, expiresAt: 9000, bytes: 40, ...x });

describe("what can be shared", () => {
  it("is a web page as its address and a note as a copy, and nothing that opens only for its owner", () => {
    expect(shareKind({ appId: "dev.mini.browser", kind: "tab", url: "https://a.test/" })).toBe("page");
    expect(shareKind({ appId: "dev.mini.browser", kind: "tab", url: "file:///etc/x" })).toBeNull();
    expect(shareKind({ appId: "dev.mini.notes", kind: "item" })).toBe("note");
    expect(shareKind({ appId: "dev.mini.agent", kind: "chat" })).toBeNull();
    expect(shareKind({ appId: "dev.mini.editor", kind: "item" })).toBeNull();
  });
  it("reads a page back, also one the Browser sent with an excerpt, and cuts a sign-in out of the address", () => {
    expect(parseBody(pageBody("https://a.test/x?q=1"))).toEqual({ kind: "page", url: "https://a.test/x?q=1" });
    expect(parseBody(`${pageBody("https://a.test/")}\n\nWhat I saw`)).toEqual({ kind: "page", url: "https://a.test/" });
    expect(parseBody(pageBody("https://me:pw@a.test/?token=abc"))).toEqual({ kind: "page", url: "https://a.test/" });
  });
  it("never makes a press of anything but a web address", () => {
    for (const u of ["javascript:alert(1)", "file:///etc/passwd", "mini://x", ""]) expect(parseBody(pageBody(u)).kind).toBe("note");
    expect(parseBody(null)).toEqual({ kind: "note", text: "" });
  });
});

describe("the team's list", () => {
  it("keeps live things of this project, newest first, and knows which are mine", () => {
    const list = parseShares({ snapshots: [snap(), snap({ id: "b", createdAt: 2000, createdBy: { id: "u2", name: "Ben" } }), snap({ id: "c", projectId: "p2" }), snap({ id: "d", expiresAt: 10 }), snap({ id: "e", revokedAt: 5 }), snap({ id: "f", kind: "report" }), null, 4] }, "p1", "u1", 5000);
    expect(list.map((s) => [s.id, s.mine, s.by])).toEqual([["b", false, "Ben"], ["snap_1", true, "Ana"]]);
  });
  it("answers nothing for an answer that does not read, and never claims a share with no id of mine", () => {
    expect(parseShares({ error: 1 }, "p1", "u1", 0)).toEqual([]);
    expect(parseShares({ snapshots: [snap({ createdBy: {} })] }, "p1", "", 0)[0]?.mine).toBe(false);
  });
  it("cleans and cuts a teammate's words", () => {
    const [s] = parseShares({ snapshots: [snap({ title: `a\u202Eb\n${"x".repeat(400)}` })] }, "p1", "u2", 0);
    expect(s?.title.startsWith("a b x")).toBe(true);
    expect(s?.title.length).toBeLessThanOrEqual(120);
  });
});

describe("which of my things are shared", () => {
  const mine: TeamShare = { id: "s", title: "x", by: "A", mine: true, at: 1, bytes: 1 };
  const bodies = new Map<string, ShareBody>([["s", { kind: "page", url: "https://a.test/" }]]);
  it("finds a page by its address and a note by the copy noted for it, never a teammate's", () => {
    expect(shareOf({ kind: "tab", url: "https://a.test/" }, [mine], bodies)?.id).toBe("s");
    expect(shareOf({ kind: "tab", url: "https://b.test/" }, [mine], bodies)).toBeUndefined();
    expect(shareOf({ kind: "item", shareId: "s" }, [mine], new Map())?.id).toBe("s");
    expect(shareOf({ kind: "item", shareId: "gone" }, [mine], new Map())).toBeUndefined();
    expect(shareOf({ kind: "item" }, [mine], new Map())).toBeUndefined();
    expect(shareOf({ kind: "tab", url: "https://a.test/" }, [{ ...mine, mine: false }], bodies)).toBeUndefined();
  });
  it("takes the account off an id", () => { expect(bareId("a1/p1")).toBe("p1"); expect(bareId("p1")).toBe("p1"); });
});
