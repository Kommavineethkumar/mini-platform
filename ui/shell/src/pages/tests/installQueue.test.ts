import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CatalogEntry } from "@mini/types";
import type { InstallReview } from "../../api/client";
import { installQueue, OPENING_MS, type QueueResult } from "../onboarding/installQueue";

const e = (id: string) => ({ packageId: id, name: id }) as CatalogEntry;
const tick = () => vi.advanceTimersByTimeAsync(0);
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function setup(size = 1) {
  const order: string[] = [];
  const states: string[] = [];
  const idle: QueueResult[] = [];
  const ends = new Map<string, { ok: (r: InstallReview | null) => void; no: (err: Error) => void }>();
  const q = installQueue({
    size, explain: (err) => (err as Error).message,
    install: (x) => { order.push(x.packageId); return new Promise((ok, no) => ends.set(x.packageId, { ok, no })); },
    onState: (id, s) => states.push(`${id}:${s}`), onIdle: (r) => idle.push(r),
  });
  const end = async (id: string, err?: string) => { const x = ends.get(id); if (err) x?.no(new Error(err)); else x?.ok(null); await tick(); };
  return { q, order, states, idle, end };
}

it("installs in order, and what a goal needs goes ahead of what still waits, once", async () => {
  const t = setup();
  t.q.add(["a", "b", "c"].map(e));
  t.q.add(["reader", "c"].map(e), true);
  expect(t.order).toEqual(["a"]);
  await t.end("a"); await t.end("reader"); await t.end("c");
  // The goal opens now: the rest wait until it has.
  expect(t.order).toEqual(["a", "reader", "c"]);
  await vi.advanceTimersByTimeAsync(OPENING_MS); await t.end("b");
  expect(t.order).toEqual(["a", "reader", "c", "b"]);
  expect(t.idle).toEqual([{ reviews: [], failed: [] }]);
  t.q.add([e("a")], true);
  expect(t.order).toHaveLength(4);
});

it("says what failed once it is idle, and tries it again when asked", async () => {
  const t = setup(3);
  t.q.add([e("a"), e("b")]);
  expect(t.order).toEqual(["a", "b"]);
  await t.end("a", "No space left"); await t.end("b");
  expect(t.idle).toEqual([{ reviews: [], failed: [{ id: "a", name: "a", error: "No space left" }] }]);
  t.q.add([e("a")], true);
  await t.end("a");
  expect(t.idle[1]).toEqual({ reviews: [], failed: [] });
  expect(t.states.filter((s) => s.startsWith("a:"))).toEqual(["a:waiting", "a:installing", "a:failed", "a:waiting", "a:installing", "a:installed"]);
});
