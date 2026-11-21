import { describe, expect, it } from "vitest";
import { grantBody, jobBody, jobIsOpen, jobStateLine, normJob, normPools, parseNumbers, retryAfterSeconds, runnerState, shareFull, shareLine, unallocated } from "./compute";
import { SECTIONS, can, canOpenSection } from "./perms";

const counts = { queued: 1, running: 2, done: 3, failed: 0 };

describe("normPools", () => {
  it("reads owned and granted pools and tolerates a missing field", () => {
    const p = normPools({
      owned: [{ id: "p1", name: "Shared", status: "open", maxQueue: 20, leaseMs: 60000, queued: 4, teams: [{ id: "o1", name: "A", maxConcurrent: 2, maxQueued: 5, counts }], runners: [{ id: "r1", name: "r", status: "ready", kinds: ["mock.complete"], online: true }] }],
      granted: [{ id: "p2", name: "Theirs", owner: "Acme", queueDepth: 3, share: { maxConcurrent: 1, maxQueued: 2, counts }, runners: [{ name: "r", status: "ready", kinds: [], online: false }] }],
    });
    expect(p.owned[0].teams[0].counts.running).toBe(2);
    expect(p.owned[0].runners[0].accepts).toEqual([]);
    expect(p.owned[0].runners[0].needsCleanup).toBe(false);
    expect(p.granted[0].owner).toBe("Acme");
    expect(normPools(null)).toEqual({ owned: [], granted: [] });
  });
  it("a team's view of a runner carries no id and no token", () => {
    const g = normPools({ granted: [{ id: "p", runners: [{ name: "r", status: "ready", id: "secret", token: "mrt_x" }] }] }).granted[0].runners[0];
    expect(Object.keys(g).sort()).toEqual(["kinds", "name", "online", "status"]);
  });
});

describe("readings", () => {
  it("says how much of the share is in use and when it is full", () => {
    const s = { maxConcurrent: 3, maxQueued: 5, counts };
    expect(shareLine(s)).toBe("2 of 3 running · 1 of 5 waiting");
    expect(shareFull(s)).toBe(false);
    expect(shareFull({ ...s, counts: { ...counts, queued: 5 } })).toBe(true);
  });
  it("names runner states, with drain and clean-up ahead of ready", () => {
    expect(runnerState({ status: "ready", online: true }).label).toBe("Ready");
    expect(runnerState({ status: "ready", online: false }).label).toBe("Offline");
    expect(runnerState({ status: "ready", online: true, needsCleanup: true }).label).toBe("Cleaning up");
    expect(runnerState({ status: "draining", online: true }).label).toBe("Draining");
    expect(runnerState({ status: "drained", online: false }).label).toBe("Drained");
  });
  it("explains why a job is where it is, and never offers another host", () => {
    const j = normJob({ id: "j", state: "queued", waiting: "no_eligible_runner", attempts: 0, maxAttempts: 2 });
    expect(jobStateLine(j)).toContain("not run anywhere else");
    expect(jobStateLine(normJob({ state: "queued", ahead: 2 }))).toContain("2 of your team's jobs ahead");
    expect(jobStateLine(normJob({ state: "leased", attempts: 2, maxAttempts: 2 }))).toBe("Running · attempt 2 of 2");
    expect(jobStateLine(normJob({ state: "failed", error: "lease_expired" }))).toContain("stopped answering");
    expect(jobStateLine(normJob({ state: "cancelled", error: "grant_removed" }))).toContain("access to this pool was removed");
    expect(jobIsOpen(normJob({ state: "leased" }))).toBe(true);
    expect(jobIsOpen(normJob({ state: "done" }))).toBe(false);
  });
  it("reads the retry hint of a full share", () => {
    expect(retryAfterSeconds({ retryAfterMs: 2000 })).toBe(2);
    expect(retryAfterSeconds({ retryAfterMs: 100 })).toBe(1);
    expect(retryAfterSeconds(undefined)).toBeNull();
    expect(retryAfterSeconds({ retryAfterMs: "x" })).toBeNull();
  });
});

describe("job forms", () => {
  it("parses numbers and rejects anything else", () => {
    expect(parseNumbers("1, 2.5\n-3  4e2")).toEqual([1, 2.5, -3, 400]);
    expect(parseNumbers("1, two")).toBeNull();
    expect(parseNumbers("Infinity")).toBeNull();
    expect(parseNumbers("")).toEqual([]);
  });
  it("builds the data job body and says what is wrong", () => {
    expect(jobBody({ kind: "data.summarize", values: "1 2 3", op: "mean" })).toEqual({ body: { kind: "data.summarize", input: { values: [1, 2, 3], op: "mean" } } });
    expect(jobBody({ kind: "data.summarize", values: "", op: "sum" })).toEqual({ error: "Enter at least one number." });
    expect(jobBody({ kind: "data.summarize", values: "a", op: "sum" })).toHaveProperty("error");
  });
  it("builds the mock provider body from the prompt alone", () => {
    expect(jobBody({ kind: "mock.complete", prompt: "  hello  " })).toEqual({ body: { kind: "mock.complete", input: { prompt: "hello" } } });
    expect(jobBody({ kind: "mock.complete", prompt: "  " })).toHaveProperty("error");
    expect(jobBody({ kind: "mock.complete", prompt: "x".repeat(4001) })).toHaveProperty("error");
  });
});

describe("grants", () => {
  const pool = { maxQueue: 10, teams: [{ id: "a", maxQueued: 4 }, { id: "b", maxQueued: 3 }] };
  it("keeps the shares within the pool's queue", () => {
    expect(unallocated(pool)).toBe(3);
    expect(grantBody({ team: "c", maxConcurrent: "1", maxQueued: "3" }, pool)).toEqual({ body: { team: "c", maxConcurrent: 1, maxQueued: 3 } });
    expect(grantBody({ team: "c", maxConcurrent: "1", maxQueued: "4" }, pool)).toHaveProperty("error");
  });
  it("lets a team's own share be changed without counting it twice", () => {
    expect(grantBody({ team: "a", maxConcurrent: "1", maxQueued: "7" }, pool, "a")).toHaveProperty("body");
    expect(grantBody({ team: "a", maxConcurrent: "1", maxQueued: "8" }, pool, "a")).toHaveProperty("error");
  });
  it("refuses values the server would refuse", () => {
    for (const [c, q] of [["0", "1"], ["33", "1"], ["1.5", "1"], ["1", "0"], ["1", "11"], ["x", "1"]]) expect(grantBody({ team: "c", maxConcurrent: c, maxQueued: q }, pool), `${c}/${q}`).toHaveProperty("error");
    expect(grantBody({ team: " ", maxConcurrent: "1", maxQueued: "1" }, pool)).toHaveProperty("error");
  });
});

describe("the section", () => {
  it("is open to every role, and only owners and admins run pools", () => {
    expect(SECTIONS.some((s) => s.id === "compute")).toBe(true);
    for (const r of ["owner", "admin", "approver", "developer", "member", "guest"]) expect(canOpenSection("compute", r)).toBe(true);
    expect(can("admin", "compute.manage")).toBe(true);
    expect(can("member", "compute.manage")).toBe(false);
  });
});
