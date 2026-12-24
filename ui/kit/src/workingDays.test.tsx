// @vitest-environment happy-dom
// What the apps make of the person's own working hours, and that they are asked for only where Schedule can say.
import { render } from "preact";
import { act } from "preact/test-utils";
import { describe, expect, it, vi } from "vitest";
import { WORKING_HOURS, askWorkingDays, readWorkingDays, useWorkingDays, type WorkingDays, type WorkingDaysHost } from "./workingDays";

const day = (d: string, ...hours: [string, string][]) => ({ day: d, off: hours.length === 0, hours: hours.map(([start, end]) => ({ start: `${d}T${start}`, end: end.includes("T") ? end : `${d}T${end}` })) });
const answer = { own: true, days: [day("2026-06-03", ["10:00", "13:00"], ["14:00", "19:00"]), day("2026-06-04"), day("2026-06-05", ["16:00", "2026-06-06T00:00"])] };

describe("readWorkingDays", () => {
  it("reads the stretches of each day, a day off, and an end at midnight", () => {
    expect([...readWorkingDays(answer)]).toEqual([
      ["2026-06-03", { off: false, parts: [{ from: 600, to: 780 }, { from: 840, to: 1140 }] }],
      ["2026-06-04", { off: true, parts: [] }],
      ["2026-06-05", { off: false, parts: [{ from: 960, to: 1440 }] }],
    ]);
  });
  it("knows nothing from the common hours, from no answer, or from what is not one", () => {
    for (const v of [{ ...answer, own: false }, { days: answer.days }, null, undefined, "x", [], { own: true }, { own: true, days: "x" }, { own: true, days: [null, { day: "x", hours: [] }, { day: "2026-06-03", off: false, hours: [{ start: "2026-06-03T19:00", end: "2026-06-03T10:00" }, { start: 5, end: 6 }] }] }]) expect(readWorkingDays(v).size).toBe(0);
  });
});

const host = (ids: string[], call: WorkingDaysHost["call"]) => {
  const seen = new Set<(v: boolean) => void>();
  return { m: { cap: vi.fn(async () => ({ actions: ids.map((id) => ({ id })) })), call: vi.fn(call), on: (_: "visibility", fn: (v: boolean) => void) => { seen.add(fn); return () => { seen.delete(fn); }; } }, shown: (v: boolean) => { for (const f of [...seen]) f(v); }, seen };
};

it("asks only a Schedule that can say, and never rejects", async () => {
  const none = host(["schedule.events.list.v1"], async () => answer);
  expect((await askWorkingDays(none.m, "a", "b")).size).toBe(0);
  expect(none.m.call).not.toHaveBeenCalled();
  expect((await askWorkingDays(host([WORKING_HOURS], async () => { throw new Error("no"); }).m, "a", "b")).size).toBe(0);
  const can = host([WORKING_HOURS], async () => answer);
  expect((await askWorkingDays(can.m, "2026-06-03", "2026-06-05")).size).toBe(3);
  expect(can.m.call).toHaveBeenCalledWith(WORKING_HOURS, { from: "2026-06-03", to: "2026-06-05" });
});

it("asks again when the app is shown, leaves a late answer out, and asks nothing while it is not of use", async () => {
  const root = document.createElement("div");
  let got: WorkingDays = new Map(), out: unknown = answer;
  const waiting: ((v: unknown) => void)[] = [];
  let slow = false;
  const h = host([WORKING_HOURS], () => (slow ? new Promise((r) => { waiting.push(r); }) : Promise.resolve(out)));
  function View({ on }: { on: boolean }) { got = useWorkingDays(h.m, on, "2026-06-03", "2026-06-05"); return null; }
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => render(<View on={false} />, root)); await settle();
  expect(h.m.cap).not.toHaveBeenCalled();
  await act(async () => render(<View on />, root)); await settle();
  expect(got.size).toBe(3);
  const before = got;
  h.shown(true); await settle();
  expect(got).toBe(before);
  slow = true;
  h.shown(true); h.shown(true); await settle();
  expect(waiting).toHaveLength(2);
  waiting[1]?.({ own: true, days: [day("2026-06-04")] }); await settle();
  waiting[0]?.(answer); await settle();
  expect(got.size).toBe(1);
  slow = false; out = { own: false, days: [] };
  h.shown(false); await settle();
  expect(got.size).toBe(1);
  h.shown(true); await settle();
  expect(got.size).toBe(0);
  await act(async () => render(null, root));
  expect(h.seen.size).toBe(0);
});
