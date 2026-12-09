// Kin across apps: a hand-off (an `open.file` intent or `openView` params) names its sender's own row as `kinFrom`; who the
// sender is comes from Mini (the host's intent `from`, the shell's `stampKinSource`), never from the sender's own words.
import { describe, expect, it } from "vitest";
import { KIN_SOURCE_FIELD, checkEntryKin, kinSourceOf, stampKinSource } from "@mini/types";

const AGENT = "dev.mini.agent", BROWSER = "dev.mini.browser";

describe("stampKinSource (the shell, for openView params from a frame)", () => {
  it("turns the sender's id into a link with the calling app", () => {
    expect(KIN_SOURCE_FIELD).toBe("kinFrom");
    expect(stampKinSource({ path: "a.ts", kinFrom: " c1 " }, AGENT)).toEqual({ path: "a.ts", kinFrom: { id: "c1", appId: AGENT } });
  });
  it("replaces a claimed app with the one that really called", () => {
    expect(stampKinSource({ kinFrom: { id: "t7", appId: BROWSER } }, AGENT)).toEqual({ kinFrom: { id: "t7", appId: AGENT } });
  });
  it("takes out a bad id", () => {
    for (const bad of ["", "   ", "t\u00011", 7, null, "x".repeat(201), { id: 3 }]) expect(stampKinSource({ path: "a", kinFrom: bad }, AGENT)).toEqual({ path: "a" });
  });
  it("leaves anything without kinFrom as it is, the same value", () => {
    const p = { path: "a.ts", line: 2 };
    expect(stampKinSource(p, AGENT)).toBe(p);
    expect(stampKinSource(null, AGENT)).toBe(null);
    expect(stampKinSource("x", AGENT)).toBe("x");
    const own = { intent: "open.file", data: { path: "a.pdf", kinFrom: "t7" }, from: AGENT };
    expect(stampKinSource(own, AGENT)).toBe(own);
  });
  it("takes kinFrom out of an intent-shaped hand-off that claims another sender", () => {
    const forged = { intent: "open.file", data: { path: "a.pdf", kinFrom: "t7" }, from: BROWSER };
    expect(stampKinSource(forged, AGENT)).toEqual({ intent: "open.file", data: { path: "a.pdf" }, from: BROWSER });
    expect(kinSourceOf(stampKinSource(forged, AGENT))).toBeNull();
  });
});

describe("kinSourceOf (the receiving app)", () => {
  it("reads an intent's kinFrom with the sender the host stamped", () => {
    expect(kinSourceOf({ intent: "open.file", data: { path: "a.pdf", kinFrom: "t7" }, from: BROWSER })).toEqual({ rel: "opened", id: "t7", appId: BROWSER });
  });
  it("reads stamped view params", () => {
    expect(kinSourceOf(stampKinSource({ path: "a.ts", kinFrom: "c1" }, AGENT))).toEqual({ rel: "opened", id: "c1", appId: AGENT });
  });
  it("is null without a sender, a bad id or anything to read", () => {
    expect(kinSourceOf({ intent: "open.file", data: { path: "a.pdf", kinFrom: "t7" } })).toBeNull();
    expect(kinSourceOf({ path: "a.ts", kinFrom: "c1" })).toBeNull();
    expect(kinSourceOf({ kinFrom: { id: "", appId: AGENT } })).toBeNull();
    expect(kinSourceOf({ intent: "open.file", data: { path: "a.pdf", kinFrom: 7 }, from: BROWSER })).toBeNull();
    expect(kinSourceOf(undefined)).toBeNull();
    expect(kinSourceOf({ path: "a.ts" })).toBeNull();
  });
  it("gives a link the host's check keeps unchanged on the opened row", () => {
    const link = kinSourceOf({ intent: "open.file", data: { path: "a.pdf", kinFrom: "t7" }, from: BROWSER });
    expect(link).not.toBeNull();
    expect(checkEntryKin({ id: "papers/a.pdf", kind: "item", title: "A", from: [link] })).toEqual({ ok: true, from: [link] });
  });
});

