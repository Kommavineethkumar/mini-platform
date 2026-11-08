import { describe, expect, it } from "vitest";
import { explainError, Live, PUBLISH_EVERY_MS } from "../src/live";
import { fakeDeps, settle } from "./fixtures";
import { snapshot } from "./fixtures";

const snaps = (n = 5) => Array.from({ length: n }, (_, i) => snapshot({ t: 1_700_000_000_000 + i * 2000 }));
const rateLimited = (ms: number) => Object.assign(new Error("slow down"), { code: "conflict", detail: { reason: "rate_limited", retryAfterMs: ms } });

describe("the live feed", () => {
  it("asks for the host's history, then a snapshot, then schedules the next look at the chosen interval", async () => {
    const f = fakeDeps(snaps());
    const live = new Live(f.deps);
    await live.start();
    expect(f.calls.map((c) => c.op)).toEqual(["history", "snapshot"]);
    expect(live.snap).not.toBeNull();
    expect(live.hist).toHaveLength(1);
    expect(f.pending()).toHaveLength(1);
    expect(f.pending()[0]!.ms).toBe(2000);
    await f.fire(2000);
    expect(f.calls.map((c) => c.op)).toEqual(["history", "snapshot", "snapshot"]);
    expect(live.hist).toHaveLength(2);
    live.stop();
    expect(f.pending()).toHaveLength(0);
  });

  it("never asks faster than the host's own minimum", async () => {
    const f = fakeDeps(snaps(), { sidebarStatus: true, refreshMs: 200 });
    const live = new Live(f.deps);
    await live.start();
    expect(f.pending()[0]!.ms).toBe(1000);
    live.stop();
  });

  it("asks nothing while hidden and looks at once on return", async () => {
    const f = fakeDeps(snaps());
    const live = new Live(f.deps);
    await live.start();
    live.setHidden(true);
    expect(f.pending()).toHaveLength(0);
    const before = f.calls.length;
    await settle();
    expect(f.calls.length).toBe(before);
    live.setHidden(false);
    await settle();
    expect(f.calls.length).toBe(before + 1);
    expect(f.pending()).toHaveLength(1);
    live.stop();
  });

  it("waits as long as the host says when rate limited, and does not show that as an error", async () => {
    const f = fakeDeps((n) => (n === 0 ? snapshot() : rateLimited(4000)));
    const live = new Live(f.deps);
    await live.start();
    await f.fire(2000);
    expect(live.error).toBeNull();
    expect(f.pending()[0]!.ms).toBe(4250);
    live.stop();
  });

  it("explains a refusal in words and backs off, up to 30 seconds", async () => {
    const f = fakeDeps(() => Object.assign(new Error("no"), { code: "capability_not_granted" }));
    const live = new Live(f.deps);
    await live.start();
    expect(live.error).toMatch(/Allow it in Library/);
    let last = 0;
    for (let i = 0; i < 8; i++) { last = f.pending()[0]!.ms; await f.fire(); }
    expect(last).toBeLessThanOrEqual(30_000);
    expect(f.pending()[0]!.ms).toBe(30_000);
    live.stop();
  });

  it("publishes three sidebar rows, then at most every few seconds", async () => {
    const f = fakeDeps(snaps(10));
    const live = new Live(f.deps);
    await live.start();
    expect(f.sidebar.sets).toHaveLength(1);
    expect((f.sidebar.sets[0] as { id: string }[]).map((e) => e.id)).toEqual(["cpu", "memory", "disk"]);
    await f.fire(2000);
    await f.fire(2000);
    expect(f.sidebar.sets).toHaveLength(1);
    await f.fire(PUBLISH_EVERY_MS);
    expect(f.sidebar.sets).toHaveLength(2);
    live.stop();
  });

  it("removes its rows when the setting is switched off and when the view closes", async () => {
    const f = fakeDeps(snaps(10));
    const live = new Live(f.deps);
    await live.start();
    f.settings.sidebarStatus = false;
    await live.publish(true);
    expect(f.sidebar.removes).toEqual([["cpu", "memory", "disk"]]);
    f.settings.sidebarStatus = true;
    await live.publish(true);
    await live.unpublish();
    expect(f.sidebar.removes).toHaveLength(2);
    live.stop();
  });

  it("keeps working when the sidebar refuses", async () => {
    const f = fakeDeps(snaps());
    f.deps.sidebar.set = async () => { throw new Error("denied"); };
    const live = new Live(f.deps);
    await live.start();
    expect(live.snap).not.toBeNull();
    expect(live.error).toBeNull();
    live.stop();
  });

  it("asks the host to measure the disk again, then looks", async () => {
    const f = fakeDeps(snaps());
    const live = new Live(f.deps);
    await live.start();
    await live.refreshDisk();
    expect(f.calls.some((c) => c.op === "disk" && (c.args as { refresh?: boolean }).refresh === true)).toBe(true);
    expect(f.calls[f.calls.length - 1]!.op).toBe("snapshot");
    expect(live.busy).toBe(false);
    live.stop();
  });
});

describe("explainError", () => {
  it("has plain words for each way the grant can fail", () => {
    expect(explainError({ code: "capability_not_declared" })).toMatch(/latest version/);
    expect(explainError({ code: "unsupported_role" })).toMatch(/cannot report/);
    expect(explainError({ message: "boom" })).toBe("boom");
    expect(explainError(undefined)).toMatch(/will try again/);
  });
});
