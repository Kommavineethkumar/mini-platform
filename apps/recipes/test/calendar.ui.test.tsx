// @vitest-environment happy-dom
// "More choices" in the routine sheet (src/ui/CalendarFields.tsx): every month, every few weeks, once, with the next dates in words.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mini } from "@mini/sdk";
import { BUILTIN, type Routine, deviceTzOffset } from "../src/core";
import { type RoutineRow, api } from "../src/ui/api";
import { HeartbeatSheet } from "../src/ui/Heartbeat";
import { RoutineSheet } from "../src/ui/RoutineSheet";

const must = <T,>(x: T | null | undefined): T => { if (x == null) throw new Error("Missing"); return x; };
const recipe = { ...must(BUILTIN[0]), inputs: [] };
const oldUi = must(Object.getOwnPropertyDescriptor(mini, "ui"));
const NOW = new Date(2026, 11, 24, 12, 0, 0).getTime();
const row = (o: Partial<RoutineRow> = {}): RoutineRow => ({
  id: "rt_a", recipeId: recipe.id, label: "Rent", inputs: {}, schedule: { kind: "weekdays", at: "09:00" }, tzOffsetMinutes: deviceTzOffset(),
  notify: "toast", allow: [], enabled: true, createdAt: 1, updatedAt: 1, history: [], ...o,
} as RoutineRow);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.spyOn(mini, "call").mockResolvedValue({ bots: [], items: [], conversations: [] } as never);
  vi.spyOn(mini, "settings", "get").mockReturnValue({});
  vi.spyOn(mini, "isReady", "get").mockReturnValue(true);
  Object.defineProperty(mini, "ui", { configurable: true, value: { setTitle() {}, toast() {} } });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); Object.defineProperty(mini, "ui", oldUi); });

async function sheet(routine?: RoutineRow) {
  const saved: Routine[] = [];
  vi.spyOn(api, "saveRoutine").mockImplementation(async (r) => { saved.push(r); return {} as never; });
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<RoutineSheet recipe={recipe} routine={routine} actions={[]} installed={new Set()} onSaved={vi.fn()} onClose={vi.fn()} />, root));
  return { root, saved, close: async () => { await act(() => render(null, root)); root.remove(); } };
}
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
const press = async (root: Element, text: string) => {
  const b = [...root.querySelectorAll<HTMLElement>("button")].find((x) => x.textContent?.trim() === text);
  await act(() => must(b).click());
  await settle();
};
const field = (root: Element, label: string) => {
  const l = [...root.querySelectorAll("label")].find((x) => x.textContent === label);
  return must(root.querySelector<HTMLInputElement | HTMLSelectElement>(`#${CSS.escape(must(l).htmlFor)}`));
};
const set = (el: HTMLInputElement | HTMLSelectElement, value: string) => act(() => { el.value = value; el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true })); });
const nextDates = (root: Element) => [...root.querySelectorAll(".rc-next li")].map((x) => x.textContent);

it("keeps the calendar choices behind More choices, and goes there with the focus", async () => {
  const s = await sheet();
  try {
    expect(s.root.textContent).not.toContain("Every month");
    expect(nextDates(s.root)).toEqual([]);
    await press(s.root, "More choices");
    expect([...s.root.querySelectorAll('[aria-label="More choices"] button')].map((b) => b.textContent)).toEqual(["Every month", "Every few weeks", "Once"]);
    expect(document.activeElement?.textContent).toBe("Every month");
    expect(s.root.querySelector('[aria-label="How often"] :is([aria-selected="true"], [aria-checked="true"], [aria-pressed="true"])')?.textContent).toBe("Daily");
  } finally { await s.close(); }
});

