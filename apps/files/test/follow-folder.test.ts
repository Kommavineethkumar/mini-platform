import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FsChange } from "@mini/sdk";
import { FOLLOW_RETRY_MS, FOLLOW_SETTLE_MS, followFolder } from "../src/followFolder";
import { WORKSPACE } from "../src/policy";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function host(listing = false) {
  let fire: (c: FsChange[]) => void = () => {};
  const off = vi.fn();
  const io = {
    watch: vi.fn(async (_p: string, cb: (c: FsChange[]) => void) => { fire = cb; return off; }),
    refresh: vi.fn(),
    listing: vi.fn(() => listing),
  };
  return { io, off, fire: (c: FsChange[] = [{ kind: "created", name: "x" }]) => fire(c), setListing(v: boolean) { listing = v; io.listing.mockImplementation(() => v); } };
}

it("watches the workspace root and a subfolder by their host paths", async () => {
  const h = host();
  followFolder("", h.io); followFolder("src/ui", h.io);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.io.watch.mock.calls.map((c) => c[0])).toEqual([WORKSPACE, `${WORKSPACE}/src/ui`]);
});

it("reads the listing once after a burst of changes settles", async () => {
  const h = host();
  followFolder("", h.io); await vi.advanceTimersByTimeAsync(0);
  h.fire(); h.fire(); h.fire();
  await vi.advanceTimersByTimeAsync(FOLLOW_SETTLE_MS - 1);
  expect(h.io.refresh).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(h.io.refresh).toHaveBeenCalledTimes(1);
});

it("waits out a listing that is already running instead of racing it", async () => {
  const h = host(true);
  followFolder("", h.io); await vi.advanceTimersByTimeAsync(0);
  h.fire();
  await vi.advanceTimersByTimeAsync(FOLLOW_SETTLE_MS * 3);
  expect(h.io.refresh).not.toHaveBeenCalled();
  h.setListing(false);
  await vi.advanceTimersByTimeAsync(FOLLOW_SETTLE_MS);
  expect(h.io.refresh).toHaveBeenCalledTimes(1);
});

it("ends the watch and any refresh still waiting when it is stopped", async () => {
  const h = host();
  const stop = followFolder("", h.io); await vi.advanceTimersByTimeAsync(0);
  h.fire(); stop();
  await vi.advanceTimersByTimeAsync(FOLLOW_SETTLE_MS * 2);
  expect(h.off).toHaveBeenCalledTimes(1);
  expect(h.io.refresh).not.toHaveBeenCalled();
});

it("ends a watch that came up after it was stopped", async () => {
  const h = host();
  const stop = followFolder("", h.io); stop();
  await vi.advanceTimersByTimeAsync(0);
  expect(h.off).toHaveBeenCalledTimes(1);
});

it("leaves a host that cannot watch alone", async () => {
  const io = { watch: vi.fn(async () => { throw new Error("nope"); }), refresh: vi.fn(), listing: () => false };
  expect(() => followFolder("", io)).not.toThrow();
  await vi.advanceTimersByTimeAsync(FOLLOW_SETTLE_MS);
  expect(io.refresh).not.toHaveBeenCalled();
});

it("tries a watch that could not start once more, and not after it was stopped", async () => {
  const h = host();
  h.io.watch.mockRejectedValueOnce(new Error("too_many_watches"));
  const stop = followFolder("", h.io);
  await vi.advanceTimersByTimeAsync(0);
  expect(h.io.watch).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(FOLLOW_RETRY_MS);
  expect(h.io.watch).toHaveBeenCalledTimes(2);
  h.fire();
  await vi.advanceTimersByTimeAsync(FOLLOW_SETTLE_MS);
  expect(h.io.refresh).toHaveBeenCalledTimes(1);
  stop();

  const g = host();
  g.io.watch.mockRejectedValue(new Error("early"));
  const stopG = followFolder("", g.io);
  await vi.advanceTimersByTimeAsync(0);
  stopG();
  await vi.advanceTimersByTimeAsync(FOLLOW_RETRY_MS * 2);
  expect(g.io.watch).toHaveBeenCalledTimes(1);
});

it("ignores stale notifications from a failed watch before and after its retry", async () => {
  const h = host();
  let stale!: (changes: FsChange[]) => void;
  let fail!: (error: Error) => void;
  h.io.watch.mockImplementationOnce((_path, cb) => {
    stale = cb;
    return new Promise<never>((_, reject) => { fail = reject; });
  });
  const stop = followFolder("src", h.io);
  const changes: FsChange[] = [{ kind: "created", name: "fixture" }];
  try {
    stale(changes);
    fail(new Error("Watch unavailable"));
    await vi.advanceTimersByTimeAsync(0);
    stale(changes);
    await vi.advanceTimersByTimeAsync(FOLLOW_SETTLE_MS);
    expect(h.io.refresh).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(FOLLOW_RETRY_MS - FOLLOW_SETTLE_MS);
    expect(h.io.watch).toHaveBeenCalledTimes(2);
    h.fire(changes);
    await vi.advanceTimersByTimeAsync(FOLLOW_SETTLE_MS - 1);
    stale(changes);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.io.refresh).toHaveBeenCalledTimes(1);
    stop();
    stale(changes);
    h.fire(changes);
    expect(vi.getTimerCount()).toBe(0);
  } finally { stop(); }
});

it("reads changes missed while the watch was down once its retry succeeds", async () => {
  const h = host(true);
  let files = ["original.txt"];
  let visible = files.slice();
  h.io.refresh.mockImplementation(() => { visible = files.slice(); });
  h.io.watch.mockRejectedValueOnce(new Error("watch temporarily unavailable"));
  const stop = followFolder("src", h.io);
  try {
    await vi.advanceTimersByTimeAsync(0);
    files = [...files, "added-during-outage.txt"]; // no watcher event was delivered
    await vi.advanceTimersByTimeAsync(FOLLOW_RETRY_MS + FOLLOW_SETTLE_MS);
    expect(h.io.watch).toHaveBeenCalledTimes(2);
    expect(h.io.refresh).not.toHaveBeenCalled(); // do not race an in-flight folder listing

    h.setListing(false);
    await vi.advanceTimersByTimeAsync(FOLLOW_SETTLE_MS);
    expect(visible).toEqual(["original.txt", "added-during-outage.txt"]);
    await vi.advanceTimersByTimeAsync(FOLLOW_SETTLE_MS * 2);
    expect(h.io.refresh).toHaveBeenCalledOnce();
  } finally { stop(); }
});

it("reads the listing again when changes may have been missed, and no more once it is stopped", async () => {
  const h = host(), heard = new Set<() => void>();
  const stop = followFolder("", { ...h.io, missed: (cb) => { heard.add(cb); return () => { heard.delete(cb); }; } });
  await vi.advanceTimersByTimeAsync(0);
  for (const cb of heard) cb();
  await vi.advanceTimersByTimeAsync(FOLLOW_SETTLE_MS);
  expect(h.io.refresh).toHaveBeenCalledTimes(1);
  stop();
  expect(heard.size).toBe(0);
});
