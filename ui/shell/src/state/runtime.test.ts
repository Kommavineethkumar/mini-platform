import { describe, expect, it } from "vitest";
import { absorbHandoff, createRuntime, handoffKey, isRuntimeId, MAX_TRANSFER_JSON, MAX_TRANSFER_VIEWS, newRuntimeId, parseTransfer, parseTransfers, releaseHandoff, toTransfer, transferFits } from "./runtime";

describe("runtime ids", () => {
  it("are rt_ plus ten base36 characters", () => {
    expect(newRuntimeId()).toMatch(/^rt_[a-z0-9]{10}$/);
    expect(newRuntimeId(() => 0)).toBe("rt_0000000000");
    expect(isRuntimeId("rt_abcdefghij")).toBe(true);
    expect(isRuntimeId("rt_ABC")).toBe(false);
    expect(isRuntimeId(7)).toBe(false);
  });
  it("a new runtime starts empty and keeps a valid given id", () => {
    expect(createRuntime("win_2", "ws", { id: "rt_abcdefghij", now: 5 })).toEqual({ id: "rt_abcdefghij", windowId: "win_2", workspace: "ws", createdAt: 5, handoff: {} });
    const r = createRuntime("main", "", { id: "nope" });
    expect(isRuntimeId(r.id)).toBe(true);
    expect(r.id).not.toBe("nope");
  });
});

describe("view transfers", () => {
  it("carry only app, view, params, size and handoff", () => {
    const item = { id: "v_1", slot: "pane", appId: "a", viewId: "main", params: { q: 1 }, size: 2 };
    expect(toTransfer(item, { title: "Notes", subtitle: " " })).toEqual({ appId: "a", viewId: "main", params: { q: 1 }, size: 2, handoff: { title: "Notes" } });
    expect(toTransfer({ appId: "a", viewId: "main", params: null, size: 0 })).toEqual({ appId: "a", viewId: "main" });
  });
  it("are limited in size", () => {
    expect(transferFits({ appId: "a", viewId: "main", params: "x".repeat(100) })).toBe(true);
    expect(transferFits({ appId: "a", viewId: "main", params: "x".repeat(MAX_TRANSFER_JSON) })).toBe(false);
    const loop: Record<string, unknown> = {}; loop.self = loop;
    expect(transferFits({ appId: "a", viewId: "main", params: loop })).toBe(false);
  });
  it("are rebuilt field by field when they arrive", () => {
    expect(parseTransfer({ appId: "a", viewId: "main", token: "secret", id: "v_9", slot: "dock" })).toEqual({ appId: "a", viewId: "main" });
    expect(parseTransfer({ appId: "a", viewId: "main", handoff: { title: "T", extra: 1 } })).toEqual({ appId: "a", viewId: "main", handoff: { title: "T" } });
    expect(parseTransfer({ appId: "../x", viewId: "main" })).toBeNull();
    expect(parseTransfer({ appId: "a" })).toBeNull();
    expect(parseTransfer([])).toBeNull();
    expect(parseTransfer({ appId: "a", viewId: "main", params: "x".repeat(MAX_TRANSFER_JSON) })).toBeNull();
  });
  it("a list is one to four well-formed transfers, or nothing", () => {
    const v = { appId: "a", viewId: "main" };
    expect(parseTransfers([v, v])).toHaveLength(2);
    expect(parseTransfers([])).toBeNull();
    expect(parseTransfers(Array(MAX_TRANSFER_VIEWS + 1).fill(v))).toBeNull();
    expect(parseTransfers([v, { appId: 3 }])).toBeNull();
    expect(parseTransfers("x")).toBeNull();
  });
});

describe("handoff", () => {
  const s = createRuntime("main", "ws", { now: 1 });
  const v = { appId: "a", viewId: "main", handoff: { title: "Notes" } };
  it("arrives with the views and leaves with them", () => {
    const got = absorbHandoff(s, [v, { appId: "b", viewId: "main" }]);
    expect(got.handoff).toEqual({ [handoffKey(v)]: { title: "Notes" } });
    expect(s.handoff).toEqual({});
    expect(releaseHandoff(got, [v]).handoff).toEqual({});
  });
  it("returns the same session when nothing changes", () => {
    expect(absorbHandoff(s, [{ appId: "b", viewId: "main" }])).toBe(s);
    expect(releaseHandoff(s, [v])).toBe(s);
  });
});
