// @vitest-environment happy-dom
// Months and year as a person meets them: open it, press a day, put an hour right, show one category, go through it by keyboard, copy it,
// and what it says with nothing, with little and when the hours cannot be read. The real worker over a store in memory.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const host = vi.hoisted(() => ({ store: new Map<string, unknown>(), fail: "", asked: [] as string[] }));
vi.mock("@mini/sdk", async (orig) => {
  const { default: worker } = await import("../src/worker");
  const ctx = {
    actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: async () => ({}),
    async cap(_cap: string, op: string, args: { key: string; value?: unknown; prefix?: string }) {
      switch (op.replace(/Guarded$/, "")) {
        case "get": return { value: structuredClone(host.store.get(args.key) ?? null) };
        case "set": host.store.set(args.key, structuredClone(args.value)); return {};
        case "delete": host.store.delete(args.key); return {};
        case "list": return { keys: [...host.store.keys()].filter((k) => k.startsWith(args.prefix ?? "")) };
        case "getPrefix": return { entries: [...host.store].filter(([k]) => k.startsWith(args.prefix ?? "")).map(([key, value]) => ({ key, value: structuredClone(value) })) };
        default: throw new Error(op);
      }
    },
  };
  const actions = worker as unknown as Record<string, (input: object, ctx: unknown) => Promise<unknown>>;
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: {
    context: { workspace: "local:one" }, settings: {}, on: () => () => {}, ui: { setTitle() {} }, activeInterval: () => () => {}, intents: { send: async () => ({ ok: true }) },
    cap: async () => ({ actions: [] }), kv: { get: async () => null, set: async () => {} },
    call: async (name: string, input: object) => { host.asked.push(`${name} ${JSON.stringify(input)}`); if (host.fail && name.includes(host.fail)) throw new Error("The disk did not answer."); return actions[name]?.(input, ctx); },
  } };
});
import { App } from "../src/App";

const root = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 25)); }); };
const plain = (t: string | null | undefined) => (t ?? "").replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
const named = (text: string) => [...document.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=radio]")].find((b) => plain(b.getAttribute("aria-label") ?? b.textContent).startsWith(text));
const press = async (text: string) => { const b = named(text); if (!b) throw new Error(`Missing ${text}`); await act(async () => { b.focus(); b.click(); }); await settle(); };
const key = async (k: string, more: object = {}) => { await act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more })); }); await settle(); };
const text = () => plain(root.textContent), side = () => plain(root.querySelector(".mo-side")?.textContent);
const seed = (date: string, startTime: string, intention: string, extra: object = {}) => { const id = `${date}-${startTime.replace(":", "")}`; host.store.set(`capital.hours.${id}`, { id, date, startTime, intention, category: "Learning", workMode: "human", status: "completed", score: 3, output: "", createdAt: `${date}T10:00:00Z`, updatedAt: `${date}T10:00:00Z`, ...extra }); };
const open = async () => { await act(async () => { render(<App/>, root); }); await settle(); };
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 22, 8, 0) }); host.store.clear(); host.fail = ""; host.asked = []; });
afterEach(() => { render(null, root); vi.useRealTimers(); });

const fill = () => {
  seed("2026-11-03", "09:00", "Read"); seed("2026-11-20", "09:00", "Read");
  seed("2026-12-01", "09:00", "Write the chapter", { category: "Artifact Creation", score: 5, output: "Chapter one" });
  seed("2026-12-01", "10:00", "Read"); seed("2026-12-02", "09:00", "Read", { score: 4 }); seed("2026-12-04", "09:00", "Read");
};

