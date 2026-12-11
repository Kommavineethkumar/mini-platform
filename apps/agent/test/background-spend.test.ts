import { beforeEach, describe, expect, it } from "vitest";
import { BgCapReached, deviceOffsetMinutes, readSpendToday, releaseBackground, reserveBackground, settleBackground, toMicros } from "../src/core/background-spend";
import { localDay } from "../src/core/prompt";
import { DEVICE_TZ_KEY, spendKey } from "../src/core/run-health-records";
import { MemoryKv } from "../src/core/store";
import type { KvStore } from "../src/core/types";

const NOW = Date.UTC(2026, 11, 12, 10, 0);
const DAY = "2026-12-12";
const KEY = spendKey(DAY);
let kv: MemoryKv;

beforeEach(async () => {
  kv = new MemoryKv();
  await kv.set(DEVICE_TZ_KEY, 0);
});

const reserve = (usd: number, capUsd = 0.25, extra: { now?: number; overCap?: boolean } = {}, store: KvStore = kv) => reserveBackground(store, { usd, capUsd, now: extra.now ?? NOW, overCap: extra.overCap });
const why = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(BgCapReached);
    return (e as BgCapReached).why;
  }
  return undefined;
};
const spendKeys = (store: MemoryKv) => [...store.data.keys()].filter((k) => k.startsWith("rh:spend:"));

describe("localDay", () => {
  it("is the calendar date at the offset, clamped, UTC when not a number", () => {
    const t = Date.UTC(2026, 11, 12, 23, 30);
    expect(localDay(t, 60)).toBe("2026-12-13");
    expect(localDay(t, -60)).toBe("2026-12-12");
    expect(localDay(t, 5000)).toBe("2026-12-13");
    expect(localDay(t, Number.NaN)).toBe("2026-12-12");
    expect(localDay(t, undefined)).toBe("2026-12-12");
  });
});

describe("keys and micro-dollars", () => {
  it("names the device offset key and the ledger key", () => {
    expect(DEVICE_TZ_KEY).toBe("device-tz");
    expect(spendKey(DAY)).toBe("rh:spend:2026-12-12");
  });
  it("reads the device offset, else the runtime's clock, and rejects when the read fails", async () => {
    const k = new MemoryKv();
    await k.set(DEVICE_TZ_KEY, 330);
    expect(await deviceOffsetMinutes(k)).toBe(330);
    const clock = -new Date().getTimezoneOffset();
    expect(await deviceOffsetMinutes(new MemoryKv())).toBe(clock);
    await k.set(DEVICE_TZ_KEY, "x");
    expect(await deviceOffsetMinutes(k)).toBe(clock);
    await expect(deviceOffsetMinutes({ get: () => Promise.reject(new Error("x")), set: async () => {} })).rejects.toThrow();
  });
  it("rounds up to whole micro-dollars", () => {
    expect(toMicros(0.005)).toBe(5000);
    expect(toMicros(0.00031)).toBe(310);
    expect(toMicros(0.0000004)).toBe(1);
    expect(toMicros(0)).toBe(0);
  });
});

