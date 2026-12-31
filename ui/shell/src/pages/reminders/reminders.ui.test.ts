// @vitest-environment happy-dom
// The Reminders page itself: what Add sends, what a row says of how it repeats, and what changing one keeps.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { must } from "../../testSupport";
import { REMINDERS_APP } from "../../state/reminderTimersModel";
import { apps } from "../../state/store";
import { RemindersPage } from "./index";

// A Thursday, two in the afternoon.
const NOW = new Date(2026, 11, 31, 14, 0).getTime(), at = (mo: number, d: number, hour: number, y = 2027) => new Date(y, mo - 1, d, hour).getTime();
let root: HTMLElement, rows: Record<string, unknown>[] = [], calls: { action: string; input: Record<string, unknown> }[] = [], refuse: ((input: Record<string, unknown>) => boolean) | undefined;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  rows = []; calls = []; refuse = undefined;
  apps.value = [{ id: REMINDERS_APP, enabled: true, manifest: { id: REMINDERS_APP, name: "Platform tools" } }] as never;
  vi.spyOn(api, "invoke").mockImplementation(async (x) => {
    const c = x as { action: string; input: Record<string, unknown> };
    calls.push({ action: c.action, input: c.input });
    if (c.action === "platform.reminder.list.v1") return { status: "ok", output: { reminders: rows } } as never;
    if (refuse?.(c.input)) throw new Error("no");
    return { status: "ok", output: { id: `r${calls.length}`, nextAt: NOW + 3_600_000 } } as never;
  });
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.useRealTimers(); });

const flush = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (tab?: string) => {
  act(() => { render(h(RemindersPage, { navigate() {}, openApp() {}, toast() {}, params: {} }), root); });
  await flush();
  if (tab) { act(() => must([...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith(tab))).click()); await flush(); }
};
const type = (el: HTMLInputElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
const named = (name: string) => must(root.querySelector<HTMLElement>(`[aria-label="${name}"]`));
const submit = async (form: Element) => { act(() => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await flush(); };
const sent = (action = "platform.reminder.set.v1") => calls.filter((c) => c.action === action).map((c) => c.input);

describe("adding", () => {
  const add = async (line: string) => { type(named("New reminder") as HTMLInputElement, line); await submit(must(root.querySelector("form.rem-add"))); };
  it("sets one reminder for each time of the day that was said", async () => {
    await mount();
    await add("pills every day at 8am and 8pm until done");
    expect(sent()).toMatchObject([{ text: "Pills", daily: "08:00", keep: true }, { text: "Pills", daily: "20:00", keep: true }]);
    expect((named("New reminder") as HTMLInputElement).value).toBe("");
  });
  it("sets all of them or none, and keeps the words to try again", async () => {
    await mount();
    refuse = (i) => i.daily === "20:00";
    await add("pills every day at 8am and 8pm");
    expect(sent("platform.reminder.remove.v1")).toHaveLength(1);
    expect((named("New reminder") as HTMLInputElement).value).toBe("pills every day at 8am and 8pm");
  });
  it("says so when Mini cannot repeat that way, and sets nothing", async () => {
    await mount();
    await add("change the filter every 3 months at 9");
    expect(sent()).toEqual([]);
    expect(must(root.querySelector("#rem-said")).textContent).toContain("Mini cannot repeat a reminder that way");
  });
});

describe("a row", () => {
  const text = () => must(root.querySelector(".rem-when")).textContent;
  it("says how one for every few weeks repeats in words", async () => {
    rows = [{ id: "a", text: "Bins", when: "14d", every: "14d", nextAt: at(1, 4, 9) }];
    await mount();
    expect(text()).toMatch(/^Every 2 weeks, next .*Jan 4.*9:00/);
  });
  it("says 29 February for one that stands at the 28th this year", async () => {
    rows = [{ id: "a", text: "Leap party", when: "Every year", repeats: "year", day: 29, nextAt: at(2, 28, 9) }];
    await mount();
    expect(text()).toContain("February 29");
  });
});

describe("changing one", () => {
  const edit = async (name: string) => { act(() => named(`Change ${name}`).click()); await flush(); return must(root.querySelector("form.rem-edit")); };
  it("a timer that is given a name is still a timer", async () => {
    rows = [{ id: "t", text: "10-minute timer is up", when: "Once", nextAt: NOW + 5 * 60_000, timer: 10 }];
    await mount();
    const form = await edit("10-minute timer");
    type(named("What") as HTMLInputElement, "Pasta");
    await submit(form);
    expect(sent()).toMatchObject([{ id: "t", text: "Pasta", timer: 10, at: new Date(NOW + 5 * 60_000).toISOString() }]);
  });
  it("one for every two weeks can be given another next day and time", async () => {
    rows = [{ id: "a", text: "Bins", when: "14d", every: "14d", nextAt: at(1, 4, 9) }];
    await mount();
    let form = await edit("Bins");
    type(named("What") as HTMLInputElement, "Bins out");
    await submit(form);
    expect(sent().at(-1)).toMatchObject({ text: "Bins out", every: "14d", starts: new Date(at(1, 4, 9)).toISOString() });
    form = await edit("Bins");
    type(named("Time") as HTMLInputElement, "18:30");
    await submit(form);
    expect(sent().at(-1)).toMatchObject({ every: "14d", starts: new Date(at(1, 4, 18) + 30 * 60_000).toISOString() });
  });
  it("puts the keyboard back on the button that opened the fields", async () => {
    rows = [{ id: "a", text: "Bins", when: "14d", every: "14d", nextAt: at(1, 4, 9) }];
    await mount();
    const form = await edit("Bins");
    act(() => { form.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 40)); });
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Change Bins");
  });
});

describe("a timer", () => {
  it("is paused and taken up again from its row", async () => {
    rows = [{ id: "t", text: "Pasta", when: "Once", nextAt: NOW + 5 * 60_000, timer: 10 }];
    await mount();
    rows = [{ id: "t", text: "Pasta", when: "Once", nextAt: null, leftMs: 5 * 60_000, timer: 10 }];
    act(() => named("Pause Pasta").click()); await flush();
    expect(must(root.querySelector(".rem-when")).textContent).toBe("Paused, 5:00 left");
    act(() => named("Resume Pasta").click()); await flush();
    expect(sent("platform.timer.change.v1")).toEqual([{ id: "t", do: "pause" }, { id: "t", do: "resume" }]);
    // It is a length of time: there is nothing to put off.
    expect(root.querySelector('[aria-label="Put off Pasta"]')).toBeNull();
  });
});