it("opens from the patterns, shows a day's hours and lets one be put right there", async () => {
  fill(); await open();
  await press("7-day patterns"); await press("Months and year");
  expect(text()).toContain("4 hours in December so far");
  expect(text()).toContain("2 more than in the same days of November.");
  expect(side()).toContain("Chapter one");
  await press("Tue, Dec 1: 2 hours");
  expect(side()).toContain("2 hours closed, value 4 on average");
  await press("Write the chapter"); await press("Change");
  const output = [...root.querySelectorAll<HTMLInputElement>(".mo-form input")].find((i) => i.value === "Chapter one");
  await act(async () => { if (output) { output.value = "Chapter one, sent"; output.dispatchEvent(new Event("input", { bubbles: true })); } });
  await act(async () => { root.querySelector(".mo-form form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); }); await settle();
  expect(side()).toContain("Chapter one, sent");
  await press("Back to 7-day patterns");
  expect(root.querySelector(".mo")).toBeNull();
});

it("shows one category everywhere, and the year by its weeks", async () => {
  fill(); await open(); await key("m", { code: "KeyM", altKey: true });
  await press("Learning");
  expect(text()).toContain("3 hours in December so far · Learning");
  expect(named("Tue, Dec 1")?.getAttribute("aria-label")).toBe("Tue, Dec 1: 1 hour: 1 of learning, average value 3 of 5");
  await press("Year");
  expect(text()).toContain("5 hours in 2026 so far · Learning");
  await press("Nov 29 – Dec 5");
  expect(side()).toContain("3 hours closed");
  await press("Open November");
  expect(text()).toContain("2 hours in November");
});

it("is walked by keyboard, into the month before and back out with Escape", async () => {
  fill(); await open(); await key("m", { code: "KeyM", altKey: true });
  const day = () => document.activeElement?.getAttribute("data-date");
  await act(async () => root.querySelector<HTMLElement>('[data-date][tabindex="0"]')?.focus());
  expect(day()).toBe("2026-12-22");
  await key("ArrowUp"); await key("ArrowLeft"); expect(day()).toBe("2026-12-14");
  await key("Home"); expect(new Date(`${day()}T12:00:00`).getDay()).toBeLessThan(2);
  await key("PageUp"); expect(day()?.slice(0, 7)).toBe("2026-11");
  expect(text()).toContain("2 hours in November");
  await key("PageUp"); expect(day()?.slice(0, 7)).toBe("2026-11"); // Nothing was closed before November.
  await act(async () => (document.activeElement as HTMLElement).click()); await settle();
  expect(root.querySelector(".mo-open")).not.toBeNull();
  await key("Escape"); expect(root.querySelector(".mo-open")).toBeNull(); expect(day()?.slice(0, 7)).toBe("2026-11");
  await key("Escape"); expect(root.querySelector(".mo")).toBeNull();
});

it("goes back with Escape also while the keyboard is still on the section it was opened from", async () => {
  fill(); await open(); await act(async () => root.querySelector<HTMLElement>(".sections [aria-current]")?.focus());
  await key("m", { code: "KeyM", altKey: true });
  // The arrows there are the browser's own, so the month stays.
  await act(async () => root.querySelector<HTMLElement>(".sections [aria-current]")?.focus());
  await key("ArrowLeft"); expect(text()).toContain("4 hours in December");
  await key("Escape"); expect(root.querySelector(".mo")).toBeNull();
});

it("copies the month as text", async () => {
  fill(); await open(); await key("m", { code: "KeyM", altKey: true });
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
  await press("Copy as text");
  expect(writeText.mock.calls[0]?.[0]).toContain("December 2026\n4 hours in December so far.");
  expect(named("Copied")).toBeTruthy(); writeText.mockRestore();
});

it("says what to do with nothing closed, and goes to the last month that has something", async () => {
  await open(); await key("m", { code: "KeyM", altKey: true });
  expect(text()).toContain("Your months fill up as you close hours");
  await press("Go to Today"); expect(root.querySelector("#intention")).not.toBeNull();
  render(null, root); seed("2026-10-06", "09:00", "Read"); await open(); await key("m", { code: "KeyM", altKey: true });
  expect(text()).toContain("No hours closed in December yet");
  await press("Go to October 2026");
  expect(text()).toContain("1 hour in October"); expect(text()).toContain("This page says more once a few more hours are closed.");
});

it("says when the hours cannot be read, and reads them again", async () => {
  fill(); host.fail = "hour.list"; await open(); await key("m", { code: "KeyM", altKey: true });
  expect(root.querySelector(".mo")?.textContent).toContain("Your hours could not be read");
  host.fail = ""; await press("Try again");
  expect(text()).toContain("4 hours in December so far");
});

it("reads the years before the hours Capital holds at once", async () => {
  for (let i = 0; i < 5200; i++) { const d = new Date(Date.UTC(2026, 11, 20 - Math.floor(i / 10))).toISOString().slice(0, 10); seed(d, `${String(8 + (i % 10)).padStart(2, "0")}:00`, "Read"); }
  await open(); await key("m", { code: "KeyM", altKey: true }); await settle();
  expect(host.asked.some((c) => c.startsWith("capital.hour.list.v1") && c.includes('"to":'))).toBe(true);
  await press("Year"); await press("Earlier year");
  expect(text()).toMatch(/1,?660 hours in 2025/);
}, 20_000);
