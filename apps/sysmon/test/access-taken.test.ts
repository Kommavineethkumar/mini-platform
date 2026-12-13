import { describe, expect, it } from "vitest";
import { Live } from "../src/live";
import { METRICS_CAP, libraryTarget, metricsBack, metricsLost, refusedAccess, takenBanner } from "../src/accessTaken";
import { fakeDeps, settle, snapshot } from "./fixtures";

const refused = () => Object.assign(new Error("not granted"), { code: "capability_not_granted" });
const lost = { lost: [METRICS_CAP], back: [] };
const back = { lost: [], back: [METRICS_CAP] };

describe("what System Monitor makes of the word", () => {
  it("follows only its own area, and an id on both sides says nothing", () => {
    expect(metricsLost(lost)).toBe(true);
    expect(metricsLost({ lost: ["host.fs"], back: [] })).toBe(false);
    expect(metricsLost({ lost: [METRICS_CAP], back: [METRICS_CAP] })).toBe(false);
    expect(metricsBack(back)).toBe(true);
    expect(metricsBack({ lost: [], back: ["net.fetch"] })).toBe(false);
    expect(metricsBack({ lost: [METRICS_CAP], back: [METRICS_CAP] })).toBe(false);
  });

  it("reads only a missing grant as taken, not an older copy or another failure", () => {
    expect(refusedAccess({ code: "capability_not_granted" })).toBe(true);
    expect(refusedAccess({ code: "capability_not_declared" })).toBe(false);
    expect(refusedAccess({ code: "internal" })).toBe(false);
    expect(refusedAccess(null)).toBe(false);
  });

  it("says what stopped, what is on screen and where to allow it again", () => {
    const word = takenBanner("word", "15:32:10", null);
    expect(word.title).toBe("System Monitor can no longer see Mini's resource use");
    expect(word.body).toBe("You took it back, so it stopped asking. The numbers below were read at 15:32:10 and are not updated. You can allow it again on System Monitor's page in the Library.");
    const refusal = takenBanner("refusal", null, "15:33:00");
    expect(refusal.title).toBe("System Monitor is not allowed to see Mini's resource use");
    expect(refusal.body).toBe("Mini did not allow it, so it stopped asking. It looked again at 15:33:00 and it is still not allowed. You can allow it on System Monitor's page in the Library.");
    expect(takenBanner("word", "15:32:10", null, true).body).toBe("It stopped asking. Shown: 15:32:10.");
    expect(takenBanner("word", null, null, true).body).toBe("It stopped asking.");
  });

  it("opens System Monitor's own page in the Library, a new opening each press", () => {
    expect(libraryTarget(5)).toEqual({ app: "core", view: "library", params: { appId: "dev.mini.sysmon", section: "granted", n: 5 } });
  });
});

