// @vitest-environment happy-dom
// The event dialog and time zones: the fields hold the clock time in the event's zone, the line under them says when
// that is for the person reading, and the zone is one field under More options.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EventDialog, type EventDialogProps } from "../src/EventDialog";
import { draftOf, newDraft } from "../src/form";
import type { ScheduleEvent } from "../src/model";

const utc = (y: number, mo: number, d: number, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h, mi);
const root = document.createElement("div");
document.body.append(root);
let prior: string | undefined;
beforeEach(() => { prior = process.env.TZ; process.env.TZ = "America/New_York"; });
afterEach(async () => {
  await act(() => render(null, root));
  if (prior === undefined) delete process.env.TZ; else process.env.TZ = prior;
});
const host = { id: "u1", name: "Rico" };
const berlin: ScheduleEvent = { title: "Standup", kind: "meeting", start: utc(2025, 6, 10, 7), end: utc(2025, 6, 10, 8), host, attendees: [], zone: "Europe/Berlin" };
const show = (props: Partial<EventDialogProps>) => act(() => render(<EventDialog
  mode="edit" initial={draftOf(berlin)} base={berlin} host={host} known={[]} audienceOf={() => "Everyone in fixture workspace"}
  chooseVisibility={false} readOnly={false} hour12 onSave={async () => {}} onClose={() => {}} {...props} />, root));
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
const field = (label: string) => {
  const l = [...root.querySelectorAll("label")].find((x) => x.textContent?.trim() === label);
  if (!l) throw new Error(`No field ${label}`);
  return root.querySelector(`#${CSS.escape(l.getAttribute("for") ?? "")}`) as HTMLInputElement | HTMLSelectElement;
};
const type = (el: HTMLInputElement | HTMLSelectElement, value: string) => act(() => {
  el.value = value;
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
});
const openMore = () => act(() => {
  const head = root.querySelector<HTMLButtonElement>(".mini-disc-head");
  if (head?.getAttribute("aria-expanded") === "false") head.click();
});

it("shows an event from another zone in that zone's clock time, and says when it is for the reader", async () => {
  await show({});
  expect([field("Date").value, field("Starts").value, field("Ends").value]).toEqual(["2025-06-10", "09:00", "10:00"]);
  expect(root.querySelector(".when-said")?.textContent).toBe("For you: Tue, Jun 10, 3 – 4 AM. Entered as 9 – 10 AM in Berlin (GMT+2).");
});

it("saves a changed clock time in the event's zone, not the reader's", async () => {
  const onSave = vi.fn(async () => {});
  await show({ onSave });
  await type(field("Starts"), "11:00");
  await type(field("Ends"), "12:00");
  await act(() => button("Save").click());
  expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...berlin, start: utc(2025, 6, 10, 9), end: utc(2025, 6, 10, 10) }, "everyone");
});

it("saves an untouched event from another zone exactly as it was", async () => {
  const onSave = vi.fn(async () => {});
  await show({ onSave });
  await act(() => button("Save").click());
  expect(onSave).toHaveBeenCalledExactlyOnceWith(berlin, "everyone");
});

it("offers the zone under More options; choosing another keeps the clock time and moves the instant", async () => {
  const onSave = vi.fn(async () => {});
  await show({ onSave });
  expect(root.textContent).toContain("Repeat, time zone, people, join link, live session, notes");
  await openMore();
  const zone = field("Time zone") as HTMLSelectElement;
  expect(zone.value).toBe("Europe/Berlin");
  expect([...zone.options].some((o) => o.value === "")).toBe(false);
  expect([...zone.options].find((o) => o.value === "America/New_York")?.textContent).toBe("America/New York");
  await type(zone, "Australia/Lord_Howe");
  await act(() => button("Save").click());
  // 09:00 on Lord Howe in June (+10:30) is 22:30 UTC the day before.
  expect(onSave).toHaveBeenCalledExactlyOnceWith({ ...berlin, start: utc(2025, 6, 9, 22, 30), end: utc(2025, 6, 9, 23, 30), zone: "Australia/Lord_Howe" }, "everyone");
});

it("shows the zone and does not let it be changed where the schedule is view-only", async () => {
  await show({ readOnly: true });
  await openMore();
  const zone = field("Time zone") as HTMLSelectElement;
  expect([zone.value, zone.disabled]).toEqual(["Europe/Berlin", true]);
  expect(button("Save")).toBeUndefined();
});

it("gives a new event this device's zone and says nothing extra about it", async () => {
  const onSave = vi.fn(async () => {});
  await show({ mode: "new", base: undefined, initial: { ...newDraft(new Date(2025, 5, 10, 8, 10).getTime()), title: "Plan" }, onSave });
  expect(root.querySelector(".when-said")?.textContent).toBe("8:30 – 9:30 AM");
  await act(() => button("Create event").click());
  expect(onSave).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ start: utc(2025, 6, 10, 12, 30), zone: "America/New_York" }), "everyone");
});

it("leaves an event that names no zone without one, and lets the person set one", async () => {
  const old: ScheduleEvent = { title: "Old", kind: "meeting", start: utc(2025, 6, 10, 13), end: utc(2025, 6, 10, 14), host, attendees: [], repeat: "weekly" };
  const onSave = vi.fn(async () => {});
  await show({ initial: draftOf(old), base: old, onSave });
  const zone = field("Time zone") as HTMLSelectElement;
  expect(zone.value).toBe("");
  expect(zone.options[0]?.textContent).toBe("Not set");
  expect(root.textContent).toContain("Without a zone it keeps the clock time each person's own device shows.");
  await act(() => button("Save").click());
  expect(onSave).toHaveBeenCalledExactlyOnceWith(old, "everyone");
  await type(zone, "America/New_York");
  expect(root.textContent).toContain("It keeps its clock time in America/New York when clocks change.");
});
