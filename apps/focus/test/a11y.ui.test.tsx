// @vitest-environment happy-dom
// What a screen reader is told in Focus: the time left by the minute, one line per event, and which preset field is wrong.
import { afterEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const mocks = vi.hoisted(() => ({ status: {} as Record<string, unknown>, recent: [] as object[] }));
vi.mock("@mini/sdk", () => ({ mini: {
  activeInterval: (fn: () => void, ms: number) => { const id = setInterval(fn, ms); return () => clearInterval(id); },
  visible: true, context: { workspace: "local:one" }, on: () => () => {}, ui: { setTitle: () => {}, openView: () => {} },
  call: async (name: string) => name === "focus.presets.list.v1" ? { presets: [{ title: "Deep work", minutes: 50 }] }
    : name === "focus.session.digest.v1" ? { recent: mocks.recent, days: [], streakDays: 0 } : mocks.status,
} }));
import { App, leftInWords } from "../src/App";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not on the page"); return v; };
const host = document.createElement("div"); document.body.append(host);
async function mount() { await act(async () => { render(<App />, host); }); for (let i = 0; i < 3; i++) await act(async () => { await Promise.resolve(); }); }
const button = (text: string) => must([...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === text));
const live = () => host.querySelector('[aria-live="polite"]')?.textContent;
afterEach(() => { render(null, host); mocks.recent = []; vi.useRealTimers(); });

const session = (status: string) => ({ title: "Write spec", status, durationMin: 25, startedAt: new Date().toISOString(), endsAt: new Date(Date.now() + 754_000).toISOString() });

it("says the time left by the minute, not by the second", async () => {
  vi.useFakeTimers();
  mocks.status = { status: "active", remainingSeconds: 754, progress: 0.5, todayCount: 0, session: session("active") };
  await mount();
  const bar = () => must(host.querySelector("progress")).getAttribute("aria-valuetext");
  const timer = must(host.querySelector('[aria-label="Focus timer"]'));
  const described = () => document.getElementById(must(timer.getAttribute("aria-describedby")))?.textContent;
  expect(bar()).toBe("13 minutes left");
  expect(described()).toBe("13 minutes left");
  await act(async () => { vi.advanceTimersByTime(20_000); });
  expect(host.querySelector(".time")?.textContent).toBe("12:14");
  expect(bar()).toBe("13 minutes left");
  expect(live()).toBe("");
  expect(leftInWords(59)).toBe("Less than a minute left");
});

it("says a paused timer is paused when it takes focus", async () => {
  mocks.status = { status: "paused", remainingSeconds: 600, progress: 0.5, todayCount: 0, session: session("paused") };
  await mount();
  expect(document.getElementById("focus-left")?.textContent).toBe("Paused, 10 minutes left");
});

it("says a finished block and a break once each", async () => {
  mocks.status = { status: "idle", remainingSeconds: 0, progress: 1, todayCount: 1, session: { title: "Test", status: "completed" } };
  await mount();
  expect(host.querySelector(".done")?.getAttribute("role")).toBeNull();
  await act(async () => { button("Take a 5 min break").click(); });
  expect(live()).toBe("Break started: 5 minutes.");
  expect(host.querySelector(".done")?.textContent).toMatch(/^On a break until/);
  expect(host.querySelector(".done")?.getAttribute("role")).toBeNull();
});

it("ties a refused preset to the field that is wrong, and says a saved one", async () => {
  mocks.status = { status: "idle", remainingSeconds: 0, progress: 0, todayCount: 0 };
  await mount();
  const [name, minutes] = [...host.querySelectorAll<HTMLInputElement>(".custom input")] as [HTMLInputElement, HTMLInputElement];
  const type = (el: HTMLInputElement, v: string) => act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await type(name, "Writing"); await type(minutes, "5");
  await act(async () => { button("Save").click(); });
  expect(minutes.getAttribute("aria-invalid")).toBe("true");
  expect(name.getAttribute("aria-invalid")).toBe("false");
  expect(document.getElementById(must(minutes.getAttribute("aria-describedby")))?.textContent).toBe("Enter a name and 15–180 minutes.");
  await type(minutes, "45");
  expect(minutes.getAttribute("aria-invalid")).toBe("false");
  await act(async () => { button("Save").click(); });
  expect(live()).toBe("Preset Writing saved, 45 minutes.");
});

it("keeps recent blocks a named list where bullets are not drawn", async () => {
  mocks.status = { status: "idle", remainingSeconds: 0, progress: 0, todayCount: 0 };
  mocks.recent = [{ id: "d1", title: "Write spec", completedAt: new Date().toISOString(), focusedMin: 50, summary: "" }];
  await mount();
  const list = must(host.querySelector('.recent ul[role="list"]'));
  expect(document.getElementById(must(list.getAttribute("aria-labelledby")))?.textContent).toMatch(/^Recent focus/);
});