describe("reserve then settle", () => {
  it("moves micro-dollars from reserved to spent, and settling twice changes nothing", async () => {
    const r = await reserve(0.005);
    expect(kv.data.get(KEY)).toEqual({ v: 1, day: DAY, spent: 0, reserved: 5000 });
    expect(await settleBackground(kv, r, 0.003)).toBe(true);
    expect(kv.data.get(KEY)).toEqual({ v: 1, day: DAY, spent: 3000, reserved: 0 });
    expect(await settleBackground(kv, r, 0.003)).toBe(true);
    expect(kv.data.get(KEY)).toEqual({ v: 1, day: DAY, spent: 3000, reserved: 0 });
  });
  it("uses the device's day and no other key", async () => {
    await kv.set(DEVICE_TZ_KEY, 60);
    await reserve(0.005, 0.25, { now: Date.UTC(2026, 11, 12, 23, 30) });
    expect(spendKeys(kv)).toEqual(["rh:spend:2026-12-13"]);
    const k2 = new MemoryKv();
    await k2.set(DEVICE_TZ_KEY, -60);
    await reserveBackground(k2, { usd: 0.005, capUsd: 0.25, now: Date.UTC(2026, 11, 12, 23, 30) });
    expect(spendKeys(k2)).toEqual(["rh:spend:2026-12-12"]);
  });
  it("charges the whole reservation for unknown usage, and the actual when it is higher", async () => {
    for (const actual of [undefined, Number.NaN, -1]) {
      const k = new MemoryKv();
      await k.set(DEVICE_TZ_KEY, 0);
      const r = await reserveBackground(k, { usd: 0.005, capUsd: 0.25, now: NOW });
      await settleBackground(k, r, actual);
      expect(k.data.get(KEY)).toEqual({ v: 1, day: DAY, spent: 5000, reserved: 0 });
    }
    const r = await reserve(0.005);
    await settleBackground(kv, r, 0.008);
    expect((kv.data.get(KEY) as { spent: number }).spent).toBe(8000);
  });
  it("release gives the hold back without spending, once", async () => {
    const r = await reserve(0.005);
    expect(await releaseBackground(kv, r)).toBe(true);
    expect(kv.data.get(KEY)).toEqual({ v: 1, day: DAY, spent: 0, reserved: 0 });
    expect(await releaseBackground(kv, r)).toBe(true);
    expect(kv.data.get(KEY)).toEqual({ v: 1, day: DAY, spent: 0, reserved: 0 });
  });
});

describe("closing is once, even at once", () => {
  it("two settles at once spend once and leave another hold alone", async () => {
    const r = await reserve(0.003);
    await reserve(0.004);
    expect(await Promise.all([settleBackground(kv, r, 0.003), settleBackground(kv, r, 0.003)])).toEqual([true, true]);
    expect(kv.data.get(KEY)).toEqual({ v: 1, day: DAY, spent: 3000, reserved: 4000 });
  });
  it("a settle and a release at once: the first close wins", async () => {
    const r = await reserve(0.003);
    await reserve(0.004);
    expect(await Promise.all([settleBackground(kv, r, 0.003), releaseBackground(kv, r)])).toEqual([true, true]);
    expect(kv.data.get(KEY)).toEqual({ v: 1, day: DAY, spent: 3000, reserved: 4000 });
  });
  it("a close whose swap fails reports false, and a later close applies once", async () => {
    const r = await reserve(0.003);
    await reserve(0.004);
    const orig = kv.compareExchange.bind(kv);
    let failed = false;
    kv.compareExchange = async (...a: Parameters<MemoryKv["compareExchange"]>) => {
      if (!failed) {
        failed = true;
        throw new Error("x");
      }
      return orig(...a);
    };
    expect(await settleBackground(kv, r, 0.003)).toBe(false);
    expect(await settleBackground(kv, r, 0.003)).toBe(true);
    expect(await settleBackground(kv, r, 0.003)).toBe(true);
    expect(kv.data.get(KEY)).toEqual({ v: 1, day: DAY, spent: 3000, reserved: 4000 });
  });
});

