// @vitest-environment happy-dom
// Capital stays open over midnight: what a page says of "the last seven days" and "today" moves on with the clock. The real worker over a
// store in memory; `minute` is what the kit's timer does once a minute.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ store: new Map<string, unknown>(), ticks: new Set<() => void>() }));
vi.mock("@mini/sdk", async (orig) => {
  const { default: worker } = await import("../src/worker");
  const { store, ticks } = mocks;
  const ctx = {
    actor: { kind: "user" }, context: { workspace: "local:one" }, settings: {}, log() {}, invoke: async () => ({}),
    async cap(_cap: string, op: string, args: { key: string; value?: unknown; prefix?: string }) {
      switch (op.replace(/Guarded$/, "")) {
        case "get": return { value: structuredClone(store.get(args.key) ?? null) };
        case "set": store.set(args.key, structuredClone(args.value)); return {};
        case "getPrefix": return { entries: [...store].filter(([k]) => k.startsWith(args.prefix ?? "")).map(([key, value]) => ({ key, value: structuredClone(value) })) };
        default: throw new Error(op);
      }
    },
  };
  const actions = worker as unknown as Record<string, (input: object, ctx: unknown) => Promise<unknown>>;
  return { ...(await orig<typeof import("@mini/sdk")>()), mini: {
    context: { workspace: "local:one" }, settings: {}, on: () => () => {}, ui: { setTitle() {} }, intents: { send: async () => ({ ok: true }) },
    activeInterval: (fn: () => void) => { ticks.add(fn); return () => { ticks.delete(fn); }; },
    call: async (name: string, input: object) => actions[name]?.(input, ctx),
  } };
});
import { App } from "../src/App";

const { store, ticks } = mocks, host = document.body.appendChild(document.createElement("div"));
const settle = () => act(async () => { await new Promise(r => setTimeout(r, 40)); });
const press = async (text: string) => { const b = [...document.querySelectorAll<HTMLElement>("button")].find(x => (x.getAttribute("aria-label") ?? x.textContent)?.startsWith(text)); if (!b) throw new Error(`Missing ${text}`); await act(async () => { b.focus(); b.click(); }); await settle(); };
const clock = async (day: number, h: number, m = 0) => { vi.setSystemTime(new Date(2026, 11, day, h, m)); await act(async () => { for (const tick of ticks) tick(); }); await settle(); };
const hours = () => [...store].filter(([k]) => k.startsWith("capital.hours.")).map(([, v]) => v as { date: string; startTime: string });

beforeEach(() => { store.clear(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 24, 23, 50)); });
afterEach(() => { render(null, host); vi.useRealTimers(); });

it("7-day patterns drops the day that is no longer one of the seven", async () => {
  for (const day of ["2026-12-18", "2026-12-23"]) store.set(`capital.hours.${day}`, { id: day, date: day, startTime: "09:00", intention: "Write", category: "Learning", workMode: "human", status: "completed", updatedAt: `${day}T10:00:00.000Z` });
  await act(async () => render(<App/>, host)); await settle(); await press("7-day patterns");
  expect(host.querySelector(".kpi-v")?.textContent).toBe("2");
  await clock(25, 0, 1);
  expect(host.querySelector(".kpi-v")?.textContent).toBe("1");
});

it("the first whole day left open overnight is planned from now, not for the day before", async () => {
  vi.setSystemTime(new Date(2026, 11, 24, 9, 30));
  await act(async () => render(<App/>, host)); await settle(); await press("Plan the whole day");
  await clock(25, 8, 10);
  await press("Add 4 hours");
  expect(hours().map(h => `${h.date} ${h.startTime}`).sort()).toEqual(["2026-12-25 09:00", "2026-12-25 10:00", "2026-12-25 11:00", "2026-12-25 12:00"]);
});
