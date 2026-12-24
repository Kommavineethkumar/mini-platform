import { describe, expect, it } from "vitest";
import { createReuseTracker, sha256Hex } from "../src/reuse";

const bytes = (text: string) => new TextEncoder().encode(text);
const salt = new Uint8Array(16).fill(7);

describe("password fingerprints", () => {
  it("computes SHA-256", () => {
    expect(sha256Hex(bytes(""))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex(bytes("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex(bytes("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"))).toBe("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1");
    expect(sha256Hex(bytes("a".repeat(1000)))).toBe("41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3");
  });
});

describe("reused passwords", () => {
  it("marks logins that reuse a password", () => {
    const t = createReuseTracker(salt);
    t.note("a", "same-secret");
    t.note("b", "other-secret");
    t.note("c", "same-secret");
    t.note("d", "same-secret");
    const groups = t.groups(["a", "b", "c", "d"]);
    expect([...groups.keys()].sort()).toEqual(["a", "c", "d"]);
    expect(groups.get("a")).toEqual(["c", "d"]);
    expect(groups.get("c")).toEqual(["a", "d"]);
    expect(groups.has("b")).toBe(false);
  });

  it("does not mark a login whose twin was deleted, and forgets on request", () => {
    const t = createReuseTracker(salt);
    t.note("a", "same-secret");
    t.note("c", "same-secret");
    expect(t.groups(["a"]).size).toBe(0);
    t.forget("c");
    expect(t.groups(["a", "c"]).size).toBe(0);
  });

  it("drops the fingerprint of a login that was changed elsewhere, since its password may be another one now", () => {
    const t = createReuseTracker(salt);
    t.note("a", "same-secret");
    t.note("b", "same-secret");
    t.settle([{ id: "a", updatedAt: 1 }, { id: "b", updatedAt: 1 }]);
    t.settle([{ id: "a", updatedAt: 1 }, { id: "b", updatedAt: 1 }, { id: "c", updatedAt: 5 }]);
    expect(t.groups(["a", "b"]).size).toBe(2);
    t.settle([{ id: "a", updatedAt: 2 }, { id: "b", updatedAt: 1 }]);
    expect(t.groups(["a", "b"]).size).toBe(0);
    // Saved here again: the new time is this save's own.
    t.note("a", "same-secret");
    t.settle([{ id: "a", updatedAt: 3 }, { id: "b", updatedAt: 1 }]);
    expect(t.groups(["a", "b"]).size).toBe(2);
  });

  it("treats passwords exactly: case and spaces matter, an empty one is never noted", () => {
    const t = createReuseTracker(salt);
    t.note("a", "Secret");
    t.note("b", "secret");
    t.note("c", "secret ");
    t.note("d", "");
    t.note("e", "");
    expect(t.groups(["a", "b", "c", "d", "e"]).size).toBe(0);
  });

  it("never keeps or shows the password itself", () => {
    const t = createReuseTracker(salt);
    const secret = "correct horse battery staple";
    t.note("a", secret);
    t.note("b", secret);
    const seen = JSON.stringify([t, [...t.groups(["a", "b"])], Object.entries(t)]);
    expect(seen).not.toContain(secret);
    expect(seen).not.toContain("horse");
    // What is kept is salted: another session's fingerprint of the same password differs, and it is not the bare hash.
    const mine = t.fingerprintOf("a");
    expect(mine).toMatch(/^[0-9a-f]{64}$/);
    expect(mine).not.toBe(sha256Hex(bytes(secret)));
    const other = createReuseTracker(new Uint8Array(16).fill(9));
    other.note("a", secret);
    expect(other.fingerprintOf("a")).not.toBe(mine);
  });

  it("makes its own random salt when none is given", () => {
    const one = createReuseTracker();
    const two = createReuseTracker();
    one.note("a", "x1");
    two.note("a", "x1");
    expect(one.fingerprintOf("a")).not.toBe(two.fingerprintOf("a"));
  });
});
