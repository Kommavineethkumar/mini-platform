// What Focus keeps may be cut short, or written by a newer Focus: it is never written over, and never keeps a block from starting.
import { describe, expect, it, vi } from "vitest";
import { createLabHost } from "./labHost";
import { notSteps } from "../src/nextSteps";
import { packSitesOver } from "../src/waitingSites";

const LOG = "focus.digests", PRESETS = "focus.presets";
const day = { id: "a", title: "Draft", startedAt: "2026-01-05T09:00:00.000Z", completedAt: "2026-01-05T09:25:00.000Z", plannedMin: 25, focusedMin: 25, summary: "" };

describe("the blocks that were finished", () => {
  for (const [what, stored] of [["a newer shape", { v: 2, days: { a: day } }], ["cut short", '[{"id":"a"']] as const) it(`are left alone when they cannot be read (${what}), and a block runs all the same`, async () => {
    vi.useFakeTimers({ now: Date.parse("2026-01-05T12:00:00.000Z") });
    try {
      const host = createLabHost();
      host.store().set(LOG, structuredClone(stored));
      await host.mini.call("focus.session.start.v1", { title: "Write", minutes: 25 });
      vi.advanceTimersByTime(25 * 60_000);
      expect(await host.mini.call("focus.session.status.v1", {})).toMatchObject({ status: "idle", session: { status: "completed" } });
      expect(host.store().get(LOG)).toEqual(stored);
    } finally { vi.useRealTimers(); }
  });
  it("one that cannot be read stays among them, and the rest are still counted", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-01-05T12:00:00.000Z") });
    try {
      const host = createLabHost(), odd = { id: "n", spent: [[1, 2]] };
      host.store().set(LOG, [null, odd, day]);
      expect((await host.mini.call("focus.digest.list.v1", {}) as { digests: unknown[] }).digests).toEqual([day]);
      await host.mini.call("focus.session.start.v1", { title: "Write", minutes: 25 });
      await host.mini.call("focus.session.complete.v1", {});
      expect(host.store().get(LOG)).toEqual([null, odd, day, expect.objectContaining({ title: "Write" })]);
    } finally { vi.useRealTimers(); }
  });
});

it("presets that cannot be read are not written over, and the usual ones are offered", async () => {
  const host = createLabHost(), kept = { v: 2, presets: { deep: 90 } };
  host.store().set(PRESETS, kept);
  expect(await host.mini.call("focus.presets.list.v1", {})).toMatchObject({ presets: [{ minutes: 15 }, { minutes: 25 }, { minutes: 50 }, { minutes: 60 }] });
  await expect(host.mini.call("focus.presets.save.v1", { presets: [{ title: "Mine", minutes: 30 }] })).rejects.toThrow("could not be read. Nothing was changed");
  expect(host.store().get(PRESETS)).toEqual(kept);
});

it("next steps and sites: what cannot be read is known, and an old or an empty list is not refused", () => {
  const step = { id: "a", title: "", step: "Call", at: 1 }, newer = { id: "b", lines: ["x"], at: 2 };
  expect(notSteps([step, newer, null])).toEqual([newer, null]);
  expect(packSitesOver({ sites: ["a.example"] }, undefined)).toEqual({ sites: ["a.example"] });
  expect(packSitesOver({ sites: [] }, { sites: ["a.example"] })).toBeUndefined();
  expect(() => packSitesOver({ sites: ["a.example"] }, { v: 2, groups: [["b.example"]] })).toThrow("could not be read");
});
