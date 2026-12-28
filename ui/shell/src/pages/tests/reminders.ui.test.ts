// @vitest-environment happy-dom
// The Reminders page: add with a sentence, change, take off with Undo, and what it says when it cannot work.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { apps, toasts } from "../../state/store";
import { invalidateLoadCache } from "../common/hooks";
import type { PageProps } from "../common/shell";
import * as reminderOpen from "../../state/reminderOpen";
import platform from "../../../../../apps/platform/manifest.json";
import { waitsAgain, wentOff } from "../../state/reminderWent";
import { RemindersPage } from "../reminders";
import { putOffTimes } from "../reminders/logic";

let root: HTMLElement, list: { id: string; text: string; when: string; nextAt: number | null }[];
const calls: { action: string; input: any }[] = [], navigate = vi.fn();
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (enabled = true) => {
  apps.value = (enabled ? [{ id: "dev.mini.platform", enabled: true, manifest: { name: "Platform tools", views: [] } }] : []) as never;
  act(() => { render(h(RemindersPage, { navigate, openApp: () => {}, toast: () => {} } as unknown as PageProps), root); });
  await settle();
};
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name) as HTMLButtonElement;
const press = async (name: string) => { act(() => { button(name).click(); }); await settle(); };
const type = (label: string, value: string) => act(() => { const i = root.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event("input", { bubbles: true })); });
const submit = async () => { act(() => { root.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle(); };
const names = () => [...root.querySelectorAll(".rem-name")].map((e) => e.textContent);

beforeEach(() => {
  // Eight in the morning, so what is due in some hours is due today, whenever the tests run.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date().setHours(8, 0, 0, 0) });
  invalidateLoadCache(); calls.length = 0; navigate.mockClear(); toasts.value = []; wentOff.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
  list = [{ id: "tea", text: "5-minute timer is up", when: "Once", nextAt: Date.now() + 5 * 60_000 }, { id: "water", text: "Drink water", when: "Every 2 hours", nextAt: Date.now() + 7_200_000 }];
  vi.spyOn(api, "invoke").mockImplementation(async (r) => {
    const input = r.input as { id?: string; text: string; at?: string };
    if (!r.action.includes(".list.")) calls.push({ action: r.action, input });
    if (r.action.includes(".set.")) list = [...list.filter((x) => x.id !== input.id), { id: input.id ?? "new", text: input.text, when: input.at ? "Once" : "Repeats", nextAt: input.at ? Date.parse(input.at) : null }];
    if (r.action.includes(".remove.")) list = list.filter((x) => x.id !== input.id);
    return { status: "ok", invocation: "i", output: { reminders: list } } as never;
  });
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.useRealTimers(); });

it("lists them by when, with a clock on the one that is close", async () => {
  await mount();
  expect(names()).toEqual(["5-minute timer", "Drink water"]);
  expect(root.querySelectorAll(".rem-left")).toHaveLength(1);
  expect(root.textContent).toContain("Every 2 hours");
  expect(button("Change Drink water")).toBeUndefined();
});
it("adds what is typed and says it first", async () => {
  await mount();
  type("New reminder", "call mum");
  expect(button("Add").disabled).toBe(true);
  type("New reminder", "timer 20 min for laundry");
  // How it was understood stands under the field before it is saved: what, and how long.
  expect([root.querySelector("#rem-said .rem-pre-what")!.textContent, root.querySelector("#rem-said .rem-pre-when")!.textContent]).toEqual(["Laundry", expect.stringContaining("20 minutes, until")]);
  await submit();
  expect(calls[0]).toMatchObject({ action: "platform.reminder.set.v1", input: { text: "Laundry" } });
  expect(names()).toContain("Laundry");
  expect((root.querySelector('input[aria-label="New reminder"]') as HTMLInputElement).value).toBe("");
});
it("changes the words and leaves the moment as it was", async () => {
  await mount();
  const was = list[0].nextAt!;
  await press("Change 5-minute timer");
  type("What", "Eggs");
  act(() => { root.querySelector(".rem-edit")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await settle();
  expect(calls[0]).toEqual({ action: "platform.reminder.set.v1", input: { id: "tea", text: "Eggs", at: new Date(was).toISOString() } });
  expect(names()).toContain("Eggs");
});
it("changes how often one repeats, and puts one back as it was", async () => {
  list = [{ id: "water", text: "Drink water", when: "Every 2 hours", nextAt: Date.now() + 7_200_000, every: "2h" }, { id: "vit", text: "Vitamins", when: "Daily at 09:00", nextAt: Date.now() + 7_300_000, daily: "09:00" }] as never;
  await mount();
  await press("Change Drink water");
  type("How many", "0");
  const save = async () => { act(() => { root.querySelector(".rem-edit")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle(); };
  await save();
  expect(root.querySelector('[role="alert"]')!.textContent).toContain("whole number");
  // Said with the field that has it, and the keyboard is there.
  const many = root.querySelector('input[aria-label="How many"]')!;
  expect(document.activeElement).toBe(many);
  expect(many.getAttribute("aria-invalid")).toBe("true");
  expect(document.getElementById(many.getAttribute("aria-describedby")!)?.textContent).toContain("whole number");
  type("How many", "3");
  await save();
  expect(calls.at(-1)).toEqual({ action: "platform.reminder.set.v1", input: { id: "water", text: "Drink water", every: "3h" } });
  await press("Take off Vitamins");
  act(() => { toasts.value.find((t) => t.action === "Undo")!.onAction!(); });
  await settle();
  expect(calls.at(-1)).toMatchObject({ action: "platform.reminder.set.v1", input: { id: "vit", text: "Vitamins", daily: "09:00" } });
});
it("changes the days one comes on, and says them", async () => {
  list = [{ id: "bins", text: "Bins out", when: "Thu at 19:00", nextAt: new Date(2030, 0, 3, 19).getTime(), daily: "19:00", days: [4] }] as never;
  await mount();
  expect(root.querySelector(".rem-when")!.textContent).toMatch(/^Every Thursday at 7:00.PM, next /);
  await press("Change Bins out");
  const save = async () => { act(() => { root.querySelector(".rem-edit")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle(); };
  expect(button("Thursday").getAttribute("aria-pressed")).toBe("true");
  await press("Thursday");
  await save();
  expect(root.querySelector('[role="alert"]')!.textContent).toContain("at least one day");
  expect(document.activeElement).toBe(button("Monday"));
  await press("Monday"); await press("Friday");
  await save();
  expect(calls.at(-1)).toMatchObject({ action: "platform.reminder.set.v1", input: { id: "bins", daily: "19:00", days: [1, 5] } });
});
it("makes a one-time reminder come every month, and says so", async () => {
  const at = new Date(new Date().getFullYear() + 1, 0, 31, 9).getTime();
  list = [{ id: "rent", text: "Pay rent", when: "Once", nextAt: at }];
  await mount();
  await press("Change Pay rent");
  const often = async (v: string) => { act(() => { const s = root.querySelector('select[aria-label="Repeats"]') as HTMLSelectElement; s.value = v; s.dispatchEvent(new Event("change", { bubbles: true })); }); await settle(); };
  const save = async () => { act(() => { root.querySelector(".rem-edit")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle(); };
  await often("month"); await save();
  expect(calls.at(-1)?.input).toMatchObject({ id: "rent", at: new Date(at).toISOString(), repeats: "month", day: 31 });
  list = [{ id: "rent", text: "Pay rent", when: "Every month", nextAt: at, repeats: "month", day: 31 }] as never;
  invalidateLoadCache(); act(() => { render(null, root); });
  await mount();
  expect(root.querySelector(".rem-when")!.textContent).toMatch(/^Every month on the last day at 9:00.AM, next .*Jan.*31/);
  await press("Change Pay rent");
  await often("week"); await save();
  expect(calls.at(-1)?.input).toMatchObject({ id: "rent", daily: "09:00", days: [new Date(at).getDay()] });
  expect(calls.at(-1)?.input).not.toHaveProperty("repeats");
});
it("opens what one is about, and keeps that when it is changed", async () => {
  const about = { app: "dev.mini.notes", params: { noteId: "n1" } };
  const open = vi.spyOn(reminderOpen, "openAbout").mockReturnValue(true);
  list = [{ id: "b", text: "Budget", when: "Once", nextAt: Date.now() + 3 * 86_400_000, about }] as never;
  await mount();
  await press("Open what Budget is about");
  expect(open).toHaveBeenCalledWith(about);
  await press("Change Budget");
  type("What", "Budget again");
  act(() => { root.querySelector(".rem-edit")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await settle();
  expect(calls.at(-1)?.input).toMatchObject({ id: "b", text: "Budget again", about });
});
it("refuses a time that has passed, in words", async () => {
  await mount();
  await press("Change 5-minute timer");
  type("Day", "2020-01-01");
  act(() => { root.querySelector(".rem-edit")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await settle();
  expect(root.querySelector('[role="alert"]')!.textContent).toContain("already passed");
  expect(calls).toEqual([]);
});
it("takes one off, and Undo puts it back", async () => {
  await mount();
  const was = list[0];
  await press("Take off 5-minute timer");
  expect(names()).toEqual(["Drink water"]);
  act(() => { toasts.value.find((t) => t.action === "Undo")!.onAction!(); });
  await settle();
  expect(list.find((x) => x.id === "tea")).toEqual(was);
  expect(names()).toContain("5-minute timer");
});
it("with none, offers sentences to start from", async () => {
  list = [];
  await mount();
  await press("Call mum at 5pm");
  expect((root.querySelector('input[aria-label="New reminder"]') as HTMLInputElement).value).toBe("Call mum at 5pm");
});
it("without Platform tools it says so and where to go", async () => {
  await mount(false);
  expect(root.textContent).toContain("Reminders need Platform tools");
  await press("Open in the Library");
  expect(navigate).toHaveBeenCalledWith("library", { appId: "dev.mini.platform" });
});
it("leads to where the person sets what this evening and tomorrow morning mean", async () => {
  await mount();
  await press("Evening and morning times");
  const row = "reminderEvening";
  expect(navigate).toHaveBeenCalledWith("library", expect.objectContaining({ appId: "dev.mini.platform", section: "settings", row }));
  expect(platform.settings.map((s) => s.key)).toContain(row);
});
it("opened at one of them, marks its row and takes the keyboard there", async () => {
  apps.value = [{ id: "dev.mini.platform", enabled: true, manifest: { name: "Platform tools", views: [] } }] as never;
  act(() => { render(h(RemindersPage, { params: { sub: "water" }, navigate, openApp: () => {}, toast: () => {} } as unknown as PageProps), root); });
  await settle();
  expect([...root.querySelectorAll<HTMLElement>("[data-here]")].map((r) => r.dataset.row)).toEqual(["water"]);
  expect((document.activeElement as HTMLElement).dataset.row).toBe("water");
});
it("starts a timer in one press, and keeps the stopwatch here with every lap", async () => {
  await mount();
  await press("10 min");
  expect(calls[0]).toMatchObject({ action: "platform.reminder.set.v1", input: { text: "10-minute timer is up" } });
  await press("Stopwatch");
  const watch = () => root.querySelector<HTMLElement>(".rem-watch");
  expect(watch()?.textContent).toContain("Running");
  expect(button("Stopwatch")).toBeUndefined();
  for (let i = 0; i < 10; i++) await press("Lap");
  expect([...watch()!.querySelectorAll("li")].map((l) => l.firstChild!.textContent)).toEqual(["Lap 10", "Lap 9", "Lap 8", "Lap 7", "Lap 6", "Lap 5", "Lap 4", "Lap 3"]);
  await press("Show all 10 laps");
  expect(watch()!.querySelectorAll("li")).toHaveLength(10);
  await press("Pause");
  expect(watch()?.textContent).toContain("Paused");
  expect(button("Lap")).toBeUndefined();
  await press("Stop");
  expect(watch()).toBeNull();
  expect(toasts.value.at(-1)).toMatchObject({ action: "Copy" });
});
describe("putting one off", () => {
  const noon = new Date(2026, 5, 10, 12).getTime(), at = (day: number, hour: number, min = 0) => new Date(2026, 5, day, hour, min).getTime();
  const one = (when: number | null, more: object = {}) => ({ id: "a", text: "Call Sam", repeat: null, at: when, ...more });
  it("offers only times later than its own, and the evening only while it is ahead", () => {
    const labels = (r: Parameters<typeof putOffTimes>[0], now = noon) => putOffTimes(r, now).map((t) => t.label);
    expect(putOffTimes(one(at(10, 12, 10)), noon)).toEqual([{ id: "hour", label: "In 1 hour", at: at(10, 13) }, { id: "evening", label: "This evening", at: at(10, 18) }, { id: "morning", label: "Tomorrow morning", at: at(11, 9) }, { id: "week", label: "Next week", at: at(15, 9) }]);
    expect(labels(one(at(10, 15)))).toEqual(["This evening", "Tomorrow morning", "Next week"]);
    expect(labels(one(at(10, 19, 30)), at(10, 19))).toEqual(["In 1 hour", "Tomorrow morning", "Next week"]);
    // On a Sunday next week begins tomorrow morning, which is there already; late at night nothing is put off into the small hours.
    expect(labels(one(at(14, 13)), at(14, 12))).toEqual(["This evening", "Tomorrow morning"]);
    expect(labels(one(at(10, 23, 20)), at(10, 23, 30))).toEqual(["Tomorrow morning", "Next week"]);
    expect(labels(one(at(12, 9)))).toEqual(["Next week"]);
    expect(labels(one(at(16, 9)))).toEqual([]);
  });
  it("leaves out one that repeats, and a timer with no name", () => {
    expect(putOffTimes(one(at(10, 13), { repeat: "Every 2 hours", every: "2h" }), noon)).toEqual([]);
    expect(putOffTimes(one(at(10, 12, 5), { text: "5-minute timer is up" }), noon)).toEqual([]);
  });
  it("puts it off from its row, keeps what it is about, and Undo gives it its time back", async () => {
    const about = { app: "dev.mini.notes", params: { noteId: "n1" } }, was = Date.now() + 10 * 60_000;
    list = [{ id: "sam", text: "Call Sam", when: "Once", nextAt: was, about }, list[1]] as never;
    await mount();
    expect(button("Put off Drink water")).toBeUndefined();
    await press("Put off Call Sam");
    expect(button("Put off Call Sam").getAttribute("aria-expanded")).toBe("true");
    const rows = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(rows.at(-1)!.textContent).toMatch(/^(Tomorrow morning|In 1 hour|Next week)/);
    const morning = rows.find((r) => r.textContent.startsWith("Tomorrow morning"))!, due = new Date(); due.setDate(due.getDate() + 1); due.setHours(9, 0, 0, 0);
    act(() => morning.click());
    await settle();
    expect(calls.at(-1)).toEqual({ action: "platform.reminder.set.v1", input: { id: "sam", text: "Call Sam", at: due.toISOString(), about } });
    const notice = toasts.value.find((t) => t.action === "Undo")!;
    expect(notice.text).toMatch(/^Put off until tomorrow, 9:00.AM$/);
    act(() => { notice.onAction!(); });
    await settle();
    expect(calls.at(-1)?.input).toEqual({ id: "sam", text: "Call Sam", at: new Date(was).toISOString(), about });
  });
});
describe("skipping the next one", () => {
  const vit = { id: "vit", text: "Vitamins", when: "Daily at 09:00", daily: "09:00" };
  const morning = (days: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(9, 0, 0, 0); return d.getTime(); };
  const pick = async (name: string) => { await press("More for Vitamins"); act(() => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent.startsWith(name))!.click(); }); await settle(); };
  const host = () => vi.spyOn(api, "invoke").mockImplementation(async (r) => {
    const input = r.input as { skip?: boolean };
    if (!r.action.includes(".set.")) return { status: "ok", invocation: "i", output: { reminders: list } } as never;
    calls.push({ action: r.action, input });
    list = [{ ...vit, nextAt: morning(input.skip ? 2 : 1), ...(input.skip ? { skipped: true } : {}) }] as never;
    return { status: "ok", invocation: "i", output: list[0] } as never;
  });
  const when = () => root.querySelector(".rem-when")!.textContent;
  it("leaves the repeat as it is, says when it comes next, and Undo brings it back", async () => {
    list = [{ ...vit, nextAt: morning(1) }] as never;
    host();
    await mount();
    expect(when()).toMatch(/^Every day at 9:00.AM, next tomorrow$/);
    await pick("Skip the next one");
    expect(calls.at(-1)).toMatchObject({ action: "platform.reminder.set.v1", input: { id: "vit", text: "Vitamins", daily: "09:00", skip: true } });
    expect(when()).toMatch(/^Every day at 9:00.AM, next (?!tomorrow)/);
    const notice = toasts.value.find((t) => t.action === "Undo")!;
    expect(notice.text).toMatch(/^Skipped once\. Next: .+, 9:00.AM$/);
    act(() => { notice.onAction!(); });
    await settle();
    expect(calls.at(-1)?.input).not.toHaveProperty("skip");
    expect(when()).toMatch(/next tomorrow$/);
  });
  it("a skipped one can be brought back later, and new words keep it skipped", async () => {
    list = [{ ...vit, nextAt: morning(2), skipped: true }] as never;
    host();
    await mount();
    await press("Change Vitamins");
    type("What", "Vitamin D");
    act(() => { root.querySelector(".rem-edit")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await settle();
    expect(calls.at(-1)?.input).toMatchObject({ text: "Vitamin D", skip: true });
    await pick("Bring back the skipped one");
    expect(calls.at(-1)?.input).not.toHaveProperty("skip");
    expect(toasts.value.at(-1)!.text).toMatch(/^Not skipped\. Next: tomorrow, 9:00.AM$/);
  });
  it("is not offered on one that comes once, once a year, or that Mini cannot set again", async () => {
    list = [list[0], { ...vit, id: "y", text: "Renew", when: "Every year", daily: undefined, repeats: "year", nextAt: morning(9) }, list[1]] as never;
    await mount();
    for (const name of ["5-minute timer", "Renew", "Drink water"]) expect(button(`More for ${name}`)).toBeUndefined();
  });
});
describe("finding one", () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, text: ["Call Sam about rent", "Pay the rent", "Water plants"][i] ?? `Task ${i}`, when: "Once", nextAt: Date.now() + (i + 2) * 3_600_000 }));
  const find = () => root.querySelector<HTMLInputElement>('input[aria-label="Find a reminder"]');
  it("has no field for a short list, and one once there are many", async () => {
    list = many(8);
    await mount();
    expect(find()).toBeNull();
    invalidateLoadCache(); act(() => { render(null, root); });
    list = many(9);
    await mount();
    expect(find()).not.toBeNull();
  });
  it("keeps those with every word typed, says how many, and Escape shows them all", async () => {
    list = many(10);
    await mount();
    type("Find a reminder", "rent");
    expect(names()).toEqual(["Call Sam about rent", "Pay the rent"]);
    expect(root.querySelector(".rem-find [role=status]")!.textContent).toBe("2 reminders shown");
    type("Find a reminder", "rent sam");
    expect(names()).toEqual(["Call Sam about rent"]);
    expect(root.querySelector(".rem-count")!.textContent).toContain("1 of 10 reminders");
    act(() => { find()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    // All of them again, in their two lists.
    expect(root.querySelector(".rem-count")!.textContent).toContain("10 reminders set");
  });
  it("says when none match, and one press shows them all with the keyboard in the field", async () => {
    list = many(10);
    await mount();
    type("Find a reminder", "zebra");
    expect(names()).toEqual([]);
    expect(root.textContent).toContain("No reminders match");
    await press("Show all reminders");
    expect(root.querySelector(".rem-count")!.textContent).toContain("10 reminders set");
    expect(document.activeElement).toBe(find());
  });
  it("keeps the one being changed while it is looked for another", async () => {
    list = many(10);
    await mount();
    await press("Change Water plants");
    type("Find a reminder", "sam");
    expect(root.querySelectorAll(".rem-edit")).toHaveLength(1);
    expect(names()).toEqual(["Call Sam about rent"]);
  });
  it("asked for from the launcher, one shows whatever is looked for, and later searches keep the keyboard", async () => {
    list = many(10);
    await mount();
    const open = async (at: number) => { act(() => { render(h(RemindersPage, { params: { sub: "r2", at }, navigate, openApp: () => {}, toast: () => {} } as unknown as PageProps), root); }); await settle(); };
    type("Find a reminder", "rent");
    await open(1);
    expect((document.activeElement as HTMLElement).dataset.row).toBe("r2");
    find()!.focus();
    type("Find a reminder", "rent"); await settle();
    type("Find a reminder", ""); await settle();
    expect(document.activeElement).toBe(find());
    type("Find a reminder", "rent");
    await open(2);
    expect((document.activeElement as HTMLElement).dataset.row).toBe("r2");
  });
  it("shows a new one that would not match", async () => {
    list = many(10);
    await mount();
    type("Find a reminder", "rent");
    type("New reminder", "timer 20 min for laundry");
    await submit();
    expect(find()!.value).toBe("");
    expect(names()).toContain("Laundry");
  });
});
describe("shown earlier", () => {
  const box = () => root.querySelector<HTMLElement>(".rem-shown");
  /** The jobs run from a file fetched at the press. */
  const until = async (done: () => boolean) => { for (let i = 0; i < 100 && !done(); i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); await settle(); };
  const undo = async () => { act(() => { toasts.value.find((t) => t.action === "Undo")!.onAction!(); }); await settle(); };
  it("is not there with nothing left unanswered", async () => {
    await mount();
    expect(box()).toBeNull();
  });
  it("lists what came and nobody answered, newest first, and leaves out old ones", async () => {
    const now = Date.now();
    for (const [text, min] of [["Old", 13 * 60], ["First", 50], ["Second", 40], ["Third", 30], ["Fourth", 20]] as const) waitsAgain({ text, at: now - min * 60_000 });
    list = [];
    await mount();
    const said = () => [...box()!.querySelectorAll(".rem-name")].map((e) => e.textContent);
    expect(root.textContent).toContain("No reminders");
    expect(said()).toEqual(["Fourth", "Third", "Second"]);
    await press("Show all 4");
    expect(said()).toEqual(["Fourth", "Third", "Second", "First"]);
  });
  it("reminds again in an hour, and Undo leaves it unanswered as before", async () => {
    waitsAgain({ text: "Call Sam", at: Date.now() - 5 * 60_000 });
    await mount();
    await press("Remind me again: Call Sam");
    const from = Date.now();
    act(() => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent === "Remind me in an hour")!.click());
    await until(() => box() === null);
    expect(calls.at(-1)).toMatchObject({ action: "platform.reminder.set.v1", input: { text: "Call Sam" } });
    expect(Math.abs(Date.parse(calls.at(-1)!.input.at) - from - 3_600_000)).toBeLessThan(60_000);
    expect(box()).toBeNull();
    await undo();
    expect(box()!.textContent).toContain("Call Sam");
  });
  it("marks one as done, and Undo brings it back", async () => {
    waitsAgain({ text: "Call Sam", at: Date.now() - 5 * 60_000 });
    await mount();
    act(() => button("Mark Call Sam as done").click());
    await until(() => box() === null);
    expect(box()).toBeNull();
    expect(calls).toEqual([]);
    await undo();
    expect(box()!.textContent).toContain("Call Sam");
  });
});

describe("understood before it is saved, and the three lists", () => {
  const tab = (name: string) => [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent!.startsWith(name))!;
  it("shows what, when and the next times of one that repeats, and keeps it until done when the box is ticked", async () => {
    await mount();
    type("New reminder", "take pills every weekday at 9");
    expect([root.querySelector(".rem-pre-what")!.textContent, root.querySelector(".rem-pre-when")!.textContent]).toEqual(["Take pills", "Every weekday at 9:00 AM"]);
    expect(root.querySelectorAll(".rem-preview-next li")).toHaveLength(3);
    const box = root.querySelector<HTMLInputElement>('.rem-preview-keep input[type="checkbox"]')!;
    expect(box.checked).toBe(false);
    act(() => { box.click(); });
    await submit();
    expect(calls[0]).toMatchObject({ action: "platform.reminder.set.v1", input: { text: "Take pills", daily: "09:00", days: [1, 2, 3, 4, 5], keep: true } });
  });
  it("the words alone ask for it too, and a habit has no such box", async () => {
    await mount();
    type("New reminder", "call the bank tomorrow at 10 until done");
    expect(root.querySelector<HTMLInputElement>('.rem-preview-keep input[type="checkbox"]')!.checked).toBe(true);
    type("New reminder", "drink water every 2 hours");
    expect(root.querySelector(".rem-preview-keep")).toBeNull();
  });
  it("with no time in the words it says so calmly and offers the day and time by hand", async () => {
    await mount();
    type("New reminder", "call mum");
    expect(root.querySelector("#rem-said")!.textContent).toContain("Mini found no time in “Call mum”");
    await press("Set it by hand");
    expect((root.querySelector('.rem-hand input[aria-label="What"]') as HTMLInputElement).value).toBe("Call mum");
    const day = new Date(Date.now() + 2 * 86_400_000), pad = (n: number) => String(n).padStart(2, "0");
    act(() => { for (const [label, value] of [["Day", `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`], ["Time", "17:00"]]) { const i = root.querySelector(`.rem-hand input[aria-label="${label}"]`) as HTMLInputElement; i.value = value; i.dispatchEvent(new Event("input", { bubbles: true })); } });
    act(() => { root.querySelector(".rem-hand form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await settle();
    expect(calls[0]).toMatchObject({ action: "platform.reminder.set.v1", input: { text: "Call mum" } });
    expect(calls[0]!.input).not.toHaveProperty("id");
    expect(new Date(calls[0]!.input.at).getHours()).toBe(17);
  });
  it("keeps today, upcoming and done apart, and a done one can be set again", async () => {
    list = [{ id: "far", text: "Renew passport", when: "Once", nextAt: Date.now() + 5 * 86_400_000 }];
    vi.mocked(api.invoke).mockImplementation(async (r) => { if (!r.action.includes(".list.")) calls.push({ action: r.action, input: r.input }); return { status: "ok", invocation: "i", output: { reminders: list, done: [{ id: "d1", text: "Pay rent", at: Date.now() - 60_000 }] } } as never; });
    await mount();
    // Nothing is due today, so what is coming is in front.
    expect([tab("Upcoming").getAttribute("aria-selected"), names()]).toEqual(["true", ["Renew passport"]]);
    act(() => { tab("Today").click(); });
    expect(root.textContent).toContain("Nothing more today");
    act(() => { tab("Done").click(); });
    expect(names()).toEqual(["Pay rent"]);
    await press("Set Pay rent again");
    expect((root.querySelector('input[aria-label="New reminder"]') as HTMLInputElement).value).toBe("Pay rent");
    act(() => { tab("Upcoming").click(); });
    await press("Mark Renew passport as done");
    expect(calls.at(-1)).toMatchObject({ action: "platform.reminder.done.v1", input: { id: "far" } });
  });
});
