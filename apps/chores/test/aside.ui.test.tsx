// @vitest-environment happy-dom
// "Set aside time" on a chore: offered while Schedule offers it, by the id the same date has there (dates.items).
import { createTestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import worker from "../src/worker";
import { fakeSchedule } from "./schedule";

const shell = vi.hoisted(() => ({ call: (_a: string, _i: unknown): Promise<unknown> => Promise.resolve(), cap: (_c: string, _o: string, _a: unknown): Promise<unknown> => Promise.resolve(), params: {} as Record<string, unknown>, invoke: vi.fn(), openView: vi.fn() }));
vi.mock("@mini/sdk", () => {
  const call = (action: string, input: unknown) => shell.call(action, input), off = () => {};
  return { mini: {
    app: { id: "dev.mini.chores" }, context: { workspace: "local:ws_1" }, view: { id: "main", slot: "pane", get params() { return shell.params; } }, ui: { setTitle: off, openView: shell.openView, selectionFrom: () => off },
    typed: () => ({ call }), call, invoke: shell.invoke, on: () => off, onViewParams: (fn: (p: unknown) => void) => { fn(shell.params); return off; }, settings: {}, request: async () => [],
    cap: (c: string, op: string, args: unknown) => shell.cap(c, op, args), activeInterval: () => off,
  } };
});
import { App } from "../src/App";

let host: ReturnType<typeof createTestHost>, restore: () => void, root: HTMLElement;
const run = <T,>(action: string, input: unknown) => host.run<T>(worker, action, input);
const settle = async () => { for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (params: Record<string, unknown>) => { shell.params = params; await act(async () => { render(<App />, root); }); await settle(); };
const offer = () => [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent === "Set aside time");
const asked = async (day: string) => (await host.run<{ dates: { id: string; title: string; day: string; open: unknown }[] }>(worker, "chores.dates.list.v1", { from: "2026-12-01", to: "2027-06-01" }, { actor: { kind: "app", appId: "dev.mini.schedule" } })).dates.find((d) => d.day === day);

beforeEach(() => {
  host = createTestHost({ manifest, now: new Date(2026, 11, 24, 10), caps: fakeSchedule().caps });
  restore = host.clock.install();
  shell.call = (action, input) => host.run(worker, action, input);
  shell.cap = (c, op, args) => host.ctx.cap(c, op, args);
  shell.invoke.mockReset().mockResolvedValue({ status: "ok", output: { dates: true, events: [] } });
  shell.openView.mockReset();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); restore(); vi.unstubAllGlobals(); });

it("asks for the day a chore is due", async () => {
  const { chore } = await run<{ chore: { id: string } }>("chores.add.v1", { name: "Change the filter", rhythm: "3 months", lastDone: "2026-10-10" });
  await mount({ chore: chore.id });
  expect(offer()).toBeTruthy();
  await act(async () => offer()?.click());
  const [view] = shell.openView.mock.calls[0] ?? [];
  expect(view).toMatchObject({ app: "dev.mini.schedule", params: { dateFor: { app: manifest.id } } });
  const { app: _app, ...date } = view.params.dateFor, there = await asked("2027-01-10");
  expect(date).toEqual({ id: there?.id, title: there?.title, day: "2027-01-10", open: there?.open });
});

it("offers nothing for a paused one, or while Schedule does not", async () => {
  const { chore } = await run<{ chore: { id: string } }>("chores.add.v1", { name: "Change the filter", rhythm: "3 months", lastDone: "2026-10-10" });
  await run("chores.update.v1", { id: chore.id, paused: true });
  await mount({ chore: chore.id });
  expect(offer()).toBeUndefined();
  await run("chores.update.v1", { id: chore.id, paused: false });
  shell.invoke.mockResolvedValue({ status: "ok", output: { events: [] } });
  await act(async () => { render(null, root); });
  await mount({ chore: chore.id });
  expect(offer()).toBeUndefined();
});
