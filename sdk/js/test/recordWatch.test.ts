// @vitest-environment happy-dom
// Records on the cards of Mini's own apps, kept as they are now (recordWatch.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Looked, RecordCard } from "@mini/types/recordCard";
import { EACH_MS, HEARD_MS, recordWatch, refKey, UNDO_MS, type RecordHost } from "../src/recordWatch";

const A = { app: "team.leads", key: "record:lead:a" }, B = { app: "team.leads", key: "record:lead:b" }, KEY = refKey(A);
const NEW = { label: "New", value: "New", done: false }, WON = { label: "Won", value: "Won", done: true };
const card = (o: Partial<RecordCard> = {}): RecordCard => ({ ...A, appName: "Leads", title: "Acme", kind: "Lead", dates: [], status: { field: "stage", ...NEW, choices: [NEW, WON] }, ...o });
const here = (record: RecordCard): Looked => ({ app: record.app, key: record.key, is: "here", record });
let answer: (Looked[] | null) | Promise<Looked[] | null>, look: ReturnType<typeof vi.fn>, set: ReturnType<typeof vi.fn>, heard: ((c: { app?: string; keys?: readonly string[] }) => void) | undefined;
const host = () => ({ look, set, onRecords: (cb: typeof heard) => { heard = cb; return () => { heard = undefined; }; } }) as unknown as RecordHost;
const tick = () => vi.advanceTimersByTimeAsync(0);
beforeEach(() => { vi.useFakeTimers(); answer = [here(card())]; look = vi.fn(async () => answer); set = vi.fn(async () => ({ ok: true })); });
afterEach(() => { vi.useRealTimers(); });

it("asks when a record comes, once a minute and when somebody changed it, and tells only who shows it", async () => {
  const w = recordWatch(host), a = vi.fn(), b = vi.fn(), any = vi.fn();
  w.subscribe(a, KEY); w.subscribe(b, refKey(B)); w.subscribe(any);
  w.want([A]);
  expect(look).not.toHaveBeenCalled();
  const stop = w.start();
  await tick();
  expect(w.of(KEY)).toEqual(here(card()));
  expect([a, b, any].map((f) => f.mock.calls.length)).toEqual([1, 0, 1]);
  // Read again and the same: nothing to draw.
  await vi.advanceTimersByTimeAsync(EACH_MS);
  expect([look.mock.calls.length, a.mock.calls.length]).toEqual([2, 1]);
  answer = [here(card({ title: "Acme Ltd" }))];
  heard?.({ app: "team.other" }); heard?.({ app: A.app, keys: [B.key] });
  await vi.advanceTimersByTimeAsync(HEARD_MS);
  // Another record's change is nothing to ask about.
  expect(look).toHaveBeenCalledTimes(2);
  heard?.({ app: A.app, keys: [A.key] });
  await vi.advanceTimersByTimeAsync(HEARD_MS);
  expect(w.of(KEY)).toMatchObject({ record: { title: "Acme Ltd" } });
  w.want([]);
  expect(w.of(KEY)).toBeUndefined();
  stop();
  expect(heard).toBeUndefined();
});
it("forgets what it showed when the record is closed to this person, and keeps it while the team is out of reach", async () => {
  const w = recordWatch(host);
  w.want([A]); w.start(); await tick();
  answer = null;
  await vi.advanceTimersByTimeAsync(EACH_MS);
  expect(w.of(KEY)).toEqual({ ...A, is: "away", record: card() });
  answer = [{ ...A, is: "closed" }];
  await vi.advanceTimersByTimeAsync(EACH_MS);
  expect(w.of(KEY)).toEqual({ ...A, is: "closed" });
  answer = null;
  await vi.advanceTimersByTimeAsync(EACH_MS);
  expect(w.of(KEY)).toEqual({ ...A, is: "away" });
});
it("shows a new status at once, sends what it was, and takes it back with Undo", async () => {
  const w = recordWatch(host);
  w.want([A]); w.start(); await tick();
  answer = [here(card({ status: { field: "stage", ...WON, choices: [NEW, WON] } }))];
  w.change(card(), WON);
  expect(w.of(KEY)).toMatchObject({ record: { status: { label: "Won", done: true } } });
  await tick();
  expect(set).toHaveBeenLastCalledWith({ ...A, fields: { stage: "Won" }, expect: { stage: "New" } });
  expect(w.said(KEY)?.text).toBe("Now Won");
  answer = [here(card())];
  w.said(KEY)?.undo?.();
  await tick();
  expect(set).toHaveBeenLastCalledWith({ ...A, fields: { stage: "New" }, expect: { stage: "Won" } });
  expect(w.said(KEY)).toEqual({ text: "Back to New", at: "New" });
  await vi.advanceTimersByTimeAsync(UNDO_MS);
  expect(w.said(KEY)).toBeUndefined();
});
it("says why a status was refused, and an older answer never comes back over a change", async () => {
  const w = recordWatch(host);
  w.want([A]); w.start(); await tick();
  set.mockResolvedValueOnce({ ok: false, why: "Ben changed it to Lost." });
  w.change(card(), WON); await tick();
  expect(w.said(KEY)).toEqual({ text: "It was not changed. Ben changed it to Lost.", bad: true });
  expect(w.of(KEY)).toMatchObject({ record: { status: { label: "New" } } });
  let late: (l: Looked[]) => void = () => {};
  answer = new Promise((ok) => { late = ok; });
  await vi.advanceTimersByTimeAsync(EACH_MS);
  answer = null;
  w.change(card(), WON); await tick();
  late([here(card())]); await tick();
  expect(w.of(KEY)).toMatchObject({ record: { status: { label: "Won" } } });
});
it("takes back what it said, and its Undo, when a teammate gives it another status or the team is in reach again", async () => {
  const w = recordWatch(host), as = (c: typeof NEW) => [here(card({ status: { field: "stage", ...c, choices: [NEW, WON] } }))];
  w.want([A]); w.start(); await tick();
  answer = as(WON);
  w.change(card(), WON); await tick();
  expect(w.said(KEY)).toMatchObject({ text: "Now Won" });
  answer = as(NEW);
  heard?.({ app: A.app, keys: [A.key] });
  await vi.advanceTimersByTimeAsync(HEARD_MS);
  expect(w.said(KEY)).toBeUndefined();
  // Out of reach: it says that it was not changed, until the record can be read again.
  set.mockResolvedValue({ ok: false, why: "Mini could not reach your team. Try again." });
  answer = null;
  w.change(card(), WON); await tick();
  expect([w.of(KEY)?.is, w.said(KEY)?.bad]).toEqual(["away", true]);
  answer = as(NEW);
  heard?.({});
  await vi.advanceTimersByTimeAsync(HEARD_MS);
  expect([w.of(KEY)?.is, w.said(KEY)]).toEqual(["here", undefined]);
});
it("asks about more than Mini answers at once in parts", async () => {
  const w = recordWatch(host);
  answer = [];
  w.want(Array.from({ length: 130 }, (_, i) => ({ app: "team.leads", key: `record:lead:${i}` })));
  w.start(); await tick(); await tick(); await tick();
  expect(look.mock.calls.map((c) => (c[0] as unknown[]).length)).toEqual([60, 60, 10]);
});
