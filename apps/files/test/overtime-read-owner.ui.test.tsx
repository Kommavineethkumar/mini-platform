// @vitest-environment happy-dom
// OverSheet's own rendered history/alert, with deferred fictional read receipts. No real storage or count.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { OverSheet } from "../src/overtime/OverSheet";
import { DAYS_KEY, dayOf, type Day } from "../src/overtime/model";
import type { Count } from "../src/start/count";

const fake = vi.hoisted(() => ({
  heard: new Set<() => void>(),
  events: new Map<string, Set<(value: unknown) => void>>(),
  read: vi.fn(), note: vi.fn(), clear: vi.fn(),
}));
vi.mock("@mini/sdk", () => ({ mini: {
  context: { workspace: "w-a" }, settings: { labsOverTime: true },
  on: (name: string, fn: (value: unknown) => void) => {
    const list = fake.events.get(name) ?? new Set(); list.add(fn); fake.events.set(name, list);
    return () => { list.delete(fn); };
  },
} }));
vi.mock("../src/overtime/keep", () => ({
  loadDays: fake.read, noteDay: fake.note, clearDays: fake.clear,
  onDays: (fn: () => void) => { fake.heard.add(fn); return () => { fake.heard.delete(fn); }; },
}));
vi.mock("../src/api", () => ({ api: {}, explain: (e: unknown) => String((e as Error).message) }));
vi.mock("../src/newhere/useNewHere", () => ({ clockNow: () => ({ now: Date.now(), firstDay: 1 }) }));

type Request = { resolve: (days: Day[]) => void; reject: (error: Error) => void };
const requests: Request[] = [];
const requestAt = (i: number) => {
  const request = requests[i];
  if (!request) throw new Error(`Missing fictional history read ${i}`);
  return request;
};
const look = vi.fn(async () => {}), all = vi.fn(async () => {});
const count = { state: { whole: false, seen: 0, counting: false }, on: () => () => {}, look, all, run: vi.fn(async () => {}) } as unknown as Count;
const data = (mb: number) => [dayOf([{ path: "fictional", size: mb * 1024 * 1024 }], () => "document", Date.now())];
let root: HTMLElement;
const text = () => document.body.textContent ?? "";
const notify = async () => { await act(async () => { for (const fn of fake.heard) fn(); }); };
const storage = async (key = DAYS_KEY) => { await act(async () => { for (const fn of fake.events.get("storage.changed") ?? []) fn({ key }); }); };
// The initial read has a catch/await chain and then two count awaits. Settle it before act flushes the paint.
const drain = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const reply = async (i: number, mb: number) => { await act(async () => { requestAt(i).resolve(data(mb)); await drain(); }); };
const fail = async (i: number, message: string) => { await act(async () => { requestAt(i).reject(new Error(message)); await drain(); }); };
beforeEach(async () => {
  requests.length = 0; fake.heard.clear(); fake.events.clear(); fake.read.mockReset(); fake.note.mockReset(); fake.clear.mockReset();
  look.mockClear(); all.mockClear();
  fake.read.mockImplementation(() => new Promise<Day[]>((resolve, reject) => { requests.push({ resolve, reject }); }));
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(<OverSheet workspace="w-a" count={count} open={vi.fn()} onClose={vi.fn()} />, root); });
  expect(requests).toHaveLength(1);
});
afterEach(() => {
  act(() => render(null, root)); root.remove();
  expect(fake.note).not.toHaveBeenCalled(); expect(fake.clear).not.toHaveBeenCalled();
});

it("a newer notification wins over the initial read", async () => {
  await notify(); await reply(1, 8); await reply(0, 2);
  expect(text()).toContain("8.0 MB"); expect(text()).not.toContain("2.0 MB");
});
it("a newer storage notification wins over an older watch read", async () => {
  await reply(0, 1); await notify(); await storage(); await reply(2, 8); await reply(1, 2);
  expect(text()).toContain("8.0 MB"); expect(text()).not.toContain("2.0 MB");
});
it("a retired failure cannot show an error over the current list", async () => {
  await reply(0, 1); await notify(); await storage(); await reply(2, 8); await fail(1, "old fictional failure");
  expect(text()).toContain("8.0 MB"); expect(text()).not.toContain("old fictional failure");
});
it("a retired success cannot dismiss the newest failure", async () => {
  await reply(0, 1); await notify(); await storage(); await fail(2, "current fictional failure"); await reply(1, 2);
  expect(text()).toContain("current fictional failure"); expect(text()).toContain("1.0 MB"); expect(text()).not.toContain("2.0 MB");
});
it("an older initial failure cannot clear a newer successful record", async () => {
  await notify(); await reply(1, 8); await fail(0, "old fictional failure");
  expect(text()).toContain("8.0 MB");
});
it("ordinary initial and notification read, current failure and retry", async () => {
  await reply(0, 1); expect(text()).toContain("1.0 MB");
  expect(look).toHaveBeenCalledOnce(); expect(all).toHaveBeenCalledOnce();
  await storage("other"); expect(requests).toHaveLength(1);
  await notify(); await fail(1, "current fictional failure"); expect(text()).toContain("current fictional failure");
  await storage(); await reply(2, 8);
  expect(text()).toContain("8.0 MB"); expect(text()).not.toContain("current fictional failure");
});
it("unmount retires subscriptions and pending read receipts", async () => {
  await notify();
  await act(async () => { render(null, root); });
  expect(fake.heard.size).toBe(0); expect(fake.events.get("storage.changed")?.size).toBe(0);
  await reply(1, 8); await reply(0, 2);
  expect(text()).not.toContain("8.0 MB"); expect(look).not.toHaveBeenCalled(); expect(all).not.toHaveBeenCalled();
});