it("sets a day of the month, says what a short month does, and shows three dates in words", async () => {
  const s = await sheet();
  try {
    await press(s.root, "More choices");
    await press(s.root, "Every month");
    await set(field(s.root, "Day of the month"), "31");
    await set(field(s.root, "At"), "09:00");
    expect(s.root.textContent).toContain("In shorter months it runs on the last day.");
    expect(nextDates(s.root)).toEqual(["Thursday 31 December 2026 at 09:00", "Sunday 31 January 2027 at 09:00", "Sunday 28 February 2027 at 09:00"]);
    await set(field(s.root, "On"), "weekday");
    expect(nextDates(s.root)[0]).toBe("Monday 4 January 2027 at 09:00");
    await set(field(s.root, "Which"), "-1");
    await set(field(s.root, "Weekday"), "5");
    expect(nextDates(s.root)[0]).toBe("Friday 25 December 2026 at 09:00");
    await set(field(s.root, "On"), "last-workday");
    expect(s.root.textContent).toContain("Counts Monday to Friday, public holidays included.");
    await press(s.root, "Save");
    expect(s.saved[0]?.schedule).toMatchObject({ kind: "monthly", on: "last working day", at: "09:00" });
    expect(s.saved[0]?.schedule).not.toHaveProperty("date");
  } finally { await s.close(); }
});

it("sets every few weeks from a day", async () => {
  const s = await sheet();
  try {
    await press(s.root, "More choices");
    await press(s.root, "Every few weeks");
    await set(field(s.root, "Starting on"), "2026-12-29");
    await set(field(s.root, "Every"), "4");
    expect(s.root.textContent).toContain("On Tuesdays, counted from this day.");
    expect(nextDates(s.root)[1]).toMatch(/^Tuesday 26 January 2027/);
    await press(s.root, "Save");
    expect(s.saved[0]?.schedule).toMatchObject({ kind: "weeks", every: 4, date: "2026-12-29" });
  } finally { await s.close(); }
});

it("runs once: refuses a time that is over, and says it turns itself off", async () => {
  const s = await sheet();
  try {
    await press(s.root, "More choices");
    await press(s.root, "Once");
    expect(field(s.root, "On").value).toBe("2026-12-25"); // tomorrow
    expect(s.root.textContent).toContain("It runs one time, then turns itself off.");
    await set(field(s.root, "On"), "2026-12-23");
    expect(s.root.textContent).toContain("That time has passed. Choose a later one.");
    await press(s.root, "Save");
    expect(s.saved).toEqual([]);
    await set(field(s.root, "On"), "2027-01-05");
    await press(s.root, "Save");
    expect(s.saved[0]).toMatchObject({ enabled: true, schedule: { kind: "once", date: "2027-01-05" } });
  } finally { await s.close(); }
});

it("opens a finished one-time routine on its own choice; a new date turns it on, a new name does not", async () => {
  const done = row({ enabled: false, ranOnce: 5, schedule: { kind: "once", date: "2026-12-01", at: "09:00" } });
  const a = await sheet(done);
  try {
    expect(a.root.querySelector('[aria-label="More choices"] [aria-selected="true"]')?.textContent).toBe("Once");
    expect(a.root.textContent).toContain("Its day has gone by. Choose a later one to run it again.");
    await set(field(a.root, "Name"), "Rent, paid");
    await press(a.root, "Save");
    expect(a.saved[0]).toMatchObject({ enabled: false, ranOnce: 5, label: "Rent, paid" });
  } finally { await a.close(); }
  const b = await sheet(done);
  try {
    await set(field(b.root, "On"), "2027-01-05");
    expect(b.root.textContent).toContain("It is off now. Saving turns it on again.");
    await press(b.root, "Save");
    expect(b.saved[0]).toMatchObject({ enabled: true });
    expect(b.saved[0]?.ranOnce).toBeUndefined();
  } finally { await b.close(); }
});

it("offers the same in the sheet that continues a chat", async () => {
  const saved: Routine[] = [];
  vi.spyOn(api, "saveRoutine").mockImplementation(async (r) => { saved.push(r); return {} as never; });
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<HeartbeatSheet routine={row({ kind: "heartbeat", heartbeat: { conversationId: "c1", prompt: "Hello" } })} onSaved={vi.fn()} onClose={vi.fn()} />, root));
  try {
    await press(root, "More choices");
    await press(root, "Every month");
    expect(nextDates(root)).toHaveLength(3);
    await press(root, "Save");
    expect(saved[0]?.schedule).toMatchObject({ kind: "monthly", on: "1" });
  } finally { await act(() => render(null, root)); root.remove(); }
});
