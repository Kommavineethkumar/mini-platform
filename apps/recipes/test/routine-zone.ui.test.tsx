// @vitest-environment happy-dom
// The clock a routine keeps when its schedule is changed in its sheet: an interval turned into a time of day follows this device's zone,
// as a new one does, and so does a custom schedule. A time of day made before there were zones keeps its fixed offset.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it } from "vitest";
import { type ScheduleForm, deviceTzOffset, deviceZone } from "../src/core";
import { useScheduleFields } from "../src/ui/scheduleFields";

const root = document.createElement("div");
afterEach(() => { render(null, root); });
function fields(schedule: ScheduleForm, tzOffsetMinutes = deviceTzOffset()) {
  let s!: ReturnType<typeof useScheduleFields>;
  const saved = { schedule, tzOffsetMinutes, enabled: true, updatedAt: Date.now() };
  const Probe = () => { s = useScheduleFields(schedule, saved, { every: 30, at: "09:00" }); return null; };
  void act(() => { render(<Probe />, root); });
  return { get now() { return s; }, pick: (k: Parameters<typeof s.setKind>[0]) => { void act(() => { s.setKind(k); }); } };
}

it("an interval turned into a daily time keeps to this device's zone", () => {
  const f = fields({ kind: "hours", every: 2 });
  expect(f.now.form.timeZone).toBeUndefined();
  f.pick("daily");
  expect(f.now.form.timeZone).toBe(deviceZone());
  f.pick("monthly");
  expect(f.now.form.timeZone).toBe(deviceZone());
});
it("a custom schedule takes the zone, unless it was made by another clock", () => {
  expect(fields({ kind: "cron", cron: "0 9 * * *" }).now.form.timeZone).toBe(deviceZone());
  render(null, root);
  expect(fields({ kind: "cron", cron: "0 9 * * *" }, deviceTzOffset() + 45).now.form.timeZone).toBeUndefined();
});
it("a time of day made before zones keeps its fixed offset, and one with a zone its own", () => {
  expect(fields({ kind: "daily", at: "09:00" }, 330).now).toMatchObject({ tz: 330, form: { kind: "daily", at: "09:00" } });
  render(null, root);
  expect(fields({ kind: "daily", at: "09:00", timeZone: "Pacific/Auckland" }).now.form.timeZone).toBe("Pacific/Auckland");
});
