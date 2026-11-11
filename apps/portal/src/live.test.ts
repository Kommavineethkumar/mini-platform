import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_SCOPES, createCoalescer, publishLive, scopesOf, subscribeLive, touches, type LiveScope } from "./live";

describe("scopesOf", () => {
  const e = { type: "portal.invalidate", account: "acme", orgId: "org_1", scopes: ["tasks", "snapshots", "bogus"] };
  it("keeps the known scopes of an event for this account and org", () => {
    expect(scopesOf(e, "acme", "org_1")).toEqual(["tasks", "snapshots"]);
    expect(scopesOf(e, "acme", "acme/org_1")).toEqual(["tasks", "snapshots"]);
  });
  it("ignores other accounts, other orgs and empty scope lists", () => {
    expect(scopesOf(e, "other", "org_1")).toBeNull();
    expect(scopesOf(e, "acme", "org_2")).toBeNull();
    expect(scopesOf({ ...e, scopes: [] }, "acme", "org_1")).toBeNull();
    expect(scopesOf({ ...e, orgId: undefined }, "acme", "org_1")).toBeNull();
    expect(scopesOf(null as any, "acme", "org_1")).toBeNull();
  });
  it("accepts an event without an account when the org matches", () => {
    expect(scopesOf({ orgId: "org_1", scopes: ["tree"] }, "acme", "org_1")).toEqual(["tree"]);
  });
  it("a resync refreshes every scope", () => {
    expect(scopesOf({ type: "portal.resync", account: "acme", orgId: "org_1" }, "acme", "org_1")).toEqual(LIVE_SCOPES);
  });
});

describe("bus", () => {
  it("fans out to subscribers and touches matches any wanted scope", () => {
    const got: string[] = [];
    const off = subscribeLive((s) => { if (touches(s, ["tasks"])) got.push("tasks"); });
    const off2 = subscribeLive(() => { throw new Error("one bad listener"); });
    publishLive(new Set<LiveScope>(["tasks", "tree"]));
    publishLive(new Set<LiveScope>(["catalog"]));
    off(); off2();
    publishLive(new Set<LiveScope>(["tasks"]));
    expect(got).toEqual(["tasks"]);
  });
});

describe("createCoalescer", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("merges a burst into one flush", () => {
    const flushes: string[][] = [];
    const c = createCoalescer((s) => flushes.push([...s].sort()), 400);
    c.add(["tasks"]); c.add(["tasks", "snapshots"]); c.add(["tree"]);
    vi.advanceTimersByTime(399);
    expect(flushes).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(flushes).toEqual([["snapshots", "tasks", "tree"]]);
    c.add(["members"]);
    vi.advanceTimersByTime(400);
    expect(flushes).toHaveLength(2);
  });
  it("holds events while hidden, with no timer running, and flushes when shown", () => {
    const flushes: string[][] = [];
    const c = createCoalescer((s) => flushes.push([...s]), 400);
    c.setVisible(false);
    c.add(["tasks"]); c.add(["catalog"]);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(10_000);
    expect(flushes).toEqual([]);
    c.setVisible(true);
    vi.advanceTimersByTime(400);
    expect(flushes).toEqual([["tasks", "catalog"]]);
  });
  it("hiding mid-wait cancels the timer but keeps what was pending", () => {
    const fn = vi.fn();
    const c = createCoalescer(fn, 400);
    c.add(["tasks"]);
    c.setVisible(false);
    expect(vi.getTimerCount()).toBe(0);
    expect([...c.pending]).toEqual(["tasks"]);
    c.setVisible(true);
    vi.advanceTimersByTime(400);
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it("dispose drops everything", () => {
    const fn = vi.fn();
    const c = createCoalescer(fn, 400);
    c.add(["tasks"]);
    c.dispose();
    c.add(["tree"]);
    vi.advanceTimersByTime(1000);
    expect(fn).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