describe("the cap", () => {
  it("is exact, and settled spend counts like reserved", async () => {
    await reserve(0.005, 0.01);
    await reserve(0.005, 0.01);
    expect((kv.data.get(KEY) as { reserved: number }).reserved).toBe(10000);
    expect(await why(reserve(0.000001, 0.01))).toBe("cap");
    expect(kv.data.get(KEY)).toEqual({ v: 1, day: DAY, spent: 0, reserved: 10000 });
  });
  it("counts settled spend against the cap", async () => {
    const r = await reserve(0.01, 0.01);
    await settleBackground(kv, r, 0.01);
    expect(await why(reserve(0.000001, 0.01))).toBe("cap");
  });
  it("is twice as high for a manual run anyway", async () => {
    await reserve(0.01, 0.01);
    await reserve(0.01, 0.01, { overCap: true });
    expect(await why(reserve(0.000001, 0.01, { overCap: true }))).toBe("cap");
  });
  it("is off at 0, negative or NaN, and writes nothing", async () => {
    for (const cap of [0, -1, Number.NaN]) expect(await why(reserve(0.001, cap))).toBe("off");
    expect(spendKeys(kv)).toEqual([]);
  });
  it("refuses a price that is not a number without writing", async () => {
    for (const usd of [Number.NaN, -1, Number.POSITIVE_INFINITY]) expect(await why(reserve(usd))).toBe("unreadable");
    expect(spendKeys(kv)).toEqual([]);
  });
  it("starts a new day at 0", async () => {
    await reserve(0.25);
    await reserve(0.25, 0.25, { now: NOW + 24 * 3_600_000 });
    expect((await readSpendToday(kv, NOW))?.usedUsd).toBe(0.25);
    expect((await readSpendToday(kv, NOW + 24 * 3_600_000))?.usedUsd).toBe(0.25);
  });
  it("lets exactly one of two at once through", async () => {
    const res = await Promise.allSettled([reserve(0.003, 0.005), reserve(0.003, 0.005)]);
    expect(res.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const bad = res.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect((bad.reason as BgCapReached).why).toBe("cap");
    expect((kv.data.get(KEY) as { reserved: number }).reserved).toBe(3000);
  });
});

describe("fails closed", () => {
  it("a host without compareExchange is unavailable, even for a free call", async () => {
    const plain: KvStore = { get: async (k) => (k === DEVICE_TZ_KEY ? (0 as never) : undefined), set: async () => {} };
    expect(await why(reserve(0.001, 0.25, {}, plain))).toBe("unavailable");
    expect(await why(reserve(0, 0.25, {}, plain))).toBe("unavailable");
  });
  it("an unknown swap outcome is unreadable", async () => {
    kv.compareExchange = async () => {
      throw Object.assign(new Error("x"), { code: "atomic_outcome_unknown" });
    };
    expect(await why(reserve(0.001))).toBe("unreadable");
  });
  it("an unreadable device offset is unreadable", async () => {
    const bad: KvStore = { get: () => Promise.reject(new Error("x")), set: async () => {}, compareExchange: async () => true };
    expect(await why(reserve(0.001, 0.25, {}, bad))).toBe("unreadable");
  });
  it("a malformed, newer, null or other-day ledger is unreadable and left alone", async () => {
    const bads = [{ v: 1, day: DAY, spent: "x", reserved: 0 }, { v: 2, day: DAY, spent: 0, reserved: 0 }, null, { v: 1, day: "2026-01-01", spent: 0, reserved: 0 }];
    for (const bad of bads) {
      kv.data.set(KEY, bad);
      expect(await why(reserve(0.001))).toBe("unreadable");
      expect(kv.data.get(KEY)).toEqual(bad);
    }
  });
});

describe("free calls", () => {
  it("read the ledger, write nothing, and close without writing", async () => {
    const r = await reserve(0);
    expect(kv.data.has(KEY)).toBe(false);
    expect(await settleBackground(kv, r, 0)).toBe(true);
    expect(await releaseBackground(kv, r)).toBe(true);
    expect(kv.data.has(KEY)).toBe(false);
    expect(await why(reserve(0, 0))).toBe("off");
  });
});

describe("readSpendToday", () => {
  it("shows settled plus held USD, empty when absent", async () => {
    expect(await readSpendToday(kv, NOW)).toEqual({ day: DAY, spentUsd: 0, reservedUsd: 0, usedUsd: 0 });
    const r = await reserve(0.005);
    await settleBackground(kv, r, 0.003);
    expect(await readSpendToday(kv, NOW)).toEqual({ day: DAY, spentUsd: 0.003, reservedUsd: 0, usedUsd: 0.003 });
  });
  it("is undefined for a malformed ledger and a failing read", async () => {
    kv.data.set(KEY, { v: 1, day: DAY, spent: -1, reserved: 0 });
    expect(await readSpendToday(kv, NOW)).toBeUndefined();
    expect(await readSpendToday({ get: () => Promise.reject(new Error("x")), set: async () => {} }, NOW)).toBeUndefined();
  });
  it("stores only a version, a day and counts", async () => {
    await reserve(0.005);
    const stored = JSON.parse(JSON.stringify(kv.data.get(KEY))) as Record<string, unknown>;
    expect(Object.keys(stored).sort()).toEqual(["day", "reserved", "spent", "v"]);
    for (const k of ["spent", "reserved"]) expect(Number.isInteger(stored[k]) && (stored[k] as number) >= 0).toBe(true);
  });
});