describe("the feed when access is taken back", () => {
  it("stops at once on the word, keeps what it read, and asks nothing more", async () => {
    const f = fakeDeps([snapshot({ t: 1000 }), snapshot({ t: 3000 })]);
    const live = new Live(f.deps);
    await live.start();
    const asked = f.calls.length;
    live.access(lost);
    expect(live.taken).toBe("word");
    expect(f.pending()).toHaveLength(0);
    expect(live.snap?.t).toBe(1000);
    await settle();
    expect(f.calls.length).toBe(asked);
    live.stop();
  });

  it("leaves another area's word alone", async () => {
    const f = fakeDeps([snapshot()]);
    const live = new Live(f.deps);
    await live.start();
    live.access({ lost: ["host.fs"], back: [] });
    expect(live.taken).toBeNull();
    expect(f.pending()).toHaveLength(1);
    live.stop();
  });

  it("looks at once when it is put back, and goes on asking", async () => {
    const f = fakeDeps([snapshot({ t: 1000 }), snapshot({ t: 5000 })]);
    const live = new Live(f.deps);
    await live.start();
    live.access(lost);
    live.access(back);
    await settle();
    expect(live.taken).toBeNull();
    expect(live.snap?.t).toBe(5000);
    expect(f.pending()).toHaveLength(1);
    live.stop();
  });

  it("asks nothing on a put-back while hidden, and looks when shown", async () => {
    const f = fakeDeps([snapshot({ t: 1000 }), snapshot({ t: 5000 })]);
    const live = new Live(f.deps);
    await live.start();
    live.access(lost);
    live.setHidden(true);
    const asked = f.calls.length;
    live.access(back);
    await settle();
    expect(f.calls.length).toBe(asked);
    live.setHidden(false);
    await settle();
    expect(f.calls.length).toBe(asked + 1);
    expect(live.snap?.t).toBe(5000);
    live.stop();
  });

  it("looks once when shown again while taken: refused again, it says so and stops", async () => {
    const f = fakeDeps((n) => (n === 0 ? snapshot() : refused()));
    const live = new Live({ ...f.deps, now: () => 1_700_000_100_000 });
    await live.start();
    live.access(lost);
    live.setHidden(true);
    live.setHidden(false);
    await settle();
    expect(live.taken).toBe("word");
    expect(live.lookedAt).toBe(1_700_000_100_000);
    expect(f.pending()).toHaveLength(0);
    live.stop();
  });

  it("finds a put-back that sent no word when a look the person causes goes through", async () => {
    const f = fakeDeps((n) => (n === 0 ? refused() : snapshot({ t: 9000 })));
    const live = new Live(f.deps);
    await live.start();
    expect(live.taken).toBe("refusal");
    await live.tick();
    expect(live.taken).toBeNull();
    expect(live.snap?.t).toBe(9000);
    expect(f.pending()).toHaveLength(1);
    live.stop();
  });

  it("does not let an answer to a look sent before the word undo it", async () => {
    const f = fakeDeps([snapshot({ t: 1000 }), snapshot({ t: 3000 })]);
    let hold = false;
    let release: (() => void) | undefined;
    const live = new Live({
      ...f.deps,
      cap: async <T>(op: string, args?: unknown): Promise<T> => {
        if (op === "snapshot" && hold) await new Promise<void>((r) => { release = r; });
        return f.deps.cap<T>(op, args);
      },
    });
    await live.start();
    hold = true;
    const out = f.fire(2000);
    await settle();
    live.access(lost);
    release?.();
    await out;
    await settle();
    expect(live.snap?.t).toBe(3000);
    expect(live.taken).toBe("word");
    expect(f.pending()).toHaveLength(0);
    live.stop();
  });

  it("a refusal that crosses a put-back word does not stop the feed", async () => {
    let refuse = true;
    let release: (() => void) | undefined;
    const f = fakeDeps(() => snapshot());
    const live = new Live({
      ...f.deps,
      cap: async <T>(op: string, args?: unknown): Promise<T> => {
        if (op !== "snapshot") return f.deps.cap<T>(op, args);
        if (refuse) { await new Promise<void>((r) => { release = r; }); throw refused(); }
        return f.deps.cap<T>(op, args);
      },
    });
    live.access(lost);
    const start = live.start();
    await settle();
    live.access(back);
    refuse = false;
    release?.();
    await start;
    await settle();
    expect(live.taken).toBeNull();
    expect(f.pending()).toHaveLength(1);
    live.stop();
  });

  it("does not measure the disk while taken, and a refused measure stops the feed", async () => {
    const f = fakeDeps([snapshot()]);
    const cap = f.deps.cap;
    let refuseDisk = false;
    const live = new Live({
      ...f.deps,
      cap: async <T>(op: string, args?: unknown): Promise<T> => {
        if (op === "disk" && refuseDisk) throw refused();
        return cap<T>(op, args);
      },
    });
    await live.start();
    live.access(lost);
    const asked = f.calls.length;
    await live.refreshDisk();
    expect(f.calls.length).toBe(asked);
    live.access(back);
    await settle();
    refuseDisk = true;
    await live.refreshDisk();
    expect(live.taken).toBe("refusal");
    expect(live.error).toBeNull();
    expect(f.pending()).toHaveLength(0);
    live.stop();
  });

  it("reads a page action's refusal as taken, and leaves other failures to the page", () => {
    const live = new Live(fakeDeps([snapshot()]).deps);
    expect(live.refused(new Error("boom"))).toBe(false);
    expect(live.taken).toBeNull();
    expect(live.refused(refused())).toBe(true);
    expect(live.taken).toBe("refusal");
  });
});
